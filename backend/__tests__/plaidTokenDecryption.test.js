// File: backend/__tests__/plaidTokenDecryption.test.js
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-0123456789abcdef0123';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app } = require('../server');

jest.mock('../services/notificationService', () => ({
  runChecks: jest.fn().mockResolvedValue(undefined),
}));

const mockTransactionsSync = jest.fn();
const mockAccountsGet = jest.fn();
const mockInvestmentsHoldingsGet = jest.fn();

jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({
    transactionsSync: (...args) => mockTransactionsSync(...args),
    accountsGet: (...args) => mockAccountsGet(...args),
    investmentsHoldingsGet: (...args) => mockInvestmentsHoldingsGet(...args),
  }),
}));

jest.mock('../models/User.js', () => ({
  findById: jest.fn(),
}));

jest.mock('../models/Transaction.js', () => ({
  find: jest.fn(),
}));

jest.mock('../models/Bill.js', () => ({
  find: jest.fn(),
}));

jest.mock('../models/Goal.js', () => ({
  find: jest.fn(),
}));

const { encrypt, decrypt } = require('../utils/encryption');
const {
  decryptPlaidAccessToken,
  PlaidConnectionError,
  PlaidUnavailableError,
} = require('../services/budgetSpendService');
const User = require('../models/User.js');
const Transaction = require('../models/Transaction.js');
const Bill = require('../models/Bill.js');
const Goal = require('../models/Goal.js');

const USER_ID = '507f1f77bcf86cd799439011';
const PLAID_TOKEN = 'access-sandbox-relink-test-7f3a';
const LEGACY_PLAIN_TOKEN = 'legacy-plain-token-9c2e';
const RELINK_CODE = 'PLAID_CONNECTION_REQUIRES_RELINK';
const NOTICE = 'Your linked bank connection needs attention. Please reconnect your bank account.';
const authHeader = `Bearer ${jwt.sign({ id: USER_ID }, process.env.JWT_SECRET)}`;

const tamperedToken = () => {
  const [prefix, iv, tag, data] = encrypt(PLAID_TOKEN).match(/^(enc:v2:)([^:]+):([^:]+):(.+)$/).slice(1);
  const flipped = data[0] === 'A' ? 'B' : 'A';
  return `${prefix}${iv}:${tag}:${flipped}${data.slice(1)}`;
};

const makeQuery = (doc) => {
  const query = Promise.resolve(doc);
  query.select = jest.fn(() => Promise.resolve(doc));
  return query;
};

const leanResult = (rows) => ({ lean: () => Promise.resolve(rows) });

const makeUser = (overrides = {}) => ({
  _id: USER_ID,
  id: USER_ID,
  name: 'Asha',
  email: 'asha@example.com',
  plaidAccessToken: encrypt(PLAID_TOKEN),
  budgets: [],
  monthlyBudgetLimit: 0,
  notificationPreferences: {},
  currency: 'INR',
  tokenVersion: 0,
  isTwoFactorEnabled: false,
  ...overrides,
});

const manualRow = (overrides = {}) => ({
  _id: 'manual-1',
  id: 'manual-1',
  name: 'Groceries',
  type: 'expense',
  category: 'FOOD_AND_DRINK',
  amount: 300,
  date: new Date(),
  source: 'manual',
  ...overrides,
});

const useUser = (user) => {
  User.findById.mockImplementation(() => makeQuery(user));
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockTransactionsSync.mockResolvedValue({ data: { added: [], has_more: false, next_cursor: 'c1' } });
  mockAccountsGet.mockResolvedValue({ data: { accounts: [] } });
  mockInvestmentsHoldingsGet.mockResolvedValue({ data: { holdings: [], securities: [] } });
  Transaction.find.mockReturnValue(leanResult([manualRow()]));
  Bill.find.mockReturnValue(leanResult([]));
  Goal.find.mockReturnValue(leanResult([]));
});

afterEach(() => {
  console.error.mockRestore();
});

const expectRelinkResponse = (res) => {
  expect(res.status).toBe(409);
  expect(res.body).toEqual({ code: RELINK_CODE, message: NOTICE });
  const body = JSON.stringify(res.body);
  expect(body).not.toContain('enc:v');
  expect(body).not.toContain(PLAID_TOKEN);
  expect(body).not.toContain('ENCRYPTION_KEY');
};

describe('decryptPlaidAccessToken', () => {
  it('returns null when no token is stored', () => {
    expect(decryptPlaidAccessToken(makeUser({ plaidAccessToken: undefined }))).toBeNull();
    expect(decryptPlaidAccessToken(null)).toBeNull();
  });

  it('returns the plaintext for a valid sealed token', () => {
    expect(decryptPlaidAccessToken(makeUser())).toBe(PLAID_TOKEN);
  });

  it('passes through a legacy plain-text token unchanged', () => {
    expect(decryptPlaidAccessToken(makeUser({ plaidAccessToken: LEGACY_PLAIN_TOKEN })))
      .toBe(LEGACY_PLAIN_TOKEN);
  });

  it('throws a PlaidConnectionError for a tampered token without leaking it', () => {
    const tampered = tamperedToken();
    const user = makeUser({ plaidAccessToken: tampered });

    let thrown;
    try {
      decryptPlaidAccessToken(user);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(PlaidConnectionError);
    expect(thrown).toBeInstanceOf(PlaidUnavailableError);
    expect(thrown.code).toBe(RELINK_CODE);
    expect(thrown.message).not.toContain(tampered);
    expect(thrown.message).not.toContain(PLAID_TOKEN);

    const logged = JSON.stringify(console.error.mock.calls);
    expect(logged).not.toContain(tampered);
    expect(logged).not.toContain(PLAID_TOKEN);
  });

  it('throws a PlaidConnectionError for a malformed enc:v2 payload', () => {
    expect(() => decryptPlaidAccessToken(makeUser({ plaidAccessToken: 'enc:v2:not-a-valid-payload' })))
      .toThrow(PlaidConnectionError);
  });
});

describe('valid stored token', () => {
  it('calls Plaid with the decrypted token on /transactions', async () => {
    useUser(makeUser());

    const res = await request(app).get('/api/plaid/transactions').set('Authorization', authHeader);

    expect(res.status).toBe(200);
    expect(mockTransactionsSync).toHaveBeenCalledWith({ access_token: PLAID_TOKEN });
  });

  it('calls Plaid with the decrypted token on /accounts', async () => {
    useUser(makeUser());

    const res = await request(app).get('/api/plaid/accounts').set('Authorization', authHeader);

    expect(res.status).toBe(200);
    expect(mockAccountsGet).toHaveBeenCalledWith({ access_token: PLAID_TOKEN });
  });

  it('reads the ledger with bankStatus available', async () => {
    useUser(makeUser());

    const res = await request(app).get('/api/transactions/ledger').set('Authorization', authHeader);

    expect(res.status).toBe(200);
    expect(res.body.bankStatus).toBe('available');
  });
});

describe('missing stored token (manual-only)', () => {
  beforeEach(() => {
    useUser(makeUser({ plaidAccessToken: undefined }));
  });

  it('returns an empty Plaid transaction response without calling Plaid', async () => {
    const res = await request(app).get('/api/plaid/transactions').set('Authorization', authHeader);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ added: [], has_more: false });
    expect(mockTransactionsSync).not.toHaveBeenCalled();
  });

  it('reports no accounts as a 400, not as a server error', async () => {
    const res = await request(app).get('/api/plaid/accounts').set('Authorization', authHeader);

    expect(res.status).toBe(400);
    expect(mockAccountsGet).not.toHaveBeenCalled();
  });

  it('reports zero net worth only because no bank is linked', async () => {
    const res = await request(app).get('/api/plaid/net-worth').set('Authorization', authHeader);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ assets: 0, liabilities: 0, netWorth: 0 });
  });

  it('keeps manual transactions available with bankStatus not_linked', async () => {
    const res = await request(app).get('/api/transactions/ledger').set('Authorization', authHeader);

    expect(res.status).toBe(200);
    expect(res.body.bankStatus).toBe('not_linked');
    expect(res.body.transactions).toHaveLength(1);
    expect(res.body.transactions[0].source).toBe('manual');
  });
});

describe('undecryptable stored token', () => {
  beforeEach(() => {
    useUser(makeUser({ plaidAccessToken: tamperedToken() }));
  });

  it.each([
    ['/api/plaid/transactions', 'get'],
    ['/api/plaid/accounts', 'get'],
    ['/api/plaid/net-worth', 'get'],
    ['/api/plaid/investments', 'get'],
    ['/api/plaid/summary', 'get'],
    ['/api/plaid/monthly-summary', 'get'],
    ['/api/plaid/health-score?range=this-month', 'get'],
    ['/api/plaid/insights?range=this-month', 'get'],
  ])('%s returns a controlled relink response and never calls Plaid', async (path) => {
    const res = await request(app).get(path).set('Authorization', authHeader);

    expectRelinkResponse(res);
    expect(mockTransactionsSync).not.toHaveBeenCalled();
    expect(mockAccountsGet).not.toHaveBeenCalled();
    expect(mockInvestmentsHoldingsGet).not.toHaveBeenCalled();
  });

  it('does not report zero net worth', async () => {
    const res = await request(app).get('/api/plaid/net-worth').set('Authorization', authHeader);

    expect(res.body).not.toHaveProperty('netWorth', 0);
  });

  it('keeps the dashboard available with manual rows and bankStatus unavailable', async () => {
    const res = await request(app)
      .get('/api/plaid/dashboard?range=all')
      .set('Authorization', authHeader);

    expect(res.status).toBe(200);
    expect(res.body.bankStatus).toBe('unavailable');
    expect(JSON.stringify(res.body)).not.toContain('enc:v');
    expect(mockTransactionsSync).not.toHaveBeenCalled();
  });

  it('keeps the ledger available with manual rows and bankStatus unavailable', async () => {
    const res = await request(app).get('/api/transactions/ledger').set('Authorization', authHeader);

    expect(res.status).toBe(200);
    expect(res.body.bankStatus).toBe('unavailable');
    expect(res.body.transactions.every((t) => t.source === 'manual')).toBe(true);
    expect(res.body.transactions).toHaveLength(1);
  });
});
