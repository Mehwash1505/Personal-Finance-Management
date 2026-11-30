// File: backend/__tests__/authRateLimit.test.js
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const speakeasy = require('speakeasy');
const { app } = require('../server');
const User = require('../models/User.js');
const { createAuthRateLimiter, RATE_LIMIT_MESSAGE } = require('../middlewares/authRateLimit');

jest.mock('../services/notificationService', () => ({
  runChecks: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../models/User.js', () => ({
  findById: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
}));

const PASSWORD = 'correct-horse-battery';
const USER_ID = '507f1f77bcf86cd799439011';
const TOTP_SECRET = speakeasy.generateSecret({ length: 20 }).base32;
const passwordHash = bcrypt.hashSync(PASSWORD, 4);

const existingUser = () => ({
  _id: USER_ID,
  id: USER_ID,
  name: 'Test User',
  email: 'user@example.com',
  password: passwordHash,
  isTwoFactorEnabled: false,
  notificationPreferences: {},
});

const from = (ip) => ({ 'X-Forwarded-For': ip });

const expectRateLimited = (res) => {
  expect(res.status).toBe(429);
  expect(res.body).toEqual({
    message: RATE_LIMIT_MESSAGE,
    code: 'RATE_LIMITED',
    retryAfterSeconds: expect.any(Number),
  });
  expect(res.headers['retry-after']).toMatch(/^\d+$/);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  jest.clearAllMocks();
  User.findOne.mockResolvedValue(null);
  User.findById.mockResolvedValue(null);
  User.create.mockImplementation(async (doc) => ({ ...doc, _id: USER_ID, id: USER_ID }));
});

describe('createAuthRateLimiter', () => {
  const buildApp = (options) => {
    const testApp = express();
    testApp.set('trust proxy', 1);
    testApp.post('/limited', createAuthRateLimiter(options), (req, res) => res.json({ ok: true }));
    return testApp;
  };

  it('allows requests up to the limit and rejects the next one', async () => {
    const testApp = buildApp({ windowMs: 60_000, limit: 2 });

    expect((await request(testApp).post('/limited').set(from('192.0.2.1'))).status).toBe(200);
    expect((await request(testApp).post('/limited').set(from('192.0.2.1'))).status).toBe(200);
    expectRateLimited(await request(testApp).post('/limited').set(from('192.0.2.1')));
  });

  it('resets the budget once the window has elapsed', async () => {
    const testApp = buildApp({ windowMs: 300, limit: 1 });

    expect((await request(testApp).post('/limited').set(from('192.0.2.2'))).status).toBe(200);
    expectRateLimited(await request(testApp).post('/limited').set(from('192.0.2.2')));

    await sleep(350);

    expect((await request(testApp).post('/limited').set(from('192.0.2.2'))).status).toBe(200);
  });

  it('tracks each client IP separately', async () => {
    const testApp = buildApp({ windowMs: 60_000, limit: 1 });

    expect((await request(testApp).post('/limited').set(from('192.0.2.3'))).status).toBe(200);
    expectRateLimited(await request(testApp).post('/limited').set(from('192.0.2.3')));
    expect((await request(testApp).post('/limited').set(from('192.0.2.4'))).status).toBe(200);
  });

  it('reports a positive Retry-After within the window', async () => {
    const testApp = buildApp({ windowMs: 60_000, limit: 1 });

    await request(testApp).post('/limited').set(from('192.0.2.5'));
    const res = await request(testApp).post('/limited').set(from('192.0.2.5'));

    expectRateLimited(res);
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(res.body.retryAfterSeconds).toBe(retryAfter);
  });
});

describe('POST /api/users/login', () => {
  it('allows 10 attempts per window and blocks the 11th before any account lookup', async () => {
    const ip = '198.51.100.10';

    for (let i = 0; i < 10; i += 1) {
      const res = await request(app)
        .post('/api/users/login')
        .set(from(ip))
        .send({ email: 'nobody@example.com', password: 'wrong-password' });
      expect(res.status).toBe(400);
    }
    expect(User.findOne).toHaveBeenCalledTimes(10);

    User.findOne.mockClear();
    expectRateLimited(
      await request(app)
        .post('/api/users/login')
        .set(from(ip))
        .send({ email: 'nobody@example.com', password: 'wrong-password' })
    );
    expect(User.findOne).not.toHaveBeenCalled();
  });

  it('returns the same 429 body whether or not the account exists', async () => {
    const ip = '198.51.100.11';

    for (let i = 0; i < 10; i += 1) {
      await request(app)
        .post('/api/users/login')
        .set(from(ip))
        .send({ email: 'unknown@example.com', password: 'wrong-password' });
    }

    User.findOne.mockResolvedValue(existingUser());
    const knownAccount = await request(app)
      .post('/api/users/login')
      .set(from(ip))
      .send({ email: 'user@example.com', password: 'wrong-password' });

    User.findOne.mockResolvedValue(null);
    const unknownAccount = await request(app)
      .post('/api/users/login')
      .set(from(ip))
      .send({ email: 'unknown@example.com', password: 'wrong-password' });

    expectRateLimited(knownAccount);
    expectRateLimited(unknownAccount);
    expect(knownAccount.body).toEqual(unknownAccount.body);
  });

  it('counts successful logins toward the limit so they cannot reset the budget', async () => {
    const ip = '198.51.100.12';
    User.findOne.mockResolvedValue(existingUser());

    for (let i = 0; i < 10; i += 1) {
      const res = await request(app)
        .post('/api/users/login')
        .set(from(ip))
        .send({ email: 'user@example.com', password: PASSWORD });
      expect(res.status).toBe(200);
    }

    expectRateLimited(
      await request(app)
        .post('/api/users/login')
        .set(from(ip))
        .send({ email: 'user@example.com', password: PASSWORD })
    );
  });

  it('returns the normal login payload for a valid request', async () => {
    User.findOne.mockResolvedValue(existingUser());

    const res = await request(app)
      .post('/api/users/login')
      .set(from('198.51.100.13'))
      .send({ email: 'user@example.com', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ _id: USER_ID, email: 'user@example.com', name: 'Test User' });
    expect(typeof res.body.token).toBe('string');
  });
});

describe('POST /api/users/register', () => {
  const payload = { name: 'New User', email: 'new@example.com', password: 'long-enough-password' };

  it('allows 5 registrations per hour per IP and blocks the 6th', async () => {
    const ip = '198.51.100.20';

    const first = await request(app).post('/api/users/register').set(from(ip)).send(payload);
    expect(first.status).toBe(201);

    for (let i = 1; i < 5; i += 1) {
      const res = await request(app).post('/api/users/register').set(from(ip)).send(payload);
      expect(res.status).not.toBe(429);
    }

    User.findOne.mockClear();
    expectRateLimited(await request(app).post('/api/users/register').set(from(ip)).send(payload));
    expect(User.findOne).not.toHaveBeenCalled();
  });
});

describe('POST /api/users/login/verify-2fa', () => {
  const twoFactorUser = () => ({
    ...existingUser(),
    isTwoFactorEnabled: true,
    twoFactorSecret: { base32: TOTP_SECRET },
    save: jest.fn().mockResolvedValue(undefined),
  });
  const tempToken = jwt.sign({ id: USER_ID, is2FAPending: true }, process.env.JWT_SECRET, {
    expiresIn: '5m',
  });
  const validCode = () => speakeasy.totp({ secret: TOTP_SECRET, encoding: 'base32' });

  it('accepts valid codes and blocks the 6th attempt in the window', async () => {
    const ip = '198.51.100.30';
    User.findById.mockImplementation(async () => twoFactorUser());

    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .post('/api/users/login/verify-2fa')
        .set(from(ip))
        .send({ tempToken, token: validCode() });
      expect(res.status).toBe(200);
      expect(res.body.token).toEqual(expect.any(String));
    }

    User.findById.mockClear();
    expectRateLimited(
      await request(app)
        .post('/api/users/login/verify-2fa')
        .set(from(ip))
        .send({ tempToken, token: validCode() })
    );
    expect(User.findById).not.toHaveBeenCalled();
  });

  it('counts failed codes toward the limit', async () => {
    const ip = '198.51.100.31';
    User.findById.mockResolvedValue(twoFactorUser());

    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .post('/api/users/login/verify-2fa')
        .set(from(ip))
        .send({ tempToken, token: '000000' });
      expect(res.status).toBe(400);
    }

    expectRateLimited(
      await request(app)
        .post('/api/users/login/verify-2fa')
        .set(from(ip))
        .send({ tempToken, token: validCode() })
    );
  });
});

describe('unrelated routes', () => {
  it('does not apply the auth limits to the health endpoint', async () => {
    for (let i = 0; i < 25; i += 1) {
      expect((await request(app).get('/health').set(from('198.51.100.40'))).status).toBe(200);
    }
  });
});
