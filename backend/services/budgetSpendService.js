const Transaction = require('../models/Transaction.js');
const { createPlaidClient } = require('../config/plaid.js');
const { decrypt } = require('../utils/encryption.js');
const {
  buildCountedTransactions,
  buildSpendingByCategory,
  filterByPeriod,
  getMonthPeriod,
  getMonthRange,
  roundCurrency,
} = require('./financialCalculations.js');

const plaidClient = createPlaidClient();

const MAX_PLAID_PAGES = 20;
const PLAID_CACHE_TTL_MS = 60 * 1000;
const PLAID_CACHE_MAX_ENTRIES = 500;

const BANK_STATUS = {
  NOT_LINKED: 'not_linked',
  AVAILABLE: 'available',
  UNAVAILABLE: 'unavailable',
};

class PlaidUnavailableError extends Error {
  constructor(reason) {
    super(`Plaid transactions unavailable: ${reason}`);
    this.name = 'PlaidUnavailableError';
    this.code = 'PLAID_UNAVAILABLE';
  }
}

class PlaidConnectionError extends PlaidUnavailableError {
  constructor() {
    super('stored access token could not be decrypted');
    this.name = 'PlaidConnectionError';
    this.code = 'PLAID_CONNECTION_REQUIRES_RELINK';
  }
}

const decryptPlaidAccessToken = (user) => {
  if (!user?.plaidAccessToken) {
    return null;
  }

  try {
    return decrypt(user.plaidAccessToken);
  } catch (error) {
    console.error('Stored Plaid token could not be decrypted; the bank connection needs relinking.', {
      userId: String(user._id),
      reason: error.message,
    });
    throw new PlaidConnectionError();
  }
};

// Keyed by the sealed token so relinking or disconnecting never reuses another link's data.
const plaidCache = new Map();

const clearPlaidTransactionCache = () => {
  plaidCache.clear();
};

const readPlaidTransactions = async (user) => {
  const accessToken = decryptPlaidAccessToken(user);

  try {
    const transactions = [];
    let cursor;
    let hasMore = true;
    let pageCount = 0;

    while (hasMore) {
      if (pageCount === MAX_PLAID_PAGES) {
        throw new Error('transaction history is incomplete');
      }

      const { data } = await plaidClient.transactionsSync({
        access_token: accessToken,
        ...(cursor ? { cursor } : {}),
      });

      transactions.push(...(data.added || []));
      cursor = data.next_cursor;
      hasMore = data.has_more;
      pageCount += 1;
    }

    return transactions;
  } catch (error) {
    throw new PlaidUnavailableError(error.response?.data?.error_code || error.message);
  }
};

// Throws instead of returning partial data so callers never report spending that Plaid did not confirm.
// Successful reads are reused for PLAID_CACHE_TTL_MS; failures are never cached, and expired entries are never served.
const fetchPlaidTransactions = (user) => {
  if (!user.plaidAccessToken) {
    return Promise.resolve([]);
  }

  const key = `${String(user._id)}:${user.plaidAccessToken}`;
  const now = Date.now();
  const cached = plaidCache.get(key);

  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }

  const promise = readPlaidTransactions(user);
  plaidCache.delete(key);
  plaidCache.set(key, { promise, expiresAt: now + PLAID_CACHE_TTL_MS });

  if (plaidCache.size > PLAID_CACHE_MAX_ENTRIES) {
    plaidCache.delete(plaidCache.keys().next().value);
  }

  promise.catch(() => {
    if (plaidCache.get(key)?.promise === promise) {
      plaidCache.delete(key);
    }
  });

  return promise;
};

// Returns expense totals keyed by normalized category for the current IST calendar month.
const getMonthlySpending = async (user, now = new Date()) => {
  const range = getMonthRange(now);
  const inRange = { $gte: range.start, $lt: range.end };

  const [plaidTransactions, manualTransactions] = await Promise.all([
    fetchPlaidTransactions(user),
    Transaction.find({
      user: user._id,
      $or: [{ date: inRange }, { date: null, createdAt: inRange }],
    }).lean(),
  ]);

  const counted = filterByPeriod(
    buildCountedTransactions({ plaidTransactions, manualTransactions }),
    getMonthPeriod(now)
  );

  return { period: getMonthRange(now).period, totals: buildSpendingByCategory(counted) };
};

const toLedgerRow = (transaction) => ({
  id: transaction.id,
  name: transaction.name,
  amount: roundCurrency(Math.abs(Number(transaction.amount) || 0)),
  type: transaction.type,
  category: transaction.category,
  date: transaction.dateKey,
  source: transaction.source,
});

// Returns counted entries (with dateKey). Manual rows still load when Plaid is down;
// bankStatus tells callers that bank data is missing so totals are never presented as complete.
const loadCountedLedger = async (user) => {
  const manualTransactions = await Transaction.find({ user: user._id }).lean();

  if (!user.plaidAccessToken) {
    return {
      bankStatus: BANK_STATUS.NOT_LINKED,
      transactions: buildCountedTransactions({ manualTransactions }),
    };
  }

  try {
    const plaidTransactions = await fetchPlaidTransactions(user);

    return {
      bankStatus: BANK_STATUS.AVAILABLE,
      transactions: buildCountedTransactions({ plaidTransactions, manualTransactions }),
    };
  } catch (error) {
    if (!(error instanceof PlaidUnavailableError)) {
      throw error;
    }

    return {
      bankStatus: BANK_STATUS.UNAVAILABLE,
      transactions: buildCountedTransactions({ manualTransactions }),
    };
  }
};

module.exports = {
  BANK_STATUS,
  PLAID_CACHE_TTL_MS,
  getMonthRange,
  fetchPlaidTransactions,
  getMonthlySpending,
  loadCountedLedger,
  toLedgerRow,
  clearPlaidTransactionCache,
  decryptPlaidAccessToken,
  PlaidConnectionError,
  PlaidUnavailableError,
};
