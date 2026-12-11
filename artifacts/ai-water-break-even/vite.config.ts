import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const EXACT_HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

/**
 * Parse and validate `DEV_ALLOWED_HOSTS` (comma-separated exact hostnames).
 * Rejects wildcard entries (`*`, leading-dot subdomain globs like `.example.com`),
 * URLs, ports, or malformed tokens and never falls back to unrestricted access.
 */
export function parseAllowedHosts(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const hosts: string[] = [];
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    if (
      candidate === 'true' ||
      candidate === 'false' ||
      candidate.includes('*') ||
      candidate.startsWith('.') ||
      !EXACT_HOSTNAME_RE.test(candidate)
    ) {
      throw new Error(
        `Invalid DEV_ALLOWED_HOSTS entry "${candidate}": only comma-separated exact hostnames are permitted (no wildcards or schemes).`,
      );
    }
    const normalized = candidate.toLowerCase();
    if (!hosts.includes(normalized)) {
      hosts.push(normalized);
    }
  }
  return hosts;
}

export default defineConfig(() => {
  /*
   * Security decision:
   * - `host: '0.0.0.0'` binds port 3000 on all container interfaces as required
   *   by the hosted preview proxy.
   * - `allowedHosts` stays restricted (never `true`) to prevent DNS-rebinding
   *   via untrusted Host headers. Vite automatically allows localhost,
   *   *.localhost, and loopback IP addresses; additional external hostnames
   *   must be explicitly opted in via exact hostnames in `DEV_ALLOWED_HOSTS`.
   */
  const extraHosts = parseAllowedHosts(process.env.DEV_ALLOWED_HOSTS);

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, 'src'),
      },
      dedupe: ['react', 'react-dom'],
    },
    root: path.resolve(import.meta.dirname),
    build: {
      outDir: path.resolve(import.meta.dirname, 'dist'),
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/node_modules/recharts/')) return 'charts';
            return undefined;
          },
        },
      },
    },
    server: {
      port: 3000,
      strictPort: false,
      host: '0.0.0.0',
      allowedHosts: ['localhost', '127.0.0.1', ...extraHosts],
      fs: {
        strict: true,
      },
    },
    preview: {
      port: 4173,
      host: '0.0.0.0',
    },
  };
});
