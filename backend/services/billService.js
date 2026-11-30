const { roundCurrency, toIstDateKey } = require('./financialCalculations.js');

const BILL_CATEGORIES = [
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

const getBillStatus = (bill, now = new Date()) => {
  if (bill.isPaid) return 'paid';

  return toIstDateKey(bill.dueDate) < toIstDateKey(now) ? 'overdue' : 'upcoming';
};

const toBillView = (bill, now = new Date()) => {
  const plain = typeof bill.toObject === 'function' ? bill.toObject() : bill;

  return {
    _id: plain._id,
    name: plain.name,
    amount: plain.amount,
    category: plain.category,
    dueDate: plain.dueDate,
    dueDateKey: toIstDateKey(plain.dueDate),
    isRecurring: Boolean(plain.isRecurring),
    isPaid: Boolean(plain.isPaid),
    paidAt: plain.paidAt ?? null,
    status: getBillStatus(plain, now),
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
};

const sumAmounts = (bills) => roundCurrency(bills.reduce((total, bill) => total + bill.amount, 0));

const summarizeBills = (views) => {
  const withStatus = (status) => views.filter((bill) => bill.status === status);
  const upcoming = withStatus('upcoming');
  const overdue = withStatus('overdue');
  const paid = withStatus('paid');

  return {
    upcomingCount: upcoming.length,
    upcomingTotal: sumAmounts(upcoming),
    overdueCount: overdue.length,
    overdueTotal: sumAmounts(overdue),
    paidCount: paid.length,
    paidTotal: sumAmounts(paid),
  };
};

module.exports = { BILL_CATEGORIES, getBillStatus, toBillView, summarizeBills };
