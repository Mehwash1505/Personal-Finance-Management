const rateLimit = require('express-rate-limit');

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

const RATE_LIMIT_MESSAGE = 'Too many attempts. Please try again later.';

const rateLimitedHandler = (req, res) => {
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((req.rateLimit.resetTime.getTime() - Date.now()) / 1000)
  );

  res.setHeader('Retry-After', String(retryAfterSeconds));
  res.status(429).json({
    message: RATE_LIMIT_MESSAGE,
    code: 'RATE_LIMITED',
    retryAfterSeconds,
  });
};

const createAuthRateLimiter = ({ windowMs, limit }) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitedHandler,
  });

// Every attempt counts, including successful ones, so a successful login cannot reset the budget.
const loginLimiter = createAuthRateLimiter({ windowMs: FIFTEEN_MINUTES_MS, limit: 10 });
const twoFactorLimiter = createAuthRateLimiter({ windowMs: FIFTEEN_MINUTES_MS, limit: 5 });
const registerLimiter = createAuthRateLimiter({ windowMs: ONE_HOUR_MS, limit: 5 });

module.exports = {
  createAuthRateLimiter,
  loginLimiter,
  twoFactorLimiter,
  registerLimiter,
  RATE_LIMIT_MESSAGE,
};
