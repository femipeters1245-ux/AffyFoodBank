// backend/src/middleware/rateLimit.ts
import { Request, Response, NextFunction } from 'express';

interface WindowEntry {
  count: number;
  resetAt: number;
}

/**
 * Lightweight in-memory sliding-window rate limiter per IP + route key.
 * Suitable for single-instance/serverless burst protection.
 */
export function createRateLimiter(options: {
  keyPrefix: string;
  windowMs: number;
  max: number;
  message?: string;
}) {
  const store = new Map<string, WindowEntry>();
  const { keyPrefix, windowMs, max, message = 'Too many requests. Please try again shortly.' } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    // Allow automated unit/integration test suites to run without tripping IP limits
    if (process.env.NODE_ENV === 'test') {
      return next();
    }

    const clientIp = (req.ip || req.headers['x-forwarded-for'] || 'unknown')
      .toString()
      .split(',')[0]
      .trim();
    const key = `${keyPrefix}:${clientIp}`;
    const now = Date.now();

    const entry = store.get(key);
    if (!entry || entry.resetAt <= now) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    entry.count += 1;
    if (entry.count > max) {
      res.status(429).json({
        status: 'error',
        message,
      });
      return;
    }

    next();
  };
}
