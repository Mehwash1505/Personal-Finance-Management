export const TRANSACTION_CATEGORIES = [
  'Food & Dining',
  'Transportation',
  'Utilities',
  'Shopping',
  'Entertainment',
  'Healthcare',
  'Housing',
  'Salary',
  'Investment',
  'Other',
];

export const TRANSACTION_TYPES = ['expense', 'income'];

export const DATE_RANGES = [
  { key: 'this-month', label: 'This Month' },
  { key: 'last-3-months', label: 'Last 3 Months' },
  { key: 'last-6-months', label: 'Last 6 Months' },
  { key: 'all', label: 'All Time' },
];

const MAX_NAME_LENGTH = 100;
const MAX_AMOUNT = 1000000000;
const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;
const RANGE_MONTHS_BACK = { 'this-month': 0, 'last-3-months': 2, 'last-6-months': 5 };

export const validateTransaction = ({ name, amount, category, type }) => {
  const errors = {};
  const trimmedName = name.trim();
  const amountText = String(amount).trim();
  const value = Number(amountText);

  if (!trimmedName) {
    errors.name = 'Name is required.';
  } else if (trimmedName.length > MAX_NAME_LENGTH) {
    errors.name = `Name must be ${MAX_NAME_LENGTH} characters or fewer.`;
  }

  if (!AMOUNT_PATTERN.test(amountText)) {
    errors.amount = 'Enter a positive amount with up to two decimal places.';
  } else if (value <= 0) {
    errors.amount = 'Amount must be greater than zero.';
  } else if (value > MAX_AMOUNT) {
    errors.amount = `Amount cannot exceed ${MAX_AMOUNT.toLocaleString()}.`;
  }

  if (!TRANSACTION_CATEGORIES.includes(category)) {
    errors.category = 'Select a valid category.';
  }

  if (!TRANSACTION_TYPES.includes(type)) {
    errors.type = 'Select a valid type.';
  }

  return errors;
};

export const toDateKey = (value) => {
  if (value == null) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export const getRangeStartKey = (rangeKey, now = new Date()) => {
  const monthsBack = RANGE_MONTHS_BACK[rangeKey];
  if (monthsBack === undefined) return null;

  return toDateKey(new Date(now.getFullYear(), now.getMonth() - monthsBack, 1));
};

export const filterByRange = (transactions, rangeKey) => {
  const startKey = getRangeStartKey(rangeKey);
  if (!startKey) return transactions;

  return transactions.filter((t) => {
    const key = toDateKey(t.date);
    return key !== null && key >= startKey;
  });
};

export const summarizeTotals = (transactions) => {
  let income = 0;
  let expenses = 0;

  transactions.forEach((t) => {
    if (t.type === 'income') income += t.amount;
    else if (t.type === 'expense') expenses += t.amount;
  });

  const balance = income - expenses;

  return {
    income,
    expenses,
    balance,
    savingsRate: income > 0 ? (balance / income) * 100 : null,
  };
};

const SOURCE_LABELS = { statement: 'Statement', aa: 'Bank (AA)' };

export const normalizeManualTransaction = (t) => ({
  id: t._id,
  name: t.name || '',
  amount: Math.abs(Number(t.amount) || 0),
  type: t.type?.toLowerCase(),
  category: t.category || 'Uncategorized',
  date: t.createdAt,
  source: SOURCE_LABELS[t.source] || 'Manual',
  editable: true,
});

export const normalizePlaidTransaction = (t) => ({
  id: t.transaction_id,
  name: t.name || '',
  amount: Math.abs(Number(t.amount) || 0),
  type: Number(t.amount) < 0 ? 'income' : 'expense',
  category: t.personal_finance_category?.primary || t.category?.[0] || 'Uncategorized',
  date: t.date || t.authorized_date,
  source: 'Plaid',
  editable: false,
});

export const formatDate = (value) => (value ? new Date(value).toLocaleDateString() : 'Date unavailable');

export const formatCategoryLabel = (value) =>
  (value || 'Uncategorized')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());

export const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const downloadBlob = (blob, filename) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
};
