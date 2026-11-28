const Transaction = require('../models/Transaction.js');

const classifyRows = async (userId, rows) => {
  const hashes = rows.map((row) => row.txnHash);
  const known = new Set();

  if (hashes.length) {
    const existing = await Transaction.find(
      { user: userId, txnHash: { $in: hashes } },
      { txnHash: 1 }
    ).lean();

    existing.forEach((transaction) => known.add(transaction.txnHash));
  }

  return rows.map((row) => {
    const isDuplicate = known.has(row.txnHash);
    known.add(row.txnHash);
    return { row, isDuplicate };
  });
};

const insertUniqueTransactions = async (userId, rows) => {
  const classified = await classifyRows(userId, rows);
  const fresh = classified
    .filter((entry) => !entry.isDuplicate)
    .map((entry) => ({ user: userId, ...entry.row }));

  const transactions = fresh.length ? await Transaction.insertMany(fresh) : [];

  return {
    importedCount: transactions.length,
    skippedDuplicates: classified.length - fresh.length,
    transactions,
  };
};

module.exports = { classifyRows, insertUniqueTransactions };
