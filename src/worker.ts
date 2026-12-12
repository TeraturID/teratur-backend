import './docs/zodOpenapi.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { createDb, dbStorage } from './db/client.js';
import { runSeed } from './db/seed.js';
import { ZodError } from 'zod';
import { ZodError as ZodV4Error } from 'zod/v4';
import type { AppEnv } from './types/hono.js';
import { createDb, dbStorage } from './db/client.js';
import { HttpError } from './middleware/errorHandler.js';
import { generateOpenApiDocument } from './docs/openapi.js';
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

i// 2. Kecualikan /docs dari secureHeaders() agar CDN Scalar tidak diblokir CSP
app.use('*', async (c, next) => {
  if (c.req.path === '/docs') {
    return next();
  }
  return secureHeaders()(c, next);
});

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

// 3. Daftarkan endpoint docs sebelum middleware D1 agar tidak membebani Worker
const openApiDocument = generateOpenApiDocument();

app.get('/openapi.json', (c) => {
  return c.json(openApiDocument);
});

app.get('/docs', (c) => {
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


// Request ID & Drizzle D1 request-scoped storage
app.use('*', async (c, next) => {
  const reqId = c.req.header('x-request-id') || crypto.randomUUID();
  const db = createDb(c.env.DB);
  c.set('requestId', reqId);
  c.set('db', db);
  c.header('x-request-id', reqId);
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
  const secret = c.req.header('x-seed-secret');
  if (!secret || secret !== c.env.JWT_ACCESS_SECRET) {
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
  return c.json(
    {
      error: {
        code: 'NOT_FOUND',
        message: 'Endpoint tidak ditemukan',
      },
      requestId: c.get('requestId') ?? 'unknown',
    },
    404
  );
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

