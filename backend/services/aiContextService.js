const Bill = require('../models/Bill.js');
const Goal = require('../models/Goal.js');
const Investment = require('../models/Investment.js');
const { BANK_STATUS, loadCountedLedger } = require('./budgetSpendService.js');
const { toBillView, summarizeBills } = require('./billService.js');
const { toHoldingView, summarizePortfolio } = require('./investmentService.js');
const {
  buildBudgetStatus,
  buildGoalProgress,
  buildSpendingByCategory,
  filterByPeriod,
  getMonthPeriod,
  getMonthRange,
  roundCurrency,
  summarizeTotals,
  toIstDateKey,
} = require('./financialCalculations.js');
const { normalizeCategory } = require('../utils/categories.js');

const MAX_LIST_ITEMS = 10;
const MAX_BUDGET_ITEMS = 20;
const MAX_TOP_CATEGORIES = 5;
const MAX_RECENT_TRANSACTIONS = 15;

const summarizeMonth = (rows, period) => {
  const topCategories = Object.entries(buildSpendingByCategory(rows))
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_TOP_CATEGORIES)
    .map(([category, amount]) => ({ category, amount: roundCurrency(amount) }));

  return {
    period: period.key,
    ...summarizeTotals(rows),
    transactionCount: rows.length,
    topCategories,
  };
};

const toTransactionRow = (transaction) => ({
  date: transaction.dateKey,
  name: transaction.name,
  amount: roundCurrency(Math.abs(Number(transaction.amount) || 0)),
  type: transaction.type,
  category: transaction.category,
});

const buildBudgets = (user, spendingByCategory) => {
  const budgets = user.budgets || [];
  const items = budgets.slice(0, MAX_BUDGET_ITEMS).map((budget) =>
    buildBudgetStatus(
      { category: budget.category, limit: budget.limit },
      spendingByCategory[normalizeCategory(budget.category)] || 0
    )
  );

  const monthlySpent = Object.values(spendingByCategory).reduce((total, value) => total + value, 0);
  const overall = user.monthlyBudgetLimit > 0
    ? buildBudgetStatus({ category: 'OVERALL', limit: user.monthlyBudgetLimit }, monthlySpent)
    : null;

  return { count: budgets.length, items, overall };
};

const buildGoals = (goals, now) => ({
  count: goals.length,
  items: goals.slice(0, MAX_LIST_ITEMS).map((goal) => ({
    name: goal.name,
    ...buildGoalProgress(goal, now),
  })),
});

const buildBills = (bills, now) => {
  const views = bills.map((bill) => toBillView(bill, now));
  const unpaid = views
    .filter((bill) => bill.status !== 'paid')
    .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));

  return {
    summary: summarizeBills(views),
    items: unpaid.slice(0, MAX_LIST_ITEMS).map((bill) => ({
      name: bill.name,
      amount: roundCurrency(bill.amount),
      category: bill.category,
      dueDate: bill.dueDateKey,
      status: bill.status,
      isRecurring: bill.isRecurring,
    })),
  };
};

const buildInvestments = (holdings) => {
  const views = holdings.map(toHoldingView);
  const portfolio = summarizePortfolio(views);

  return {
    ...portfolio,
    holdings: views.slice(0, MAX_LIST_ITEMS).map((view) => ({
      name: view.name,
      symbol: view.symbol,
      assetType: view.assetType,
      quantity: view.quantity,
      investedAmount: view.investedAmount,
      currentPrice: view.currentPrice,
      priceStatus: view.priceStatus,
      currentValue: view.currentValue,
      profitLoss: view.profitLoss,
    })),
  };
};

const buildDataGaps = ({ bankStatus, transactionCount, budgetCount, goalCount, billCount, portfolio }) => {
  const gaps = [];

  if (bankStatus === BANK_STATUS.NOT_LINKED) {
    gaps.push('No bank account is linked, so transactions are limited to manual entries.');
  }
  if (bankStatus === BANK_STATUS.UNAVAILABLE) {
    gaps.push('Bank transactions could not be loaded right now, so spending figures may be incomplete.');
  }
  if (transactionCount === 0) gaps.push('No transactions are recorded for the current month.');
  if (budgetCount === 0) gaps.push('No budgets are set.');
  if (goalCount === 0) gaps.push('No savings goals are set.');
  if (billCount === 0) gaps.push('No bills are recorded.');
  if (portfolio.holdingCount === 0) gaps.push('No investment holdings are recorded.');
  if (portfolio.unpricedCount > 0) {
    gaps.push(`${portfolio.unpricedCount} investment holding(s) have no current price, so their current value is unknown.`);
  }

  return gaps;
};

// Pure: builds the only financial facts the advisor may use. Money is computed by the shared services.
const composeFinancialContext = ({ user, bankStatus, transactions, bills, goals, holdings, now = new Date() }) => {
  const currentPeriod = getMonthPeriod(now);
  const previousPeriod = getMonthPeriod(new Date(getMonthRange(now).start.getTime() - 1));

  const currentRows = filterByPeriod(transactions, currentPeriod);
  const current = summarizeMonth(currentRows, currentPeriod);
  const previous = summarizeMonth(filterByPeriod(transactions, previousPeriod), previousPeriod);
  const budgets = buildBudgets(user, buildSpendingByCategory(currentRows));
  const goalSummary = buildGoals(goals, now);
  const billSummary = buildBills(bills, now);
  const investments = buildInvestments(holdings);

  const recentTransactions = [...currentRows]
    .sort((a, b) => (b.dateKey || '').localeCompare(a.dateKey || ''))
    .slice(0, MAX_RECENT_TRANSACTIONS)
    .map(toTransactionRow);

  const dataGaps = buildDataGaps({
    bankStatus,
    transactionCount: current.transactionCount,
    budgetCount: budgets.count,
    goalCount: goalSummary.count,
    billCount: bills.length,
    portfolio: investments,
  });

  return {
    asOf: toIstDateKey(now),
    currency: 'INR',
    bank: { status: bankStatus },
    currentMonth: { ...current, budgetPeriod: currentPeriod.key },
    previousMonth: previous,
    budgets,
    savingsGoals: goalSummary,
    bills: billSummary,
    investments,
    recentTransactions,
    dataGaps,
  };
};

// Ownership: every query is scoped to the signed-in user's id.
const loadFinancialContext = async (user, now = new Date()) => {
  const [ledger, bills, goals, holdings] = await Promise.all([
    loadCountedLedger(user),
    Bill.find({ user: user._id }).lean(),
    Goal.find({ user: user._id }).lean(),
    Investment.find({ user: user._id }).lean(),
  ]);

  return composeFinancialContext({
    user,
    bankStatus: ledger.bankStatus,
    transactions: ledger.transactions,
    bills,
    goals,
    holdings,
    now,
  });
};

module.exports = { composeFinancialContext, loadFinancialContext };
