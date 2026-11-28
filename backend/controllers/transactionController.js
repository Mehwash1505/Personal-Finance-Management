// controllers/transactionController.js
const mongoose = require('mongoose');
const Transaction = require('../models/Transaction.js');
const { Parser } = require('json2csv');
const { parseStatementCsv, StatementParseError } = require('../utils/statementParser.js');
const {
  classifyRows,
  insertUniqueTransactions,
} = require('../services/transactionImportService.js');

const TYPES = ['income', 'expense'];
const MAX_CSV_LENGTH = 2 * 1024 * 1024;
const DEFAULT_BANK = 'Other';
const SORT_FIELDS = ['date', 'amount', 'name', 'category', 'createdAt'];
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const buildListOptions = (userId, query) => {
  const { search, category, type, startDate, endDate, sortBy, order, page, limit } = query;

  const filter = { user: userId };

  if (search) {
    filter.name = { $regex: escapeRegex(String(search).trim()), $options: 'i' };
  }

  if (category) {
    filter.category = {
      $regex: `^${escapeRegex(String(category).trim())}$`,
      $options: 'i',
    };
  }

  if (type) {
    const normalizedType = String(type).toLowerCase();

    if (!TYPES.includes(normalizedType)) {
      return { error: 'type must be income or expense.' };
    }

    filter.type = new RegExp(`^${normalizedType}$`, 'i');
  }

  if (startDate || endDate) {
    filter.date = {};

    if (startDate) {
      const start = new Date(startDate);

      if (Number.isNaN(start.getTime())) {
        return { error: 'Invalid startDate.' };
      }

      filter.date.$gte = start;
    }

    if (endDate) {
      const end = new Date(endDate);

      if (Number.isNaN(end.getTime())) {
        return { error: 'Invalid endDate.' };
      }

      end.setUTCHours(23, 59, 59, 999);
      filter.date.$lte = end;
    }
  }

  if (sortBy !== undefined && !SORT_FIELDS.includes(sortBy)) {
    return { error: `sortBy must be one of: ${SORT_FIELDS.join(', ')}.` };
  }

  if (order !== undefined && !['asc', 'desc'].includes(order)) {
    return { error: 'order must be asc or desc.' };
  }

  const direction = order === 'asc' ? 1 : -1;
  const sortField = sortBy || 'date';
  const sort = { [sortField]: direction, _id: direction };

  const paginated = page !== undefined || limit !== undefined;
  const pageNumber = page !== undefined ? Number(page) : 1;
  const pageSize = limit !== undefined ? Number(limit) : DEFAULT_LIMIT;

  if (paginated) {
    if (!Number.isInteger(pageNumber) || pageNumber < 1) {
      return { error: 'page must be a positive integer.' };
    }

    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_LIMIT) {
      return { error: `limit must be an integer between 1 and ${MAX_LIMIT}.` };
    }
  }

  return {
    filter,
    sort,
    paginated,
    page: pageNumber,
    limit: pageSize,
  };
};

// @desc    Get manually added transactions for a user
// @route   GET /api/transactions
// @access  Private
const getTransactions = async (req, res) => {
  try {
    const options = buildListOptions(req.user.id, req.query);

    if (options.error) {
      return res.status(400).json({ message: options.error });
    }

    if (!options.paginated) {
      const transactions = await Transaction.find(options.filter).sort(options.sort);
      return res.status(200).json(transactions);
    }

    const [transactions, total] = await Promise.all([
      Transaction.find(options.filter)
        .sort(options.sort)
        .skip((options.page - 1) * options.limit)
        .limit(options.limit),
      Transaction.countDocuments(options.filter),
    ]);

    res.status(200).json({
      transactions,
      page: options.page,
      pages: Math.ceil(total / options.limit),
      total,
    });
  } catch (error) {
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Add a manual transaction
// @route   POST /api/transactions
// @access  Private
const addTransaction = async (req, res) => {
  try {
    const { name, amount, category, type, date } = req.body;
    if (!name || !amount || !category || !type) {
        return res.status(400).json({ message: 'Please provide all fields' });
    }
    const transaction = await Transaction.create({
      user: req.user.id,
      name,
      amount,
      category,
      type,
      ...(date ? { date } : {}),
    });
    res.status(201).json(transaction);
  } catch (error) {
     res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Update a manual transaction
// @route   PUT /api/transactions/:id
// @access  Private
const updateTransaction = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ message: 'Transaction not found' });
    }

    const { name, amount, category, type, date } = req.body;
    const updates = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ message: 'name must be a non-empty string.' });
      }
      updates.name = name.trim();
    }

    if (amount !== undefined) {
      const parsedAmount = Number(amount);

      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ message: 'amount must be a positive number.' });
      }
      updates.amount = parsedAmount;
    }

    if (category !== undefined) {
      if (typeof category !== 'string' || !category.trim()) {
        return res.status(400).json({ message: 'category must be a non-empty string.' });
      }
      updates.category = category.trim();
    }

    if (type !== undefined) {
      const normalizedType = String(type).toLowerCase();

      if (!TYPES.includes(normalizedType)) {
        return res.status(400).json({ message: 'type must be income or expense.' });
      }
      updates.type = normalizedType;
    }

    if (date !== undefined) {
      const parsedDate = new Date(date);

      if (Number.isNaN(parsedDate.getTime())) {
        return res.status(400).json({ message: 'date is invalid.' });
      }
      updates.date = parsedDate;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No valid fields provided to update.' });
    }

    const transaction = await Transaction.findOneAndUpdate(
      { _id: id, user: req.user.id },
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!transaction) {
      return res.status(404).json({ message: 'Transaction not found' });
    }

    res.status(200).json(transaction);
  } catch (error) {
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Delete a manual transaction
// @route   DELETE /api/transactions/:id
// @access  Private
const deleteTransaction = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ message: 'Transaction not found' });
    }

    const transaction = await Transaction.findOneAndDelete({ _id: id, user: req.user.id });

    if (!transaction) {
      return res.status(404).json({ message: 'Transaction not found' });
    }

    res.status(200).json({ message: 'Transaction deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Export manually added transactions as CSV
// @route   GET /api/transactions/export
// @access  Private
const exportTransactions = async (req, res) => {
  try {
    const options = buildListOptions(req.user.id, req.query);

    if (options.error) {
      return res.status(400).json({ message: options.error });
    }

    const transactions = await Transaction.find(options.filter)
      .sort(options.sort)
      .lean();

    if (transactions.length === 0) {
      return res.status(200).send("No manual transactions found to export.");
    }

    const fields = ['date', 'name', 'amount', 'category', 'type'];
    const json2csvParser = new Parser({ fields });
    const formattedTransactions = transactions.map((t) => ({
      ...t,
      date: new Date(t.date || t.createdAt).toLocaleDateString(),
    }));
    const csv = json2csvParser.parse(formattedTransactions);

    res.header('Content-Type', 'text/csv');
    res.attachment('manual_transactions.csv');
    res.send(csv);

  } catch (error) {
    console.error('Error exporting transactions:', error);
    res.status(500).json({ message: 'Failed to export transactions.' });
  }
};

// @desc    Printable HTML summary report (use browser "Save as PDF")
// @route   GET /api/transactions/export-pdf
// @access  Private
const exportTransactionsPdf = async (req, res) => {
  try {
    const options = buildListOptions(req.user.id, req.query);

    if (options.error) {
      return res.status(400).json({ message: options.error });
    }

    const transactions = await Transaction.find(options.filter)
      .sort(options.sort)
      .lean();

    const totals = transactions.reduce(
      (acc, t) => {
        const amount = Math.abs(Number(t.amount) || 0);

        if (t.type === 'income') acc.income += amount;
        else if (t.type === 'expense') acc.expenses += amount;

        return acc;
      },
      { income: 0, expenses: 0 }
    );

    const rows = transactions.length
      ? transactions
          .map((t) => {
            const date = new Date(t.date || t.createdAt).toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            });

            return `<tr>
  <td>${escapeHtml(date)}</td>
  <td>${escapeHtml(t.name)}</td>
  <td>${escapeHtml(t.category)}</td>
  <td>${escapeHtml(String(t.type).toLowerCase())}</td>
  <td class="num">${Math.abs(Number(t.amount) || 0).toFixed(2)}</td>
</tr>`;
          })
          .join('\n')
      : '<tr><td colspan="5" class="empty">No transactions found for the selected filters.</td></tr>';

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Transactions Report</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 32px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .meta { color: #555; font-size: 12px; margin-bottom: 20px; }
  .summary { display: flex; gap: 16px; margin-bottom: 24px; }
  .card { border: 1px solid #ccc; border-radius: 6px; padding: 10px 14px; min-width: 140px; }
  .card span { display: block; font-size: 12px; color: #555; }
  .card strong { font-size: 18px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border-bottom: 1px solid #ddd; padding: 8px; text-align: left; }
  th { background: #f4f4f4; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .empty { text-align: center; color: #777; padding: 20px; }
  @media print { body { margin: 12mm; } }
</style>
</head>
<body>
  <h1>Transactions Report</h1>
  <div class="meta">Generated ${escapeHtml(new Date().toLocaleString('en-US'))} &middot; ${transactions.length} transaction(s)</div>
  <div class="summary">
    <div class="card"><span>Income</span><strong>${totals.income.toFixed(2)}</strong></div>
    <div class="card"><span>Expenses</span><strong>${totals.expenses.toFixed(2)}</strong></div>
    <div class="card"><span>Net</span><strong>${(totals.income - totals.expenses).toFixed(2)}</strong></div>
  </div>
  <table>
    <thead>
      <tr><th>Date</th><th>Name</th><th>Category</th><th>Type</th><th class="num">Amount</th></tr>
    </thead>
    <tbody>
${rows}
    </tbody>
  </table>
</body>
</html>`;

    res.type('html').send(html);
  } catch (error) {
    console.error('Error generating transactions report:', error);
    res.status(500).json({ message: 'Failed to generate report.' });
  }
};

// @desc    Import a bank statement CSV, skipping transactions already imported (txnHash)
// @route   POST /api/transactions/import-statement
// @access  Private
const importStatement = async (req, res) => {
  try {
    const { csvContent, bankName, dryRun } = req.body;

    if (typeof csvContent !== 'string' || !csvContent.trim()) {
      return res.status(400).json({ message: 'csvContent is required.' });
    }

    if (csvContent.length > MAX_CSV_LENGTH) {
      return res.status(400).json({ message: 'Statement file is too large (max 2 MB).' });
    }

    const bank =
      typeof bankName === 'string' && bankName.trim()
        ? bankName.trim().slice(0, 50)
        : DEFAULT_BANK;

    const { transactions, invalidRows } = parseStatementCsv(csvContent, {
      bankName: bank,
      userId: req.user.id,
    });

    if (dryRun === true) {
      const classified = await classifyRows(req.user.id, transactions);
      const duplicateCount = classified.filter((entry) => entry.isDuplicate).length;

      return res.status(200).json({
        dryRun: true,
        previewCount: transactions.length - duplicateCount,
        duplicateCount,
        invalidRows,
        transactions: classified.map(({ row, isDuplicate }) => ({ ...row, isDuplicate })),
      });
    }

    const { importedCount, skippedDuplicates, transactions: saved } =
      await insertUniqueTransactions(req.user.id, transactions);

    res.status(200).json({ importedCount, skippedDuplicates, invalidRows, transactions: saved });
  } catch (error) {
    if (error instanceof StatementParseError) {
      return res.status(400).json({ message: error.message });
    }

    console.error('Error importing statement:', error);
    res.status(500).json({ message: 'Failed to import statement.' });
  }
};

module.exports = {
  getTransactions,
  addTransaction,
  updateTransaction,
  deleteTransaction,
  exportTransactions,
  exportTransactionsPdf,
  importStatement,
};
