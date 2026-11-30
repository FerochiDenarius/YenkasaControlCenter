import http from 'k6/http';
import { Rate } from 'k6/metrics';
import { check } from 'k6';

const baseUrl = (__ENV.BASE_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const vus = Number(__ENV.VUS || 50);
const iterations = Number(__ENV.ITERATIONS || 1);
const prewarm = __ENV.PREWARM === '1';
const catalogCacheHit = new Rate('catalog_cache_hit');

export function setup() {
  const warm = http.get(`${baseUrl}/api/v1/plans`);
  check(warm, { 'catalog cache warm-up succeeds': (res) => res.status === 200 });
}

export const options = {
  scenarios: {
    one_shot_device_burst: {
      executor: 'per-vu-iterations',
      vus,
      iterations,
      maxDuration: '60s',
    },
  },
  thresholds: {
    'http_req_duration{phase:measured}': ['p(95)<500'],
    http_req_failed: ['rate<0.001'],
  },
};

export default function () {
  if (prewarm) http.get(`${baseUrl}/api/v1/plans`, { tags: { route: 'plans', phase: 'connection_warmup' } });
  const response = http.get(`${baseUrl}/api/v1/plans`, { tags: { route: 'plans', phase: 'measured' } });
  catalogCacheHit.add(response.headers['Cf-Cache-Status'] === 'HIT');
  check(response, {
    'plans returns HTTP 200': (res) => res.status === 200,
    'all seeded plans are returned': (res) => {
      try { return JSON.parse(res.body).plans.length === 4; }
      catch { return false; }
    },
  });
}
