const mockTransactionsSync = jest.fn();

jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({
    transactionsSync: (...args) => mockTransactionsSync(...args),
  }),
}));

jest.mock('../utils/encryption.js', () => ({
  decrypt: () => 'access-token',
}));

const {
  clearPlaidTransactionCache,
  fetchPlaidTransactions,
  PlaidUnavailableError,
} = require('../services/budgetSpendService');
const {
  buildCountedTransactions,
  summarizeTotals,
} = require('../services/financialCalculations');

beforeEach(() => {
  mockTransactionsSync.mockReset();
  clearPlaidTransactionCache();
});

describe('buildCountedTransactions', () => {
  const plaidTransactions = [
    { transaction_id: 'p1', amount: 40, name: 'Coffee', date: '2026-11-10', pending: false },
    { transaction_id: 'p2', amount: 20, name: 'Pending fuel', date: '2026-11-11', pending: true },
    {
      transaction_id: 'p3',
      amount: 30,
      name: 'Fuel posted',
      date: '2026-11-12',
      pending: false,
      pending_transaction_id: 'p2',
    },
    { transaction_id: 'p1', amount: 40, name: 'Coffee duplicate', date: '2026-11-10', pending: false },
  ];

  const manualTransactions = [
    {
      _id: 'm1',
      name: 'Salary',
      amount: 100,
      type: 'income',
      category: 'Salary',
      source: 'manual',
      createdAt: new Date('2026-11-01T00:00:00Z'),
      txnHash: 'hash-1',
    },
    {
      _id: 'm2',
      name: 'AA feed',
      amount: 999,
      type: 'expense',
      category: 'Other',
      source: 'aa',
      createdAt: new Date('2026-11-02T00:00:00Z'),
    },
    {
      _id: 'm3',
      name: 'Statement copy',
      amount: 100,
      type: 'income',
      category: 'Salary',
      source: 'statement',
      createdAt: new Date('2026-11-03T00:00:00Z'),
      txnHash: 'hash-1',
    },
  ];

  it('counts only posted, unique Plaid rows and non-AA, non-duplicate manual rows', () => {
    const counted = buildCountedTransactions({ plaidTransactions, manualTransactions });

    expect(counted.map((t) => t.id).sort()).toEqual(['m1', 'p1', 'p3']);
  });

  it('falls back to createdAt when a manual row has no date', () => {
    const [manual] = buildCountedTransactions({ manualTransactions });

    expect(manual.dateKey).toBe('2026-11-01');
  });

  it('reports income minus expenses as net cash flow', () => {
    const counted = buildCountedTransactions({ plaidTransactions, manualTransactions });

    expect(summarizeTotals(counted)).toMatchObject({
      income: 100,
      expenses: 70,
      netCashFlow: 30,
    });
  });
});

describe('fetchPlaidTransactions', () => {
  const user = { plaidAccessToken: 'sealed-token' };

  it('reads every Plaid page before returning', async () => {
    mockTransactionsSync
      .mockResolvedValueOnce({ data: { added: [{ transaction_id: 'a' }], has_more: true, next_cursor: 'c1' } })
      .mockResolvedValueOnce({ data: { added: [{ transaction_id: 'b' }], has_more: false, next_cursor: 'c2' } });

    const transactions = await fetchPlaidTransactions(user);

    expect(transactions.map((t) => t.transaction_id)).toEqual(['a', 'b']);
    expect(mockTransactionsSync).toHaveBeenNthCalledWith(2, { access_token: 'access-token', cursor: 'c1' });
  });

  it('throws instead of returning a partial history when a later page fails', async () => {
    mockTransactionsSync
      .mockResolvedValueOnce({ data: { added: [{ transaction_id: 'a' }], has_more: true, next_cursor: 'c1' } })
      .mockRejectedValueOnce(new Error('network down'));

    await expect(fetchPlaidTransactions(user)).rejects.toBeInstanceOf(PlaidUnavailableError);
  });

  it('throws when the history exceeds the page limit', async () => {
    mockTransactionsSync.mockResolvedValue({ data: { added: [], has_more: true, next_cursor: 'c' } });

    await expect(fetchPlaidTransactions(user)).rejects.toBeInstanceOf(PlaidUnavailableError);
    expect(mockTransactionsSync).toHaveBeenCalledTimes(20);
  });
});
