// File: backend/__tests__/securityHotfixes.test.js
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, server } = require('../server');

jest.mock('../services/notificationService', () => ({
  runChecks: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../models/User.js', () => ({
  findById: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
}));

jest.mock('../models/Goal.js', () => ({
  find: jest.fn(),
  create: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));

const { runChecks } = require('../services/notificationService');
const User = require('../models/User.js');
const Goal = require('../models/Goal.js');
const bcrypt = require('bcryptjs');
const speakeasy = require('speakeasy');

const JOB_SECRET = 'test-job-secret-value';
const OWNER_ID = '507f1f77bcf86cd799439011';
const GOAL_ID = '607f1f77bcf86cd799439022';
const PASSWORD = 'correct-password';
const TOTP_SECRET = speakeasy.generateSecret({ length: 20 }).base32;

const authHeader = (id) => `Bearer ${jwt.sign({ id }, process.env.JWT_SECRET)}`;

const makeQuery = (doc) => {
  const query = Promise.resolve(doc);
  query.select = jest.fn(() => Promise.resolve(doc));
  return query;
};

const makeUserDoc = (overrides = {}) => ({
  _id: OWNER_ID,
  id: OWNER_ID,
  email: 'owner@example.com',
  name: 'Owner',
  password: bcrypt.hashSync(PASSWORD, 4),
  isTwoFactorEnabled: false,
  twoFactorSecret: undefined,
  save: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

const currentTotp = () => speakeasy.totp({ secret: TOTP_SECRET, encoding: 'base32' });

const wrongTotp = () => (currentTotp() === '000000' ? '111111' : '000000');

beforeAll(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
});

beforeEach(() => {
  User.findById.mockImplementation(() => makeQuery(makeUserDoc()));
});

afterAll(() => {
  server?.close();
});

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  delete process.env.ADMIN_JOB_SECRET;
});

describe('GET /api/test-notifications', () => {
  it('returns 404 when no job secret is configured', async () => {
    const res = await request(app).get('/api/test-notifications');

    expect(res.statusCode).toEqual(404);
    expect(runChecks).not.toHaveBeenCalled();
  });

  it('returns 401 when the secret header is missing', async () => {
    process.env.ADMIN_JOB_SECRET = JOB_SECRET;

    const res = await request(app).get('/api/test-notifications');

    expect(res.statusCode).toEqual(401);
    expect(runChecks).not.toHaveBeenCalled();
  });

  it('returns 401 when the secret header is wrong', async () => {
    process.env.ADMIN_JOB_SECRET = JOB_SECRET;

    const res = await request(app)
      .get('/api/test-notifications')
      .set('x-admin-job-secret', 'wrong-secret');

    expect(res.statusCode).toEqual(401);
    expect(runChecks).not.toHaveBeenCalled();
  });

  it('runs the checks when the correct secret is supplied', async () => {
    process.env.ADMIN_JOB_SECRET = JOB_SECRET;

    const res = await request(app)
      .get('/api/test-notifications')
      .set('x-admin-job-secret', JOB_SECRET);

    expect(res.statusCode).toEqual(200);
    expect(runChecks).toHaveBeenCalledTimes(1);
  });
});

describe('PUT /api/goals/:id ownership', () => {
  it('scopes the update query to the requesting user', async () => {
    Goal.findOneAndUpdate.mockResolvedValue({ _id: GOAL_ID, name: 'Trip' });

    await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ name: 'Trip' });

    expect(Goal.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: GOAL_ID, user: OWNER_ID },
      expect.any(Object),
      expect.any(Object)
    );
  });

  it('returns 404 when the goal belongs to another user', async () => {
    Goal.findOneAndUpdate.mockResolvedValue(null);

    const res = await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ targetAmount: 1 });

    expect(res.statusCode).toEqual(404);
  });

  it('returns 404 when the goal does not exist', async () => {
    Goal.findOneAndUpdate.mockResolvedValue(null);

    const res = await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ name: 'Missing' });

    expect(res.statusCode).toEqual(404);
  });

  it('ignores the user field so a goal cannot be reassigned', async () => {
    Goal.findOneAndUpdate.mockResolvedValue({ _id: GOAL_ID });
    const OTHER_USER_ID = '707f1f77bcf86cd799439033';

    await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ user: OTHER_USER_ID, name: 'Renamed' });

    const [, update] = Goal.findOneAndUpdate.mock.calls[0];
    expect(update.$set).not.toHaveProperty('user');
    expect(update.$set).toEqual({ name: 'Renamed' });
  });

  it('ignores a direct currentAmount so totals cannot be overwritten', async () => {
    Goal.findOneAndUpdate.mockResolvedValue({ _id: GOAL_ID });

    await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ currentAmount: 999999, name: 'Trip' });

    const [, update] = Goal.findOneAndUpdate.mock.calls[0];
    expect(update).not.toHaveProperty('$inc');
    expect(JSON.stringify(update)).not.toContain('currentAmount');
  });

  it.each([-500, 0, '250', NaN])('rejects contribution %p', async (contribution) => {
    const res = await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ contribution });

    expect(res.statusCode).toEqual(400);
    expect(Goal.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('adds a contribution atomically with $inc', async () => {
    Goal.findOneAndUpdate.mockResolvedValue({ _id: GOAL_ID, currentAmount: 250 });

    const res = await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ contribution: 250 });

    expect(res.statusCode).toEqual(200);
    expect(res.body.currentAmount).toEqual(250);
    expect(Goal.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: GOAL_ID, user: OWNER_ID },
      { $inc: { currentAmount: 250 } },
      expect.any(Object)
    );
  });

  it('applies detail edits and a contribution in one atomic update', async () => {
    Goal.findOneAndUpdate.mockResolvedValue({ _id: GOAL_ID });

    await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ name: 'Trip', contribution: 100 });

    expect(Goal.findOneAndUpdate.mock.calls[0][1]).toEqual({
      $set: { name: 'Trip' },
      $inc: { currentAmount: 100 },
    });
  });

  it('rejects an update with no editable fields', async () => {
    const res = await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ user: OWNER_ID });

    expect(res.statusCode).toEqual(400);
    expect(Goal.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('POST /api/users/2fa/disable', () => {
  const twoFactorUser = (overrides = {}) =>
    makeUserDoc({
      isTwoFactorEnabled: true,
      twoFactorSecret: { base32: TOTP_SECRET },
      ...overrides,
    });

  it('rejects a request without password or code', async () => {
    const doc = twoFactorUser();
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .post('/api/users/2fa/disable')
      .set('Authorization', authHeader(OWNER_ID))
      .send({});

    expect(res.statusCode).toEqual(400);
    expect(doc.save).not.toHaveBeenCalled();
    expect(doc.isTwoFactorEnabled).toBe(true);
  });

  it('rejects a valid code with the wrong password', async () => {
    const doc = twoFactorUser();
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .post('/api/users/2fa/disable')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ password: 'wrong-password', token: currentTotp() });

    expect(res.statusCode).toEqual(400);
    expect(doc.save).not.toHaveBeenCalled();
    expect(doc.isTwoFactorEnabled).toBe(true);
  });

  it('rejects the correct password with an invalid code', async () => {
    const doc = twoFactorUser();
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .post('/api/users/2fa/disable')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ password: PASSWORD, token: wrongTotp() });

    expect(res.statusCode).toEqual(400);
    expect(doc.save).not.toHaveBeenCalled();
    expect(doc.isTwoFactorEnabled).toBe(true);
  });

  it('disables 2FA when both password and code are valid', async () => {
    const doc = twoFactorUser();
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .post('/api/users/2fa/disable')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ password: PASSWORD, token: currentTotp() });

    expect(res.statusCode).toEqual(200);
    expect(doc.save).toHaveBeenCalledTimes(1);
    expect(doc.isTwoFactorEnabled).toBe(false);
    expect(doc.twoFactorSecret).toBeUndefined();
  });

  it('rejects non-string credentials used as query operators', async () => {
    const doc = twoFactorUser();
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .post('/api/users/2fa/disable')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ password: { $ne: null }, token: currentTotp() });

    expect(res.statusCode).toEqual(400);
    expect(doc.save).not.toHaveBeenCalled();
  });
});

describe('2FA code replay protection', () => {
  it('rejects a code that already completed a login', async () => {
    const doc = makeUserDoc({ isTwoFactorEnabled: true, twoFactorSecret: { base32: TOTP_SECRET } });
    User.findById.mockImplementation(() => makeQuery(doc));
    const tempToken = jwt.sign({ id: OWNER_ID, is2FAPending: true }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const code = currentTotp();

    const first = await request(app).post('/api/users/login/verify-2fa').send({ tempToken, token: code });
    expect(first.statusCode).toEqual(200);
    expect(doc.save).toHaveBeenCalledTimes(1);

    const replay = await request(app).post('/api/users/login/verify-2fa').send({ tempToken, token: code });
    expect(replay.statusCode).toEqual(400);
    expect(doc.save).toHaveBeenCalledTimes(1);
  });

  it('rejects reusing the code that enabled 2FA to disable it', async () => {
    const doc = makeUserDoc({ isTwoFactorEnabled: false, twoFactorSecret: { base32: TOTP_SECRET } });
    User.findById.mockImplementation(() => makeQuery(doc));
    const code = currentTotp();

    const enable = await request(app)
      .post('/api/users/2fa/verify')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ token: code });
    expect(enable.statusCode).toEqual(200);

    const disable = await request(app)
      .post('/api/users/2fa/disable')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ password: PASSWORD, token: code });
    expect(disable.statusCode).toEqual(400);
    expect(doc.isTwoFactorEnabled).toBe(true);
  });
});

describe('email case handling', () => {
  it('looks up login emails in the lowercase form that is stored', async () => {
    const doc = makeUserDoc();
    User.findOne.mockResolvedValue(doc);

    const res = await request(app)
      .post('/api/users/login')
      .send({ email: '  Owner@Example.COM ', password: PASSWORD });

    expect(res.statusCode).toEqual(200);
    expect(User.findOne).toHaveBeenCalledWith({ email: 'owner@example.com' });
  });
});

describe('POST /api/users/2fa/generate', () => {
  it('does not replace the secret while 2FA is enabled', async () => {
    const originalSecret = TOTP_SECRET;
    const doc = makeUserDoc({
      isTwoFactorEnabled: true,
      twoFactorSecret: { base32: originalSecret },
    });
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .post('/api/users/2fa/generate')
      .set('Authorization', authHeader(OWNER_ID))
      .send({});

    expect(res.statusCode).toEqual(400);
    expect(doc.save).not.toHaveBeenCalled();
    expect(doc.twoFactorSecret.base32).toBe(originalSecret);
    expect(doc.isTwoFactorEnabled).toBe(true);
  });

  it('generates a secret when 2FA is not enabled', async () => {
    const doc = makeUserDoc({ isTwoFactorEnabled: false });
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .post('/api/users/2fa/generate')
      .set('Authorization', authHeader(OWNER_ID))
      .send({});

    expect(res.statusCode).toEqual(200);
    expect(res.body.qrCodeUrl).toMatch(/^data:image/);
    expect(doc.save).toHaveBeenCalledTimes(1);
    expect(doc.twoFactorSecret.base32).toBeTruthy();
  });
});

describe('Account Aggregator simulation gate', () => {
  const AA_BODY = { bankName: 'SBI', mobile: '9876543210', aaHandle: '9876543210@sandbox-aa' };

  const withEnv = (vars, fn) => {
    const saved = {};
    Object.keys(vars).forEach((key) => {
      saved[key] = process.env[key];
      if (vars[key] === undefined) delete process.env[key];
      else process.env[key] = vars[key];
    });
    return Promise.resolve()
      .then(fn)
      .finally(() => {
        Object.keys(saved).forEach((key) => {
          if (saved[key] === undefined) delete process.env[key];
          else process.env[key] = saved[key];
        });
      });
  };

  beforeEach(() => {
    delete process.env.SETU_CLIENT_ID;
    delete process.env.SETU_CLIENT_SECRET;
  });

  it.each([
    ['initiate-consent', 'post', '/api/aa/initiate-consent', AA_BODY],
    ['verify-consent', 'post', '/api/aa/verify-consent', { consentId: 'SBX-1', otp: '123456' }],
    ['sync', 'post', '/api/aa/sync/SBX-1', {}],
  ])('blocks %s when simulation is not enabled', async (_label, method, path, body) => {
    const doc = makeUserDoc({ linkedIndianAccounts: [] });
    User.findById.mockImplementation(() => makeQuery(doc));

    await withEnv({ AA_SIMULATION_ENABLED: undefined }, async () => {
      const res = await request(app)[method](path)
        .set('Authorization', authHeader(OWNER_ID))
        .send(body);

      expect(res.statusCode).toEqual(503);
      expect(doc.save).not.toHaveBeenCalled();
    });
  });

  it('blocks linking in production even when the flag is set', async () => {
    const doc = makeUserDoc({ linkedIndianAccounts: [] });
    User.findById.mockImplementation(() => makeQuery(doc));

    await withEnv({ AA_SIMULATION_ENABLED: 'true', NODE_ENV: 'production' }, async () => {
      const res = await request(app)
        .post('/api/aa/initiate-consent')
        .set('Authorization', authHeader(OWNER_ID))
        .send(AA_BODY);

      expect(res.statusCode).toEqual(503);
      expect(doc.save).not.toHaveBeenCalled();
    });
  });

  it('blocks simulation when Setu is configured', async () => {
    const doc = makeUserDoc({ linkedIndianAccounts: [] });
    User.findById.mockImplementation(() => makeQuery(doc));

    await withEnv(
      { AA_SIMULATION_ENABLED: 'true', SETU_CLIENT_ID: 'id', SETU_CLIENT_SECRET: 'secret' },
      async () => {
        const res = await request(app)
          .post('/api/aa/initiate-consent')
          .set('Authorization', authHeader(OWNER_ID))
          .send(AA_BODY);

        expect(res.statusCode).toEqual(503);
        expect(doc.save).not.toHaveBeenCalled();
      }
    );
  });

  it('keeps revoke available so existing simulated links can be removed', async () => {
    const doc = makeUserDoc({
      linkedIndianAccounts: [{ bankName: 'SBI', consentId: 'SBX-9', consentStatus: 'ACTIVE', balance: 100 }],
    });
    User.findById.mockImplementation(() => makeQuery(doc));

    await withEnv({ AA_SIMULATION_ENABLED: undefined }, async () => {
      const res = await request(app)
        .delete('/api/aa/SBX-9')
        .set('Authorization', authHeader(OWNER_ID));

      expect(res.statusCode).toEqual(200);
      expect(doc.linkedIndianAccounts[0].consentStatus).toBe('REVOKED');
    });
  });

  it('labels listed accounts as simulated', async () => {
    const doc = makeUserDoc({
      linkedIndianAccounts: [
        { bankName: 'SBI', accountMasked: 'XXXXXX3190', consentId: 'SBX-9', consentStatus: 'ACTIVE', balance: 100 },
      ],
    });
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .get('/api/aa/accounts')
      .set('Authorization', authHeader(OWNER_ID));

    expect(res.statusCode).toEqual(200);
    expect(res.body[0]).toMatchObject({ bankName: 'SBI', isSimulated: true });
  });

  it('excludes simulated balances from net worth', async () => {
    const doc = makeUserDoc({
      plaidAccessToken: undefined,
      linkedIndianAccounts: [
        { bankName: 'SBI', consentId: 'SBX-9', consentStatus: 'ACTIVE', balance: 52760.25 },
      ],
    });
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .get('/api/plaid/net-worth')
      .set('Authorization', authHeader(OWNER_ID));

    expect(res.statusCode).toEqual(200);
    expect(res.body).toMatchObject({ assets: 0, liabilities: 0, netWorth: 0 });
  });
});

describe('protect middleware', () => {
  it('rejects a 2FA-pending temp token on protected routes', async () => {
    const tempToken = jwt.sign({ id: OWNER_ID, is2FAPending: true }, process.env.JWT_SECRET, { expiresIn: '5m' });

    const res = await request(app)
      .get('/api/goals')
      .set('Authorization', `Bearer ${tempToken}`);

    expect(res.statusCode).toEqual(401);
    expect(Goal.find).not.toHaveBeenCalled();
  });

  it('rejects a valid token whose user no longer exists', async () => {
    User.findById.mockImplementation(() => makeQuery(null));

    const res = await request(app)
      .get('/api/goals')
      .set('Authorization', authHeader(OWNER_ID));

    expect(res.statusCode).toEqual(401);
    expect(Goal.find).not.toHaveBeenCalled();
  });
});

describe('auth input validation', () => {
  it('login rejects operator objects in email and never queries the database', async () => {
    const res = await request(app)
      .post('/api/users/login')
      .send({ email: { $ne: null }, password: PASSWORD });

    expect(res.statusCode).toEqual(400);
    expect(User.findOne).not.toHaveBeenCalled();
  });

  it('login rejects non-string passwords', async () => {
    const res = await request(app)
      .post('/api/users/login')
      .send({ email: 'owner@example.com', password: { $gt: '' } });

    expect(res.statusCode).toEqual(400);
    expect(User.findOne).not.toHaveBeenCalled();
  });

  it('register rejects an operator object as email', async () => {
    const res = await request(app)
      .post('/api/users/register')
      .send({ name: 'Eve', email: { $ne: null }, password: 'longenough1' });

    expect(res.statusCode).toEqual(400);
    expect(User.findOne).not.toHaveBeenCalled();
    expect(User.create).not.toHaveBeenCalled();
  });

  it('register rejects a malformed email', async () => {
    const res = await request(app)
      .post('/api/users/register')
      .send({ name: 'Eve', email: 'not-an-email', password: 'longenough1' });

    expect(res.statusCode).toEqual(400);
    expect(res.body.message).toBe('Please enter a valid email address');
    expect(User.create).not.toHaveBeenCalled();
  });

  it('register rejects a password shorter than 8 characters', async () => {
    const res = await request(app)
      .post('/api/users/register')
      .send({ name: 'Eve', email: 'eve@example.com', password: 'short' });

    expect(res.statusCode).toEqual(400);
    expect(res.body.message).toBe('Password must be at least 8 characters');
    expect(User.create).not.toHaveBeenCalled();
  });

  it('register accepts a valid payload', async () => {
    User.findOne.mockResolvedValue(null);
    User.create.mockResolvedValue({ _id: OWNER_ID, id: OWNER_ID, name: 'Eve', email: 'eve@example.com' });

    const res = await request(app)
      .post('/api/users/register')
      .send({ name: 'Eve', email: 'eve@example.com', password: 'longenough1' });

    expect(res.statusCode).toEqual(201);
    expect(res.body).toHaveProperty('token');
  });

  it('change-password rejects operator objects', async () => {
    const doc = makeUserDoc();
    User.findById.mockImplementation(() => makeQuery(doc));

    const res = await request(app)
      .put('/api/users/profile/change-password')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ oldPassword: { $ne: null }, newPassword: 'newpassword1', confirmPassword: 'newpassword1' });

    expect(res.statusCode).toEqual(400);
    expect(doc.save).not.toHaveBeenCalled();
  });

  it('2FA login verification rejects a non-string code', async () => {
    const tempToken = jwt.sign({ id: OWNER_ID, is2FAPending: true }, process.env.JWT_SECRET, { expiresIn: '5m' });

    const res = await request(app)
      .post('/api/users/login/verify-2fa')
      .send({ tempToken, token: { $ne: null } });

    expect(res.statusCode).toEqual(400);
    expect(User.findById).not.toHaveBeenCalled();
  });
});
