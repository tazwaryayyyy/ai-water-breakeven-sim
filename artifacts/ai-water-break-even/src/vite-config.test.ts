import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'vite';
import viteConfig, { parseAllowedHosts } from '../vite.config.ts';

function requestWithHost(port: number, hostHeader: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/',
        method: 'GET',
        headers: { Host: hostHeader },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('Vite server DEV_ALLOWED_HOSTS parsing', () => {
  const originalEnv = process.env.DEV_ALLOWED_HOSTS;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.DEV_ALLOWED_HOSTS;
    } else {
      process.env.DEV_ALLOWED_HOSTS = originalEnv;
    }
  });

  it('returns an empty list when unset or blank', () => {
    expect(parseAllowedHosts(undefined)).toEqual([]);
    expect(parseAllowedHosts('')).toEqual([]);
    expect(parseAllowedHosts('   ')).toEqual([]);
  });

  it('parses, trims, lowercases, and deduplicates exact hostnames', () => {
    expect(parseAllowedHosts(' Preview.Example.com , dev-box.internal,preview.example.com ')).toEqual([
      'preview.example.com',
      'dev-box.internal',
    ]);
  });

  it('rejects wildcards, leading dots, booleans, URLs, and malformed entries', () => {
    for (const invalid of [
      '*',
      '*.example.com',
      '.example.com',
      'true',
      'false',
      'https://example.com',
      'example.com:3000',
      'example.com/path',
      'bad host',
    ]) {
      expect(() => parseAllowedHosts(invalid)).toThrow(/DEV_ALLOWED_HOSTS/);
    }
  });

  it('enforces allowedHosts on the Vite dev server and honors DEV_ALLOWED_HOSTS', async () => {
    process.env.DEV_ALLOWED_HOSTS = 'preview.example.test';
    const resolved =
      typeof viteConfig === 'function'
        ? await viteConfig({ mode: 'development', command: 'serve' })
        : viteConfig;

    const server = await createServer({
      ...resolved,
      configFile: false,
      root: path.resolve(import.meta.dirname, '..'),
      server: {
        ...resolved.server,
        port: 0,
        hmr: false,
      },
      logLevel: 'silent',
    });

    try {
      await server.listen();
      const address = server.httpServer?.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected numeric server port');
      }
      const port = address.port;

      expect(await requestWithHost(port, `localhost:${port}`)).toBe(200);
      expect(await requestWithHost(port, `preview.example.test:${port}`)).toBe(200);
      expect(await requestWithHost(port, `evil.example:${port}`)).toBe(403);
    } finally {
      await server.close();
    }
  });
});
