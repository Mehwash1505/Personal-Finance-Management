const mockTransactionsSync = jest.fn();

jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({
    transactionsSync: (...args) => mockTransactionsSync(...args),
    accountsGet: jest.fn(),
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

const { encrypt } = require('../utils/encryption');
const {
  buildCountedTransactions,
  resolvePeriod,
  filterByPeriod,
  summarizeTotals,
} = require('../services/financialCalculations');
const { getDashboard, getHealthScore } = require('../controllers/plaidController');
const { clearPlaidTransactionCache } = require('../services/budgetSpendService');
const User = require('../models/User.js');
const Transaction = require('../models/Transaction.js');

const PLAID_TOKEN = 'access-sandbox-dashboard-token-7c1e';
const NOW = new Date('2026-06-15T06:00:00Z');
const leanResult = (rows) => ({ lean: () => Promise.resolve(rows) });

const makeUser = (overrides = {}) => ({
  _id: 'user-1',
  plaidAccessToken: encrypt(PLAID_TOKEN),
  budgets: [{ category: 'FOOD_AND_DRINK', limit: 1000 }],
  ...overrides,
});

const plaidTxn = (overrides = {}) => ({
  transaction_id: 'txn-cafe',
  pending_transaction_id: null,
  pending: false,
  date: '2026-06-10',
  amount: 120,
  name: 'Cafe',
  personal_finance_category: { primary: 'FOOD_AND_DRINK' },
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

const makeRes = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

const runDashboard = async (user, range) => {
  User.findById.mockResolvedValue(user);
  const res = makeRes();
  await getDashboard({ user: { id: 'user-1' }, query: range === undefined ? {} : { range } }, res);
  return res;
};

beforeAll(() => {
  process.env.JWT_SECRET = 'dashboard-test-jwt-secret';
  process.env.ENCRYPTION_KEY = 'dashboard-test-encryption-key-0123456789abc';
});

beforeEach(() => {
  clearPlaidTransactionCache();
  jest.useFakeTimers().setSystemTime(NOW);
  jest.resetAllMocks();
  Transaction.find.mockReturnValue(leanResult([]));
  mockTransactionsSync.mockResolvedValue({ data: { added: [], has_more: false, next_cursor: 'c0' } });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('resolvePeriod', () => {
  it('resolves this-month and last-3-months against the IST calendar month', () => {
    expect(resolvePeriod('this-month', NOW)).toEqual({ key: 'this-month', start: '2026-06-01', end: '2026-06-30' });
    expect(resolvePeriod('last-3-months', NOW)).toEqual({ key: 'last-3-months', start: '2026-04-01', end: '2026-06-30' });
  });

  it('leaves the all range unbounded and rejects unknown keys', () => {
    expect(resolvePeriod('all', NOW)).toEqual({ key: 'all', start: null, end: null });
    expect(resolvePeriod('last-year', NOW)).toBeNull();
  });

  it('uses the IST month for a UTC instant that is already the next IST day', () => {
    expect(resolvePeriod('this-month', new Date('2026-06-30T19:00:00Z')).start).toBe('2026-07-01');
  });
});

describe('buildCountedTransactions (dashboard consistency)', () => {
  it('excludes pending Plaid transactions', () => {
    const counted = buildCountedTransactions({
      plaidTransactions: [plaidTxn({ transaction_id: 'p', pending: true, amount: 999 })],
    });

    expect(counted).toHaveLength(0);
  });

  it('counts a Plaid transaction once when the same transaction_id appears on two pages', () => {
    const counted = buildCountedTransactions({
      plaidTransactions: [plaidTxn({ transaction_id: 'dup', amount: 120 }), plaidTxn({ transaction_id: 'dup', amount: 120 })],
    });

    expect(counted).toHaveLength(1);
  });

  it('dates a manual row without date by createdAt', () => {
    const [entry] = buildCountedTransactions({
      manualTransactions: [{ name: 'Legacy', type: 'expense', category: 'Other', amount: 50, createdAt: new Date('2026-06-05T10:00:00Z') }],
    });

    expect(entry.dateKey).toBe('2026-06-05');
    expect(filterByPeriod([entry], resolvePeriod('this-month', NOW))).toHaveLength(1);
  });
});

describe('summarizeTotals', () => {
  it('reports net cash flow as income minus expenses with a savings rate', () => {
    const totals = summarizeTotals([
      { type: 'income', amount: 5000 },
      { type: 'expense', amount: 420.1 },
      { type: 'expense', amount: 79.9 },
    ]);

    expect(totals).toEqual({ income: 5000, expenses: 500, netCashFlow: 4500, savingsRate: 90 });
  });

  it('returns a null savings rate when there is no income', () => {
    expect(summarizeTotals([{ type: 'expense', amount: 10 }]).savingsRate).toBeNull();
  });
});

describe('getDashboard', () => {
  const plaidPageOne = {
    data: {
      added: [plaidTxn({ transaction_id: 'cafe', amount: 120 })],
      has_more: true,
      next_cursor: 'c1',
    },
  };
  const plaidPageTwo = {
    data: {
      added: [
        plaidTxn({ transaction_id: 'cafe', amount: 120 }),
        plaidTxn({ transaction_id: 'may-spend', date: '2026-05-20', amount: 80, name: 'May spend' }),
        plaidTxn({ transaction_id: 'pending-now', pending: true, amount: 999, name: 'Pending' }),
      ],
      has_more: false,
      next_cursor: 'c2',
    },
  };

  it('returns one set of totals, categories and budgets for the selected period, following Plaid pagination', async () => {
    mockTransactionsSync.mockResolvedValueOnce(plaidPageOne).mockResolvedValueOnce(plaidPageTwo);
    Transaction.find.mockReturnValue(
      leanResult([
        manualRow({ amount: 300 }),
        { name: 'Salary', type: 'income', category: 'Salary', amount: 5000, createdAt: new Date('2026-06-01T05:00:00Z'), source: 'manual' },
        manualRow({ name: 'Simulated AA', amount: 9000, source: 'aa', date: new Date('2026-06-10T10:00:00Z') }),
      ])
    );

    const res = await runDashboard(makeUser(), 'this-month');
    const body = res.json.mock.calls[0][0];

    expect(res.status).not.toHaveBeenCalled();
    expect(mockTransactionsSync.mock.calls[1][0]).toEqual({ access_token: expect.any(String), cursor: 'c1' });
    expect(body.plaidLinked).toBe(true);
    expect(body.totals).toEqual({ income: 5000, expenses: 420, netCashFlow: 4580, savingsRate: 91.6 });
    expect(body.categories).toEqual([{ name: 'FOOD_AND_DRINK', value: 420 }]);
    expect(body.budgets).toEqual([
      {
        category: 'FOOD_AND_DRINK',
        limit: 1000,
        spent: 420,
        remaining: 580,
        overBy: 0,
        percentUsed: 42,
        status: 'ok',
      },
    ]);
    expect(body.monthlyBudget).toBeNull();
    expect(body.transactions.map((t) => t.name)).not.toContain('Simulated AA');
    expect(body.transactions.map((t) => t.name)).not.toContain('Pending');
  });

  it('keeps budget spend on the current month while totals follow the all-time range', async () => {
    mockTransactionsSync.mockResolvedValueOnce(plaidPageOne).mockResolvedValueOnce(plaidPageTwo);
    Transaction.find.mockReturnValue(leanResult([manualRow({ amount: 300 })]));

    const res = await runDashboard(makeUser(), 'all');
    const body = res.json.mock.calls[0][0];

    expect(body.totals.expenses).toBe(500);
    expect(body.categories).toEqual([{ name: 'FOOD_AND_DRINK', value: 500 }]);
    expect(body.budgets[0].spent).toBe(420);
  });

  it('keeps manual rows and reports bankStatus unavailable when Plaid fails', async () => {
    mockTransactionsSync.mockRejectedValue(new Error('Request failed with status code 500'));
    Transaction.find.mockReturnValue(leanResult([manualRow()]));

    const res = await runDashboard(makeUser(), 'this-month');
    const body = res.json.mock.calls[0][0];

    expect(res.status).not.toHaveBeenCalled();
    expect(body.bankStatus).toBe('unavailable');
    expect(body.totals.expenses).toBe(300);
    expect(body.transactions.every((t) => t.source !== 'plaid')).toBe(true);
  });

  it('reports bankStatus unavailable when the stored Plaid token cannot be decrypted', async () => {
    Transaction.find.mockReturnValue(leanResult([manualRow()]));

    const res = await runDashboard(makeUser({ plaidAccessToken: 'enc:v2:not-a-valid-payload' }), 'all');
    const body = res.json.mock.calls[0][0];

    expect(res.status).not.toHaveBeenCalled();
    expect(body.bankStatus).toBe('unavailable');
    expect(mockTransactionsSync).not.toHaveBeenCalled();
  });

  it('reports bankStatus available when Plaid answers', async () => {
    mockTransactionsSync.mockResolvedValueOnce(plaidPageOne).mockResolvedValueOnce(plaidPageTwo);
    Transaction.find.mockReturnValue(leanResult([]));

    const res = await runDashboard(makeUser(), 'all');

    expect(res.json.mock.calls[0][0].bankStatus).toBe('available');
  });

  it('rejects an unknown range', async () => {
    const res = await runDashboard(makeUser({ plaidAccessToken: undefined }), 'next-decade');

    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('serves manual-only users without calling Plaid and flags plaidLinked as false', async () => {
    Transaction.find.mockReturnValue(leanResult([manualRow({ amount: 300 })]));

    const res = await runDashboard(makeUser({ plaidAccessToken: undefined }), 'this-month');
    const body = res.json.mock.calls[0][0];

    expect(mockTransactionsSync).not.toHaveBeenCalled();
    expect(body.plaidLinked).toBe(false);
    expect(body.totals.expenses).toBe(300);
  });

  it('limits the monthly series and its net cash flow to the selected range', async () => {
    Transaction.find.mockReturnValue(
      leanResult([
        manualRow({ amount: 300, date: new Date('2026-06-10T10:00:00Z') }),
        { name: 'Salary', type: 'income', category: 'Salary', amount: 1000, createdAt: new Date('2026-06-01T05:00:00Z'), source: 'manual' },
        manualRow({ name: 'Old', amount: 200, date: new Date('2026-05-10T10:00:00Z') }),
      ])
    );

    const res = await runDashboard(makeUser({ plaidAccessToken: undefined }), 'this-month');
    const body = res.json.mock.calls[0][0];

    expect(body.monthly).toEqual([{ month: expect.any(String), Income: 1000, Expenses: 300, Net: 700 }]);
  });

  it('keeps the monthly series across months for the all range', async () => {
    Transaction.find.mockReturnValue(
      leanResult([
        manualRow({ amount: 300, date: new Date('2026-06-10T10:00:00Z') }),
        manualRow({ name: 'Old', amount: 200, date: new Date('2026-05-10T10:00:00Z') }),
      ])
    );

    const res = await runDashboard(makeUser({ plaidAccessToken: undefined }), 'all');
    const body = res.json.mock.calls[0][0];

    expect(body.monthly.map((m) => m.Expenses)).toEqual([200, 300]);
  });
});

describe('getHealthScore (range and budget period)', () => {
  const runHealth = async (user, range) => {
    User.findById.mockResolvedValue(user);
    const res = makeRes();
    await getHealthScore({ user: { id: 'user-1' }, query: range === undefined ? {} : { range } }, res);
    return res;
  };

  const seedHealthLedger = () =>
    Transaction.find.mockReturnValue(
      leanResult([
        { name: 'May pay', type: 'income', category: 'Salary', amount: 1000, createdAt: new Date('2026-05-01T05:00:00Z'), source: 'manual' },
        manualRow({ name: 'May rent', category: 'FOOD_AND_DRINK', amount: 3000, date: new Date('2026-05-12T10:00:00Z') }),
        { name: 'June pay', type: 'income', category: 'Salary', amount: 1000, createdAt: new Date('2026-06-01T05:00:00Z'), source: 'manual' },
        manualRow({ name: 'June food', category: 'FOOD_AND_DRINK', amount: 300, date: new Date('2026-06-10T10:00:00Z') }),
      ])
    );

  it('scores savings on the selected range and budgets on the current month', async () => {
    seedHealthLedger();

    const thisMonth = (await runHealth(makeUser({ plaidAccessToken: undefined }), 'this-month')).json.mock.calls[0][0];
    expect(thisMonth).toEqual({ score: 70, creditScore: 0, savingsScore: 30, budgetScore: 40 });

    seedHealthLedger();

    const allTime = (await runHealth(makeUser({ plaidAccessToken: undefined }), 'all')).json.mock.calls[0][0];
    expect(allTime).toEqual({ score: 40, creditScore: 0, savingsScore: 0, budgetScore: 40 });
  });

  it('rejects an unknown range', async () => {
    seedHealthLedger();

    const res = await runHealth(makeUser({ plaidAccessToken: undefined }), 'next-decade');

    expect(res.status).toHaveBeenCalledWith(400);
  });
});
