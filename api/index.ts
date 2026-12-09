// api/index.ts - Vercel Serverless Function Entry Point
// ALL env mutations must happen before any imports that touch process.env
import path from 'path';
import dotenv from 'dotenv';

// Attempt to load .env from root and backend folder if present
try {
  dotenv.config();
  dotenv.config({ path: path.resolve(process.cwd(), 'backend', '.env') });
  dotenv.config({ path: path.resolve(__dirname, '..', 'backend', '.env') });
} catch {
  // Ignore filesystem errors in serverless environments
}

// Step 1: Set DATABASE_URL from any available Vercel/Supabase env var
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL =
    process.env.POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_URL_NON_POOLING;
}

// Step 2: Allow SUPABASE_JWT_SECRET alias if JWT_SECRET is not set separately,
// but never use hardcoded credential fallbacks. Fail closed in production when a
// required secret is missing.
if (!process.env.JWT_SECRET && process.env.SUPABASE_JWT_SECRET) {
  process.env.JWT_SECRET = process.env.SUPABASE_JWT_SECRET;
}
const REQUIRED_PRODUCTION_ENV = [
  'DATABASE_URL',
  'JWT_SECRET',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
];
if (process.env.NODE_ENV === 'production') {
  const missing = REQUIRED_PRODUCTION_ENV.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required production environment variables: ${missing.join(', ')}`,
    );
  }
}


// Step 4: Ensure verified Resend production configuration
if (!process.env.RESEND_API_KEY && process.env.RESEND_KEY) {
  process.env.RESEND_API_KEY = process.env.RESEND_KEY;
}

if (!process.env.RESEND_FROM_EMAIL || process.env.RESEND_FROM_EMAIL.includes('onboarding@resend.dev')) {
  process.env.RESEND_FROM_EMAIL = 'Affy FoodBank <noreply@affyfoodbank.com.ng>';
}

// Step 5: Now import the app (after env is ready)
import 'express-async-errors';
import app from '../backend/src/app';

export default app;
