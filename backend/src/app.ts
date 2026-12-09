// backend/src/app.ts
import 'express-async-errors';
import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';

// Routes
import authRouter from './routes/auth';
import productRouter from './routes/products';
import meRouter from './routes/me';
import walletRouter from './routes/wallet';
import packageRouter from './routes/package';
import savingsRouter from './routes/savings';
import paymentRouter from './routes/payments';
import adminRouter from './routes/admin';
import emailRouter from './routes/email';
import ordersRouter from './routes/orders';
import zonesRouter from './routes/zones';
import { adpRouter } from './routes/adp';

// Middleware
import errorHandler from './middleware/errorHandler';

// Load environment variables from any accessible .env file
dotenv.config();
import path from 'path';
try {
  dotenv.config({ path: path.resolve(process.cwd(), 'backend', '.env') });
  dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
  dotenv.config({ path: path.resolve(__dirname, '..', '..', 'backend', '.env') });
} catch {}

if (!process.env.RESEND_API_KEY && process.env.RESEND_KEY) {
  process.env.RESEND_API_KEY = process.env.RESEND_KEY;
}
if (!process.env.RESEND_FROM_EMAIL || process.env.RESEND_FROM_EMAIL.includes('onboarding@resend.dev')) {
  process.env.RESEND_FROM_EMAIL = 'Affy FoodBank <noreply@affyfoodbank.com.ng>';
}
// No hardcoded credential fallbacks. Production must provide SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY and JWT_SECRET explicitly; missing values fail closed.


// Enable JSON serialization of BigInt fields returned by Prisma
(BigInt.prototype as any).toJSON = function () {
  const int = Number(this);
  return Number.isSafeInteger(int) ? int : this.toString();
};

const app = express();

const DEFAULT_ALLOWED_ORIGINS = [
  'https://www.affyfoodbank.com.ng',
  'https://affyfoodbank.com.ng',
];

function getAllowedOrigins(): string[] {
  const configured = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]));
}

// ─── Global Middlewares ────────────────────────────────────────────────────────
app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      // Same-origin/server-to-server requests have no Origin header.
      if (!origin) return callback(null, true);

      const normalized = origin.replace(/\/$/, '');
      const allowed = getAllowedOrigins();
      const isDevOrigin =
        process.env.NODE_ENV !== 'production' &&
        (origin.includes('localhost') ||
          origin.includes('127.0.0.1') ||
          origin.endsWith('.vercel.app'));
      const isPreviewOrigin =
        process.env.VERCEL_ENV === 'preview' &&
        origin.endsWith('.vercel.app');

      if (allowed.includes(normalized) || isDevOrigin || isPreviewOrigin) {
        return callback(null, true);
      }
      // Omit CORS headers instead of throwing; the browser blocks the response.
      return callback(null, false);
    },
    credentials: true,
  }),
);

app.use(express.json());
app.use(cookieParser());
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// ─── Path Normalization ────────────────────────────────────────────────────────
// If proxy or serverless strips /api from /api/v1/...
app.use((req, _res, next) => {
  if (req.url.startsWith('/v1/')) {
    req.url = '/api' + req.url;
  }
  next();
});

// ─── API Routes ────────────────────────────────────────────────────────────────
const API = '/api/v1';

// Unified Auth routes (supports /api/auth, /auth, /api/v1/auth)
app.use(['/api/auth', '/auth', `${API}/auth`], authRouter);
app.use(`${API}/products`, productRouter);
app.use(`${API}/me`, meRouter);
app.use(`${API}/wallet`, walletRouter);
app.use(`${API}/packages`, packageRouter);
app.use(`${API}/savings`, savingsRouter);
app.use(`${API}/payments`, paymentRouter);
app.use(`${API}/orders`, ordersRouter);
app.use(`${API}/me/orders`, ordersRouter);
app.use(`${API}/admin`, adminRouter);
app.use(`${API}/email`, emailRouter);
app.use([`${API}/zones`, '/api/zones', '/zones'], zonesRouter);
app.use([`${API}/adp`, '/api/adp', '/adp'], adpRouter);

// Public units endpoint
app.get(['/units', '/api/units', `${API}/units`], async (_req: Request, res: Response) => {
  const { supabaseAdmin } = await import('./services/supabase-admin.service');
  if (supabaseAdmin) {
    const { data } = await supabaseAdmin.from('Unit').select('*').order('name');
    if (data && data.length > 0) {
      return res.json(data.map((u: any) => ({
        id: u.id,
        name: u.name,
        symbol: u.symbol ?? null,
        created_at: u.createdAt ?? '',
        updated_at: u.updatedAt ?? '',
      })));
    }
  }
  res.json([]);
});

// Public delivery fee endpoint for customer checkout
app.get(['/delivery-fee', '/api/delivery-fee', `${API}/delivery-fee`], async (_req: Request, res: Response) => {
  const { getDeliveryFeeConfig } = await import('./services/deliveryFee.service');
  res.json(await getDeliveryFeeConfig());
});

// ─── Health Check ──────────────────────────────────────────────────────────────
app.get(['/health', '/api/health', '/api/v1/health'], (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'not set',
  });
});

// ─── Diagnostics (safe — no secrets or infrastructure details exposed) ────────
app.get(['/api/v1/diagnostics', '/api/diagnostics'], async (_req: Request, res: Response) => {
  let dbPing: string;
  try {
    const prisma = (await import('./prisma/client')).default;
    await (prisma as any).$queryRaw`SELECT 1`;
    dbPing = 'connected';
  } catch {
    dbPing = 'unavailable';
  }
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    database: dbPing,
  });
});

// ─── 404 Catch-all ─────────────────────────────────────────────────────────────
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not Found', code: 'NOT_FOUND' });
});

// ─── Central Error Handler ─────────────────────────────────────────────────────
// Must be registered LAST – after all routes
app.use(errorHandler);

export default app;
