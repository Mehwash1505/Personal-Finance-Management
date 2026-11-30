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

// Mirrors backend/services/financialCalculations.js: calendar days are IST, independent of the browser timezone.
const IST_OFFSET_MS = 330 * 60 * 1000;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const toDateKey = (value) => {
  if (value == null) return null;
  if (typeof value === 'string' && DATE_KEY_PATTERN.test(value)) return value;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
};

export const getRangeStartKey = (rangeKey, now = new Date()) => {
  const monthsBack = RANGE_MONTHS_BACK[rangeKey];
  if (monthsBack === undefined) return null;

  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const firstDay = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() - monthsBack, 1));

  return firstDay.toISOString().slice(0, 10);
};

// Bounded ranges end on the last IST day of the current month, matching the backend dashboard period.
export const getRangeEndKey = (rangeKey, now = new Date()) => {
  if (RANGE_MONTHS_BACK[rangeKey] === undefined) return null;

  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const lastDay = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0));

  return lastDay.toISOString().slice(0, 10);
};

export const filterByRange = (transactions, rangeKey) => {
  const startKey = getRangeStartKey(rangeKey);
  if (!startKey) return transactions;

  const endKey = getRangeEndKey(rangeKey);

  return transactions.filter((t) => {
    const key = toDateKey(t.date);
    return key !== null && key >= startKey && key <= endKey;
  });
};

export const summarizeTotals = (transactions) => {
  let income = 0;
  let expenses = 0;

  transactions.forEach((t) => {
    if (t.type === 'income') income += t.amount;
    else if (t.type === 'expense') expenses += t.amount;
  });

  const netCashFlow = income - expenses;

  return {
    income,
    expenses,
    netCashFlow,
    savingsRate: income > 0 ? (netCashFlow / income) * 100 : null,
  };
};

const SOURCE_LABELS = { manual: 'Manual', statement: 'Statement', plaid: 'Plaid' };

// Rows come from /api/plaid/dashboard, which already applies AA exclusion, pending removal, Plaid pagination and dedupe.
export const normalizeCountedTransaction = (t) => ({
  id: t.id,
  name: t.name || '',
  amount: Math.abs(Number(t.amount) || 0),
  type: t.type,
  category: t.category || 'Uncategorized',
  date: t.date || null,
  source: SOURCE_LABELS[t.source] || 'Manual',
  editable: t.source !== 'plaid',
});

export const formatDate = (value) => (value ? new Date(value).toLocaleDateString() : 'Date unavailable');

export const formatDateKey = (key) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
  if (!match) return 'Date unavailable';

  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString();
};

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
