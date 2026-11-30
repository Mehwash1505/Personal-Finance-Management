const mockTransactionsSync = jest.fn();
const mockSendEmail = jest.fn();

jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({
    transactionsSync: (...args) => mockTransactionsSync(...args),
  }),
}));

jest.mock('../config/mailer', () => ({
  sendEmail: (...args) => mockSendEmail(...args),
}));

jest.mock('../models/User.js', () => ({
  find: jest.fn(),
  findById: jest.fn(),
  updateOne: jest.fn(),
}));

jest.mock('../models/Transaction.js', () => ({
  find: jest.fn(),
}));

jest.mock('../models/Bill.js', () => ({
  find: jest.fn(),
}));

const { encrypt } = require('../utils/encryption');
const { normalizeCategory } = require('../utils/categories');
const { getMonthRange } = require('../services/budgetSpendService');
const { checkBudgetAlerts } = require('../services/notificationService');
const { setBudget, deleteBudget } = require('../controllers/budgetController');
const User = require('../models/User.js');
const Transaction = require('../models/Transaction.js');

const PLAID_TOKEN = 'access-sandbox-test-token-7f3c';
const NOW = new Date('2026-06-15T06:00:00Z');
const leanResult = (rows) => ({ lean: () => Promise.resolve(rows) });

const makeUser = (overrides = {}) => ({
  _id: 'user-1',
  email: 'asha@example.com',
  name: 'Asha',
  plaidAccessToken: encrypt(PLAID_TOKEN),
  budgets: [{ category: 'FOOD_AND_DRINK', limit: 1000 }],
  ...overrides,
});

const plaidTxn = (date, amount, category = 'FOOD_AND_DRINK') => ({
  transaction_id: `${date}-${amount}`,
  date,
  amount,
  name: 'Merchant',
  personal_finance_category: { primary: category },
});

const plaidPage = (added, hasMore = false) => ({
  data: { added, has_more: hasMore, next_cursor: 'cursor-1' },
});

beforeAll(() => {
  process.env.JWT_SECRET = 'budget-alerts-test-jwt-secret';
  process.env.ENCRYPTION_KEY = 'budget-alerts-test-encryption-key-0123456789';
});

beforeEach(() => {
  jest.resetAllMocks();
  Transaction.find.mockReturnValue(leanResult([]));
  User.updateOne.mockResolvedValue({ modifiedCount: 1 });
  mockTransactionsSync.mockResolvedValue(plaidPage([]));
  mockSendEmail.mockResolvedValue({ messageId: 'test-message' });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('monthly budget window', () => {
  it('uses the IST calendar month, not the server timezone', () => {
    const range = getMonthRange(new Date('2026-05-31T18:31:00Z'));

    expect(range.period).toBe('2026-06');
    expect(range.start.toISOString()).toBe('2026-05-31T18:30:00.000Z');
    expect(range.end.toISOString()).toBe('2026-06-30T18:30:00.000Z');
  });

  it('keeps the last instant of the previous IST month in that month', () => {
    expect(getMonthRange(new Date('2026-05-31T18:29:59Z')).period).toBe('2026-05');
  });
});

describe('category normalization', () => {
  it('trims and upper-cases labels from every source', () => {
    expect(normalizeCategory(' food_and_drink ')).toBe('FOOD_AND_DRINK');
    expect(normalizeCategory('Food & Dining')).toBe('FOOD & DINING');
  });

  it('maps blank or missing categories to UNCATEGORIZED', () => {
    expect(normalizeCategory(undefined)).toBe('UNCATEGORIZED');
    expect(normalizeCategory('   ')).toBe('UNCATEGORIZED');
  });
});

describe('checkBudgetAlerts: Plaid access', () => {
  it('decrypts the stored Plaid token before calling Plaid', async () => {
    await checkBudgetAlerts(makeUser(), NOW);

    expect(mockTransactionsSync).toHaveBeenCalledWith({ access_token: PLAID_TOKEN });
    expect(JSON.stringify(mockTransactionsSync.mock.calls)).not.toContain('enc:v2:');
  });

  it('never logs the decrypted Plaid token, even when Plaid fails', async () => {
    mockTransactionsSync.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), {
        response: { data: { error_code: 'ITEM_LOGIN_REQUIRED' } },
      })
    );

    await expect(checkBudgetAlerts(makeUser(), NOW)).rejects.toThrow('ITEM_LOGIN_REQUIRED');

    const logged = JSON.stringify([...console.log.mock.calls, ...console.error.mock.calls]);
    expect(logged).not.toContain(PLAID_TOKEN);
  });

  it('does not call Plaid when the user has not linked an account', async () => {
    await checkBudgetAlerts(makeUser({ plaidAccessToken: undefined }), NOW);

    expect(mockTransactionsSync).not.toHaveBeenCalled();
  });

  it('fails without alerting when the stored token cannot be decrypted', async () => {
    const user = makeUser({ plaidAccessToken: 'enc:v2:not-a-valid-payload' });

    await expect(checkBudgetAlerts(user, NOW)).rejects.toThrow('Plaid transactions unavailable');

    expect(mockTransactionsSync).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

describe('checkBudgetAlerts: Plaid failures never under-report spending', () => {
  it('sends no alert and leaves no claim when Plaid is unavailable', async () => {
    mockTransactionsSync.mockRejectedValue(new Error('Request failed with status code 500'));

    await expect(checkBudgetAlerts(makeUser(), NOW)).rejects.toThrow('Plaid transactions unavailable');

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(User.updateOne).not.toHaveBeenCalled();
  });

  it('fails instead of summing a truncated Plaid history', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([], true));

    await expect(checkBudgetAlerts(makeUser(), NOW)).rejects.toThrow('incomplete');

    expect(mockTransactionsSync).toHaveBeenCalledTimes(20);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('follows the Plaid cursor until the history is complete', async () => {
    mockTransactionsSync
      .mockResolvedValueOnce(plaidPage([plaidTxn('2026-06-02', 400)], true))
      .mockResolvedValueOnce(plaidPage([plaidTxn('2026-06-03', 550)], false));

    await checkBudgetAlerts(makeUser(), NOW);

    expect(mockTransactionsSync).toHaveBeenNthCalledWith(2, {
      access_token: PLAID_TOKEN,
      cursor: 'cursor-1',
    });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });
});

describe('checkBudgetAlerts: monthly spending', () => {
  it('counts only transactions dated in the current month', async () => {
    mockTransactionsSync.mockResolvedValue(
      plaidPage([
        plaidTxn('2026-05-31', 900),
        plaidTxn('2026-06-01', 300),
        plaidTxn('2026-06-10', 200),
        plaidTxn('2026-06-30', 100),
        plaidTxn('2026-07-01', 800),
      ])
    );

    await checkBudgetAlerts(makeUser(), NOW);

    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('alerts once spending reaches 90% of the monthly limit', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-06-10', 950)]));

    await checkBudgetAlerts(makeUser(), NOW);

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'asha@example.com',
        subject: 'Budget Alert: FOOD_AND_DRINK',
        text: expect.stringContaining('$950.00 of your $1000 monthly budget'),
      })
    );
  });

  it('does not alert below 90%', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-06-10', 899)]));

    await checkBudgetAlerts(makeUser(), NOW);

    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('adds manual expenses to Plaid spending under the same normalized category', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-06-10', 500)]));
    Transaction.find.mockReturnValue(
      leanResult([{ type: 'expense', category: ' food_and_drink ', amount: 450, date: new Date('2026-06-10T10:00:00Z') }])
    );

    await checkBudgetAlerts(makeUser(), NOW);

    const range = getMonthRange(NOW);
    expect(Transaction.find.mock.calls[0][0].$or).toEqual([
      { date: { $gte: range.start, $lt: range.end } },
      { date: null, createdAt: { $gte: range.start, $lt: range.end } },
    ]);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it('ignores manual income and Plaid income', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-06-10', -5000)]));
    Transaction.find.mockReturnValue(leanResult([{ type: 'income', category: 'FOOD_AND_DRINK', amount: 5000 }]));

    await checkBudgetAlerts(makeUser(), NOW);

    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('skips budgets without a positive limit and does not query Plaid for them', async () => {
    const user = makeUser({ budgets: [{ category: 'FOOD_AND_DRINK', limit: 0 }] });

    await checkBudgetAlerts(user, NOW);

    expect(mockTransactionsSync).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

describe('checkBudgetAlerts: duplicate suppression', () => {
  it('sends only one email for the same category, threshold and month across runs', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-06-10', 950)]));
    User.updateOne
      .mockResolvedValueOnce({ modifiedCount: 1 })
      .mockResolvedValueOnce({ modifiedCount: 0 });

    const user = makeUser();
    await checkBudgetAlerts(user, NOW);
    await checkBudgetAlerts(user, NOW);

    expect(mockSendEmail).toHaveBeenCalledTimes(1);

    const [filter, update] = User.updateOne.mock.calls[0];
    expect(filter).toEqual({
      _id: 'user-1',
      budgetAlertLog: {
        $not: { $elemMatch: { period: '2026-06', category: 'FOOD_AND_DRINK', threshold: 90 } },
      },
    });
    expect(update.$push.budgetAlertLog).toMatchObject({
      period: '2026-06',
      category: 'FOOD_AND_DRINK',
      threshold: 90,
    });
  });

  it('sends a fresh alert in the next month', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-07-02', 950)]));

    await checkBudgetAlerts(makeUser(), new Date('2026-07-05T06:00:00Z'));

    expect(User.updateOne.mock.calls[0][0].budgetAlertLog.$not.$elemMatch.period).toBe('2026-07');
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it('sends one alert when two budgets normalize to the same category', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-06-10', 950)]));
    User.updateOne
      .mockResolvedValueOnce({ modifiedCount: 1 })
      .mockResolvedValueOnce({ modifiedCount: 0 });

    await checkBudgetAlerts(
      makeUser({
        budgets: [
          { category: 'FOOD_AND_DRINK', limit: 1000 },
          { category: 'food_and_drink', limit: 1000 },
        ],
      }),
      NOW
    );

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it('releases the claim when the email fails so the next run can retry', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-06-10', 950)]));
    mockSendEmail.mockRejectedValueOnce(new Error('SMTP unavailable'));

    await expect(checkBudgetAlerts(makeUser(), NOW)).resolves.toBeUndefined();

    expect(User.updateOne).toHaveBeenLastCalledWith(
      { _id: 'user-1' },
      { $pull: { budgetAlertLog: { period: '2026-06', category: 'FOOD_AND_DRINK', threshold: 90 } } }
    );

    mockSendEmail.mockResolvedValue({ messageId: 'retry' });
    await checkBudgetAlerts(makeUser(), NOW);

    expect(mockSendEmail).toHaveBeenCalledTimes(2);
  });

  it('escapes user-controlled values in the HTML body', async () => {
    mockTransactionsSync.mockResolvedValue(plaidPage([plaidTxn('2026-06-10', 950)]));

    await checkBudgetAlerts(makeUser({ name: '<img src=x onerror=alert(1)>' }), NOW);

    const { html } = mockSendEmail.mock.calls[0][0];
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
});

describe('budget controller category handling', () => {
  const makeReq = (body = {}, params = {}) => ({ user: { id: 'user-1' }, body, params });
  const makeRes = () => {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    return res;
  };

  it('stores budget categories in normalized form', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    const user = { budgets: [], save };
    User.findById.mockResolvedValue(user);

    await setBudget(makeReq({ category: ' food_and_drink ', limit: 500 }), makeRes());

    expect(user.budgets).toEqual([{ category: 'FOOD_AND_DRINK', limit: 500 }]);
    expect(save).toHaveBeenCalled();
  });

  it('updates a case-variant budget instead of creating a duplicate', async () => {
    const user = { budgets: [{ category: 'food', limit: 300 }], save: jest.fn().mockResolvedValue(undefined) };
    User.findById.mockResolvedValue(user);

    await setBudget(makeReq({ category: 'FOOD', limit: 600 }), makeRes());

    expect(user.budgets).toEqual([{ category: 'FOOD', limit: 600 }]);
  });

  it('deletes a budget regardless of the casing used in the URL', async () => {
    const user = { budgets: [{ category: 'FOOD_AND_DRINK', limit: 300 }], save: jest.fn().mockResolvedValue(undefined) };
    User.findById.mockResolvedValue(user);
    const res = makeRes();

    await deleteBudget(makeReq({}, { category: 'food_and_drink' }), res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(user.budgets).toEqual([]);
  });
});
