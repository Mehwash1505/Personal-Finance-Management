const mockTransactionsSync = jest.fn();

jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({
    transactionsSync: (...args) => mockTransactionsSync(...args),
  }),
}));

jest.mock('../utils/encryption.js', () => ({
  decrypt: (token) => `plain-${token}`,
}));

const {
  PLAID_CACHE_TTL_MS,
  clearPlaidTransactionCache,
  fetchPlaidTransactions,
  PlaidUnavailableError,
} = require('../services/budgetSpendService');

const START = new Date('2026-06-15T06:00:00Z');
const user = { _id: 'user-1', plaidAccessToken: 'sealed-A' };
const page = (ids) => ({ data: { added: ids.map((id) => ({ transaction_id: id })), has_more: false, next_cursor: 'c' } });

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(START);
  mockTransactionsSync.mockReset();
  clearPlaidTransactionCache();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('fetchPlaidTransactions cache', () => {
  it('reuses a successful read within the TTL instead of calling Plaid again', async () => {
    mockTransactionsSync.mockResolvedValue(page(['a']));

    const first = await fetchPlaidTransactions(user);
    jest.setSystemTime(START.getTime() + PLAID_CACHE_TTL_MS - 1000);
    const second = await fetchPlaidTransactions(user);

    expect(mockTransactionsSync).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it('shares one in-flight Plaid request between concurrent callers', async () => {
    mockTransactionsSync.mockResolvedValue(page(['a']));

    await Promise.all([fetchPlaidTransactions(user), fetchPlaidTransactions(user), fetchPlaidTransactions(user)]);

    expect(mockTransactionsSync).toHaveBeenCalledTimes(1);
  });

  it('never serves an expired read: after the TTL Plaid is queried again', async () => {
    mockTransactionsSync.mockResolvedValueOnce(page(['old'])).mockResolvedValueOnce(page(['new']));

    await fetchPlaidTransactions(user);
    jest.setSystemTime(START.getTime() + PLAID_CACHE_TTL_MS + 1);
    const refreshed = await fetchPlaidTransactions(user);

    expect(mockTransactionsSync).toHaveBeenCalledTimes(2);
    expect(refreshed.map((t) => t.transaction_id)).toEqual(['new']);
  });

  it('does not cache failures, so a later successful read is used', async () => {
    mockTransactionsSync.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(page(['a']));

    await expect(fetchPlaidTransactions(user)).rejects.toBeInstanceOf(PlaidUnavailableError);
    const recovered = await fetchPlaidTransactions(user);

    expect(mockTransactionsSync).toHaveBeenCalledTimes(2);
    expect(recovered.map((t) => t.transaction_id)).toEqual(['a']);
  });

  it('does not reuse data across tokens, so a relinked account reads its own history', async () => {
    mockTransactionsSync.mockResolvedValueOnce(page(['from-A'])).mockResolvedValueOnce(page(['from-B']));

    await fetchPlaidTransactions(user);
    const relinked = await fetchPlaidTransactions({ _id: 'user-1', plaidAccessToken: 'sealed-B' });

    expect(mockTransactionsSync).toHaveBeenCalledTimes(2);
    expect(relinked.map((t) => t.transaction_id)).toEqual(['from-B']);
  });

  it('makes no Plaid call for users without a linked token', async () => {
    const transactions = await fetchPlaidTransactions({ _id: 'user-2', plaidAccessToken: undefined });

    expect(transactions).toEqual([]);
    expect(mockTransactionsSync).not.toHaveBeenCalled();
  });
});
