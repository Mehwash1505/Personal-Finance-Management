const { normalizeCategory } = require('../utils/categories.js');
const {
  buildSpendingByCategory,
  buildBudgetStatus,
  buildGoalProgress,
} = require('./financialCalculations.js');

const SPIKE_THRESHOLD = 0.15;
const LOW_SAVINGS_RATE = 0.1;
const HIGH_SAVINGS_RATE = 0.2;
const BILL_WINDOW_DAYS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

const formatINR = (value) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value) || 0);

const sum = (values) => values.reduce((total, value) => total + value, 0);

const monthRange = (year, month) => ({
  start: Date.UTC(year, month, 1),
  end: Date.UTC(year, month + 1, 1),
});

const isInRange = (date, { start, end }) => {
  const time = new Date(date).getTime();

  return !Number.isNaN(time) && time >= start && time < end;
};

const buildInsights = ({ transactions, budgets, goals = [], bills, now }) => {
  const insights = [];
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();

  const currentRange = monthRange(year, month);
  const previousRange = monthRange(year, month - 1);

  const currentTransactions = transactions.filter((t) =>
    isInRange(t.date, currentRange)
  );
  const previousTransactions = transactions.filter((t) =>
    isInRange(t.date, previousRange)
  );

  const currentSpending = buildSpendingByCategory(currentTransactions);
  const previousSpending = buildSpendingByCategory(previousTransactions);

  const currentExpenses = sum(Object.values(currentSpending));
  const previousExpenses = sum(Object.values(previousSpending));
  const currentIncome = sum(
    currentTransactions
      .filter((t) => t.type === 'income')
      .map((t) => Math.abs(Number(t.amount) || 0))
  );

  const topCategory = Object.entries(currentSpending).sort(
    (a, b) => b[1] - a[1]
  )[0];

  if (topCategory) {
    insights.push({
      type: 'info',
      title: 'Top Spending Category',
      category: 'spending',
      message: `Your biggest spending category this month is ${topCategory[0]} at ${formatINR(topCategory[1])}.`,
    });
  }

  if (previousExpenses > 0) {
    const change = (currentExpenses - previousExpenses) / previousExpenses;

    if (change > SPIKE_THRESHOLD) {
      insights.push({
        type: 'warning',
        title: 'Spending Alert',
        category: 'spending',
        message: `Spending is up ${Math.round(change * 100)}% compared with last month.`,
      });
    }
  }

  if (currentIncome > 0) {
    const savingsRate = (currentIncome - currentExpenses) / currentIncome;
    const percent = Math.round(savingsRate * 100);

    if (savingsRate < LOW_SAVINGS_RATE) {
      insights.push({
        type: 'warning',
        title: 'Savings Alert',
        category: 'savings',
        message: `Your savings rate this month is ${percent}%, below the ${LOW_SAVINGS_RATE * 100}% target.`,
      });
    } else if (savingsRate > HIGH_SAVINGS_RATE) {
      insights.push({
        type: 'success',
        title: 'Savings Milestone',
        category: 'savings',
        message: `You are saving ${percent}% of your income this month. Great work.`,
      });
    }
  }

  budgets.forEach((budget) => {
    const category = normalizeCategory(budget.category);
    const limit = Number(budget.limit) || 0;

    if (limit <= 0) return;

    const status = buildBudgetStatus({ category, limit }, currentSpending[category] || 0);

    if (status.status === 'over') {
      insights.push({
        type: 'warning',
        title: 'Budget Warning',
        category: 'budget',
        message: `You have exceeded your ${category} budget by ${formatINR(status.overBy)}.`,
      });
    } else if (status.status === 'near') {
      insights.push({
        type: 'info',
        title: 'Budget Nearing Limit',
        category: 'budget',
        message: `You have used ${status.percentUsed}% of your ${category} budget, with ${formatINR(status.remaining)} left.`,
      });
    }
  });

  goals.forEach((goal) => {
    const progress = buildGoalProgress(goal, now);

    if (progress.status === 'completed') {
      insights.push({
        type: 'success',
        title: 'Goal Reached',
        category: 'goals',
        message: `You reached your "${goal.name}" goal of ${formatINR(progress.targetAmount)}.`,
      });
    } else if (progress.status === 'behind') {
      insights.push({
        type: 'warning',
        title: 'Goal Behind Schedule',
        category: 'goals',
        message: `"${goal.name}" is behind schedule. Save ${formatINR(progress.requiredMonthly)} a month to reach it by the deadline.`,
      });
    } else if (progress.status === 'overdue') {
      insights.push({
        type: 'warning',
        title: 'Goal Overdue',
        category: 'goals',
        message: `"${goal.name}" passed its deadline with ${formatINR(progress.remaining)} still to save.`,
      });
    }
  });

  const todayStart = Date.UTC(year, month, now.getUTCDate());
  const windowEnd = todayStart + BILL_WINDOW_DAYS * DAY_MS;

  bills.forEach((bill) => {
    const due = new Date(bill.dueDate).getTime();

    if (bill.isPaid || Number.isNaN(due) || due < todayStart || due > windowEnd) {
      return;
    }

    const daysLeft = Math.round((due - todayStart) / DAY_MS);
    const when = daysLeft === 0 ? 'today' : `in ${daysLeft} day(s)`;

    insights.push({
      type: 'warning',
      title: 'Bill Reminder',
      category: 'bills',
      message: `${bill.name} of ${formatINR(bill.amount)} is due ${when}.`,
    });
  });

  return insights;
};

const RECURRING_MIN_MONTHS = 2;
const RECURRING_AMOUNT_TOLERANCE = 0.02;
const EMI_PATTERN = /\b(EMI|LOAN|INSTALMENT|INSTALLMENT)\b/i;
const MERCHANT_NOISE = new Set(['UPI', 'NEFT', 'IMPS', 'NACH', 'ECS', 'PAYMENT', 'PAYMENTS', 'DR', 'CR']);

const merchantKey = (name) => {
  const firstWord = String(name || '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .split(/\s+/)
    .find((word) => word.length > 1 && !MERCHANT_NOISE.has(word));

  return firstWord || '';
};

const monthKey = (date) => `${date.getUTCFullYear()}-${date.getUTCMonth()}`;

const clusterByAmount = (items) => {
  const clusters = [];

  [...items]
    .sort((a, b) => a.amount - b.amount)
    .forEach((item) => {
      const cluster = clusters.find(
        (c) => Math.abs(item.amount - c.anchor) <= Math.max(1, c.anchor * RECURRING_AMOUNT_TOLERANCE)
      );

      if (cluster) {
        cluster.items.push(item);
      } else {
        clusters.push({ anchor: item.amount, items: [item] });
      }
    });

  return clusters.map((cluster) => cluster.items);
};

const detectRecurring = (transactions) => {
  const groups = new Map();

  transactions.forEach((transaction) => {
    const amount = Math.abs(Number(transaction.amount) || 0);
    const date = new Date(transaction.date);
    const key = merchantKey(transaction.name);

    if (transaction.type !== 'expense' || !amount || !key || Number.isNaN(date.getTime())) {
      return;
    }

    const items = groups.get(key) || [];
    items.push({ name: transaction.name, amount, date });
    groups.set(key, items);
  });

  const recurring = [];

  groups.forEach((items) => {
    clusterByAmount(items).forEach((cluster) => {
      const months = new Set(cluster.map((item) => monthKey(item.date)));

      if (months.size < RECURRING_MIN_MONTHS) return;

      const latest = cluster.reduce((a, b) => (b.date > a.date ? b : a));
      const average = cluster.reduce((total, item) => total + item.amount, 0) / cluster.length;

      recurring.push({
        name: latest.name,
        amount: Number(average.toFixed(2)),
        occurrences: cluster.length,
        months: months.size,
        kind: EMI_PATTERN.test(latest.name) ? 'emi' : 'subscription',
        lastDate: latest.date.toISOString(),
      });
    });
  });

  return recurring.sort((a, b) => b.amount - a.amount);
};

module.exports = { buildInsights, detectRecurring };
