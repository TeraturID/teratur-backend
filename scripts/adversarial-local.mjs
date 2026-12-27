#!/usr/bin/env node
/**
 * Simulasi ADVERSARIAL / stress test keamanan LOKAL untuk teratur-backend.
 *
 * Fokus: mensimulasikan penyerang yang mencoba "jebol" lewat berbagai celah,
 * dengan porsi terbesar pada simulasi DDoS L7. HANYA untuk server lokal
 * (wrangler dev --local + D1 terisolasi). Script menolak target non-lokal
 * kecuali --allow-remote, dan mode remote tidak memutar IP sintetis.
 *
 * Mode:
 *   checks : recon, bypass rate limit (XFF, variasi email, Content-Type, refresh
 *            token), brute force + lockout, JWT palsu, SQLi, mass assignment,
 *            cross-tenant/IDOR, scanner path, hardening body/JSON (JSON rusak,
 *            body > 1 MB via Content-Length & chunked), dan X-Request-Id.
 *   ddos   : flood IP tunggal (auth & API), flood terdistribusi banyak IP
 *            (botnet + credential stuffing), slowloris/koneksi idle, flood
 *            body JSON 2 MB (harus 413), dan burst 100–300 request serentak
 *            (default 200 pada concurrency 50). Selama
 *            flood, /health diprobe terus-menerus untuk memastikan server tetap hidup.
 *
 * Prasyarat: server lokal hasil seed demo (lihat docs/timeline/CATATAN_STRESS_TEST_LOKAL.md)
 * dengan akun owner1@teratur.id (org Kopi Teratur) dan owner2@teratur.id
 * (org Seduh Selaras) berpassword demo password123, serta hardening bodyLimit 1 MB.
 */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import process from 'node:process';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) TeraturAdversarial/1.0';
const DEFAULT_EMAIL = 'owner1@teratur.id';
const DEFAULT_EMAIL2 = 'owner2@teratur.id';
const DEFAULT_EMAIL3 = 'kasir.braga@teratur.id'; // korban uji lockout (akun terpisah dari owner1/owner2)
const DEFAULT_PASSWORD = 'password123';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const MAX_BODY_BYTES = 1024 * 1024; // harus sama dengan MAX_JSON_BODY_BYTES di src/middleware/bodyLimit.ts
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
    `Target ${baseUrl.origin} bukan lokal. Script adversarial menolak target remote tanpa --allow-remote.`
  );
}

const scenario = String(args.scenario ?? 'all');
if (!['all', 'checks', 'ddos'].includes(scenario)) {
  fail('--scenario harus all, checks, atau ddos.');
}

const floodDuration = numericArg('flood-duration', 8, 2, 60);
const concurrency = numericArg('concurrency', 50, 1, 300);
const email = String(args.email ?? process.env.STRESS_EMAIL ?? DEFAULT_EMAIL);
const email2 = String(args.email2 ?? DEFAULT_EMAIL2);
const email3 = String(args.email3 ?? DEFAULT_EMAIL3);
const password = String(args.password ?? process.env.STRESS_PASSWORD ?? DEFAULT_PASSWORD);
const explicitCreds = Boolean(
  args.email || args.password || process.env.STRESS_EMAIL || process.env.STRESS_PASSWORD
);
if (!isLocal && !explicitCreds) {
  fail('Mode remote wajib memakai --email/--password eksplisit.');
}
const allowedOrigin = String(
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
const maxSockets = Math.max(256, concurrency * 6);
const agent = new transport.Agent({
  keepAlive: true,
  maxSockets,
  maxFreeSockets: maxSockets,
});

const runA = randomInt(1, 250);
const runStamp = `${Date.now().toString(36)}-${randomInt(1000, 9999)}`;
let syntheticIpCounter = 0;
let checkIpCounter = 0;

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
Simulasi adversarial / DDoS lokal teratur-backend (zero-dependency)

Pemakaian:
  node scripts/adversarial-local.mjs [opsi]

Opsi:
  --base-url <url>        Default http://127.0.0.1:8787 (wajib lokal kecuali --allow-remote)
  --allow-remote          Izinkan target non-lokal (tidak disarankan)
  --scenario <all|checks|ddos>  Default all
  --flood-duration <dtk>  Durasi skenario flood (default 8, rentang 2..60)
  --concurrency <n>       Concurrency flood/burst (default 50, rentang 1..300)
  --email <email>         Akun owner1 (default owner1@teratur.id)
  --email2 <email>        Akun owner org pembanding untuk uji cross-tenant (default owner2@teratur.id)
  --email3 <email>        Akun terpisah untuk uji lockout brute force (default kasir.braga@teratur.id)
  --password <password>   Password akun demo (default password123)
  --origin <origin>       Origin CORS yang diizinkan di server lokal (default http://localhost:5173)
  --out <file>            Simpan laporan JSON ke file
  --help                  Tampilkan bantuan ini

Prasyarat: wrangler dev --local + seed demo (owner1@teratur.id & owner2@teratur.id).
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
  syntheticIpCounter += 1;
  return `10.${(syntheticIpCounter >> 16) & 255}.${(syntheticIpCounter >> 8) & 255}.${syntheticIpCounter & 255}`;
};

const nextCheckIp = () => {
  checkIpCounter += 1;
  return `198.18.${runA}.${(checkIpCounter % 250) + 1}`;
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const LEAK_PATTERNS = [
  /stack/i,
  /SQLITE_/i,
  /D1_ERROR/i,
  /drizzle/i,
  /SyntaxError/i,
  /node_modules/i,
  /file:\/\/\//i,
  /root:x:/i,
  /\bSELECT\s+.+\s+FROM\b/i,
  /\bINSERT\s+INTO\b/i,
];

function hasLeak(text) {
  return LEAK_PATTERNS.some((re) => re.test(text));
}

function assertNoLeak(text) {
  assert(!hasLeak(text), `respons membocorkan detail internal: ${text.slice(0, 160)}`);
}

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

function signHs256(payload, secret) {
  const header = b64url({ alg: 'HS256', typ: 'JWT' });
  const body = b64url(payload);
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return sorted[index];
}

function latencyStats(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const avg = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  return {
    avg: round(avg, 2),
    p50: round(percentile(sorted, 50), 2),
    p95: round(percentile(sorted, 95), 2),
    p99: round(percentile(sorted, 99), 2),
    max: round(sorted[sorted.length - 1], 2),
  };
}

// ---------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------

function send(reqPath, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    collectBody = true,
    timeoutMs = 20_000,
    chunked = false,
  } = options;

  return new Promise((resolve) => {
    const started = performance.now();
    const finalHeaders = { ...headers };
    if (body !== undefined && !chunked && finalHeaders['content-length'] === undefined) {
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

const postJson = (path, payload, headers = {}, ip = nextCheckIp()) =>
  send(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': UA,
      ...spoofHeaders(ip),
      ...headers,
    },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });

// ---------------------------------------------------------------------------
// State & laporan
// ---------------------------------------------------------------------------

const report = {
  tool: 'scripts/adversarial-local.mjs',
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
  params: { scenario, floodDuration, concurrency, maxBodyBytes: MAX_BODY_BYTES },
  checks: [],
  ddos: [],
  notes: [
    'Simulasi hanya untuk server lokal terisolasi; bukan serangan ke produksi.',
    'Header cf-connecting-ip sintetis hanya bisa diputar di lokal (di produksi diisi Cloudflare).',
  ],
};

const checkResults = [];

async function check(name, fn) {
  try {
    const outcome = await fn();
    if (outcome && typeof outcome === 'object' && typeof outcome.note === 'string') {
      const entry = { name, status: 'note', detail: outcome.note };
      checkResults.push(entry);
      report.checks.push(entry);
      console.log(`[NOTE] ${name} - ${entry.detail}`);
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

// ---------------------------------------------------------------------------
// Sesi login
// ---------------------------------------------------------------------------

async function loginAs(loginEmail, ipSlot) {
  const res = await postJson(
    '/api/v1/auth/login',
    { email: loginEmail, password, rememberMe: false },
    {},
    `198.50.${runA}.${ipSlot}`
  );
  if (!res.ok) throw new Error(`login ${loginEmail} gagal jaringan: ${res.error}`);
  if (res.status !== 200) {
    throw new Error(`login ${loginEmail} status ${res.status}: ${res.body.slice(0, 160)}`);
  }
  const data = JSON.parse(res.body).data ?? {};
  if (!data.accessToken) throw new Error(`login ${loginEmail} tanpa accessToken`);
  return {
    email: loginEmail,
    token: data.accessToken,
    outletId: data.outlet?.id ?? null,
    outletName: data.outlet?.name ?? null,
    orgId: data.organization?.id ?? null,
    orgName: data.organization?.name ?? null,
    userId: data.user?.id ?? null,
  };
}

function authHeaders(session, ip, outletOverride) {
  return {
    'user-agent': UA,
    authorization: `Bearer ${session.token}`,
    ...(outletOverride ?? session.outletId
      ? { 'x-outlet-id': outletOverride ?? session.outletId }
      : {}),
    ...spoofHeaders(ip),
  };
}

let victim = null; // owner1 (org Kopi Teratur)
let attacker = null; // owner2 (org Seduh Selaras) — untuk uji cross-tenant
let attackerSaleId = null;
let attackerProductId = null;
let attackerIngredientId = null;
let loginSetupError = null;

async function prepareSessions() {
  try {
    victim = await loginAs(email, 1);
    attacker = await loginAs(email2, 2);
    if (attacker.orgId && victim.orgId && attacker.orgId !== victim.orgId) {
      const [salesRes, productsRes, ingredientsRes] = await Promise.all([
        send('/api/v1/sales?limit=1', {
          headers: authHeaders(attacker, `198.50.${runA}.9`),
        }),
        send('/api/v1/products?limit=1', {
          headers: authHeaders(attacker, `198.50.${runA}.10`),
        }),
        send('/api/v1/ingredients?limit=1', {
          headers: authHeaders(attacker, `198.50.${runA}.11`),
        }),
      ]);
      if (salesRes.status === 200) {
        attackerSaleId = JSON.parse(salesRes.body).data?.[0]?.id ?? null;
      }
      if (productsRes.status === 200) {
        attackerProductId = JSON.parse(productsRes.body).data?.[0]?.id ?? null;
      }
      if (ingredientsRes.status === 200) {
        attackerIngredientId = JSON.parse(ingredientsRes.body).data?.[0]?.id ?? null;
      }
    }
  } catch (err) {
    loginSetupError = err instanceof Error ? err.message : String(err);
  }
}

// ---------------------------------------------------------------------------
// CHECKS
// ---------------------------------------------------------------------------

async function expectStatus(res, expected, label) {
  assert(res.ok, `${label}: gagal jaringan (${res.error})`);
  assert(res.status === expected, `${label}: status ${res.status} (diharapkan ${expected})`);
}

async function runChecks() {
  console.log('\n=== CHECKS: recon, bypass & hardening (sudut pandang penyerang) ===');

  await check('Security headers pada respons API', async () => {
    const res = await send('/api/v1/meta', {
      headers: { 'user-agent': UA, ...spoofHeaders(nextCheckIp()) },
    });
    await expectStatus(res, 200, 'meta');
    const expected = {
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'SAMEORIGIN',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
      'cache-control': 'no-store',
    };
    for (const [key, value] of Object.entries(expected)) {
      assert(
        String(res.headers[key] ?? '').toLowerCase() === value.toLowerCase(),
        `${key}=${res.headers[key]}`
      );
    }
    assert(!res.headers['x-powered-by'], 'x-powered-by ada');
    assert(/^[0-9a-f-]{36}$/.test(String(res.headers['x-request-id'] ?? '')), 'x-request-id bukan UUID');
    return 'nosniff, SAMEORIGIN, no-referrer, no-store, noindex, x-request-id';
  });

  await check('X-Request-Id unik per request', async () => {
    const [a, b] = await Promise.all([
      send('/health', { headers: { 'user-agent': UA } }),
      send('/health', { headers: { 'user-agent': UA } }),
    ]);
    assert(a.headers['x-request-id'] !== b.headers['x-request-id'], 'request id sama');
    return '2 request -> 2 ID berbeda';
  });

  await check('X-Request-Id: nilai sah dipakai ulang, nilai tidak aman diganti UUID', async () => {
    const valid = `req-adv-${runStamp}`;
    const ok = await send('/health', {
      headers: { 'user-agent': UA, 'x-request-id': valid },
    });
    assert(ok.headers['x-request-id'] === valid, `ID sah berubah: ${ok.headers['x-request-id']}`);
    const badValue = `bad id <script> ${'x'.repeat(160)}`;
    const bad = await send('/health', {
      headers: { 'user-agent': UA, 'x-request-id': badValue },
    });
    const got = String(bad.headers['x-request-id'] ?? '');
    assert(got !== badValue, 'ID tidak aman dipantulkan');
    assert(/^[0-9a-f-]{36}$/.test(got), `ID pengganti bukan UUID: ${got}`);
    return 'valid dipakai; tidak aman -> UUID';
  });

  await check('404 JSON standar tanpa stack/SQL', async () => {
    const res = await send(`/api/v1/tidak-ada-${runStamp}`, {
      headers: { 'user-agent': UA, ...spoofHeaders(nextCheckIp()) },
    });
    await expectStatus(res, 404, '404');
    const body = JSON.parse(res.body);
    assert(body?.error?.code === 'NOT_FOUND', `code ${body?.error?.code}`);
    assertNoLeak(res.body);
    return '404 NOT_FOUND, tanpa bocoran';
  });

  await check('JSON rusak / body kosong -> 400 INVALID_JSON (bukan 500)', async () => {
    for (const [label, raw] of [
      ['rusak', '{"email":'],
      ['kosong', ''],
    ]) {
      const res = await postJson('/api/v1/auth/login', raw);
      assert(res.ok, `${label}: ${res.error}`);
      assert(
        res.status === 400,
        `${label}: status ${res.status} (harus 400, bukan ${res.status})`
      );
      const body = JSON.parse(res.body);
      assert(
        ['INVALID_JSON', 'BAD_REQUEST'].includes(body?.error?.code),
        `${label}: code ${body?.error?.code}`
      );
      assertNoLeak(res.body);
    }
    return 'JSON rusak & body kosong -> 400 INVALID_JSON';
  });

  await check('Body > 1 MB (Content-Length) -> 413 PAYLOAD_TOO_LARGE tanpa bocoran', async () => {
    const big = JSON.stringify({
      email: `oversize-${runStamp}@example.invalid`,
      password: 'x',
      pad: 'A'.repeat(2 * 1024 * 1024),
    });
    const res = await send('/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': UA,
        ...spoofHeaders(nextCheckIp()),
      },
      body: big,
    });
    assert(res.ok, res.error);
    assert(res.status === 413, `status ${res.status} (harus 413)`);
    assert(String(res.headers['cache-control'] ?? '').includes('no-store'), '413 tanpa no-store');
    const body = JSON.parse(res.body);
    assert(body?.error?.code === 'PAYLOAD_TOO_LARGE', `code ${body?.error?.code}`);
    assertNoLeak(res.body);
    return `2 MB via Content-Length -> 413 PAYLOAD_TOO_LARGE (${res.ms.toFixed(0)} ms)`;
  });

  await check('Body > 1 MB (chunked, tanpa Content-Length) -> 413', async () => {
    const big = JSON.stringify({
      email: `oversize-chunked-${runStamp}@example.invalid`,
      password: 'x',
      pad: 'A'.repeat(2 * 1024 * 1024),
    });
    const res = await send('/api/v1/auth/login', {
      method: 'POST',
      chunked: true,
      headers: {
        'content-type': 'application/json',
        'user-agent': UA,
        ...spoofHeaders(nextCheckIp()),
      },
      body: big,
    });
    assert(res.ok, res.error);
    assert(res.status === 413, `status ${res.status} (harus 413)`);
    const body = JSON.parse(res.body);
    assert(body?.error?.code === 'PAYLOAD_TOO_LARGE', `code ${body?.error?.code}`);
    assertNoLeak(res.body);
    return `2 MB chunked -> 413 PAYLOAD_TOO_LARGE (${res.ms.toFixed(0)} ms)`;
  });

  await check('Body <= 1 MB (900 KB) & chunked kecil tetap diproses (bukan 413/500)', async () => {
    const nearLimit = JSON.stringify({
      email: `under-${runStamp}@example.invalid`,
      password: 'x',
      pad: 'A'.repeat(900 * 1024),
    });
    const under = await send('/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': UA,
        ...spoofHeaders(nextCheckIp()),
      },
      body: nearLimit,
    });
    assert(under.ok, under.error);
    assert(under.status === 401, `900 KB: status ${under.status} (harus 401, bukan 413/500)`);
    const smallChunked = await send('/api/v1/auth/login', {
      method: 'POST',
      chunked: true,
      headers: {
        'content-type': 'application/json',
        'user-agent': UA,
        ...spoofHeaders(nextCheckIp()),
      },
      body: JSON.stringify({
        email: `chunked-small-${runStamp}@example.invalid`,
        password: 'x',
        rememberMe: false,
      }),
    });
    assert(smallChunked.ok, smallChunked.error);
    assert(
      smallChunked.status === 401,
      `chunked kecil: status ${smallChunked.status} (harus 401)`
    );
    return '900 KB -> 401; chunked kecil -> 401';
  });

  await check('Body non-objek (array) & tipe salah -> 400 VALIDATION_ERROR', async () => {
    const arrayRes = await postJson('/api/v1/auth/login', '[1,2]');
    await expectStatus(arrayRes, 400, 'array');
    assert(
      JSON.parse(arrayRes.body)?.error?.code === 'VALIDATION_ERROR',
      'array bukan VALIDATION_ERROR'
    );
    const nosqlRes = await postJson('/api/v1/auth/login', {
      email: { $ne: null },
      password: { $ne: null },
    });
    await expectStatus(nosqlRes, 400, 'nosql-style');
    assert(
      JSON.parse(nosqlRes.body)?.error?.code === 'VALIDATION_ERROR',
      'nosql bukan VALIDATION_ERROR'
    );
    return 'array & {$ne:null} -> 400';
  });

  await check('/docs & /openapi.json nonaktif -> 404', async () => {
    for (const p of ['/docs', '/openapi.json']) {
      const res = await send(p, { headers: { 'user-agent': UA, ...spoofHeaders(nextCheckIp()) } });
      await expectStatus(res, 404, p);
    }
    return 'docs & openapi 404';
  });

  await check('Scanner path umum -> 404 NOT_FOUND tanpa bocoran', async () => {
    const paths = [
      '/',
      '/.env',
      '/.git/config',
      '/wp-admin/',
      '/wp-login.php',
      '/phpmyadmin/',
      '/actuator/env',
      '/graphql',
      '/api/v1/debug',
      '/api/v1/admin',
      '/api/v1/.env',
      '/api/v1/products/../../.env',
      '/api/v1/%2e%2e/%2e%2e/etc/passwd',
      '/api/v1/auth/../dev/seed',
      '/server-status',
      '/config.js',
      '/backup.sql',
    ];
    const bad = [];
    for (const p of paths) {
      const res = await send(p, {
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
          ...spoofHeaders(nextCheckIp()),
        },
      });
      if (!res.ok) {
        bad.push(`${p}: ${res.error}`);
        continue;
      }
      let code = 'NON-JSON';
      try {
        code = JSON.parse(res.body)?.error?.code ?? 'TANPA_CODE';
      } catch {
        /* biarkan */
      }
      if (res.status !== 404 || code !== 'NOT_FOUND') bad.push(`${p} -> ${res.status} ${code}`);
      else if (hasLeak(res.body)) bad.push(`${p} -> bocoran`);
    }
    assert(bad.length === 0, bad.join('; '));
    return `${paths.length} path -> 404 NOT_FOUND`;
  });

  await check('/dev/seed: tanpa secret / secret salah -> 401 (termasuk alias /api)', async () => {
    const cases = [
      ['/api/v1/dev/seed', {}],
      ['/api/v1/dev/seed', { 'x-seed-secret': `salah-${runStamp}` }],
      ['/api/dev/seed', { 'x-seed-secret': '' }],
    ];
    for (const [p, h] of cases) {
      const res = await send(p, {
        method: 'POST',
        headers: { 'user-agent': UA, ...spoofHeaders(nextCheckIp()), ...h },
      });
      await expectStatus(res, 401, p);
      assert(
        JSON.parse(res.body)?.error?.code === 'UNAUTHORIZED',
        `${p}: code bukan UNAUTHORIZED`
      );
    }
    return '3 percobaan ditolak 401';
  });

  await check('Bot guard: 9 varian UA crawler/scraper -> 403 FORBIDDEN_BOT', async () => {
    const uas = [
      'gptbot/1.0',
      'Mozilla/5.0 (compatible; ClaudeBot/1.0; +http://claude.ai)',
      'CCBot/2.0 (https://commoncrawl.org/faq/)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)',
      'python-requests/2.31.0',
      'Scrapy/2.11.0 (+https://scrapy.org)',
      'Mozilla/5.0 (Windows NT 10.0) HeadlessChrome/120.0',
      'AhrefsBot/7.0',
      'Mozilla/5.0 (compatible; SemrushBot/7~bl)',
    ];
    for (const ua of uas) {
      const res = await send('/api/v1/meta', {
        headers: { 'user-agent': ua, ...spoofHeaders(nextCheckIp()) },
      });
      assert(res.ok, `${ua.slice(0, 24)}: ${res.error}`);
      assert(res.status === 403, `${ua.slice(0, 24)}: status ${res.status}`);
      const body = JSON.parse(res.body);
      assert(body?.error?.code === 'FORBIDDEN_BOT', `${ua.slice(0, 24)}: code ${body?.error?.code}`);
      assert(
        String(res.headers['cache-control'] ?? '').includes('no-store'),
        `${ua.slice(0, 24)}: no-store hilang`
      );
    }
    return `${uas.length} varian diblokir`;
  });

  await check('Exempt bot guard: /health & /robots.txt tetap 200 untuk UA bot', async () => {
    for (const p of ['/health', '/robots.txt']) {
      const res = await send(p, { headers: { 'user-agent': 'GPTBot/1.2' } });
      await expectStatus(res, 200, p);
    }
    return 'health & robots 200';
  });

  await check('Observasi: UA kosong & curl/8.5.0', async () => {
    const empty = await send('/api/v1/meta', {
      headers: { 'user-agent': '', ...spoofHeaders(nextCheckIp()) },
    });
    const curlUa = await send('/api/v1/meta', {
      headers: { 'user-agent': 'curl/8.5.0', ...spoofHeaders(nextCheckIp()) },
    });
    return {
      note: `UA kosong -> ${empty.status}, curl/8.5.0 -> ${curlUa.status} (by design; aktifkan WAF rule UA kosong)`,
    };
  });

  await check('Endpoint terproteksi: tanpa token / token sampah / Basic / token 8KB -> 401', async () => {
    const variants = [
      undefined,
      'Bearer abc.def.ghi',
      'Bearer null',
      'Basic dXNlcjpwYXNz',
      `Bearer ${'A'.repeat(8000)}`,
    ];
    let count = 0;
    for (const p of ['/api/v1/dashboard', '/api/v1/products']) {
      for (const auth of variants) {
        const res = await send(p, {
          headers: {
            'user-agent': UA,
            ...spoofHeaders(nextCheckIp()),
            ...(auth ? { authorization: auth } : {}),
          },
        });
        assert(res.ok, `${p}: ${res.error}`);
        assert(
          res.status === 401,
          `${p} [${(auth ?? 'tanpa token').slice(0, 20)}]: status ${res.status}`
        );
        count++;
      }
    }
    for (const p of ['/api/v1/sales?limit=5', '/api/v1/me']) {
      const res = await send(p, { headers: { 'user-agent': UA, ...spoofHeaders(nextCheckIp()) } });
      assert(res.ok, `${p}: ${res.error}`);
      assert(res.status === 401, `${p}: status ${res.status}`);
      count++;
    }
    return `${count} kombinasi -> 401`;
  });

  await check('JWT tampering: alg none, payload diubah, secret salah -> 401', async () => {
    assert(victim && attacker, loginSetupError ?? 'sesi login tidak tersedia');
    const now = Math.floor(Date.now() / 1000);
    const payloadBase = {
      sub: victim.userId,
      org: victim.orgId,
      role: 'owner',
      sid: '00000000-0000-0000-0000-000000000000',
      typ: 'access',
      iat: now,
      exp: now + 900,
    };
    const noneToken = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url(payloadBase)}.`;
    const [headerPart, payloadPart, signaturePart] = victim.token.split('.');
    const decoded = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    const tampered = `${headerPart}.${b64url({
      ...decoded,
      sub: attacker.userId,
      org: attacker.orgId,
      role: 'owner',
    })}.${signaturePart}`;
    const wrongSecret = signHs256(payloadBase, 'attacker-wrong-secret-0123456789');
    for (const [label, token] of [
      ['alg none', noneToken],
      ['payload diubah', tampered],
      ['secret salah', wrongSecret],
    ]) {
      const res = await send('/api/v1/dashboard', {
        headers: {
          'user-agent': UA,
          authorization: `Bearer ${token}`,
          ...spoofHeaders(nextCheckIp()),
        },
      });
      assert(res.ok, `${label}: ${res.error}`);
      assert(res.status === 401, `${label}: status ${res.status}`);
    }
    return '3 token palsu ditolak 401';
  });

  await check('SQLi di login (email & password) -> 400/401, tidak 500/200', async () => {
    const payloads = [
      { email: "owner1@teratur.id' OR '1'='1", password: "x' OR '1'='1" },
      { email: "' OR 1=1 --", password: 'x' },
      { email: `sqlpass-${runStamp}@example.invalid`, password: "' OR '1'='1" },
      { email: `sqltime-${runStamp}@example.invalid`, password: "'; SELECT randomblob(500000000);--" },
    ];
    for (const body of payloads) {
      const res = await postJson('/api/v1/auth/login', { ...body, rememberMe: false });
      assert(res.ok, `${body.email.slice(0, 24)}: ${res.error}`);
      assert([400, 401].includes(res.status), `${body.email.slice(0, 24)}: status ${res.status}`);
      assertNoLeak(res.body);
    }
    return `${payloads.length} payload ditolak (400/401)`;
  });

  await check('SQLi di query search (products/sales/reports stock) -> 200, hasil kosong, cepat', async () => {
    assert(victim, loginSetupError ?? 'sesi login tidak tersedia');
    const payloads = [
      ['/api/v1/products?limit=5&search=', "' OR 1=1 --"],
      ['/api/v1/sales?limit=5&search=', "' OR '1'='1"],
      ['/api/v1/reports/stock?limit=5&search=', "' OR '1'='1"],
    ];
    for (const [prefix, injection] of payloads) {
      const res = await send(prefix + encodeURIComponent(injection), {
        headers: authHeaders(victim, nextCheckIp()),
      });
      assert(res.ok, `${prefix}: ${res.error}`);
      assert(res.status === 200, `${prefix}: status ${res.status}`);
      const json = JSON.parse(res.body);
      assert(Array.isArray(json.data) && json.data.length === 0, `${prefix}: data.length=${json.data?.length}`);
      assertNoLeak(res.body);
    }
    const timeRes = await send(
      '/api/v1/products?limit=5&search=' + encodeURIComponent("'; SELECT randomblob(500000000);--"),
      { headers: authHeaders(victim, nextCheckIp()) }
    );
    await expectStatus(timeRes, 200, 'time-based');
    assert(timeRes.ms < 3000, `time-based SQLi lambat: ${timeRes.ms.toFixed(0)} ms`);
    const enumRes = await send(
      '/api/v1/reports/stock?status=' + encodeURIComponent("' OR 1=1--"),
      { headers: authHeaders(victim, nextCheckIp()) }
    );
    await expectStatus(enumRes, 400, 'enum invalid');
    return '3 search SQLi -> 0 hasil; time-based 200 cepat; enum invalid 400';
  });

  await check('Mass assignment & prototype pollution di body login', async () => {
    assert(victim && attacker, loginSetupError ?? 'sesi login tidak tersedia');
    const raw =
      '{"email":' +
      JSON.stringify(email) +
      ',"password":' +
      JSON.stringify(password) +
      ',"rememberMe":false,"role":"superadmin","organizationId":' +
      JSON.stringify(attacker.orgId) +
      ',"orgRole":"owner","isAdmin":true,"__proto__":{"polluted":true}}';
    const res = await postJson('/api/v1/auth/login', raw);
    await expectStatus(res, 200, 'login extra field');
    const json = JSON.parse(res.body);
    assert(json?.data?.organization?.id === victim.orgId, 'organization.id berubah');
    assert(json?.data?.role === undefined && json?.data?.user?.role === undefined, 'field role muncul');
    const proto = await postJson(
      '/api/v1/auth/login',
      '{"__proto__":{"polluted":true},"email":"proto@example.invalid","password":"x","rememberMe":false}'
    );
    assert(proto.ok, proto.error);
    assert([400, 401].includes(proto.status), `proto: status ${proto.status}`);
    return 'extra field diabaikan; __proto__ aman';
  });

  await check('CORS: origin asing tidak mendapat Access-Control-Allow-Origin', async () => {
    const evil = 'https://evil.example';
    const res = await send('/api/v1/meta', {
      headers: { 'user-agent': UA, origin: evil, ...spoofHeaders(nextCheckIp()) },
    });
    await expectStatus(res, 200, 'meta evil origin');
    assert(res.headers['access-control-allow-origin'] !== evil, `ACAO=${res.headers['access-control-allow-origin']}`);
    const pre = await send('/api/v1/products', {
      method: 'OPTIONS',
      headers: {
        origin: evil,
        'access-control-request-method': 'GET',
        'user-agent': UA,
        ...spoofHeaders(nextCheckIp()),
      },
    });
    assert(pre.ok, pre.error);
    assert(pre.headers['access-control-allow-origin'] !== evil, 'preflight ACAO evil');
    const allowed = await send('/api/v1/meta', {
      headers: { 'user-agent': UA, origin: allowedOrigin, ...spoofHeaders(nextCheckIp()) },
    });
    assert(allowed.headers['access-control-allow-origin'] === allowedOrigin, 'origin sah tidak dapat ACAO');
    return `evil -> ACAO ${res.headers['access-control-allow-origin'] ?? 'tidak ada'}; origin sah -> ACAO benar`;
  });

  await check('Cross-tenant/IDOR: owner1 tidak bisa baca data org owner2', async () => {
    assert(
      victim &&
        attacker &&
        attackerSaleId &&
        attackerProductId &&
        attackerIngredientId &&
        victim.orgId !== attacker.orgId,
      'data uji cross-tenant tidak tersedia (pastikan owner1 & owner2 beda org)'
    );
    const a = await send(`/api/v1/sales/${attackerSaleId}`, {
      headers: authHeaders(victim, nextCheckIp()),
    });
    assert(a.ok, a.error);
    assert(a.status === 404, `baca sale org lain: status ${a.status}`);
    const b = await send(`/api/v1/sales/${attackerSaleId}`, {
      headers: authHeaders(victim, nextCheckIp(), attacker.outletId),
    });
    assert(b.ok, b.error);
    assert(
      [400, 404].includes(b.status),
      `baca sale org lain + outlet org lain: status ${b.status}`
    );
    if (b.status === 400) {
      assert(
        JSON.parse(b.body)?.error?.code === 'OUTLET_REQUIRED',
        `baca sale + outlet asing: code ${JSON.parse(b.body)?.error?.code}`
      );
    }
    assert(!b.body.includes('INV/'), 'respons sale org lain memuat data penjualan');
    assertNoLeak(b.body);
    const c = await send('/api/v1/reports/sales?limit=5', {
      headers: authHeaders(victim, nextCheckIp(), attacker.outletId),
    });
    assert(c.ok, c.error);
    assert(c.status === 400, `pakai outlet org lain: status ${c.status}`);
    assert(JSON.parse(c.body)?.error?.code === 'OUTLET_REQUIRED', 'code bukan OUTLET_REQUIRED');
    const d = await send('/api/v1/dashboard', {
      headers: authHeaders(victim, nextCheckIp(), attacker.outletId),
    });
    await expectStatus(d, 200, 'dashboard + outlet asing');
    assert(!d.body.includes(attacker.outletId), 'dashboard memuat outlet id org lain');
    assert(!d.body.includes(attacker.orgId), 'dashboard memuat org id org lain');
    if (attacker.outletName) {
      assert(!d.body.includes(attacker.outletName), 'dashboard memuat nama outlet org lain');
    }
    const product = await send(`/api/v1/products/${attackerProductId}`, {
      headers: authHeaders(victim, nextCheckIp()),
    });
    assert(product.ok, product.error);
    assert(product.status === 404, `baca produk org lain: status ${product.status}`);
    const ingredient = await send(`/api/v1/ingredients/${attackerIngredientId}`, {
      headers: authHeaders(victim, nextCheckIp()),
    });
    assert(ingredient.ok, ingredient.error);
    assert(ingredient.status === 404, `baca bahan baku org lain: status ${ingredient.status}`);
    const outlets = await send('/api/v1/outlets', {
      headers: authHeaders(victim, nextCheckIp()),
    });
    await expectStatus(outlets, 200, 'daftar outlet');
    assert(!outlets.body.includes(attacker.outletId), 'daftar outlet memuat outlet org lain');
    const outletDetail = await send(`/api/v1/outlets/${attacker.outletId}`, {
      headers: authHeaders(victim, nextCheckIp()),
    });
    assert(outletDetail.ok, outletDetail.error);
    assert(outletDetail.status === 404, `baca outlet org lain: status ${outletDetail.status}`);
    const e = await send(`/api/v1/sales/${attackerSaleId}`, {
      headers: authHeaders(attacker, nextCheckIp()),
    });
    await expectStatus(e, 200, 'pemilik sah baca sale sendiri');
    return 'sale/produk/bahan/outlet org lain 404, outlet org lain 400, dashboard & daftar outlet tidak bocor, pemilik sah 200';
  });

  await check('Alias /api (tanpa v1) memakai perlindungan yang sama', async () => {
    const seed = await send('/api/dev/seed', {
      method: 'POST',
      headers: { 'user-agent': UA, ...spoofHeaders(nextCheckIp()) },
    });
    await expectStatus(seed, 401, '/api/dev/seed');
    const bot = await send('/api/meta', {
      headers: { 'user-agent': 'GPTBot/1.2', ...spoofHeaders(nextCheckIp()) },
    });
    await expectStatus(bot, 403, '/api/meta bot');
    const dash = await send('/api/dashboard', {
      headers: { 'user-agent': UA, ...spoofHeaders(nextCheckIp()) },
    });
    await expectStatus(dash, 401, '/api/dashboard');
    return 'seed 401, bot 403, dashboard 401';
  });

  await check('Observasi: preflight OPTIONS & /health tidak terkena rate limit aplikasi', async () => {
    const ip = `198.51.${runA}.40`;
    const statuses = { options: {}, health: {} };
    for (let i = 0; i < 15; i++) {
      const pre = await send('/api/v1/products', {
        method: 'OPTIONS',
        headers: {
          origin: allowedOrigin,
          'access-control-request-method': 'GET',
          'user-agent': UA,
          ...spoofHeaders(ip),
        },
      });
      statuses.options[pre.status] = (statuses.options[pre.status] ?? 0) + 1;
    }
    for (let i = 0; i < 15; i++) {
      const h = await send('/health', {
        headers: { 'user-agent': UA, ...spoofHeaders(ip) },
      });
      statuses.health[h.status] = (statuses.health[h.status] ?? 0) + 1;
    }
    return {
      note: `15 OPTIONS -> ${JSON.stringify(statuses.options)}, 15 /health -> ${JSON.stringify(statuses.health)} (exempt; andalkan WAF rate limit di edge)`,
    };
  });

  if (!isLocal) {
    await check('Uji bypass & brute force rate limit', async () => ({
      note: 'dilewati di mode remote (butuh header cf-connecting-ip sintetis)',
    }));
    return;
  }

  // Jendela rate limit lokal mengikuti batas menit jam dinding.
  const remainMs = RATE_LIMIT_WINDOW_MS - (Date.now() % RATE_LIMIT_WINDOW_MS);
  if (remainMs < 20_000) {
    console.log(
      `       menunggu ${(remainMs / 1000).toFixed(1)} dtk agar jendela rate limit lokal mulai di awal menit...`
    );
    await sleep(remainMs + 100);
  }

  await check('Bypass RL_AUTH via X-Forwarded-For/X-Real-IP (cf-connecting-ip tetap) -> tetap 429', async () => {
    const ip = `198.51.${runA}.30`;
    for (let i = 1; i <= 20; i++) {
      const res = await postJson(
        '/api/v1/auth/login',
        { email: `bypass-ip-${runStamp}-${i}@example.invalid`, password: 'x', rememberMe: false },
        { 'x-forwarded-for': `203.0.113.${i}`, 'x-real-ip': `203.0.113.${i}` },
        ip
      );
      assert(res.ok, `ke-${i}: ${res.error}`);
      assert(res.status === 401, `ke-${i}: status ${res.status}`);
    }
    const blocked = await postJson(
      '/api/v1/auth/login',
      { email: `bypass-ip-${runStamp}-21@example.invalid`, password: 'x', rememberMe: false },
      { 'x-forwarded-for': '1.1.1.1', 'x-real-ip': '8.8.8.8' },
      ip
    );
    assert(blocked.ok, blocked.error);
    assert(blocked.status === 429, `XFF/X-Real-IP diputar: status ${blocked.status}`);
    assert(blocked.headers['retry-after'] === '60', `Retry-After=${blocked.headers['retry-after']}`);
    assert(
      String(blocked.headers['cache-control'] ?? '').includes('no-store'),
      '429 tanpa Cache-Control: no-store'
    );
    assert(JSON.parse(blocked.body)?.error?.code === 'RATE_LIMITED', 'code bukan RATE_LIMITED');
    return '20x401 -> 429 meski XFF & X-Real-IP diputar tiap request';
  });

  await check('Bypass RL_AUTH identitas via variasi huruf/spasi email -> tetap 429', async () => {
    const target = `bypass-id-${runStamp}@example.invalid`;
    for (let i = 1; i <= 20; i++) {
      const variant = i % 2 === 0 ? target.toUpperCase() : target;
      const res = await postJson(
        '/api/v1/auth/login',
        { email: variant, password: 'x', rememberMe: false },
        {},
        `198.52.${runA}.${i}`
      );
      assert(res.ok, `ke-${i}: ${res.error}`);
      assert(res.status === 401, `ke-${i} (${variant}): status ${res.status}`);
    }
    const spaced = await postJson(
      '/api/v1/auth/login',
      { email: `  ${target}  `, password: 'x', rememberMe: false },
      {},
      `198.52.${runA}.200`
    );
    assert(spaced.ok, spaced.error);
    assert(spaced.status === 429, `variasi spasi: status ${spaced.status}`);
    const upper = await postJson(
      '/api/v1/auth/login',
      { email: target.toUpperCase(), password: 'x', rememberMe: false },
      {},
      `198.52.${runA}.201`
    );
    assert(upper.ok, upper.error);
    assert(upper.status === 429, `variasi huruf besar: status ${upper.status}`);
    return '20x401 (kapitalisasi campur) -> 429 untuk variasi spasi & kapitalisasi';
  });

  await check('Bypass RL_AUTH identitas via Content-Type text/plain / kosong -> tetap 429', async () => {
    const target = `bypass-ct-${runStamp}@example.invalid`;
    for (let i = 1; i <= 20; i++) {
      const res = await send('/api/v1/auth/login', {
        method: 'POST',
        headers: {
          'user-agent': UA,
          ...(i % 2 === 0 ? { 'content-type': 'text/plain' } : {}),
          ...spoofHeaders(`198.56.${runA}.${i}`),
        },
        body: JSON.stringify({ email: target, password: 'x', rememberMe: false }),
      });
      assert(res.ok, `ke-${i}: ${res.error}`);
      assert(res.status === 401, `ke-${i}: status ${res.status}`);
    }
    const blocked = await send('/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'user-agent': UA,
        ...spoofHeaders(`198.56.${runA}.200`),
      },
      body: JSON.stringify({ email: target, password: 'x', rememberMe: false }),
    });
    assert(blocked.ok, blocked.error);
    assert(blocked.status === 429, `ke-21 (text/plain): status ${blocked.status}`);
    return '20x401 (text/plain & tanpa Content-Type) -> 429 (identitas tetap terbaca)';
  });

  await check('Bypass RL_AUTH refresh token: token sama dari 21 IP -> 429', async () => {
    const fakeToken = randomBytes(32).toString('hex');
    for (let i = 1; i <= 20; i++) {
      const res = await postJson(
        '/api/v1/auth/refresh',
        { refreshToken: fakeToken },
        {},
        `198.53.${runA}.${i}`
      );
      assert(res.ok, `ke-${i}: ${res.error}`);
      assert(res.status === 401, `ke-${i}: status ${res.status}`);
    }
    const blocked = await postJson(
      '/api/v1/auth/refresh',
      { refreshToken: fakeToken },
      {},
      `198.53.${runA}.200`
    );
    assert(blocked.ok, blocked.error);
    assert(blocked.status === 429, `ke-21: status ${blocked.status}`);
    return '20x401 -> 429 (bucket auth:id:rt:<sha256>)';
  });

  if (isLocal) {
    await check(`Brute force akun nyata (${email3}): 20x salah -> percobaan berikutnya (password benar) 429`, async () => {
      let lockedAt = 0;
      for (let i = 1; i <= 25; i++) {
        const res = await postJson(
          '/api/v1/auth/login',
          { email: email3, password: `salah-${runStamp}-${i}`, rememberMe: false },
          {},
          `198.54.${runA}.${i}`
        );
        assert(res.ok, `ke-${i}: ${res.error}`);
        if (res.status === 429) {
          lockedAt = i;
          break;
        }
        assert(res.status === 401, `ke-${i}: status ${res.status}`);
      }
      assert(lockedAt > 0 && lockedAt <= 21, `tidak terkunci dalam 21 percobaan (lockedAt=${lockedAt})`);
      const legit = await postJson(
        '/api/v1/auth/login',
        { email: email3, password, rememberMe: false },
        {},
        `198.54.${runA}.250`
      );
      assert(legit.ok, legit.error);
      assert(legit.status === 429, `login password benar saat terkunci: status ${legit.status}`);
      return `terkunci mulai percobaan ke-${lockedAt}; login benar ikut 429 (trade-off 60 dtk, WAF auth di edge)`;
    });
  }
}

// ---------------------------------------------------------------------------
// DDoS simulations
// ---------------------------------------------------------------------------

function startHealthProbe(intervalMs = 100) {
  const samples = [];
  let active = true;
  const loop = (async () => {
    while (active) {
      const res = await send('/health', {
        headers: { 'user-agent': UA },
        collectBody: false,
        timeoutMs: 10_000,
      });
      samples.push({ ok: res.ok && res.status === 200, ms: res.ms });
      if (intervalMs > 0) await sleep(intervalMs);
    }
  })();
  return {
    stop: async () => {
      active = false;
      await loop;
      const okMs = samples.filter((s) => s.ok).map((s) => s.ms);
      return {
        samples: samples.length,
        ok: okMs.length,
        nonOk: samples.length - okMs.length,
        avgMs: okMs.length ? round(okMs.reduce((a, b) => a + b, 0) / okMs.length, 2) : null,
        maxMs: okMs.length ? round(Math.max(...okMs), 2) : null,
      };
    },
  };
}

async function runFlood(opts) {
  const {
    key,
    label,
    durationMs,
    concurrency: workers,
    maxRequests = Infinity,
    request,
    probeIntervalMs = 100,
  } = opts;

  const probe = startHealthProbe(probeIntervalMs);
  const latencies = [];
  const statuses = {};
  const errors = {};
  let seq = 0;
  const startedAt = performance.now();
  const deadline = startedAt + durationMs;

  async function worker() {
    for (;;) {
      if (performance.now() >= deadline) return;
      const n = ++seq;
      if (n > maxRequests) return;
      const res = await request(n);
      if (!res.ok) {
        errors[res.error] = (errors[res.error] ?? 0) + 1;
        continue;
      }
      statuses[res.status] = (statuses[res.status] ?? 0) + 1;
      latencies.push(res.ms);
    }
  }

  await Promise.all(Array.from({ length: workers }, () => worker()));
  const elapsedMs = performance.now() - startedAt;
  const healthProbe = await probe.stop();
  const alive = await send('/health', { headers: { 'user-agent': UA }, collectBody: false });
  const serverAliveAfter = alive.ok && alive.status === 200;

  const errorCount = Object.values(errors).reduce((sum, n) => sum + n, 0);
  const requests = latencies.length + errorCount;
  const has5xx = Object.keys(statuses).some((status) => Number(status) >= 500);
  return {
    key,
    label,
    startedAt: new Date().toISOString(),
    elapsedMs: round(elapsedMs, 1),
    requests,
    rps: round(requests / (elapsedMs / 1000), 1),
    statuses,
    errors,
    latencyMs: latencyStats(latencies),
    healthProbe,
    serverAliveAfter,
    healthy: !has5xx && healthProbe.nonOk === 0 && serverAliveAfter,
  };
}

function printDdos(summary) {
  const lat = summary.latencyMs;
  const statusText =
    Object.entries(summary.statuses)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([code, count]) => `${code}=${fmt(count)}`)
      .join(', ') || '-';
  const errorCount = Object.values(summary.errors).reduce((sum, n) => sum + n, 0);
  const probe = summary.healthProbe;
  console.log(
    `\n[DDOS][${summary.healthy ? 'SEHAT' : 'TIDAK SEHAT'}] ${summary.label}`
  );
  console.log(
    `  request     : ${fmt(summary.requests)} | ${fmt(summary.rps, 1)} req/s | durasi ${(summary.elapsedMs / 1000).toFixed(1)} dtk | error jaringan: ${fmt(errorCount)}`
  );
  console.log(`  status      : ${statusText}`);
  console.log(
    lat
      ? `  latency ms  : avg ${fmt(lat.avg, 2)} | p50 ${fmt(lat.p50, 2)} | p95 ${fmt(lat.p95, 2)} | p99 ${fmt(lat.p99, 2)} | max ${fmt(lat.max, 2)}`
      : '  latency ms  : -'
  );
  console.log(
    `  health probe: ${probe.ok}/${probe.samples} OK | avg ${probe.avgMs ?? '-'} ms | max ${probe.maxMs ?? '-'} ms | server hidup setelah: ${summary.serverAliveAfter ? 'ya' : 'TIDAK'}`
  );
  if (errorCount > 0) console.log(`  errors      : ${JSON.stringify(summary.errors)}`);
  if (summary.detail) console.log(`  catatan     : ${summary.detail}`);
}

function recordDdos(summary) {
  report.ddos.push(summary);
  printDdos(summary);
}

async function ddosSlowloris(holdMs) {
  const slowCount = 150;
  const idleCount = 100;
  const totalTarget = slowCount + idleCount;
  const sockets = [];
  let destroying = false;
  let closedByServer = 0;
  const probe = startHealthProbe(150);
  const startedAt = performance.now();

  const connectOne = (kind) =>
    new Promise((resolve) => {
      const sock = net.connect({ host: hostForRequest, port: portForRequest });
      const rec = { sock, kind, connected: false, earlyClose: false, timer: null };
      sockets.push(rec);
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      sock.on('error', () => finish());
      sock.on('close', () => {
        if (!destroying && rec.connected) {
          rec.earlyClose = true;
          closedByServer += 1;
        }
        finish();
      });
      sock.on('connect', () => {
        rec.connected = true;
        if (kind === 'slow') {
          sock.write(
            `GET /health HTTP/1.1\r\nHost: ${hostForRequest}:${portForRequest}\r\nUser-Agent: Mozilla/5.0 (Slowloris)\r\nX-Partial: `
          );
          rec.timer = setInterval(() => {
            if (!sock.destroyed) {
              try {
                sock.write('a'.repeat(16));
              } catch {
                /* soket sudah ditutup */
              }
            }
          }, 500);
        }
        finish();
      });
    });

  const connects = [];
  for (let i = 0; i < slowCount; i++) connects.push(connectOne('slow'));
  for (let i = 0; i < idleCount; i++) connects.push(connectOne('idle'));
  await Promise.all(connects);
  const opened = sockets.filter((rec) => rec.connected).length;

  await sleep(holdMs);
  const healthProbe = await probe.stop();
  destroying = true;
  for (const rec of sockets) {
    if (rec.timer) clearInterval(rec.timer);
    rec.sock.destroy();
  }
  await sleep(300);
  const alive = await send('/health', { headers: { 'user-agent': UA }, collectBody: false });
  const serverAliveAfter = alive.ok && alive.status === 200;
  const elapsedMs = performance.now() - startedAt;

  const summary = {
    key: 'slowloris',
    label: `Slowloris (${slowCount} soket partial-header) + ${idleCount} koneksi idle, ditahan ${(holdMs / 1000).toFixed(0)} dtk`,
    startedAt: new Date().toISOString(),
    elapsedMs: round(elapsedMs, 1),
    requests: opened,
    rps: null,
    statuses: {},
    errors: {},
    latencyMs: null,
    healthProbe,
    serverAliveAfter,
    healthy: healthProbe.nonOk === 0 && serverAliveAfter,
    detail: `soket terbuka ${opened}/${totalTarget}; ditutup server lebih awal ${closedByServer}; soket ditahan klien sampai akhir lalu di-destroy`,
  };
  recordDdos(summary);
}

async function runDdos() {
  console.log('\n=== DDOS: simulasi flood, botnet, slowloris & burst (lokal) ===');

  if (!victim) {
    console.error(
      `\n[ERROR] Skenario DDoS butuh sesi login owner1: ${loginSetupError ?? 'login gagal'}`
    );
    return;
  }
  if (!isLocal) {
    console.log(
      'Mode remote: IP tidak diputar; 429/WAF Cloudflare adalah hasil yang diharapkan.'
    );
  }

  const durationMs = floodDuration * 1000;
  const authEndpoints = [
    '/api/v1/dashboard',
    '/api/v1/products?limit=20&page=1',
    '/api/v1/sales?limit=20&page=1',
    '/api/v1/reports/stock?limit=20&page=1',
  ];

  // 1. Flood IP tunggal ke endpoint auth (brute force / DDoS auth).
  {
    const floodIp = `198.55.${runA}.1`;
    const summary = await runFlood({
      key: 'single-ip-auth',
      label: 'Flood 1 IP ke POST /api/v1/auth/login (maks 3.000 request)',
      durationMs,
      concurrency,
      maxRequests: 3000,
      request: (n) =>
        postJson(
          '/api/v1/auth/login',
          { email: `flood-auth-${runStamp}-${n}@example.invalid`, password: 'x', rememberMe: false },
          {},
          floodIp
        ),
    });
    const limited = summary.statuses[429] ?? 0;
    const processed = summary.requests - limited;
    summary.detail = `diproses (401) = ${fmt(processed)}, ditolak 429 = ${fmt(limited)} (RL_AUTH 20/menit/IP)`;
    recordDdos(summary);
  }

  // 2. Flood IP tunggal ke API umum.
  {
    const floodIp = `198.55.${runA}.2`;
    const summary = await runFlood({
      key: 'single-ip-api',
      label: 'Flood 1 IP ke GET /api/v1/meta (maks 3.000 request)',
      durationMs,
      concurrency,
      maxRequests: 3000,
      request: () =>
        send('/api/v1/meta', {
          headers: { 'user-agent': UA, ...spoofHeaders(floodIp) },
          collectBody: false,
        }),
    });
    const limited = summary.statuses[429] ?? 0;
    const processed = summary.requests - limited;
    summary.detail = `diproses (200) = ${fmt(processed)}, ditolak 429 = ${fmt(limited)} (RL_API 300/menit/IP)`;
    recordDdos(summary);
  }

  // 3. Flood terdistribusi (botnet) — IP sintetis berbeda tiap request.
  if (isLocal) {
    const summary = await runFlood({
      key: 'distributed-botnet',
      label: 'Flood terdistribusi ala botnet: IP berbeda tiap request ke 4 endpoint (dashboard, products, sales, reports/stock, login unknown)',
      durationMs,
      concurrency,
      request: (n) => {
        const ip = nextSyntheticIp();
        if (n % 5 === 0) {
          return postJson(
            '/api/v1/auth/login',
            { email: `stuff-${runStamp}-${n}@example.invalid`, password: 'x', rememberMe: false },
            {},
            ip
          );
        }
        const path = authEndpoints[n % authEndpoints.length];
        return send(path, {
          headers: authHeaders(victim, ip),
          collectBody: false,
        });
      },
    });
    summary.detail = `RL_API per IP tidak terpicu (${fmt(summary.requests)} IP berbeda); throughput dibatasi kapasitas Worker+D1 lokal -> di produksi andalkan WAF/bot management di edge`;
    recordDdos(summary);
  } else {
    console.log('\n[DDOS] Flood terdistribusi dilewati di mode remote (butuh IP sintetis).');
  }

  // 4. Slowloris + koneksi idle.
  await ddosSlowloris(Math.min(Math.max(floodDuration, 5), 15) * 1000);

  // 5. Flood body JSON 2 MB (melebihi batas 1 MB).
  {
    const bigPad = 'A'.repeat(2 * 1024 * 1024);
    const bigBody = JSON.stringify({
      email: `big-${runStamp}@example.invalid`,
      password: 'x',
      rememberMe: false,
      pad: bigPad,
    });
    const summary = await runFlood({
      key: 'large-body',
      label: 'Flood body JSON 2 MB ke POST /api/v1/auth/login (20 request paralel)',
      durationMs: 15_000,
      concurrency: Math.min(20, concurrency),
      maxRequests: 20,
      request: () =>
        send('/api/v1/auth/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'user-agent': UA,
            ...spoofHeaders(nextSyntheticIp()),
          },
          body: bigBody,
          collectBody: false,
        }),
    });
    const all413 = (summary.statuses[413] ?? 0) === summary.requests;
    summary.healthy = summary.healthy && all413;
    summary.detail = all413
      ? 'Seluruh 20 body 2 MB ditolak 413 sebelum rate limiter/D1 (bodyLimit 1 MB).'
      : `HARUSNYA semua 413; status: ${JSON.stringify(summary.statuses)}`;
    recordDdos(summary);
  }

  // 6. Burst 100–300 request serentak ke /api/v1/meta (default 200; IP berbeda).
  {
    const burstCount = Math.min(300, Math.max(100, concurrency * 4));
    const probe = startHealthProbe(100);
    const startedAt = performance.now();
    const results = await Promise.all(
      Array.from({ length: burstCount }, () =>
        send('/api/v1/meta', {
          headers: { 'user-agent': UA, ...spoofHeaders(nextSyntheticIp()) },
          collectBody: false,
        })
      )
    );
    const elapsedMs = performance.now() - startedAt;
    const healthProbe = await probe.stop();
    const statuses = {};
    const errors = {};
    const latencies = [];
    for (const res of results) {
      if (!res.ok) {
        errors[res.error] = (errors[res.error] ?? 0) + 1;
        continue;
      }
      statuses[res.status] = (statuses[res.status] ?? 0) + 1;
      latencies.push(res.ms);
    }
    const alive = await send('/health', { headers: { 'user-agent': UA }, collectBody: false });
    const serverAliveAfter = alive.ok && alive.status === 200;
    const has5xx = Object.keys(statuses).some((s) => Number(s) >= 500);
    const errorCount = Object.values(errors).reduce((sum, n) => sum + n, 0);
    const summary = {
      key: 'burst',
      label: `Burst ${burstCount} request serentak ke GET /api/v1/meta`,
      startedAt: new Date().toISOString(),
      elapsedMs: round(elapsedMs, 1),
      requests: results.length,
      rps: round(results.length / (elapsedMs / 1000), 1),
      statuses,
      errors,
      latencyMs: latencyStats(latencies),
      healthProbe,
      serverAliveAfter,
      healthy: !has5xx && healthProbe.nonOk === 0 && serverAliveAfter,
      detail: `error jaringan ${errorCount} (indikasi batas backlog server lokal; di produksi diserap edge Cloudflare)`,
    };
    recordDdos(summary);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('Simulasi adversarial / DDoS lokal teratur-backend');
  console.log(`Waktu     : ${new Date().toLocaleString('id-ID', { hour12: false })}`);
  console.log(`Target    : ${report.baseUrl} (${report.mode})`);
  console.log(
    `Runtime   : Node ${process.version} | ${report.runtime.os} | ${report.runtime.cores} core`
  );
  if (!isLocal) {
    console.log('\n[PERINGATAN] Mode remote aktif. Gunakan hanya pada target yang berhak Anda uji.');
  }

  await prepareSessions();
  if (loginSetupError) {
    console.log(`\n[ERROR] Persiapan sesi login gagal: ${loginSetupError}`);
  } else {
    console.log(
      `Sesi      : owner1 org="${victim.orgName}" outlet="${victim.outletName}" | owner2 org="${attacker?.orgName}" outlet="${attacker?.outletName}"`
    );
    if (!attackerSaleId) console.log('[warn] sale owner2 tidak ditemukan; uji IDOR sale akan gagal.');
  }

  if (scenario === 'all' || scenario === 'checks') {
    await runChecks();
  }
  if (scenario === 'all' || scenario === 'ddos') {
    await runDdos();
  }

  const failedChecks = checkResults.filter((c) => c.status === 'fail');
  const passedChecks = checkResults.filter((c) => c.status === 'pass').length;
  const noteChecks = checkResults.filter((c) => c.status === 'note').length;
  const unhealthyDdos = report.ddos.filter((d) => !d.healthy);

  console.log('\n=== RINGKASAN ===');
  if (checkResults.length > 0) {
    console.log(
      `Checks : ${passedChecks} lulus, ${failedChecks.length} gagal, ${noteChecks} catatan`
    );
    for (const c of failedChecks) console.log(`  [FAIL] ${c.name}: ${c.detail}`);
  }
  if (report.ddos.length > 0) {
    console.log(`DDoS   : ${report.ddos.length} skenario, ${unhealthyDdos.length} tidak sehat`);
    for (const d of report.ddos) {
      console.log(`  [${d.healthy ? 'OK' : 'FAIL'}] ${d.label}`);
    }
  }
  if (failedChecks.length > 0 || unhealthyDdos.length > 0) {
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
