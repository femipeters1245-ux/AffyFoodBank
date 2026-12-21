// backend/src/routes/auth.ts
import { Router } from 'express';
import { createRateLimiter } from '../middleware/rateLimit';
import {
  sendOtp,
  verifyOtp,
  getSession,
  logout,
  sendSignupOtp,
  verifySignupOtp,
  sendLoginOtp,
  verifyLoginOtp,
  register,
  login,
  requestPasswordReset,
  resetPassword,
} from '../controllers/auth.controller';

const router = Router();

const authRateLimit = createRateLimiter({
  keyPrefix: 'auth-login-reg',
  windowMs: 60_000,
  max: 20,
  message: 'Too many authentication attempts. Please wait a minute and try again.',
});

const otpRateLimit = createRateLimiter({
  keyPrefix: 'auth-otp',
  windowMs: 60_000,
  max: 10,
  message: 'Too many OTP requests. Please wait a minute and try again.',
});

// ─── Resend Direct OTP Endpoints (Native Independent Auth Flow) ───────────────
router.post('/send-otp', otpRateLimit, sendOtp);
router.post('/verify-otp', otpRateLimit, verifyOtp);
router.get('/session', getSession);
router.post('/logout', logout);

// ─── Specific Purpose OTP Endpoints ───────────────────────────────────────────
router.post('/send-signup-otp', otpRateLimit, sendSignupOtp);
router.post('/verify-signup-otp', otpRateLimit, verifySignupOtp);
router.post('/send-login-otp', otpRateLimit, sendLoginOtp);
router.post('/verify-login-otp', otpRateLimit, verifyLoginOtp);

// ─── Nested Legacy Routes (Backward Compatibility) ───────────────────────────
router.post('/otp/send-signup-otp', otpRateLimit, sendSignupOtp);
router.post('/otp/verify-signup-otp', otpRateLimit, verifySignupOtp);
router.post('/otp/send-login-otp', otpRateLimit, sendLoginOtp);
router.post('/otp/verify-login-otp', otpRateLimit, verifyLoginOtp);

// ─── Standard Auth Endpoints ──────────────────────────────────────────────────
router.post('/register', authRateLimit, register);
router.post('/login', authRateLimit, login);
router.post('/password-reset-request', otpRateLimit, requestPasswordReset);
router.post('/password-reset', otpRateLimit, resetPassword);

export default router;
