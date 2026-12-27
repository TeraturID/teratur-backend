import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { ZodError } from 'zod';
import { ZodError as ZodV4Error } from 'zod/v4';
import type { AppEnv, Bindings } from './types/hono.js';
import { createDb, dbStorage } from './db/client.js';
import { runSeed } from './db/seed.js';
import { HttpError } from './middleware/errorHandler.js';
import { botGuard } from './middleware/botGuard.js';
import { apiBodyLimit } from './middleware/bodyLimit.js';
import { rateLimit } from './middleware/rateLimit.js';
import { timingSafeEqualString } from './lib/timingSafe.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { meRouter } from './modules/me/me.routes.js';
import { organizationsRouter } from './modules/organizations/organizations.routes.js';
import { outletsRouter } from './modules/outlets/outlets.routes.js';
import { warehousesRouter, warehouseSingleRouter } from './modules/warehouses/warehouses.routes.js';
import { billingRouter } from './modules/billing/billing.routes.js';
import { suppliersRouter } from './modules/suppliers/suppliers.routes.js';
import { ingredientsRouter } from './modules/ingredients/ingredients.routes.js';
import { productsRouter } from './modules/products/products.routes.js';
import { inventoryRouter } from './modules/inventory/inventory.routes.js';
import { salesRouter } from './modules/sales/sales.routes.js';
import { expensesRouter } from './modules/expenses/expenses.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { transfersRouter } from './modules/transfers/transfers.routes.js';
import { opnamesRouter } from './modules/opnames/opnames.routes.js';
import { wastesRouter } from './modules/wastes/wastes.routes.js';
import { staffRouter } from './modules/staff/staff.routes.js';
import { shiftsRouter } from './modules/shifts/shifts.routes.js';
import { payrollRouter } from './modules/payroll/payroll.routes.js';
import { aiRouter } from './modules/ai/ai.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { posRouter } from './modules/pos/pos.routes.js';

const app = new Hono<AppEnv>();

const notFoundBody = (requestId: string | undefined) => ({
  error: {
    code: 'NOT_FOUND',
    message: 'Endpoint tidak ditemukan',
  },
  requestId: requestId ?? 'unknown',
});

const isDocsEnabled = (env: Bindings): boolean => env.ENABLE_API_DOCS === 'true';

// Seed demo hanya boleh aktif di non-produksi yang secara eksplisit menyalakan SEED_DEMO.
const isSeedEndpointEnabled = (env: Bindings): boolean =>
  env.SEED_DEMO === 'true' && env.NODE_ENV !== 'production';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

// 1. Request ID + header anti-indexing (tanpa menyentuh D1).
//    X-Request-Id dari klien hanya dipakai bila formatnya aman; selain itu dibuat UUID baru.
app.use('*', async (c, next) => {
  const incomingReqId = c.req.header('x-request-id')?.trim();
  const reqId =
    incomingReqId && REQUEST_ID_PATTERN.test(incomingReqId)
      ? incomingReqId
      : crypto.randomUUID();
  c.set('requestId', reqId);
  c.header('x-request-id', reqId);
  c.header('x-robots-tag', 'noindex, nofollow');
  await next();
});

// 2. Kecualikan /docs dari secureHeaders() agar CDN Scalar tidak diblokir CSP
app.use('*', async (c, next) => {
  if (c.req.path === '/docs') {
    return next();
  }
  return secureHeaders()(c, next);
});

// 3. CORS (preflight OPTIONS dijawab lebih awal, tidak menghitung rate limit / D1)
app.use('*', async (c, next) => {
  const origins = (c.env.CORS_ORIGINS || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const corsMiddleware = cors({
    origin: origins.length === 1 ? origins[0]! : origins,
    credentials: true,
  });

  return corsMiddleware(c, next);
});

// 4. robots.txt statis: API tidak untuk di-crawl (sebelum bot guard & rate limit)
app.get('/robots.txt', (c) => {
  return c.text('User-agent: *\nDisallow: /\n', 200, {
    'Cache-Control': 'public, max-age=86400',
  });
});

// 5. Blokir crawler AI / scraper / bot pencari sebelum rate limit dan D1
app.use('*', botGuard);

// 6. Batasi ukuran body /api/* (1 MB) sebelum rate limiter membaca body & sebelum D1.
app.use('/api/*', apiBodyLimit);

// 7. Rate limit aplikasi (Cloudflare Rate Limiting binding, tanpa D1/KV)
app.use('*', rateLimit);

// 8. API docs dimuat lazy dan hanya tersedia bila ENABLE_API_DOCS === "true"
//    (default nonaktif di produksi; tidak membebani cold start Worker).
type OpenApiDocument = ReturnType<
  (typeof import('./docs/openapi.js'))['generateOpenApiDocument']
>;
let openApiDocumentPromise: Promise<OpenApiDocument> | null = null;

const getOpenApiDocument = (): Promise<OpenApiDocument> => {
  if (!openApiDocumentPromise) {
    openApiDocumentPromise = import('./docs/openapi.js')
      .then((mod) => mod.generateOpenApiDocument())
      .catch((err) => {
        openApiDocumentPromise = null;
        throw err;
      });
  }
  return openApiDocumentPromise;
};

app.get('/openapi.json', async (c) => {
  if (!isDocsEnabled(c.env)) {
    return c.json(notFoundBody(c.get('requestId')), 404);
  }
  return c.json(await getOpenApiDocument());
});

app.get('/docs', async (c) => {
  if (!isDocsEnabled(c.env)) {
    return c.json(notFoundBody(c.get('requestId')), 404);
  }
  return c.html(`<!doctype html>
<html>
  <head>
    <title>Teratur Backend API Docs</title>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body>
    <script
      id="api-reference"
      data-url="/openapi.json"
    ></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>`);
});

// 9. Request-scoped Drizzle D1 hanya untuk route /api/* (health & 404 tidak membuka D1)
app.use('/api/*', async (c, next) => {
  const db = createDb(c.env.DB);
  c.set('db', db);
  c.header('Cache-Control', 'no-store');
  await dbStorage.run(db, next);
});

// Healthcheck
app.get('/healthz', (c) => {
  return c.json({ status: 'ok', ts: new Date().toISOString() });
});

app.get('/health', (c) => {
  return c.json({ status: 'ok', ts: new Date().toISOString() });
});

// API v1 routes
const v1 = new Hono<AppEnv>();

v1.get('/meta', (c) => {
  return c.json({
    data: {
      timezone: c.env.APP_TZ || 'Asia/Makassar',
      currency: 'IDR',
      apiVersion: 'v1',
    },
    requestId: c.get('requestId'),
  });
});

v1.route('/auth', authRouter);
v1.route('/me', meRouter);
v1.route('/organizations', organizationsRouter);
v1.route('/outlets', outletsRouter);
v1.route('/outlets/:outletId/warehouses', warehousesRouter);
v1.route('/warehouses', warehouseSingleRouter);
v1.route('/billing', billingRouter);
v1.route('/suppliers', suppliersRouter);
v1.route('/ingredients', ingredientsRouter);
v1.route('/products', productsRouter);
v1.route('/inventory', inventoryRouter);
v1.route('/sales', salesRouter);
v1.route('/expenses', expensesRouter);
v1.route('/dashboard', dashboardRouter);
v1.route('/transfers', transfersRouter);
v1.route('/opnames', opnamesRouter);
v1.route('/wastes', wastesRouter);
v1.route('/staff', staffRouter);
v1.route('/shifts', shiftsRouter);
v1.route('/payroll', payrollRouter);
v1.route('/ai', aiRouter);
v1.route('/reports', reportsRouter);
v1.route('/pos', posRouter);
v1.post('/dev/seed', async (c) => {
  if (!isSeedEndpointEnabled(c.env)) {
    return c.json(notFoundBody(c.get('requestId')), 404);
  }

  const expectedSecret = c.env.SEED_SECRET;
  const providedSecret = c.req.header('x-seed-secret');
  if (
    !expectedSecret ||
    !providedSecret ||
    !timingSafeEqualString(providedSecret, expectedSecret)
  ) {
    return c.json(
      {
        error: {
          code: 'UNAUTHORIZED',
          message: 'Seed secret tidak valid',
        },
        requestId: c.get('requestId'),
      },
      401
    );
  }

  const db = c.get('db');
  const result = await runSeed(db);

  return c.json({
    data: result,
    requestId: c.get('requestId'),
  });
});

app.route('/api/v1', v1);
app.route('/api', v1);

// 404 handler
app.notFound((c) => {
  return c.json(notFoundBody(c.get('requestId')), 404);
});

// Global error handler
app.onError((err, c) => {
  const reqId = c.get('requestId') ?? 'unknown';

  if (err instanceof HttpError) {
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
        requestId: reqId,
      },
      err.statusCode as 400
    );
  }

  if (err instanceof ZodError || err instanceof ZodV4Error) {
    return c.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Data request tidak valid',
          details: err.issues.map((e) => ({
            path: e.path.join('.'),
            message: e.message,
          })),
        },
        requestId: reqId,
      },
      400
    );
  }

  // Body JSON rusak / kosong adalah kesalahan klien (400), bukan error server (500).
  if (err instanceof SyntaxError || (err instanceof Error && err.name === 'SyntaxError')) {
    return c.json(
      {
        error: {
          code: 'INVALID_JSON',
          message: 'Body request bukan JSON yang valid',
        },
        requestId: reqId,
      },
      400
    );
  }

  console.error(JSON.stringify({ level: 'error', requestId: reqId, message: err.message, stack: err.stack }));

  return c.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Terjadi kesalahan pada server',
      },
      requestId: reqId,
    },
    500
  );
});

export default app;
