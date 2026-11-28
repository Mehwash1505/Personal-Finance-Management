// controllers/plaidController.js

const {
  Configuration,
  PlaidApi,
  PlaidEnvironments,
  Products,
  CountryCode,
} = require('plaid');

const User = require('../models/User.js');
const Transaction = require('../models/Transaction.js');
const Bill = require('../models/Bill.js');
const { encrypt, decrypt } = require('../utils/encryption.js');
const { buildInsights, detectRecurring } = require('../services/insightsService.js');
const { sumActiveBalances } = require('./aaController.js');

const configuration = new Configuration({
  basePath: PlaidEnvironments.sandbox,
  baseOptions: {
    headers: {
      'PLAID-CLIENT-ID': process.env.PLAID_CLIENT_ID,
      'PLAID-SECRET': process.env.PLAID_SECRET,
    },
  },
});

const plaidClient = new PlaidApi(configuration);

const MAX_PLAID_PAGES = 20;

// --------------------------------------------------
// SHARED HELPERS
// --------------------------------------------------

const getPlaidAccessToken = (user) => {
  if (!user?.plaidAccessToken) {
    return null;
  }

  try {
    return decrypt(user.plaidAccessToken);
  } catch (error) {
    console.error('Unable to decrypt Plaid access token:', error.message);
    return null;
  }
};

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

// Plaid transactions are fetched only when an account is linked.
// If Plaid is unavailable, manual transactions can still be used.
const getPlaidTransactions = async (user) => {
  const accessToken = getPlaidAccessToken(user);

  if (!accessToken) {
    return [];
  }

  try {
    const transactions = [];
    let cursor;
    let hasMore = true;
    let pageCount = 0;

    while (hasMore && pageCount < MAX_PLAID_PAGES) {
      const response = await plaidClient.transactionsSync({
        access_token: accessToken,
        ...(cursor ? { cursor } : {}),
      });

      transactions.push(...(response.data.added || []));
      cursor = response.data.next_cursor;
      hasMore = response.data.has_more;
      pageCount++;
    }

    return transactions;
  } catch (error) {
    console.error(
      'Plaid transaction fetch failed:',
      error.response?.data || error.message
    );

    return [];
  }
};

const getCombinedTransactions = async (user, range = {}) => {
  const [plaidTransactions, manualTransactions] = await Promise.all([
    getPlaidTransactions(user),
    Transaction.find({ user: user._id }).lean(),
  ]);

  const combined = [];

  plaidTransactions.forEach((transaction) => {
    const amount = Number(transaction.amount) || 0;

    combined.push({
      amount,
      name: transaction.merchant_name || transaction.name || '',
      type: amount < 0 ? 'income' : 'expense',
      category:
        transaction.personal_finance_category?.primary ||
        transaction.category?.[0] ||
        'UNCATEGORIZED',
      date: transaction.date,
      source: 'plaid',
    });
  });

  manualTransactions.forEach((transaction) => {
    combined.push({
      amount: Math.abs(Number(transaction.amount) || 0),
      name: transaction.name || '',
      type: transaction.type?.toLowerCase(),
      category: transaction.category || 'UNCATEGORIZED',
      date: transaction.date || transaction.createdAt,
      source: 'manual',
    });
  });

  return combined.filter((transaction) =>
    isWithinRange(transaction.date, range)
  );
};

const normalizeCategory = (category) => {
  return String(category || 'UNCATEGORIZED')
    .trim()
    .toUpperCase();
};

const buildSpendingByCategory = (transactions) => {
  return transactions.reduce((acc, transaction) => {
    if (transaction.type !== 'expense') {
      return acc;
    }

    const category = normalizeCategory(transaction.category);

    acc[category] =
      (acc[category] || 0) + Math.abs(Number(transaction.amount) || 0);

    return acc;
  }, {});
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

    res.status(500).json({
      message: 'Failed to fetch transactions.',
    });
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

    res.status(500).json({
      message: 'Failed to fetch accounts.',
    });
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

    res.status(500).json({
      message: 'Failed to fetch summary.',
    });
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

    const monthlyData = transactions.reduce((acc, transaction) => {
      if (!transaction.date) {
        return acc;
      }

      const transactionDate = new Date(transaction.date);

      if (Number.isNaN(transactionDate.getTime())) {
        return acc;
      }

      const monthKey = [
        transactionDate.getFullYear(),
        String(transactionDate.getMonth() + 1).padStart(2, '0'),
      ].join('-');

      if (!acc[monthKey]) {
        acc[monthKey] = {
          income: 0,
          expenses: 0,
        };
      }

      const amount = Math.abs(Number(transaction.amount) || 0);

      if (transaction.type === 'income') {
        acc[monthKey].income += amount;
      } else if (transaction.type === 'expense') {
        acc[monthKey].expenses += amount;
      }

      return acc;
    }, {});

    const chartData = Object.keys(monthlyData)
      .sort()
      .map((monthKey) => {
        const [year, month] = monthKey.split('-').map(Number);

        const date = new Date(year, month - 1, 2);

        return {
          month: date.toLocaleString('default', {
            month: 'short',
            year: 'numeric',
          }),
          Income: parseFloat(
            monthlyData[monthKey].income.toFixed(2)
          ),
          Expenses: parseFloat(
            monthlyData[monthKey].expenses.toFixed(2)
          ),
        };
      });

    res.json(chartData);
  } catch (error) {
    console.error(
      'Error fetching monthly summary:',
      error.response?.data || error.message
    );

    res.status(500).json({
      message: 'Failed to fetch monthly summary.',
    });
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
    const indianAssets = sumActiveBalances(user);

    // Manual transactions do not contain account balances.
    // Therefore, do not treat income minus expenses as net worth.
    if (!accessToken) {
      return res.json({
        assets: parseFloat(indianAssets.toFixed(2)),
        liabilities: 0,
        netWorth: parseFloat(indianAssets.toFixed(2)),
      });
    }

    const response = await plaidClient.accountsGet({
      access_token: accessToken,
    });

    const accounts = response.data.accounts || [];

    let assets = indianAssets;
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

    res.status(500).json({
      message: 'Failed to fetch net worth.',
    });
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

    res.status(500).json({
      message: 'Failed to fetch investments.',
    });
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

    const dateRange = parseDateRange(req.query);

    if (dateRange.invalid) {
      return res.status(400).json({ message: dateRange.invalid });
    }

    // Credit score component is available only when Plaid is linked.
    let creditScore = 0;
    const accessToken = getPlaidAccessToken(user);

    if (accessToken) {
      try {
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
      } catch (error) {
        console.error(
          'Unable to fetch credit accounts for health score:',
          error.response?.data || error.message
        );
      }
    }

    // Use the same combined transactions for savings and budget scores.
    const transactions = await getCombinedTransactions(user, dateRange);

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

    const spending = buildSpendingByCategory(transactions);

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

    res.status(500).json({
      message: 'Failed to calculate score.',
    });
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

    const [transactions, bills] = await Promise.all([
      getCombinedTransactions(user),
      Bill.find({ user: user._id }).lean(),
    ]);

    const insights = buildInsights({
      transactions,
      budgets: user.budgets || [],
      bills,
      now: new Date(),
    });

    res.json({ insights, recurring: detectRecurring(transactions) });
  } catch (error) {
    console.error(
      'Error generating insights:',
      error.response?.data || error.message
    );

    res.status(500).json({
      message: 'Failed to generate insights.',
    });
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
  getCombinedTransactions,
  getCurrentSpending,
};
