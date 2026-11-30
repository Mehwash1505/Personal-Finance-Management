import { parsePositiveAmount } from './money';

export const BILL_CATEGORIES = [
  'Utilities',
  'Housing',
  'Subscriptions',
  'Insurance',
  'Loans & EMI',
  'Healthcare',
  'Transportation',
  'Food & Dining',
  'Entertainment',
  'Shopping',
  'Other',
];

export const BILL_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'paid', label: 'Paid' },
];

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NAME_LENGTH = 100;

export const emptyBillForm = () => ({
  name: '',
  amount: '',
  category: 'Utilities',
  dueDate: '',
});

export const billToForm = (bill) => ({
  name: bill.name,
  amount: String(bill.amount),
  category: bill.category,
  dueDate: bill.dueDateKey,
});

export const validateBillForm = (form) => {
  const name = form.name.trim();

  if (!name) return 'Bill name is required.';
  if (name.length > MAX_NAME_LENGTH) return `Bill name must be ${MAX_NAME_LENGTH} characters or fewer.`;
  if (parsePositiveAmount(form.amount) === null) {
    return 'Amount must be a positive number with at most two decimals.';
  }
  if (!DATE_KEY_PATTERN.test(form.dueDate)) return 'Choose a valid due date.';
  if (!BILL_CATEGORIES.includes(form.category)) return 'Choose a category.';

  return null;
};

export const toBillPayload = (form) => ({
  name: form.name.trim(),
  amount: parsePositiveAmount(form.amount),
  category: form.category,
  dueDate: form.dueDate,
});
