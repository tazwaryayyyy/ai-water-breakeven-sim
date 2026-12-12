/**
 * Typed, framework-free bridge to the simulation worker.
 *
 * A lazily-created singleton native Worker: requests carry incrementing IDs,
 * progress events route back to the originating call, and issuing a new request
 * supersedes any in-flight run. On worker crash (`onerror`), the broken worker
 * is terminated and cleared so subsequent runs spawn a fresh Worker cleanly.
 */

import { unpackQuantiles } from '../model/simulation-engine';
import type {
  ResultPayload,
  ScenarioConfig,
  SimulationResult,
  WorkerOutboundMessage,
  WorkerStage,
} from '../model/types';

export class RequestCancelledError extends Error {
  constructor(message = 'Simulation request was superseded or cancelled') {
    super(message);
    this.name = 'RequestCancelledError';
  }
}

export interface SimulationProgress {
  stage: WorkerStage;
  completed: number;
  total: number;
}

export interface ExecuteOptions {
  includeKnockouts?: boolean;
  includeSensitivity?: boolean;
  includeThreshold?: boolean;
  onProgress?: (progress: SimulationProgress) => void;
}

interface PendingRequest {
  resolve: (result: SimulationResult) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: SimulationProgress) => void;
}

function decodeResult(payload: ResultPayload): SimulationResult {
  const { summary, config } = payload;
  const horizon = summary.years.length;
  const years = Array.from(summary.years);
  const calendarYears = years.map((y) => config.startYear + y);

  return {
    summary: {
      config,
      samplingMethod: payload.samplingMethod,
      ciMethod: payload.ciMethod,
      nReplicates: payload.nReplicates,
      years,
      calendarYears,
      cost: unpackQuantiles(summary.costQuantiles, horizon),
      benefit: unpackQuantiles(summary.benefitQuantiles, horizon),
      balance: unpackQuantiles(summary.balanceQuantiles, horizon),
      breakEvenCounts: Array.from(summary.breakEvenYearCounts),
      neverCount: summary.neverCount,
      milestones: summary.milestones,
      neverProbability: summary.neverProbability,
      neverCiLow: summary.neverCiLow,
      neverCiHigh: summary.neverCiHigh,
      neverSe: summary.neverSe,
      medianBreakEvenYear: summary.medianBreakEvenYear,
      beYearP5: summary.beYearP5,
      beYearP95: summary.beYearP95,
      finalMedianBalance: summary.finalMedianBalance,
      finalMedianCost: summary.finalMedianCost,
      finalMedianBenefit: summary.finalMedianBenefit,
      shareDesalBenefit: summary.shareDesalBenefit,
      shareSolarFoodBenefit: summary.shareSolarFoodBenefit,
    },
    conditional: payload.conditional,
    knockouts: payload.knockouts,
    prcc: payload.prcc,
    tornado: payload.tornado,
    thresholdMap: payload.thresholdMap,
    computeMs: payload.computeMs,
  };
}

export class SimulationWorkerClient {
  private worker: Worker | null = null;
  private nextRequestId = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private lastRequestId = 0;

  /** Issue a run; supersedes and cancels any request still in flight. */
  public execute(config: ScenarioConfig, options: ExecuteOptions = {}): Promise<SimulationResult> {
    this.cancelPending();
    const requestId = ++this.nextRequestId;
    this.lastRequestId = requestId;

    return new Promise<SimulationResult>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject, onProgress: options.onProgress });
      this.ensureWorker().postMessage({
        type: 'run',
        requestId,
        config,
        includeKnockouts: options.includeKnockouts ?? true,
        includeSensitivity: options.includeSensitivity ?? true,
        includeThreshold: options.includeThreshold ?? true,
      });
    });
  }

  /** Reject every in-flight request and tell the worker to stop computing. */
  public cancelPending(): void {
    if (this.pending.size > 0) {
      for (const entry of this.pending.values()) {
        entry.reject(new RequestCancelledError());
      }
      this.pending.clear();
    }
    if (this.worker && this.lastRequestId > 0) {
      this.worker.postMessage({ type: 'cancel', requestId: this.lastRequestId });
    }
  }

  public dispose(): void {
    this.cancelPending();
    this.worker?.terminate();
    this.worker = null;
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
        this.handleMessage(event.data);
      };
      this.worker.onerror = (event: ErrorEvent) => {
        const failed = this.worker;
        this.worker = null;
        failed?.terminate();
        const error = new Error(event.message || 'Simulation worker failed');
        for (const entry of this.pending.values()) entry.reject(error);
        this.pending.clear();
      };
    }
    return this.worker;
  }

  private handleMessage(message: WorkerOutboundMessage): void {
    const entry = this.pending.get(message.requestId);
    if (!entry) return;
    switch (message.type) {
      case 'progress':
        entry.onProgress?.({
          stage: message.stage,
          completed: message.completed,
          total: message.total,
        });
        break;
      case 'result':
        this.pending.delete(message.requestId);
        entry.resolve(decodeResult(message.payload));
        break;
      case 'error':
        this.pending.delete(message.requestId);
        entry.reject(new Error(message.message));
        break;
    }
  }
}

let singleton: SimulationWorkerClient | null = null;

/** Process-wide simulation client. Created on first use, browser only. */
export function getSimulationClient(): SimulationWorkerClient {
  if (!singleton) singleton = new SimulationWorkerClient();
  return singleton;
}
