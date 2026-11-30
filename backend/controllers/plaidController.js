// controllers/plaidController.js

const { Products, CountryCode } = require('plaid');

const User = require('../models/User.js');
const Transaction = require('../models/Transaction.js');
const Bill = require('../models/Bill.js');
const Goal = require('../models/Goal.js');
const { encrypt } = require('../utils/encryption.js');
const { buildInsights, detectRecurring } = require('../services/insightsService.js');
const {
  decryptPlaidAccessToken,
  fetchPlaidTransactions,
  loadCountedLedger,
  PlaidConnectionError,
  PlaidUnavailableError,
} = require('../services/budgetSpendService.js');
const {
  buildBudgetStatus,
  buildCountedTransactions,
  buildSpendingByCategory,
  filterByPeriod,
  getMonthPeriod,
  resolvePeriod,
  roundCurrency,
  summarizeTotals,
} = require('../services/financialCalculations.js');
const { createPlaidClient } = require('../config/plaid.js');
const { normalizeCategory } = require('../utils/categories.js');

const plaidClient = createPlaidClient();

// --------------------------------------------------
// SHARED HELPERS
// --------------------------------------------------

const PLAID_UNAVAILABLE_CODE = 'PLAID_UNAVAILABLE';

const sendFailure = (res, error, message) => {
  if (error instanceof PlaidConnectionError) {
    return res.status(409).json({
      code: error.code,
      message: 'Your linked bank connection needs attention. Please reconnect your bank account.',
    });
  }

  if (error instanceof PlaidUnavailableError) {
    return res.status(503).json({
      code: PLAID_UNAVAILABLE_CODE,
      message: 'Bank transactions are temporarily unavailable. Totals are hidden until they can be loaded.',
    });
  }

  return res.status(500).json({ message });
};

const buildMonthlySeries = (transactions) => {
  const monthlyData = transactions.reduce((acc, transaction) => {
    if (!transaction.dateKey) {
      return acc;
    }

    const monthKey = transaction.dateKey.slice(0, 7);

    if (!acc[monthKey]) {
      acc[monthKey] = { income: 0, expenses: 0 };
    }

    const amount = Math.abs(Number(transaction.amount) || 0);

    if (transaction.type === 'income') {
      acc[monthKey].income += amount;
    } else if (transaction.type === 'expense') {
      acc[monthKey].expenses += amount;
    }

    return acc;
  }, {});

  return Object.keys(monthlyData)
    .sort()
    .map((monthKey) => {
      const [year, month] = monthKey.split('-').map(Number);
      const date = new Date(year, month - 1, 2);

      const { income, expenses } = monthlyData[monthKey];

      return {
        month: date.toLocaleString('default', { month: 'short', year: 'numeric' }),
        Income: roundCurrency(income),
        Expenses: roundCurrency(expenses),
        Net: roundCurrency(income - expenses),
      };
    });
};

// Throws PlaidConnectionError on decryption failure so callers never treat a broken link as manual-only.
const getPlaidAccessToken = (user) => decryptPlaidAccessToken(user);

const parseDateRange = ({ startDate, endDate }) => {
  const range = {};

  if (startDate) {
    const start = new Date(startDate);

    if (Number.isNaN(start.getTime())) {
      return { invalid: 'Invalid startDate.' };
    }

    range.start = start;
  }

  if (endDate) {
    const end = new Date(endDate);

    if (Number.isNaN(end.getTime())) {
      return { invalid: 'Invalid endDate.' };
    }

    end.setUTCHours(23, 59, 59, 999);
    range.end = end;
  }

  return range;
};

const isWithinRange = (date, { start, end }) => {
  if (!start && !end) {
    return true;
  }

  const time = new Date(date).getTime();

  if (Number.isNaN(time)) {
    return false;
  }

  if (start && time < start.getTime()) return false;
  if (end && time > end.getTime()) return false;

  return true;
};

// Throws when Plaid data cannot be read, so totals are never reported from manual rows alone.
const getCombinedTransactions = async (user, range = {}) => {
  const [plaidTransactions, manualTransactions] = await Promise.all([
    fetchPlaidTransactions(user),
    Transaction.find({ user: user._id }).lean(),
  ]);

  return buildCountedTransactions({ plaidTransactions, manualTransactions }).filter((transaction) =>
    isWithinRange(transaction.date, range)
  );
};

const getCurrentSpending = async (user) => {
  const transactions = await getCombinedTransactions(user);

  return buildSpendingByCategory(transactions);
};

// --------------------------------------------------
// CREATE PLAID LINK TOKEN
// --------------------------------------------------

const createLinkToken = async (req, res) => {
  try {
    const request = {
      user: {
        client_user_id: req.user.id,
      },
      client_name: 'PFM Dashboard',
      products: [Products.Transactions, Products.Investments],
      country_codes: [CountryCode.Us],
      language: 'en',
    };

    const response = await plaidClient.linkTokenCreate(request);

    res.json(response.data);
  } catch (error) {
    console.error(
      'ERROR in createLinkToken:',
      error.response?.data || error.message
    );

    res.status(500).json({
      message: 'Failed to create link token',
    });
  }
};

// --------------------------------------------------
// EXCHANGE PUBLIC TOKEN
// --------------------------------------------------

const exchangePublicToken = async (req, res) => {
  try {
    const { public_token } = req.body;

    const response = await plaidClient.itemPublicTokenExchange({
      public_token,
    });

    const accessToken = response.data.access_token;
    const itemId = response.data.item_id;

    await User.findByIdAndUpdate(req.user.id, {
      plaidAccessToken: encrypt(accessToken),
      plaidItemId: itemId,
    });

    res.status(200).json({
      message: 'Access token saved successfully.',
    });
  } catch (error) {
    console.error(
      'Error exchanging public token:',
      error.response?.data || error.message
    );

    res.status(500).json({
      message: 'Failed to exchange public token.',
    });
  }
};

// --------------------------------------------------
// GET PLAID TRANSACTIONS
// --------------------------------------------------

const getTransactions = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const accessToken = getPlaidAccessToken(user);

    // Return an empty Plaid response for manual-only users.
    if (!accessToken) {
      return res.json({
        added: [],
        modified: [],
        removed: [],
        has_more: false,
        next_cursor: null,
      });
    }

    const response = await plaidClient.transactionsSync({
      access_token: accessToken,
    });

    res.json(response.data);
  } catch (error) {
    console.error(
      'Error fetching transactions:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to fetch transactions.');
  }
};

// --------------------------------------------------
// GET ACCOUNTS
// --------------------------------------------------

const getAccounts = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    const accessToken = getPlaidAccessToken(user);

    if (!accessToken) {
      return res.status(400).json({
        message: 'Plaid access token not found.',
      });
    }

    const response = await plaidClient.accountsGet({
      access_token: accessToken,
    });

    res.json(response.data.accounts);
  } catch (error) {
    console.error(
      'Error fetching accounts:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to fetch accounts.');
  }
};

// --------------------------------------------------
// SPENDING SUMMARY: PLAID + MANUAL
// --------------------------------------------------

const getDataSummary = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const dateRange = parseDateRange(req.query);

    if (dateRange.invalid) {
      return res.status(400).json({ message: dateRange.invalid });
    }

    const transactions = await getCombinedTransactions(user, dateRange);
    const summary = buildSpendingByCategory(transactions);

    const chartData = Object.keys(summary).map((category) => ({
      name: category,
      value: parseFloat(summary[category].toFixed(2)),
    }));

    res.json(chartData);
  } catch (error) {
    console.error(
      'Error fetching summary:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to fetch summary.');
  }
};

// --------------------------------------------------
// MONTHLY SUMMARY: PLAID + MANUAL
// --------------------------------------------------

const getMonthlySummary = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const dateRange = parseDateRange(req.query);

    if (dateRange.invalid) {
      return res.status(400).json({ message: dateRange.invalid });
    }

    const transactions = await getCombinedTransactions(user, dateRange);

    res.json(buildMonthlySeries(transactions));
  } catch (error) {
    console.error(
      'Error fetching monthly summary:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to fetch monthly summary.');
  }
};

// --------------------------------------------------
// NET WORTH
// --------------------------------------------------

const getNetWorth = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const accessToken = getPlaidAccessToken(user);

    // Manual transactions do not contain account balances.
    // Therefore, do not treat income minus expenses as net worth.
    // Account Aggregator balances are simulated and are excluded.
    if (!accessToken) {
      return res.json({
        assets: 0,
        liabilities: 0,
        netWorth: 0,
      });
    }

    const response = await plaidClient.accountsGet({
      access_token: accessToken,
    });

    const accounts = response.data.accounts || [];

    let assets = 0;
    let liabilities = 0;

    accounts.forEach((account) => {
      const type = account.type;
      const balance = Number(account.balances?.current) || 0;

      if (
        type === 'depository' ||
        type === 'investment' ||
        type === 'brokerage'
      ) {
        assets += balance;
      } else if (type === 'credit' || type === 'loan') {
        liabilities += balance;
      }
    });

    const netWorth = assets - liabilities;

    res.json({
      assets: parseFloat(assets.toFixed(2)),
      liabilities: parseFloat(liabilities.toFixed(2)),
      netWorth: parseFloat(netWorth.toFixed(2)),
    });
  } catch (error) {
    console.error(
      'Error fetching net worth:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to fetch net worth.');
  }
};

// --------------------------------------------------
// INVESTMENTS
// --------------------------------------------------

const getInvestments = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    const accessToken = getPlaidAccessToken(user);

    if (!accessToken) {
      return res.status(400).json({
        message: 'Plaid access token not found.',
      });
    }

    const response = await plaidClient.investmentsHoldingsGet({
      access_token: accessToken,
    });

    res.json(response.data);
  } catch (error) {
    console.error(
      'Error fetching investments:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to fetch investments.');
  }
};

// --------------------------------------------------
// FINANCIAL HEALTH SCORE
// --------------------------------------------------

const getHealthScore = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const now = new Date();
    const period = resolvePeriod(req.query.range || 'all', now);

    if (!period) {
      return res.status(400).json({ message: 'Invalid range.' });
    }

    // Credit score component is available only when Plaid is linked.
    let creditScore = 0;
    const accessToken = getPlaidAccessToken(user);

    if (accessToken) {
      const accountsResponse = await plaidClient.accountsGet({
        access_token: accessToken,
      });

      const creditAccounts = (
        accountsResponse.data.accounts || []
      ).filter((account) => account.type === 'credit');

      let totalCreditLimit = 0;
      let totalCreditUsage = 0;

      creditAccounts.forEach((account) => {
        const limit = Number(account.balances?.limit) || 0;
        const current = Number(account.balances?.current) || 0;

        if (limit > 0) {
          totalCreditLimit += limit;
          totalCreditUsage += current;
        }
      });

      // Preserve the existing scoring approach.
      creditScore = 30;

      if (totalCreditLimit > 0) {
        const utilization = totalCreditUsage / totalCreditLimit;

        if (utilization > 0.3) creditScore = 15;
        if (utilization > 0.7) creditScore = 5;
      }
    }

    const allTransactions = await getCombinedTransactions(user);
    const transactions = filterByPeriod(allTransactions, period);

    let totalIncome = 0;
    let totalExpenses = 0;

    transactions.forEach((transaction) => {
      const amount = Math.abs(Number(transaction.amount) || 0);

      if (transaction.type === 'income') {
        totalIncome += amount;
      } else if (transaction.type === 'expense') {
        totalExpenses += amount;
      }
    });

    let savingsScore = 0;

    if (totalIncome > 0) {
      const savingsRate =
        (totalIncome - totalExpenses) / totalIncome;

      if (savingsRate > 0.2) {
        savingsScore = 30;
      } else if (savingsRate > 0) {
        savingsScore = 15;
      }
    }

    // Budgets are monthly limits, so they are scored against the current month regardless of range.
    const spending = buildSpendingByCategory(filterByPeriod(allTransactions, getMonthPeriod(now)));

    let budgetScore = 0;

    if (user.budgets && user.budgets.length > 0) {
      let budgetsMet = 0;

      user.budgets.forEach((budget) => {
        const category = normalizeCategory(budget.category);
        const spent = spending[category] || 0;
        const limit = Number(budget.limit) || 0;

        if (spent <= limit) {
          budgetsMet++;
        }
      });

      budgetScore =
        (budgetsMet / user.budgets.length) * 40;
    } else {
      budgetScore = 10;
    }

    const finalScore = Math.round(
      creditScore + savingsScore + budgetScore
    );

    res.json({
      score: finalScore,
      creditScore,
      savingsScore,
      budgetScore,
    });
  } catch (error) {
    console.error(
      'Error calculating health score:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to calculate score.');
  }
};

// --------------------------------------------------
// RULE-BASED INSIGHTS
// --------------------------------------------------

const getInsights = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const [transactions, bills, goals] = await Promise.all([
      getCombinedTransactions(user),
      Bill.find({ user: user._id }).lean(),
      Goal.find({ user: user._id }).lean(),
    ]);

    const insights = buildInsights({
      transactions,
      budgets: user.budgets || [],
      goals,
      bills,
      now: new Date(),
    });

    res.json({ insights, recurring: detectRecurring(transactions) });
  } catch (error) {
    console.error(
      'Error generating insights:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to generate insights.');
  }
};

// --------------------------------------------------
// DASHBOARD: TOTALS, CATEGORIES, BUDGETS AND LIST FOR ONE PERIOD
// --------------------------------------------------

const getDashboard = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const now = new Date();
    const period = resolvePeriod(req.query.range || 'all', now);

    if (!period) {
      return res.status(400).json({ message: 'Invalid range.' });
    }

    // Manual rows stay available during a Plaid outage; bankStatus marks every figure below as incomplete.
    const { bankStatus, transactions } = await loadCountedLedger(user);
    const selected = filterByPeriod(transactions, period);
    const budgetPeriod = getMonthPeriod(now);
    const budgetSpending = buildSpendingByCategory(filterByPeriod(transactions, budgetPeriod));
    const spending = buildSpendingByCategory(selected);

    const categories = Object.keys(spending)
      .map((name) => ({ name, value: roundCurrency(spending[name]) }))
      .sort((a, b) => b.value - a.value);

    const budgets = (user.budgets || []).map((budget) =>
      buildBudgetStatus(
        { category: budget.category, limit: budget.limit },
        budgetSpending[normalizeCategory(budget.category)] || 0
      )
    );

    const monthlySpent = Object.values(budgetSpending).reduce((total, value) => total + value, 0);
    const monthlyBudget = user.monthlyBudgetLimit > 0
      ? buildBudgetStatus({ category: 'OVERALL', limit: user.monthlyBudgetLimit }, monthlySpent)
      : null;

    const listItems = [...selected]
      .sort((a, b) => (b.dateKey || '').localeCompare(a.dateKey || ''))
      .map((transaction) => ({
        id: transaction.id,
        name: transaction.name,
        amount: roundCurrency(Math.abs(Number(transaction.amount) || 0)),
        type: transaction.type,
        category: transaction.category,
        date: transaction.dateKey,
        source: transaction.source,
      }));

    res.json({
      plaidLinked: Boolean(user.plaidAccessToken),
      bankStatus,
      range: period,
      budgetPeriod,
      totals: summarizeTotals(selected),
      categories,
      budgets,
      monthlyBudget,
      monthly: buildMonthlySeries(selected),
      transactions: listItems,
    });
  } catch (error) {
    console.error(
      'Error fetching dashboard:',
      error.response?.data || error.message
    );

    sendFailure(res, error, 'Failed to fetch dashboard.');
  }
};

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

module.exports = {
  createLinkToken,
  exchangePublicToken,
  getTransactions,
  getAccounts,
  getDataSummary,
  getMonthlySummary,
  getNetWorth,
  getInvestments,
  getHealthScore,
  getInsights,
  getDashboard,
  getCombinedTransactions,
  getCurrentSpending,
};
