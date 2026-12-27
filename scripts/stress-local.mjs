#!/usr/bin/env node
/**
 * Stress test LOKAL untuk teratur-backend (zero-dependency, Node >= 20).
 *
 * Script ini menolak target non-lokal kecuali diberi flag --allow-remote.
 * Tujuannya:
 *   1. checks : verifikasi perilaku hardening di server yang sedang berjalan
 *               (robots.txt, bot guard, docs/seed gate, CORS preflight,
 *               ambang rate limit RL_AUTH / RL_SEED / RL_API, smoke endpoint).
 *   2. load   : benchmark closed-loop per endpoint (publik + endpoint
 *               terautentikasi dengan data seed lokal) dan skenario campuran.
 *
 * Prasyarat server lokal (lihat docs/timeline/CATATAN_STRESS_TEST_LOKAL.md):
 *   wrangler dev --local dengan SEED_DEMO=true, NODE_ENV=development,
 *   ENABLE_API_DOCS=false, CORS_ORIGINS=http://localhost:5173, lalu seed demo
 *   lewat POST /api/v1/dev/seed dengan header x-seed-secret.
 *
 * Catatan teknis:
 *   - Di lokal, script memutar header `cf-connecting-ip` sintetis per request
 *     agar benchmark load tidak tertahan RL_API 300 req/menit per IP dan
 *     mengukur kapasitas Worker + D1. Uji ambang rate limit tetap memakai IP
 *     tetap. Di produksi `cf-connecting-ip` diisi Cloudflare dan tidak bisa
 *     dipalsukan dari luar.
 *   - Angka lokal adalah indikasi regresi (workerd + SQLite lokal berbagi CPU
 *     dengan load generator), BUKAN SLA produksi.
 *   - Jendela rate limit lokal (Miniflare) mengikuti batas menit jam dinding
 *     dan kunci disimpan per IP; script memakai IP acak per run dan menunggu
 *     awal menit bila perlu supaya uji ambang tidak flaky.
 */
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { randomInt } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import process from 'node:process';

const UA = 'TeraturStressTest/1.0 (local)';
const DEFAULT_EMAIL = 'owner1@teratur.id';
const DEFAULT_PASSWORD = 'password123';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const RATE_LIMIT_WINDOW_MS = 60_000;

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  printHelp();
  process.exit(0);
}

const baseUrl = new URL(
  String(args['base-url'] ?? process.env.STRESS_BASE_URL ?? 'http://127.0.0.1:8787')
);
if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
  fail('--base-url harus berupa URL http(s)://...');
}
const isLocal = LOCAL_HOSTS.has(baseUrl.hostname);
if (!isLocal && args['allow-remote'] !== true) {
  fail(
    `Target ${baseUrl.origin} bukan lokal. Script menolak berjalan ke target remote tanpa --allow-remote ` +
      '(disarankan tetap lokal; produksi dilindungi WAF/rate limit Cloudflare).'
  );
}

const scenario = String(args.scenario ?? 'all');
if (!['all', 'checks', 'load'].includes(scenario)) {
  fail('--scenario harus all, checks, atau load.');
}

const durationSec = numericArg('duration', 8, 2, 300);
const concurrency = numericArg('concurrency', 25, 1, 500);
const publicConcurrency = numericArg('public-concurrency', 50, 1, 500);
const email = String(args.email ?? process.env.STRESS_EMAIL ?? DEFAULT_EMAIL);
const password = String(args.password ?? process.env.STRESS_PASSWORD ?? DEFAULT_PASSWORD);
const explicitCreds = Boolean(
  args.email || args.password || process.env.STRESS_EMAIL || process.env.STRESS_PASSWORD
);
if (!isLocal && !args.token && !explicitCreds) {
  fail(
    'Mode remote wajib memakai --token atau --email/--password eksplisit ' +
      '(kredensial demo lokal tidak boleh dipakai ke remote).'
  );
}

const corsOrigin = String(
  args.origin ?? process.env.STRESS_CORS_ORIGIN ?? 'http://localhost:5173'
);
const basePath = baseUrl.pathname.replace(/\/+$/, '');
const hostForRequest = baseUrl.hostname.replace(/^\[|\]$/g, '');
const portForRequest = baseUrl.port
  ? Number(baseUrl.port)
  : baseUrl.protocol === 'https:'
    ? 443
    : 80;
const transport = baseUrl.protocol === 'https:' ? https : http;
const maxSockets = Math.max(128, Math.max(concurrency, publicConcurrency) * 2);
const agent = new transport.Agent({
  keepAlive: true,
  maxSockets,
  maxFreeSockets: maxSockets,
});

// Penanda run untuk kunci rate limit & email uji (hindari tabrakan antar-run).
const runA = randomInt(1, 250);
const runStamp = `${Date.now().toString(36)}-${randomInt(1000, 9999)}`;
let loadIpCounter = 0;

// ---------------------------------------------------------------------------
// Helper umum
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

function numericArg(name, fallback, min, max) {
  const raw = args[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    fail(`--${name} harus berupa angka ${min}..${max}.`);
  }
  return value;
}

function fail(message) {
  console.error(`\n[ERROR] ${message}\n`);
  process.exit(2);
}

function printHelp() {
  console.log(`
Stress test lokal teratur-backend (zero-dependency)

Pemakaian:
  node scripts/stress-local.mjs [opsi]

Opsi:
  --base-url <url>             Default http://127.0.0.1:8787 (wajib lokal kecuali --allow-remote)
  --allow-remote               Izinkan target non-lokal (tidak disarankan; WAF/rate limit Cloudflare aktif)
  --scenario <all|checks|load> Default all
  --duration <detik>           Durasi tiap skenario load (default 8, rentang 2..300)
  --concurrency <n>            Concurrency endpoint terautentikasi (default 25)
  --public-concurrency <n>     Concurrency /health & /api/v1/meta (default 50)
  --email <email>              Email login (default env STRESS_EMAIL / owner1@teratur.id)
  --password <password>        Password login (default env STRESS_PASSWORD / password123 demo seed)
  --token <jwt>                Pakai access token yang sudah ada (lewati login)
  --outlet-id <id>             Header X-Outlet-Id (opsional; dipakai juga saat memakai --token)
  --origin <origin>            Origin untuk cek preflight CORS (default http://localhost:5173)
  --out <file>                 Simpan laporan JSON ke file
  --help                       Tampilkan bantuan ini

Prasyarat lokal: wrangler dev --local dengan SEED_DEMO=true, NODE_ENV=development,
ENABLE_API_DOCS=false, CORS_ORIGINS=http://localhost:5173, lalu jalankan seed demo
lewat POST /api/v1/dev/seed. Langkah lengkap ada di docs/timeline/CATATAN_STRESS_TEST_LOKAL.md.
`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fmt = (value, digits = 0) =>
  Number(value).toLocaleString('id-ID', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const round = (value, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const spoofHeaders = (ip) => (isLocal ? { 'cf-connecting-ip': ip } : {});

const nextSyntheticIp = () => {
  loadIpCounter += 1;
  return `10.${(loadIpCounter >> 16) & 255}.${(loadIpCounter >> 8) & 255}.${loadIpCounter & 255}`;
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** Tanggal hari ini & 30 hari lalu menurut WITA (UTC+8), format YYYY-MM-DD. */
function witaDate(daysAgo = 0) {
  const shifted = new Date(Date.now() + 8 * 3600 * 1000 - daysAgo * 86_400 * 1000);
  return shifted.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// HTTP client (keep-alive, zero-dependency)
// ---------------------------------------------------------------------------

function send(reqPath, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    collectBody = true,
    timeoutMs = 20_000,
  } = options;

  return new Promise((resolve) => {
    const started = performance.now();
    const finalHeaders = { ...headers };
    if (body !== undefined && finalHeaders['content-length'] === undefined) {
      finalHeaders['content-length'] = String(Buffer.byteLength(body));
    }

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = transport.request(
      {
        protocol: baseUrl.protocol,
        hostname: hostForRequest,
        port: portForRequest,
        method,
        path: basePath + reqPath,
        headers: finalHeaders,
        agent,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => {
          if (collectBody && chunks.length < 256) chunks.push(chunk);
        });
        res.on('end', () => {
          finish({
            ok: true,
            status: res.statusCode,
            headers: res.headers,
            body: collectBody ? Buffer.concat(chunks).toString('utf8') : '',
            ms: performance.now() - started,
          });
        });
        res.on('error', (err) => {
          finish({ ok: false, error: err.message, ms: performance.now() - started });
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`timeout ${timeoutMs}ms`));
    });
    req.on('error', (err) => {
      finish({ ok: false, error: err.message, ms: performance.now() - started });
    });
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Laporan & state
// ---------------------------------------------------------------------------

const report = {
  tool: 'scripts/stress-local.mjs',
  startedAt: new Date().toISOString(),
  finishedAt: null,
  baseUrl: baseUrl.origin + basePath,
  mode: isLocal ? 'local' : 'remote',
  runtime: {
    node: process.version,
    os: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()?.[0]?.model ?? 'unknown',
    cores: os.cpus()?.length ?? 0,
  },
  params: { scenario, durationSec, concurrency, publicConcurrency },
  checks: [],
  load: [],
  notes: [
    'Angka lokal = indikasi regresi (workerd + SQLite lokal berbagi CPU dengan load generator), bukan SLA produksi.',
    isLocal
      ? 'Load test lokal memutar cf-connecting-ip sintetis per request agar tidak tertahan RL_API 300 req/menit per IP.'
      : 'Mode remote tidak memutar IP; rate limit/WAF Cloudflare akan membatasi request.',
  ],
};

/** Format tanggal lokal untuk laporan. */
function localTime(date = new Date()) {
  return date.toLocaleString('id-ID', { hour12: false });
}

// ---------------------------------------------------------------------------
// Checks (perilaku hardening)
// ---------------------------------------------------------------------------

const checkResults = [];

async function check(name, fn) {
  try {
    const outcome = await fn();
    if (outcome && typeof outcome === 'object' && outcome.skip) {
      const entry = { name, status: 'skip', detail: String(outcome.skip) };
      checkResults.push(entry);
      report.checks.push(entry);
      console.log(`[SKIP] ${name} - ${entry.detail}`);
      return;
    }
    const detail = outcome ? String(outcome) : 'OK';
    const entry = { name, status: 'pass', detail };
    checkResults.push(entry);
    report.checks.push(entry);
    console.log(`[PASS] ${name} - ${detail}`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const entry = { name, status: 'fail', detail };
    checkResults.push(entry);
    report.checks.push(entry);
    console.log(`[FAIL] ${name} - ${detail}`);
  }
}

const authEndpoints = [
  { name: 'GET /api/v1/dashboard', path: '/api/v1/dashboard' },
  { name: 'GET /api/v1/products?limit=20', path: '/api/v1/products?limit=20&page=1' },
  { name: 'GET /api/v1/sales?limit=20', path: '/api/v1/sales?limit=20&page=1' },
  { name: 'GET /api/v1/inventory', path: '/api/v1/inventory' },
  {
    name: 'GET /api/v1/reports/stock',
    path: `/api/v1/reports/stock?limit=20&page=1&from=${witaDate(30)}&to=${witaDate(0)}`,
  },
  {
    name: 'GET /api/v1/reports/sales',
    path: `/api/v1/reports/sales?limit=20&page=1&from=${witaDate(30)}&to=${witaDate(0)}`,
  },
];

let session = null;
let loginError = null;

async function doLogin() {
  if (args.token) {
    return {
      token: String(args.token),
      outletId: args['outlet-id'] ? String(args['outlet-id']) : null,
      via: 'token',
    };
  }
  const body = JSON.stringify({ email, password, rememberMe: false });
  const res = await send('/api/v1/auth/login', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': UA,
      ...spoofHeaders(`198.50.${runA}.1`),
    },
    body,
  });
  if (!res.ok) throw new Error(`login gagal jaringan: ${res.error}`);
  if (res.status !== 200) {
    throw new Error(`login status ${res.status}: ${res.body.slice(0, 200)}`);
  }
  const json = JSON.parse(res.body);
  const data = json.data ?? {};
  if (!data.accessToken) throw new Error('respons login tidak berisi accessToken');
  return { token: data.accessToken, outletId: data.outlet?.id ?? null, via: 'login' };
}

function authHeaders(outletOverride, ip) {
  return {
    'user-agent': UA,
    authorization: `Bearer ${session.token}`,
    ...(outletOverride ? { 'x-outlet-id': outletOverride } : {}),
    ...spoofHeaders(ip),
  };
}

const postLoginAttempt = (ip, attemptEmail) => {
  const body = JSON.stringify({
    email: attemptEmail,
    password: 'bukan-password',
    rememberMe: false,
  });
  return send('/api/v1/auth/login', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': UA,
      ...spoofHeaders(ip),
    },
    body,
  });
};

async function runChecks() {
  console.log('\n=== CHECKS: verifikasi hardening ===');

  await check('GET /health -> 200 status ok', async () => {
    const res = await send('/health', { headers: { 'user-agent': UA } });
    assert(res.ok, res.error);
    assert(res.status === 200, `status ${res.status}`);
    const json = JSON.parse(res.body);
    assert(json.status === 'ok', 'body.status bukan ok');
    return `${res.status} (${res.ms.toFixed(1)} ms)`;
  });

  await check('GET /healthz -> 200', async () => {
    const res = await send('/healthz', { headers: { 'user-agent': UA } });
    assert(res.ok, res.error);
    assert(res.status === 200, `status ${res.status}`);
    return `${res.status}`;
  });

  await check('GET /robots.txt -> 200 Disallow: /', async () => {
    const res = await send('/robots.txt', { headers: { 'user-agent': UA } });
    assert(res.ok, res.error);
    assert(res.status === 200, `status ${res.status}`);
    assert(/disallow:\s*\//i.test(res.body), `body: ${res.body.slice(0, 80)}`);
    return `User-agent: * | Disallow: /`;
  });

  await check('User-Agent crawler AI -> 403 FORBIDDEN_BOT + Cache-Control no-store', async () => {
    for (const ua of [
      'GPTBot/1.2 (+https://openai.com/gptbot)',
      'ClaudeBot/1.0',
      'CCBot/2.0',
      'Bytespider',
    ]) {
      const res = await send('/api/v1/meta', { headers: { 'user-agent': ua } });
      assert(res.ok, `${ua}: ${res.error}`);
      assert(res.status === 403, `${ua}: status ${res.status}`);
      const json = JSON.parse(res.body);
      assert(json?.error?.code === 'FORBIDDEN_BOT', `${ua}: code ${json?.error?.code}`);
      assert(
        String(res.headers['cache-control'] ?? '').includes('no-store'),
        `${ua}: cache-control ${res.headers['cache-control']}`
      );
    }
    return '4 UA bot diblokir';
  });

  await check('User-Agent normal GET /api/v1/meta -> 200', async () => {
    const res = await send('/api/v1/meta', {
      headers: { 'user-agent': UA, ...spoofHeaders(`198.50.${runA}.3`) },
    });
    assert(res.ok, res.error);
    assert(res.status === 200, `status ${res.status}`);
    const json = JSON.parse(res.body);
    assert(json?.data?.apiVersion === 'v1', `apiVersion ${json?.data?.apiVersion}`);
    return `${res.status} (${res.ms.toFixed(1)} ms)`;
  });

  await check('GET /docs -> 404 (ENABLE_API_DOCS=false)', async () => {
    const res = await send('/docs', { headers: { 'user-agent': UA } });
    assert(res.ok, res.error);
    assert(res.status === 404, `status ${res.status} (matikan ENABLE_API_DOCS di server lokal)`);
    return `${res.status}`;
  });

  await check('POST /api/v1/dev/seed tanpa secret -> 401', async () => {
    const res = await send('/api/v1/dev/seed', {
      method: 'POST',
      headers: { 'user-agent': UA },
    });
    assert(res.ok, res.error);
    assert(res.status === 401, `status ${res.status}`);
    const json = JSON.parse(res.body);
    assert(json?.error?.code === 'UNAUTHORIZED', `code ${json?.error?.code}`);
    return `${res.status} (${json.error.message})`;
  });

  await check(`OPTIONS preflight CORS (${corsOrigin}) -> 204`, async () => {
    const res = await send('/api/v1/products', {
      method: 'OPTIONS',
      headers: {
        origin: corsOrigin,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization,content-type,x-outlet-id',
        'user-agent': UA,
      },
    });
    assert(res.ok, res.error);
    assert(res.status === 204, `status ${res.status}`);
    assert(
      res.headers['access-control-allow-origin'] === corsOrigin,
      `access-control-allow-origin: ${res.headers['access-control-allow-origin']}`
    );
    return `${res.status} + ACAO ${corsOrigin}`;
  });

  await check('Login akun demo -> 200 + accessToken', async () => {
    if (loginError) throw new Error(loginError);
    if (!session?.token) throw new Error('tidak ada accessToken');
    return session.via === 'token'
      ? 'memakai --token'
      : `outlet ${session.outletId ?? '-'}`;
  });

  await check('Smoke 6 endpoint terautentikasi -> 200', async () => {
    if (!session?.token) throw new Error(loginError ?? 'tidak ada token');
    const ip = `198.50.${runA}.4`;
    for (const ep of authEndpoints) {
      const res = await send(ep.path, { headers: authHeaders(session.outletId, ip) });
      assert(res.ok, `${ep.name}: ${res.error}`);
      assert(
        res.status === 200,
        `${ep.name}: status ${res.status} ${res.body.slice(0, 140)}`
      );
    }
    return `${authEndpoints.length} endpoint OK`;
  });

  if (!isLocal) {
    await check('Uji ambang rate limit (RL_AUTH/RL_SEED/RL_API)', async () => ({
      skip: 'hanya untuk lokal (butuh header cf-connecting-ip sintetis)',
    }));
    return;
  }

  // Jendela rate limit lokal mengikuti batas menit jam dinding; mulai di awal
  // menit supaya rangkaian uji ambang tidak terpotong reset jendela.
  const remainMs = RATE_LIMIT_WINDOW_MS - (Date.now() % RATE_LIMIT_WINDOW_MS);
  if (remainMs < 12_000) {
    console.log(
      `       menunggu ${(remainMs / 1000).toFixed(1)} dtk agar jendela rate limit lokal mulai di awal menit...`
    );
    await sleep(remainMs + 100);
  }

  await check('RL_AUTH per IP: 20 percobaan diproses, ke-21 -> 429 + Retry-After 60', async () => {
    const ip = `198.51.${runA}.10`;
    const statuses = [];
    let last;
    for (let i = 1; i <= 21; i++) {
      last = await postLoginAttempt(ip, `rl-ip-${runStamp}-${i}@example.invalid`);
      assert(last.ok, `request ke-${i} gagal jaringan: ${last.error}`);
      statuses.push(last.status);
    }
    const first20 = statuses.slice(0, 20);
    assert(
      first20.every((s) => s === 401),
      `20 pertama harus 401, dapat: ${first20.join(',')}`
    );
    assert(last.status === 429, `request ke-21 harus 429, dapat ${last.status}`);
    const body = JSON.parse(last.body);
    assert(body?.error?.code === 'RATE_LIMITED', `error.code = ${body?.error?.code}`);
    assert(
      last.headers['retry-after'] === '60',
      `Retry-After = ${last.headers['retry-after']}`
    );
    return '20x401 lalu 429 (RATE_LIMITED, Retry-After: 60)';
  });

  await check('RL_AUTH per identitas: email sama dari 21 IP berbeda -> percobaan ke-21 429', async () => {
    const targetEmail = `rl-id-${runStamp}@example.invalid`;
    const statuses = [];
    let last;
    for (let i = 1; i <= 21; i++) {
      last = await postLoginAttempt(`198.52.${runA}.${i}`, targetEmail);
      assert(last.ok, `request ke-${i} gagal jaringan: ${last.error}`);
      statuses.push(last.status);
    }
    const first20 = statuses.slice(0, 20);
    assert(
      first20.every((s) => s === 401),
      `20 pertama harus 401, dapat: ${first20.join(',')}`
    );
    assert(last.status === 429, `request ke-21 harus 429, dapat ${last.status}`);
    const body = JSON.parse(last.body);
    assert(body?.error?.code === 'RATE_LIMITED', `error.code = ${body?.error?.code}`);
    assert(
      last.headers['retry-after'] === '60',
      `Retry-After = ${last.headers['retry-after']}`
    );
    return '20x401 lalu 429 (bucket auth:id:email)';
  });

  await check('RL_SEED per IP: 5 percobaan diproses, ke-6 -> 429', async () => {
    const ip = `198.51.${runA}.11`;
    const statuses = [];
    let last;
    for (let i = 1; i <= 6; i++) {
      last = await send('/api/v1/dev/seed', {
        method: 'POST',
        headers: { 'user-agent': UA, ...spoofHeaders(ip) },
      });
      assert(last.ok, `request ke-${i} gagal jaringan: ${last.error}`);
      statuses.push(last.status);
    }
    const first5 = statuses.slice(0, 5);
    assert(
      first5.every((s) => s === 401),
      `5 pertama harus 401 (secret tidak dikirim), dapat: ${first5.join(',')}`
    );
    assert(last.status === 429, `request ke-6 harus 429, dapat ${last.status}`);
    const body = JSON.parse(last.body);
    assert(body?.error?.code === 'RATE_LIMITED', `error.code = ${body?.error?.code}`);
    assert(
      last.headers['retry-after'] === '60',
      `Retry-After = ${last.headers['retry-after']}`
    );
    return '5x401 lalu 429 (RATE_LIMITED)';
  });

  await check('RL_API per IP: 300 request diproses, ke-301 -> 429', async () => {
    const ip = `198.51.${runA}.12`;
    let last;
    for (let i = 1; i <= 301; i++) {
      last = await send('/api/v1/meta', {
        headers: { 'user-agent': UA, ...spoofHeaders(ip) },
        collectBody: i >= 300,
      });
      assert(last.ok, `request ke-${i} gagal jaringan: ${last.error}`);
      if (i <= 300) {
        assert(last.status === 200, `request ke-${i} harus 200, dapat ${last.status}`);
      }
    }
    assert(last.status === 429, `request ke-301 harus 429, dapat ${last.status}`);
    const body = JSON.parse(last.body);
    assert(body?.error?.code === 'RATE_LIMITED', `error.code = ${body?.error?.code}`);
    assert(
      last.headers['retry-after'] === '60',
      `Retry-After = ${last.headers['retry-after']}`
    );
    return '300x200 lalu 429 (RATE_LIMITED, Retry-After: 60)';
  });
}

// ---------------------------------------------------------------------------
// Load test (closed-loop)
// ---------------------------------------------------------------------------

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return sorted[index];
}

function summarizeLoad(meta, latencies, statuses, errors, elapsedMs) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const errorCount = Object.values(errors).reduce((sum, n) => sum + n, 0);
  const requests = sorted.length + errorCount;
  const avg = sorted.length
    ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length
    : 0;
  return {
    ...meta,
    elapsedMs: round(elapsedMs, 1),
    requests,
    rps: round(requests / (elapsedMs / 1000), 1),
    statuses,
    errors,
    latencyMs: sorted.length
      ? {
          avg: round(avg, 2),
          p50: round(percentile(sorted, 50), 2),
          p95: round(percentile(sorted, 95), 2),
          p99: round(percentile(sorted, 99), 2),
          min: round(sorted[0], 2),
          max: round(sorted[sorted.length - 1], 2),
        }
      : null,
  };
}

async function runLoadScenario(sc) {
  const durationMs = durationSec * 1000;

  // Warm-up (tidak dihitung).
  for (let i = 0; i < 4; i++) {
    const res = await send(sc.pathFor(i), { headers: sc.headersFor(i) });
    if (!res.ok || res.status !== 200) {
      console.log(
        `  [warn] warm-up ${sc.label}: ${res.ok ? `status ${res.status} ${res.body.slice(0, 140)}` : res.error}`
      );
      break;
    }
  }

  const latencies = [];
  const statuses = {};
  const errors = {};
  let seq = 0;
  const deadline = performance.now() + durationMs;
  const startedAt = performance.now();

  async function worker() {
    for (;;) {
      if (performance.now() >= deadline) return;
      const index = seq++;
      const res = await send(sc.pathFor(index), {
        headers: sc.headersFor(index),
        collectBody: false,
      });
      if (!res.ok) {
        errors[res.error] = (errors[res.error] ?? 0) + 1;
        continue;
      }
      statuses[res.status] = (statuses[res.status] ?? 0) + 1;
      latencies.push(res.ms);
    }
  }

  await Promise.all(Array.from({ length: sc.concurrency }, () => worker()));
  const elapsedMs = performance.now() - startedAt;

  const summary = summarizeLoad(
    { key: sc.key, label: sc.label, concurrency: sc.concurrency },
    latencies,
    statuses,
    errors,
    elapsedMs
  );
  report.load.push(summary);

  const lat = summary.latencyMs;
  const statusText =
    Object.entries(summary.statuses)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([code, count]) => `${code}=${fmt(count)}`)
      .join(', ') || '-';
  const networkErrors = Object.values(summary.errors).reduce((sum, n) => sum + n, 0);

  console.log(
    `\n[LOAD] ${summary.label} (c=${summary.concurrency}, ${(summary.elapsedMs / 1000).toFixed(1)} dtk)`
  );
  console.log(
    `  throughput : ${fmt(summary.requests)} request | ${fmt(summary.rps, 1)} req/s | error jaringan: ${fmt(networkErrors)}`
  );
  console.log(`  status     : ${statusText}`);
  console.log(
    lat
      ? `  latency ms : avg ${fmt(lat.avg, 2)} | p50 ${fmt(lat.p50, 2)} | p95 ${fmt(lat.p95, 2)} | p99 ${fmt(lat.p99, 2)} | max ${fmt(lat.max, 2)}`
      : '  latency ms : -'
  );
  if (networkErrors > 0) {
    console.log(`  errors     : ${JSON.stringify(summary.errors)}`);
  }
  return summary;
}

async function runLoadScenarios() {
  console.log('\n=== LOAD: benchmark closed-loop ===');
  console.log(
    `Target ${report.baseUrl} | durasi ${durationSec} dtk/skenario | auth c=${concurrency} | publik c=${publicConcurrency}`
  );
  if (!isLocal) {
    console.log(
      'Mode remote: IP tidak diputar; 429 dari rate limit Cloudflare adalah hasil yang diharapkan, bukan kegagalan.'
    );
  }

  const scenarios = [
    {
      key: 'health',
      label: 'GET /health (tanpa DB, exempt rate limit)',
      concurrency: publicConcurrency,
      pathFor: () => '/health',
      headersFor: () => ({ 'user-agent': UA }),
    },
    {
      key: 'meta',
      label: 'GET /api/v1/meta (publik, lewat middleware + rate limit)',
      concurrency: publicConcurrency,
      pathFor: () => '/api/v1/meta',
      headersFor: () => ({ 'user-agent': UA, ...spoofHeaders(nextSyntheticIp()) }),
    },
    ...authEndpoints.map((ep) => ({
      key: ep.name,
      label: `${ep.name} (terautentikasi + D1 lokal)`,
      concurrency,
      pathFor: () => ep.path,
      headersFor: () => authHeaders(session.outletId, nextSyntheticIp()),
    })),
    {
      key: 'mixed',
      label: 'MIXED 6 endpoint terautentikasi (round-robin)',
      concurrency,
      pathFor: (index) => authEndpoints[index % authEndpoints.length].path,
      headersFor: () => authHeaders(session.outletId, nextSyntheticIp()),
    },
  ];

  for (const sc of scenarios) {
    await runLoadScenario(sc);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('Stress test lokal teratur-backend');
  console.log(`Waktu     : ${localTime()}`);
  console.log(`Target    : ${report.baseUrl} (${report.mode})`);
  console.log(`Runtime   : Node ${process.version} | ${report.runtime.os} | ${report.runtime.cores} core`);

  if (!isLocal) {
    console.log(
      '\n[PERINGATAN] Mode remote aktif. Pastikan Anda berhak menguji target ini; ' +
        'gunakan token read-only dan concurrency rendah.'
    );
  }

  try {
    session = await doLogin();
  } catch (err) {
    loginError = err instanceof Error ? err.message : String(err);
  }

  if (scenario === 'all' || scenario === 'checks') {
    await runChecks();
  }

  if (scenario === 'all' || scenario === 'load') {
    if (!session?.token) {
      console.error(
        `\n[ERROR] Skenario load dilewati: ${loginError ?? 'login tidak tersedia'}. ` +
          'Pastikan server lokal sudah di-seed atau berikan --token/--outlet-id.'
      );
      process.exitCode = 1;
    } else {
      if (!session.outletId) {
        console.log(
          '\n[warn] outletId tidak diketahui; endpoint yang membutuhkan outlet bisa mengembalikan 400. ' +
            'Berikan --outlet-id bila perlu.'
        );
      }
      await runLoadScenarios();
    }
  }

  const failed = checkResults.filter((c) => c.status === 'fail').length;
  const passed = checkResults.filter((c) => c.status === 'pass').length;
  const skipped = checkResults.filter((c) => c.status === 'skip').length;

  console.log('\n=== RINGKASAN ===');
  if (checkResults.length > 0) {
    console.log(`Checks : ${passed} lulus, ${failed} gagal, ${skipped} dilewati`);
  }
  if (report.load.length > 0) {
    console.log(`Load   : ${report.load.length} skenario selesai`);
  }
  if (failed > 0) {
    console.log('\nCheck gagal:');
    for (const c of checkResults.filter((c) => c.status === 'fail')) {
      console.log(`  - ${c.name}: ${c.detail}`);
    }
    process.exitCode = 1;
  }

  report.finishedAt = new Date().toISOString();
  if (args.out) {
    const outPath = String(args.out);
    await writeFile(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`\nLaporan JSON disimpan: ${outPath}`);
  }

  agent.destroy();
}

await main();
