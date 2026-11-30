const { normalizeCategory } = require('../utils/categories.js');

// Account Aggregator rows come from a simulated feed, so they never count toward real totals.
const EXCLUDED_SOURCES = new Set(['aa']);

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PLAID_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RANGE_MONTHS_BACK = { 'this-month': 0, 'last-3-months': 2, 'last-6-months': 5, all: null };
const CARD_PAYMENT_DETAILED = 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT';
const TRANSFER_PAIR_WINDOW_DAYS = 3;
const REFUND_MATCH_WINDOW_DAYS = 90;

const isCountedTransaction = (transaction) => !EXCLUDED_SOURCES.has(transaction.source);

const roundCurrency = (value) => Math.round(value * 100) / 100;

const toIstDateKey = (value) => {
  if (value == null) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
};

const getMonthRange = (now = new Date()) => {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();

  return {
    period: `${year}-${String(month + 1).padStart(2, '0')}`,
    start: new Date(Date.UTC(year, month, 1) - IST_OFFSET_MS),
    end: new Date(Date.UTC(year, month + 1, 1) - IST_OFFSET_MS),
  };
};

// Current IST calendar month as inclusive YYYY-MM-DD keys.
const getMonthPeriod = (now = new Date()) => {
  const range = getMonthRange(now);

  return {
    key: range.period,
    start: `${range.period}-01`,
    end: toIstDateKey(new Date(range.end.getTime() - 1)),
  };
};

// Ranges end at the current month so they match the budget window; "all" is unbounded.
const resolvePeriod = (rangeKey, now = new Date()) => {
  if (!Object.prototype.hasOwnProperty.call(RANGE_MONTHS_BACK, rangeKey)) {
    return null;
  }

  const monthsBack = RANGE_MONTHS_BACK[rangeKey];

  if (monthsBack === null) {
    return { key: rangeKey, start: null, end: null };
  }

  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const firstDay = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() - monthsBack, 1));

  return {
    key: rangeKey,
    start: firstDay.toISOString().slice(0, 10),
    end: getMonthPeriod(now).end,
  };
};

const filterByPeriod = (transactions, period) => {
  if (!period || (!period.start && !period.end)) {
    return transactions;
  }

  return transactions.filter(
    (transaction) =>
      transaction.dateKey !== null &&
      (!period.start || transaction.dateKey >= period.start) &&
      (!period.end || transaction.dateKey <= period.end)
  );
};

const dedupeBy = (items, keyOf) => {
  const seen = new Set();

  return items.filter((item) => {
    const key = keyOf(item);

    if (!key) {
      return true;
    }

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
};

// Plaid links a posted transaction to the pending one it replaces; only the posted one is counted.
const dropReplacedPendingTransactions = (plaidTransactions) => {
  const replacedIds = new Set(
    plaidTransactions.map((transaction) => transaction.pending_transaction_id).filter(Boolean)
  );

  return plaidTransactions.filter((transaction) => !replacedIds.has(transaction.transaction_id));
};

const countedPlaidTransactions = (plaidTransactions) =>
  dedupeBy(dropReplacedPendingTransactions(plaidTransactions), (transaction) => transaction.transaction_id).filter(
    (transaction) => !transaction.pending
  );

// Plaid signs amounts from the account holder's view: positive is money out, negative is money in.
const plaidAmount = (transaction) => Number(transaction.amount) || 0;
const plaidPrimary = (transaction) => transaction.personal_finance_category?.primary || '';
const isCardPayment = (transaction) => transaction.personal_finance_category?.detailed === CARD_PAYMENT_DETAILED;
const isTransferCategory = (transaction) => plaidPrimary(transaction).startsWith('TRANSFER_');
const isIncomeCategory = (transaction) => plaidPrimary(transaction) === 'INCOME';

const daysBetween = (from, to) => {
  if (!PLAID_DATE_PATTERN.test(from || '') || !PLAID_DATE_PATTERN.test(to || '')) {
    return null;
  }

  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
};

const sameMoney = (a, b) =>
  Math.round(Math.abs(plaidAmount(a)) * 100) === Math.round(Math.abs(plaidAmount(b)) * 100);

const merchantKey = (transaction) =>
  String(transaction.merchant_name || transaction.name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const isInternalTransferPair = (outflow, inflow) => {
  const gap = daysBetween(outflow.date, inflow.date);

  return (
    Boolean(outflow.account_id && inflow.account_id) &&
    outflow.account_id !== inflow.account_id &&
    sameMoney(outflow, inflow) &&
    gap !== null &&
    Math.abs(gap) <= TRANSFER_PAIR_WINDOW_DAYS
  );
};

// Pairs only when each side has exactly one counterpart, so an ambiguous transfer is never guessed.
const pairUniquely = (lefts, rights, canPair) => {
  const pairs = [];

  lefts.forEach((left) => {
    const options = rights.filter((right) => canPair(left, right));

    if (options.length !== 1) {
      return;
    }

    const [right] = options;

    if (lefts.filter((other) => canPair(other, right)).length === 1) {
      pairs.push([left, right]);
    }
  });

  return pairs;
};

const canMatchRefund = (original, refund) => {
  const gap = daysBetween(original.date, refund.date);

  return (
    gap !== null &&
    gap >= 0 &&
    gap <= REFUND_MATCH_WINDOW_DAYS &&
    original.account_id === refund.account_id &&
    merchantKey(original) !== '' &&
    merchantKey(original) === merchantKey(refund) &&
    sameMoney(original, refund)
  );
};

// Each refund nets against the most recent unmatched purchase with the same merchant, account and amount.
// Ties on that date are ambiguous and stay unmatched.
const matchRefunds = (refunds, originals) => {
  const matches = new Map();
  const used = new Set();

  [...refunds]
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''))
    .forEach((refund) => {
      const candidates = originals.filter((original) => !used.has(original) && canMatchRefund(original, refund));

      if (candidates.length === 0) {
        return;
      }

      const latestDate = candidates.reduce((latest, candidate) => (candidate.date > latest ? candidate.date : latest), '');
      const newest = candidates.filter((candidate) => candidate.date === latestDate);

      if (newest.length !== 1) {
        return;
      }

      used.add(newest[0]);
      matches.set(refund, newest[0]);
    });

  return matches;
};

// Returns the Plaid transactions that count toward totals, each with its income or expense type.
// Excluded: internal transfers (both sides), credit card payments, matched refunds (netted into the purchase),
// and unmatched inflows that are not income. Unpaired transfer-outs stay expenses, as before.
const classifyPlaidTransactions = (plaidTransactions) => {
  const settled = countedPlaidTransactions(plaidTransactions);

  const internal = new Set(
    pairUniquely(
      settled.filter((transaction) => plaidPrimary(transaction) === 'TRANSFER_OUT' && plaidAmount(transaction) > 0),
      settled.filter((transaction) => plaidPrimary(transaction) === 'TRANSFER_IN' && plaidAmount(transaction) < 0),
      isInternalTransferPair
    ).flat()
  );
  const open = settled.filter((transaction) => !internal.has(transaction));

  const refunds = open.filter(
    (transaction) =>
      plaidAmount(transaction) < 0 &&
      !isIncomeCategory(transaction) &&
      !isTransferCategory(transaction) &&
      !isCardPayment(transaction)
  );
  const originals = open.filter(
    (transaction) =>
      plaidAmount(transaction) > 0 && !isTransferCategory(transaction) && !isCardPayment(transaction)
  );
  const refundMatches = matchRefunds(refunds, originals);
  const netted = new Set([...refundMatches.keys(), ...refundMatches.values()]);

  return open.flatMap((transaction) => {
    if (isCardPayment(transaction) || netted.has(transaction)) {
      return [];
    }

    if (plaidAmount(transaction) > 0) {
      return [{ transaction, type: 'expense' }];
    }

    if (isIncomeCategory(transaction)) {
      return [{ transaction, type: 'income' }];
    }

    return [];
  });
};

const toPlaidEntry = ({ transaction, type }) => ({
  id: transaction.transaction_id,
  amount: Math.abs(plaidAmount(transaction)),
  name: transaction.merchant_name || transaction.name || '',
  type,
  category: transaction.personal_finance_category?.primary || transaction.category?.[0] || 'UNCATEGORIZED',
  date: transaction.date,
  dateKey: PLAID_DATE_PATTERN.test(transaction.date || '') ? transaction.date : null,
  source: 'plaid',
});

const toManualEntry = (transaction) => {
  const date = transaction.date || transaction.createdAt;

  return {
    id: transaction._id ? String(transaction._id) : undefined,
    amount: Math.abs(Number(transaction.amount) || 0),
    name: transaction.name || '',
    type: transaction.type?.toLowerCase(),
    category: transaction.category || 'UNCATEGORIZED',
    date,
    dateKey: toIstDateKey(date),
    source: transaction.source || 'manual',
  };
};

const buildCountedTransactions = ({ plaidTransactions = [], manualTransactions = [] }) => [
  ...classifyPlaidTransactions(plaidTransactions).map(toPlaidEntry),
  ...dedupeBy(manualTransactions.filter(isCountedTransaction), (transaction) => transaction.txnHash).map(
    toManualEntry
  ),
];

const buildSpendingByCategory = (transactions) =>
  transactions.reduce((acc, transaction) => {
    if (transaction.type !== 'expense') {
      return acc;
    }

    const category = normalizeCategory(transaction.category);

    acc[category] = (acc[category] || 0) + Math.abs(Number(transaction.amount) || 0);

    return acc;
  }, {});

const summarizeTotals = (transactions) => {
  let income = 0;
  let expenses = 0;

  transactions.forEach((transaction) => {
    const amount = Math.abs(Number(transaction.amount) || 0);

    if (transaction.type === 'income') {
      income += amount;
    } else if (transaction.type === 'expense') {
      expenses += amount;
    }
  });

  const netCashFlow = income - expenses;

  return {
    income: roundCurrency(income),
    expenses: roundCurrency(expenses),
    netCashFlow: roundCurrency(netCashFlow),
    savingsRate: income > 0 ? roundCurrency((netCashFlow / income) * 100) : null,
  };
};

const BUDGET_ALERT_THRESHOLD_PERCENT = 90;
const AVERAGE_MONTH_DAYS = 30.4375;

// Remaining never goes below zero; overBy is the amount spent beyond the limit.
const buildBudgetStatus = ({ category, limit }, spent) => {
  const cap = Math.max(0, Number(limit) || 0);
  const used = Math.max(0, Number(spent) || 0);
  const ratio = cap > 0 ? (used / cap) * 100 : 0;

  let status = 'ok';
  if (cap > 0 && used > cap) {
    status = 'over';
  } else if (cap > 0 && ratio >= BUDGET_ALERT_THRESHOLD_PERCENT) {
    status = 'near';
  }

  return {
    category,
    limit: roundCurrency(cap),
    spent: roundCurrency(used),
    remaining: roundCurrency(Math.max(0, cap - used)),
    overBy: roundCurrency(Math.max(0, used - cap)),
    percentUsed: roundCurrency(ratio),
    status,
  };
};

const buildGoalProgress = (goal, now = new Date()) => {
  const target = roundCurrency(Math.max(0, Number(goal.targetAmount) || 0));
  const current = roundCurrency(Math.max(0, Number(goal.currentAmount) || 0));
  const remaining = roundCurrency(Math.max(0, target - current));
  const completed = target > 0 && current >= target;

  const deadlineDate = goal.deadline ? new Date(goal.deadline) : null;
  const hasDeadline = Boolean(deadlineDate) && !Number.isNaN(deadlineDate.getTime());
  const deadline = hasDeadline ? toIstDateKey(deadlineDate) : null;
  const daysLeft = hasDeadline ? daysBetween(toIstDateKey(now), deadline) : null;

  let status;
  let expectedAmount = null;
  let requiredMonthly = null;

  if (completed) {
    status = 'completed';
  } else if (!hasDeadline) {
    status = 'no_deadline';
  } else if (daysLeft < 0) {
    status = 'overdue';
  } else {
    const monthsLeft = Math.max(1, Math.ceil(daysLeft / AVERAGE_MONTH_DAYS));
    requiredMonthly = roundCurrency(remaining / monthsLeft);

    const createdAt = goal.createdAt ? new Date(goal.createdAt) : now;
    const span = deadlineDate.getTime() - createdAt.getTime();
    const elapsed = now.getTime() - createdAt.getTime();
    const fraction = span > 0 ? Math.min(1, Math.max(0, elapsed / span)) : 1;

    expectedAmount = roundCurrency(target * fraction);
    status = current >= expectedAmount ? 'on_track' : 'behind';
  }

  return {
    targetAmount: target,
    currentAmount: current,
    remaining,
    percentComplete: target > 0 ? Math.min(100, roundCurrency((current / target) * 100)) : 0,
    deadline,
    daysLeft,
    expectedAmount,
    requiredMonthly,
    status,
  };
};

module.exports = {
  EXCLUDED_SOURCES,
  BUDGET_ALERT_THRESHOLD_PERCENT,
  isCountedTransaction,
  buildCountedTransactions,
  buildSpendingByCategory,
  buildBudgetStatus,
  buildGoalProgress,
  summarizeTotals,
  getMonthRange,
  getMonthPeriod,
  resolvePeriod,
  filterByPeriod,
  roundCurrency,
  toIstDateKey,
};
