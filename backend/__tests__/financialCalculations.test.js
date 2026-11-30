const mockTransactionsSync = jest.fn();
const mockAccountsGet = jest.fn();

jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({
    transactionsSync: (...args) => mockTransactionsSync(...args),
    accountsGet: (...args) => mockAccountsGet(...args),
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

const { encrypt } = require('../utils/encryption');
const { buildCountedTransactions, buildSpendingByCategory } = require('../services/financialCalculations');
const { getMonthlySpending } = require('../services/budgetSpendService');
const {
  getCombinedTransactions,
  getHealthScore,
  getInsights,
  getNetWorth,
  getTransactions,
} = require('../controllers/plaidController');
const User = require('../models/User.js');
const Transaction = require('../models/Transaction.js');
const Bill = require('../models/Bill.js');
const Goal = require('../models/Goal.js');

const PLAID_TOKEN = 'access-sandbox-financial-token-19ab';
const NOW = new Date('2026-06-15T06:00:00Z');
const leanResult = (rows) => ({ lean: () => Promise.resolve(rows) });
const undecryptableToken = 'enc:v2:not-a-valid-payload';

const makeUser = (overrides = {}) => ({
  _id: 'user-1',
  name: 'Asha',
  plaidAccessToken: encrypt(PLAID_TOKEN),
  budgets: [{ category: 'FOOD_AND_DRINK', limit: 1000 }],
  ...overrides,
});

const manualRow = (overrides = {}) => ({
  name: 'Groceries',
  type: 'expense',
  category: 'FOOD_AND_DRINK',
  amount: 300,
  date: new Date('2026-06-10T10:00:00Z'),
  source: 'manual',
  ...overrides,
});

const aaRow = (overrides = {}) =>
  manualRow({ name: 'SIMULATED SWIGGY', amount: 9000, source: 'aa', txnHash: 'aa-hash', ...overrides });

const plaidTxn = (overrides = {}) => ({
  transaction_id: 'txn-1',
  pending_transaction_id: null,
  date: '2026-06-10',
  amount: 120,
  name: 'Cafe',
  personal_finance_category: { primary: 'FOOD_AND_DRINK' },
  ...overrides,
});

const plaidPage = (added, hasMore = false) => ({
  data: { added, has_more: hasMore, next_cursor: 'cursor-1' },
});

const makeRes = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

const makeReq = (overrides = {}) => ({ user: { id: 'user-1' }, query: {}, body: {}, ...overrides });

beforeAll(() => {
  process.env.JWT_SECRET = 'financial-calc-test-jwt-secret';
  process.env.ENCRYPTION_KEY = 'financial-calc-test-encryption-key-0123456789';
});

beforeEach(() => {
  jest.resetAllMocks();
  Transaction.find.mockReturnValue(leanResult([]));
  Bill.find.mockReturnValue(leanResult([]));
  Goal.find.mockReturnValue(leanResult([]));
  mockTransactionsSync.mockResolvedValue(plaidPage([]));
  mockAccountsGet.mockResolvedValue({ data: { accounts: [] } });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('buildCountedTransactions', () => {
  it('excludes simulated Account Aggregator rows and keeps manual and statement rows', () => {
    const counted = buildCountedTransactions({
      manualTransactions: [
        manualRow(),
        aaRow(),
        manualRow({ name: 'Statement row', source: 'statement', txnHash: 'stmt-1' }),
      ],
    });

    expect(counted.map((t) => t.name)).toEqual(['Groceries', 'Statement row']);
  });

  it('counts a stored statement row once when the same txnHash appears twice', () => {
    const counted = buildCountedTransactions({
      manualTransactions: [
        manualRow({ source: 'statement', txnHash: 'dup', amount: 200 }),
        manualRow({ source: 'statement', txnHash: 'dup', amount: 200 }),
        manualRow({ source: 'statement', txnHash: 'other', amount: 50 }),
      ],
    });

    expect(buildSpendingByCategory(counted)).toEqual({ FOOD_AND_DRINK: 250 });
  });

  it('keeps separate manual entries that have no txnHash', () => {
    const counted = buildCountedTransactions({
      manualTransactions: [manualRow({ amount: 100 }), manualRow({ amount: 100 })],
    });

    expect(buildSpendingByCategory(counted)).toEqual({ FOOD_AND_DRINK: 200 });
  });

  it('drops a pending Plaid transaction once its posted counterpart is present', () => {
    const counted = buildCountedTransactions({
      plaidTransactions: [
        plaidTxn({ transaction_id: 'pending-1', amount: 120 }),
        plaidTxn({ transaction_id: 'posted-1', pending_transaction_id: 'pending-1', amount: 120 }),
      ],
    });

    expect(counted.map((t) => t.source)).toEqual(['plaid']);
    expect(buildSpendingByCategory(counted)).toEqual({ FOOD_AND_DRINK: 120 });
  });
});

describe('getCombinedTransactions (totals source for insights, AI and health score)', () => {
  it('leaves Account Aggregator rows out of the combined transactions', async () => {
    Transaction.find.mockReturnValue(leanResult([manualRow(), aaRow()]));

    const transactions = await getCombinedTransactions(makeUser({ plaidAccessToken: undefined }));

    expect(transactions).toHaveLength(1);
    expect(buildSpendingByCategory(transactions)).toEqual({ FOOD_AND_DRINK: 300 });
  });

  it('rejects instead of returning manual rows when the Plaid API call fails', async () => {
    mockTransactionsSync.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 500'), {
        response: { data: { error_code: 'INTERNAL_SERVER_ERROR' } },
      })
    );
    Transaction.find.mockReturnValue(leanResult([manualRow()]));

    await expect(getCombinedTransactions(makeUser())).rejects.toThrow('Plaid transactions unavailable');
  });

  it('rejects when the stored Plaid token cannot be decrypted', async () => {
    Transaction.find.mockReturnValue(leanResult([manualRow()]));

    await expect(getCombinedTransactions(makeUser({ plaidAccessToken: undecryptableToken })))
      .rejects.toThrow('Plaid transactions unavailable');
    expect(mockTransactionsSync).not.toHaveBeenCalled();
  });

  it('rejects instead of summing a Plaid history that exceeds the page limit', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([], true));

    await expect(getCombinedTransactions(makeUser())).rejects.toThrow('incomplete');
  });
});

describe('getMonthlySpending (budget alerts)', () => {
  it('excludes Account Aggregator rows from budget totals', async () => {
    Transaction.find.mockReturnValue(leanResult([manualRow({ amount: 300 }), aaRow({ amount: 9000 })]));

    const { totals } = await getMonthlySpending(makeUser({ plaidAccessToken: undefined }), NOW);

    expect(totals).toEqual({ FOOD_AND_DRINK: 300 });
  });

  it('rejects when Plaid is unavailable rather than reporting manual-only spending', async () => {
    mockTransactionsSync.mockRejectedValue(new Error('Request failed with status code 500'));
    Transaction.find.mockReturnValue(leanResult([manualRow()]));

    await expect(getMonthlySpending(makeUser(), NOW)).rejects.toThrow('Plaid transactions unavailable');
  });
});

describe('handlers report Plaid failures instead of zero totals', () => {
  it('getNetWorth returns an error, not zero balances, when the token cannot be decrypted', async () => {
    User.findById.mockResolvedValue(makeUser({ plaidAccessToken: undecryptableToken }));
    const res = makeRes();

    await getNetWorth(makeReq(), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({ netWorth: 0 }));
    expect(mockAccountsGet).not.toHaveBeenCalled();
  });

  it('getTransactions returns an error, not an empty Plaid response, when the token cannot be decrypted', async () => {
    User.findById.mockResolvedValue(makeUser({ plaidAccessToken: undecryptableToken }));
    const res = makeRes();

    await getTransactions(makeReq(), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(mockTransactionsSync).not.toHaveBeenCalled();
  });

  it('getHealthScore returns an error instead of a credit score of 0 when accounts cannot be read', async () => {
    User.findById.mockResolvedValue(makeUser());
    mockAccountsGet.mockRejectedValue(new Error('Request failed with status code 500'));
    const res = makeRes();

    await getHealthScore(makeReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({ score: expect.any(Number) }));
  });
});

describe('handlers apply the AA exclusion', () => {
  it('getHealthScore savings score ignores simulated AA expenses', async () => {
    User.findById.mockResolvedValue(makeUser({ plaidAccessToken: undefined, budgets: [] }));
    Transaction.find.mockReturnValue(
      leanResult([
        manualRow({ name: 'Salary', type: 'income', category: 'Salary', amount: 1000 }),
        manualRow({ amount: 200 }),
        aaRow({ type: 'expense', amount: 900 }),
      ])
    );
    const res = makeRes();

    await getHealthScore(makeReq(), res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ savingsScore: 30 }));
  });

  it('getInsights top category and budget warnings ignore simulated AA spending', async () => {
    const now = new Date();
    const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 2, 12));
    User.findById.mockResolvedValue(makeUser({ plaidAccessToken: undefined }));
    Transaction.find.mockReturnValue(
      leanResult([
        manualRow({ amount: 500, date: thisMonth }),
        aaRow({ amount: 9000, date: thisMonth }),
      ])
    );
    const res = makeRes();

    await getInsights(makeReq(), res);

    const { insights } = res.json.mock.calls[0][0];
    const messages = insights.map((i) => i.message).join(' ');

    expect(messages).toContain('at ₹500.00');
    expect(messages).not.toContain('9,');
    expect(insights.find((i) => i.title === 'Budget Warning')).toBeUndefined();
  });
});
