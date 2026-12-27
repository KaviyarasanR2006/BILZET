/**
 * Repeatable HTTP latency & concurrency smoke benchmark against a running RetailPOS API.
 * Usage:
 *   BASE_URL=http://localhost:4000/api/v1 SESSION_COOKIE="rpos_session=..." npx tsx tests/load-benchmark.ts
 */
const BASE_URL = process.env.BASE_URL || 'http://localhost:4000/api/v1';
const COOKIE = process.env.SESSION_COOKIE || '';
const ITERATIONS = Number(process.env.ITERATIONS || 40);
const CONCURRENCY = Number(process.env.CONCURRENCY || 8);

async function measure(name: string, path: string) {
  const durations: number[] = [];
  let failures = 0;

  const worker = async (count: number) => {
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      try {
        const res = await fetch(`${BASE_URL}${path}`, {
          headers: COOKIE ? { Cookie: COOKIE } : {},
        });
        if (!res.ok) failures++;
        await res.arrayBuffer();
      } catch {
        failures++;
      }
      durations.push(performance.now() - start);
    }
  };

  const perWorker = Math.ceil(ITERATIONS / CONCURRENCY);
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(perWorker)));
  durations.sort((a, b) => a - b);

  const p50 = durations[Math.floor(durations.length * 0.5)] ?? 0;
  const p95 = durations[Math.floor(durations.length * 0.95)] ?? 0;
  const max = durations[durations.length - 1] ?? 0;
  console.log(`${name.padEnd(28)} n=${durations.length} fail=${failures} p50=${p50.toFixed(1)}ms p95=${p95.toFixed(1)}ms max=${max.toFixed(1)}ms`);
}

async function main() {
  await measure('health', '/health');
  if (COOKIE) {
    await measure('products-list', '/products?limit=24');
    await measure('pos-barcode-lookup', '/products/lookup?q=8901000000011');
    await measure('dashboard-summary', '/reports/dashboard');
  } else {
    console.log('Set SESSION_COOKIE to benchmark authenticated endpoints.');
  }
}

main();
