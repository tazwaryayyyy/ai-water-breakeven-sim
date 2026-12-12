/**
 * Dedicated simulation worker for the v0.3.0-freeze two-pathway model.
 * Baseline replicates, conditional strata, paired CRN knockouts, PRCC/tornado
 * sensitivity, and 2D threshold-map resampling all run off the main thread.
 */

import {
  KNOCKOUT_SCENARIOS,
  allocateExtraction,
  allocateMatrices,
  allocateSampleWorkspace,
  buildThresholdAxes,
  computeConditionalStrata,
  computeSensitivityAnalysis,
  evaluateSingleKnockout,
  evaluateThresholdCell,
  evaluateWorkspaceRange,
  sampleWorkspaceBlock,
  sanitizeConfig,
  summarizeMatrices,
  validateThresholdAxes,
} from '../model/simulation-engine';
import type {
  ConditionalStratumResult,
  KnockoutOutcome,
  PrccDriver,
  RunRequestMessage,
  ScenarioConfig,
  ThresholdCell,
  ThresholdMapResult,
  TornadoBar,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from '../model/types';

interface WorkerScope {
  postMessage(message: WorkerOutboundMessage, transfer?: Transferable[]): void;
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<WorkerInboundMessage>) => void,
  ): void;
}

const scope = self as unknown as WorkerScope;

/** Token of the run that currently owns the worker; 0 means idle/cancelled. */
let activeRequestId = 0;

const yieldToMessages = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

scope.addEventListener('message', (event: MessageEvent<WorkerInboundMessage>) => {
  const message = event.data;
  if (message.type === 'run') {
    activeRequestId = message.requestId;
    void handleRun(message);
  } else if (message.type === 'cancel' && message.requestId === activeRequestId) {
    activeRequestId = 0;
  }
});

async function handleRun(request: RunRequestMessage): Promise<void> {
  const requestId = request.requestId;
  const isStale = (): boolean => activeRequestId !== requestId;
  const started = performance.now();

  const post = (message: WorkerOutboundMessage, transfer?: Transferable[]): void => {
    scope.postMessage(message, transfer);
  };

  try {
    const config = sanitizeConfig(request.config);
    const ciMethod = config.samplingMethod === 'replicate_lhs' ? 'replicate_lhs_t' : 'iid_mc_wilson';

    /* ---------------------------- Baseline pass ---------------------------- */
    const workspace = allocateSampleWorkspace(config);
    const matrices = allocateMatrices(config.simulations, config.horizon);
    const buffers = allocateExtraction(config.simulations);

    const totalBlocks = workspace.repSizes.length;
    for (let block = 0; block < totalBlocks; block++) {
      if (isStale()) return;
      sampleWorkspaceBlock(config, workspace, block, 0);
      const from = workspace.repOffsets[block];
      const count = workspace.repSizes[block];

      if (config.samplingMethod === 'iid_mc' && count > 2500) {
        for (let subFrom = from; subFrom < from + count; subFrom += 2500) {
          if (isStale()) return;
          const subTo = Math.min(subFrom + 2500, from + count);
          evaluateWorkspaceRange(config, workspace, matrices, subFrom, subTo);
          post({
            type: 'progress',
            requestId,
            stage: 'baseline',
            completed: subTo,
            total: config.simulations,
          });
          await yieldToMessages();
        }
      } else {
        evaluateWorkspaceRange(config, workspace, matrices, from, from + count);
        post({
          type: 'progress',
          requestId,
          stage: 'baseline',
          completed: from + count,
          total: config.simulations,
        });
        await yieldToMessages();
      }
    }
    if (isStale()) return;

    const summary = summarizeMatrices(matrices, workspace, config, buffers);

    /* ------------------------- Conditional strata -------------------------- */
    post({
      type: 'progress',
      requestId,
      stage: 'conditional',
      completed: 0,
      total: 1,
    });
    const conditional: ConditionalStratumResult[] = computeConditionalStrata(
      matrices.breakEvenYears,
      workspace,
      config,
      buffers,
    );
    post({
      type: 'progress',
      requestId,
      stage: 'conditional',
      completed: 1,
      total: 1,
    });
    await yieldToMessages();
    if (isStale()) return;

    /* ------------------------- Paired CRN knockouts ------------------------ */
    const knockouts: KnockoutOutcome[] = [];
    if (request.includeKnockouts) {
      post({
        type: 'progress',
        requestId,
        stage: 'knockouts',
        completed: 0,
        total: KNOCKOUT_SCENARIOS.length,
      });
      for (let idx = 0; idx < KNOCKOUT_SCENARIOS.length; idx++) {
        await yieldToMessages();
        if (isStale()) return;
        const entry = KNOCKOUT_SCENARIOS[idx];
        knockouts.push(
          evaluateSingleKnockout(
            entry.id,
            entry.label,
            entry.description,
            config,
            workspace,
            matrices.breakEvenYears,
            buffers,
          ),
        );
        post({
          type: 'progress',
          requestId,
          stage: 'knockouts',
          completed: idx + 1,
          total: KNOCKOUT_SCENARIOS.length,
        });
      }
    }
    if (isStale()) return;

    /* ----------------------- PRCC & OAT sensitivity ------------------------ */
    let prcc: PrccDriver[] = [];
    let tornado: TornadoBar[] = [];
    if (request.includeSensitivity) {
      post({
        type: 'progress',
        requestId,
        stage: 'sensitivity',
        completed: 0,
        total: 1,
      });
      await yieldToMessages();
      if (isStale()) return;
      const sens = computeSensitivityAnalysis(
        workspace,
        matrices.breakEvenYears,
        matrices.finalBalances,
        config,
      );
      prcc = sens.prcc;
      tornado = sens.tornado;
      post({
        type: 'progress',
        requestId,
        stage: 'sensitivity',
        completed: 1,
        total: 1,
      });
    }
    if (isStale()) return;

    /* ---------------------- 2D Threshold-map resampling -------------------- */
    let thresholdMap: ThresholdMapResult | null = null;
    if (request.includeThreshold) {
      const { xKey, yKey, horizon, grid, nPerCell, conditional: condMode } = config.threshold;
      const evalHorizon = Math.max(horizon, config.horizon);
      try {
        validateThresholdAxes(xKey, yKey, condMode);
        const cellConfig: ScenarioConfig = {
          ...config,
          simulations: nPerCell,
          nReplicates: Math.min(config.nReplicates, Math.max(2, Math.floor(nPerCell / 2))),
        };
        const baseWorkspace = allocateSampleWorkspace(cellConfig);
        for (let block = 0; block < baseWorkspace.repSizes.length; block++) {
          if (isStale()) return;
          sampleWorkspaceBlock(cellConfig, baseWorkspace, block, 17);
        }
        const { xValues, yValues } = buildThresholdAxes(config, xKey, yKey, grid);
        const trajBuffer = new Float64Array(evalHorizon);
        const indicatorBuffer = new Float64Array(nPerCell);
        const cells: ThresholdCell[] = [];

        post({
          type: 'progress',
          requestId,
          stage: 'threshold',
          completed: 0,
          total: xValues.length,
        });

        for (let xi = 0; xi < xValues.length; xi++) {
          await yieldToMessages();
          if (isStale()) return;
          const xVal = xValues[xi];
          for (const yVal of yValues) {
            cells.push(
              evaluateThresholdCell(
                cellConfig,
                baseWorkspace,
                xKey,
                yKey,
                xVal,
                yVal,
                horizon,
                evalHorizon,
                condMode,
                trajBuffer,
                indicatorBuffer,
              ),
            );
          }
          post({
            type: 'progress',
            requestId,
            stage: 'threshold',
            completed: xi + 1,
            total: xValues.length,
          });
        }

        thresholdMap = {
          xKey,
          yKey,
          horizon,
          evalHorizon,
          grid,
          nPerCell,
          conditional: condMode,
          xValues,
          yValues,
          cells,
        };
      } catch (err) {
        thresholdMap = {
          xKey,
          yKey,
          horizon,
          evalHorizon,
          grid,
          nPerCell,
          conditional: condMode,
          xValues: [],
          yValues: [],
          cells: [],
          error: err instanceof Error ? err.message : 'Invalid threshold map configuration',
        };
      }
    }
    if (isStale()) return;

    const payload = {
      config,
      samplingMethod: config.samplingMethod,
      ciMethod,
      nReplicates: config.samplingMethod === 'replicate_lhs' ? config.nReplicates : null,
      summary,
      conditional,
      knockouts,
      prcc,
      tornado,
      thresholdMap,
      computeMs: performance.now() - started,
    } as const;

    const transfer: Transferable[] = [
      summary.years.buffer,
      summary.costQuantiles.buffer,
      summary.benefitQuantiles.buffer,
      summary.balanceQuantiles.buffer,
      summary.breakEvenYearCounts.buffer,
    ];
    post({ type: 'result', requestId, payload }, transfer);
  } catch (error) {
    if (!isStale()) {
      post({
        type: 'error',
        requestId,
        message: error instanceof Error ? error.message : 'Simulation failed',
      });
    }
  }
}
