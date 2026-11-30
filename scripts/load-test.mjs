import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

const baseUrl = (process.env.LICENSE_SERVER_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const levels = process.env.LOAD_LEVELS
  ? process.env.LOAD_LEVELS.split(',').map((value) => Number(value.trim())).filter(Number.isInteger)
  : [50, 100, 200, 500, 1000];
const timeoutMs = 30_000;

console.log(`Read-only concurrency probe: ${baseUrl}/api/v1/plans`);
console.log('This measures the public plans route and its D1 read path, not unfinished device verification or sync APIs.');

for (const concurrency of levels) {
  const started = performance.now();
  const results = await Promise.all(Array.from({ length: concurrency }, async () => {
    const requestStarted = performance.now();
    try {
      const response = await fetch(`${baseUrl}/api/v1/plans`, { signal: AbortSignal.timeout(timeoutMs) });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.plans.length, 4);
      return { ok: true, elapsedMs: performance.now() - requestStarted };
    } catch (error) {
      return {
        ok: false,
        elapsedMs: performance.now() - requestStarted,
        error: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
        cause: error instanceof Error ? formatCause(error.cause) : undefined,
      };
    }
  }));
  const elapsedMs = performance.now() - started;
  const latencies = results.map((result) => result.elapsedMs).sort((a, b) => a - b);
  const p95 = latencies[Math.max(0, Math.ceil(latencies.length * 0.95) - 1)];
  const failures = results.filter((result) => !result.ok);
  console.log(JSON.stringify({ concurrency, completed: results.length - failures.length, failed: failures.length, totalElapsedMs: Math.round(elapsedMs), p95ClientLatencyMs: Math.round(p95), requestsPerSecond: Math.round(concurrency / (elapsedMs / 1000)), failureKinds: [...new Set(failures.map((result) => `${result.error}: ${result.message}; cause=${result.cause ?? 'none'}`))] }));
}

function formatCause(cause) {
  if (!cause) return 'none';
  if (cause instanceof AggregateError) return cause.errors.map((entry) => formatCause(entry)).join('|');
  if (cause instanceof Error) {
    const code = 'code' in cause ? String(cause.code) : '';
    return `${cause.name}:${cause.message}${code ? `:${code}` : ''}`;
  }
  return String(cause);
}
