
const dotenv = require('dotenv');
const path = require('path');
const crypto = require('crypto');
const { assertRequiredSecrets } = require('./config/env.js');

// Load environment variables first
if (process.env.NODE_ENV !== 'production') {
  dotenv.config({ path: path.resolve(__dirname, '../.env') });
} else {
  dotenv.config();
}

// DNS workaround for local MongoDB Atlas SRV resolution
// Must run before importing Mongoose or database modules
if (process.env.NODE_ENV !== 'production') {
  const dns = require('dns');
  dns.setServers(['8.8.8.8', '8.8.4.4']);
  console.log('Local DNS configured to use Google DNS');
}

// Import remaining modules
const express = require('express');
const cors = require('cors');
const connectDB = require('./db.js');
const transactionRoutes = require('./routes/transactionRoutes');
const goalRoutes = require('./routes/goalRoutes');
const billRoutes = require('./routes/billRoutes');
const investmentRoutes = require('./routes/investmentRoutes');
const { runChecks } = require('./services/notificationService');
const userRoutes = require('./routes/userRoutes');
const plaidRoutes = require('./routes/plaidRoutes');
const budgetRoutes = require('./routes/budgetRoutes');
const { setupTransporter } = require('./config/mailer.js');
const { startCronJobs } = require('./services/cronJobs.js');
const aiRoutes = require('./routes/aiRoutes');
const aaRoutes = require('./routes/aaRoutes');

const isTest = process.env.NODE_ENV === 'test';

// Connect to database
if (!isTest) {
  connectDB();
}

const app = express();

// CORS configuration
const allowedOrigins = [
  'https://veritas-main-personal-finance-management.onrender.com',
  'http://localhost:3000',
];

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      console.log('CORS blocked origin:', origin);
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['X-Bank-Data-Status'],
};

app.use(cors(corsOptions));

app.set('trust proxy', 1);

// Middleware
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

app.use(express.json({ limit: '3mb' }));

const createRateLimiter = ({ windowMs, max, message }) => {
  const hits = new Map();

  return (req, res, next) => {
    const now = Date.now();

    if (hits.size > 5000) {
      for (const [key, entry] of hits) {
        if (now - entry.start > windowMs) hits.delete(key);
      }
    }

    const entry = hits.get(req.ip);

    if (!entry || now - entry.start > windowMs) {
      hits.set(req.ip, { start: now, count: 1 });
      return next();
    }

    entry.count += 1;

    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.start + windowMs - now) / 1000));
      return res.status(429).json({ message });
    }

    next();
  };
};

// Root endpoint
app.get('/', (req, res) => {
  res.status(200).json({
    status: 'OK',
    message: 'PFM Backend API is running',
    endpoints: {
      health: '/health',
      users: '/api/users',
      plaid: '/api/plaid',
      budgets: '/api/budgets',
      transactions: '/api/transactions',
      goals: '/api/goals'
    }
  });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'OK',
    message: 'Server is running'
  });
});

// Define the port
const PORT = process.env.PORT || 5000;

// Routes
app.use(
  '/api/aa/verify-consent',
  createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: 'Too many OTP attempts. Please try again later.',
  })
);
app.use(
  '/api/ai/ask',
  createRateLimiter({
    windowMs: 60 * 1000,
    max: 10,
    message: 'Too many AI requests. Please slow down.',
  })
);

app.use('/api/users', userRoutes);
app.use('/api/plaid', plaidRoutes);
app.use('/api/budgets', budgetRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/goals', goalRoutes);
app.use('/api/bills', billRoutes);
app.use('/api/investments', investmentRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/aa', aaRoutes);

const requireJobSecret = (req, res, next) => {
  const expected = process.env.ADMIN_JOB_SECRET;

  if (!expected) {
    return res.status(404).json({ message: 'Not found' });
  }

  const provided = Buffer.from(req.get('x-admin-job-secret') || '');
  const expectedBuffer = Buffer.from(expected);

  if (
    provided.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(provided, expectedBuffer)
  ) {
    return res.status(401).json({ message: 'Unauthorized' });
  }

  next();
};

app.get('/api/test-notifications', requireJobSecret, async (req, res) => {
  console.log('Manually triggering notification checks...');

  try {
    await runChecks();
    res.status(200).send(
      'Notification checks triggered successfully! Check your backend console.'
    );
  } catch (error) {
    console.error('ERROR IN /api/test-notifications');
    console.error(error);
    res.status(500).send('Error triggering checks.');
  }
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const status = err.status || err.statusCode || 500;
  console.error('Unhandled error:', err.message);

  res.status(status).json({
    message: status < 500 ? err.message : 'Server Error',
  });
});

if (!isTest) {
  assertRequiredSecrets();
}

// Start server (skipped in tests: no listener, mailer, or cron jobs)
const server = isTest
  ? null
  : app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server is running on port ${PORT}`);

      setupTransporter().then(() => {
        startCronJobs();
      });
    });

module.exports = { app, server };
