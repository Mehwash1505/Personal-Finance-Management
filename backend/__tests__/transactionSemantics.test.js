jest.mock('../models/Transaction.js', () => ({ find: jest.fn() }));
jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({ transactionsSync: jest.fn() }),
}));

const {
  buildCountedTransactions,
  buildSpendingByCategory,
  summarizeTotals,
} = require('../services/financialCalculations');

const CHECKING = 'acct-checking';
const CARD = 'acct-card';
const SAVINGS = 'acct-savings';

const plaid = (overrides = {}) => ({
  transaction_id: 'txn',
  pending: false,
  pending_transaction_id: null,
  account_id: CHECKING,
  date: '2026-06-10',
  amount: 100,
  name: 'Cafe Nero',
  personal_finance_category: { primary: 'FOOD_AND_DRINK' },
  ...overrides,
});

const outflow = (overrides = {}) =>
  plaid({
    transaction_id: 'out-1',
    account_id: CHECKING,
    amount: 500,
    name: 'Transfer to savings',
    personal_finance_category: { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' },
    ...overrides,
  });

const inflow = (overrides = {}) =>
  plaid({
    transaction_id: 'in-1',
    account_id: SAVINGS,
    amount: -500,
    name: 'Transfer from checking',
    personal_finance_category: { primary: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER' },
    ...overrides,
  });

const cardPaymentOut = (overrides = {}) =>
  plaid({
    transaction_id: 'pay-out',
    account_id: CHECKING,
    amount: 800,
    name: 'Card payment',
    personal_finance_category: { primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' },
    ...overrides,
  });

const cardPaymentIn = (overrides = {}) =>
  plaid({
    transaction_id: 'pay-in',
    account_id: CARD,
    amount: -800,
    name: 'Payment received',
    personal_finance_category: { primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' },
    ...overrides,
  });

const purchase = (overrides = {}) =>
  plaid({ transaction_id: 'buy-1', account_id: CARD, amount: 100, name: 'Amazon', ...overrides });

const refund = (overrides = {}) =>
  plaid({
    transaction_id: 'ref-1',
    account_id: CARD,
    amount: -100,
    name: 'Amazon',
    date: '2026-06-20',
    personal_finance_category: { primary: 'GENERAL_MERCHANDISE' },
    ...overrides,
  });

const totalsOf = (plaidTransactions, manualTransactions = []) =>
  summarizeTotals(buildCountedTransactions({ plaidTransactions, manualTransactions }));

const idsOf = (plaidTransactions, manualTransactions = []) =>
  buildCountedTransactions({ plaidTransactions, manualTransactions }).map((t) => t.id);

const manual = (overrides = {}) => ({
  _id: 'm-default',
  name: 'Manual item',
  type: 'expense',
  category: 'Shopping',
  amount: 40,
  date: new Date('2026-06-12T10:00:00Z'),
  source: 'manual',
  ...overrides,
});

describe('internal transfers between own accounts', () => {
  it('excludes both sides of a transfer on the same day from income and expenses', () => {
    const plaidTransactions = [outflow(), inflow()];

    expect(totalsOf(plaidTransactions)).toMatchObject({ income: 0, expenses: 0, netCashFlow: 0 });
    expect(idsOf(plaidTransactions)).toEqual([]);
  });

  it('pairs sides that settle a few days apart', () => {
    expect(totalsOf([outflow({ date: '2026-06-10' }), inflow({ date: '2026-06-13' })])).toMatchObject({
      income: 0,
      expenses: 0,
    });
  });

  it('does not pair sides more than the settlement window apart', () => {
    const totals = totalsOf([outflow({ date: '2026-06-10' }), inflow({ date: '2026-06-14' })]);

    expect(totals.expenses).toBe(500);
    expect(totals.income).toBe(0);
  });

  it('does not pair two sides on the same account', () => {
    const totals = totalsOf([outflow({ account_id: CHECKING }), inflow({ account_id: CHECKING })]);

    expect(totals.expenses).toBe(500);
    expect(totals.income).toBe(0);
  });

  it('does not guess when one outflow has two equally eligible inflows', () => {
    const totals = totalsOf([
      outflow(),
      inflow({ transaction_id: 'in-a', account_id: SAVINGS }),
      inflow({ transaction_id: 'in-b', account_id: CARD }),
    ]);

    expect(totals.expenses).toBe(500);
    expect(totals.income).toBe(0);
  });

  it('keeps an unpaired transfer out as an expense, since its destination is not in the data', () => {
    expect(totalsOf([outflow()]).expenses).toBe(500);
  });

  it('does not count an unpaired transfer in as income', () => {
    expect(totalsOf([inflow()])).toMatchObject({ income: 0, expenses: 0 });
  });

  it('does not affect purchases on the same accounts', () => {
    const totals = totalsOf([outflow(), inflow(), purchase({ amount: 75, name: 'Fuel', account_id: CHECKING })]);

    expect(totals).toMatchObject({ income: 0, expenses: 75 });
  });
});

describe('credit card payments', () => {
  it('excludes the payment from checking and the matching credit on the card', () => {
    expect(totalsOf([cardPaymentOut(), cardPaymentIn()])).toMatchObject({ income: 0, expenses: 0 });
  });

  it('counts only card purchases when the card statement is linked', () => {
    const totals = totalsOf([cardPaymentOut(), cardPaymentIn(), purchase({ transaction_id: 'card-buy', amount: 200, name: 'Grocer' })]);

    expect(totals).toMatchObject({ income: 0, expenses: 200 });
  });

  it('never counts a card payment as income even when only the card side is present', () => {
    expect(totalsOf([cardPaymentIn()])).toMatchObject({ income: 0, expenses: 0 });
  });
});

describe('refunds', () => {
  it('nets a refund against its matched purchase and does not count it as income', () => {
    const totals = totalsOf([purchase(), refund()]);

    expect(totals).toMatchObject({ income: 0, expenses: 0, netCashFlow: 0 });
  });

  it('keeps the matched purchase category when reducing expenses', () => {
    const plaidTransactions = [
      purchase({ transaction_id: 'buy-food', name: 'Cafe Nero', personal_finance_category: { primary: 'FOOD_AND_DRINK' } }),
      purchase({ transaction_id: 'buy-food-2', name: 'Cafe Nero', amount: 50, date: '2026-06-15', personal_finance_category: { primary: 'FOOD_AND_DRINK' } }),
      refund({ name: 'Cafe Nero', personal_finance_category: { primary: 'GENERAL_MERCHANDISE' } }),
    ];

    expect(buildSpendingByCategory(buildCountedTransactions({ plaidTransactions }))).toEqual({ FOOD_AND_DRINK: 50 });
  });

  it('does not create a category for the refund itself', () => {
    const spending = buildSpendingByCategory(
      buildCountedTransactions({ plaidTransactions: [purchase(), refund({ personal_finance_category: { primary: 'GENERAL_MERCHANDISE' } })] })
    );

    expect(spending).toEqual({});
  });

  it('nets a refund against the most recent identical purchase', () => {
    const plaidTransactions = [
      purchase({ transaction_id: 'buy-early', date: '2026-06-01' }),
      purchase({ transaction_id: 'buy-late', date: '2026-06-05' }),
      refund({ date: '2026-06-10' }),
    ];

    expect(idsOf(plaidTransactions)).toEqual(['buy-early']);
  });

  it('keeps the purchase when the refund is for a different merchant', () => {
    expect(totalsOf([purchase(), refund({ name: 'Flipkart' })])).toMatchObject({ income: 0, expenses: 100 });
  });

  it('keeps the purchase when the refund is on a different account', () => {
    expect(totalsOf([purchase(), refund({ account_id: CHECKING })])).toMatchObject({ income: 0, expenses: 100 });
  });

  it('does not match a refund that arrives before the purchase', () => {
    expect(totalsOf([purchase({ date: '2026-06-20' }), refund({ date: '2026-06-10' })])).toMatchObject({
      income: 0,
      expenses: 100,
    });
  });

  it('does not match a refund that arrives more than 90 days after the purchase', () => {
    expect(totalsOf([purchase({ date: '2026-01-01' }), refund({ date: '2026-06-20' })])).toMatchObject({
      income: 0,
      expenses: 100,
    });
  });

  it('leaves a partial refund unmatched so the purchase keeps its full amount and no income is added', () => {
    expect(totalsOf([purchase(), refund({ amount: -40 })])).toMatchObject({ income: 0, expenses: 100 });
  });

  it('does not match when two identical purchases on the same day have different categories', () => {
    const plaidTransactions = [
      purchase({ transaction_id: 'a', date: '2026-06-05', personal_finance_category: { primary: 'FOOD_AND_DRINK' } }),
      purchase({ transaction_id: 'b', date: '2026-06-05', personal_finance_category: { primary: 'GENERAL_MERCHANDISE' } }),
      refund({ date: '2026-06-10' }),
    ];

    expect(totalsOf(plaidTransactions)).toMatchObject({ income: 0, expenses: 200 });
  });

  it('does not count an unmatched refund as income', () => {
    expect(totalsOf([refund({ amount: -75, name: 'Unknown merchant' })])).toMatchObject({
      income: 0,
      expenses: 0,
      netCashFlow: 0,
    });
  });

  it('still counts a deposit categorised as income as income, not as a refund', () => {
    const totals = totalsOf([
      plaid({
        transaction_id: 'salary',
        account_id: CHECKING,
        amount: -5000,
        name: 'ACME payroll',
        personal_finance_category: { primary: 'INCOME', detailed: 'INCOME_WAGES' },
      }),
    ]);

    expect(totals).toMatchObject({ income: 5000, expenses: 0 });
  });
});

describe('manual transactions and dedupe rules', () => {
  it('never matches a Plaid refund to a manually entered purchase', () => {
    const totals = totalsOf(
      [refund({ name: 'Cafe Nero', date: '2026-06-12' })],
      [manual({ name: 'Cafe Nero', amount: 100, type: 'expense', category: 'FOOD_AND_DRINK' })]
    );

    expect(totals).toMatchObject({ income: 0, expenses: 100 });
  });

  it('keeps manual income and expenses in the totals alongside Plaid', () => {
    const totals = totalsOf(
      [purchase(), refund()],
      [manual({ name: 'Salary', type: 'income', category: 'Salary', amount: 1000 }), manual({ amount: 250 })]
    );

    expect(totals).toMatchObject({ income: 1000, expenses: 250 });
  });

  it('keeps two identical manual expenses without a txnHash as separate rows', () => {
    const counted = buildCountedTransactions({ manualTransactions: [manual({ _id: 'a' }), manual({ _id: 'b' })] });

    expect(counted).toHaveLength(2);
  });

  it('nets a refund against the posted purchase when the pending version was replaced', () => {
    const plaidTransactions = [
      purchase({ transaction_id: 'pend', pending: true, date: '2026-06-09' }),
      purchase({ transaction_id: 'posted', pending_transaction_id: 'pend', date: '2026-06-10' }),
      refund(),
    ];

    expect(totalsOf(plaidTransactions)).toMatchObject({ income: 0, expenses: 0 });
  });

  it('counts a duplicate Plaid transaction_id once so a refund matches one purchase only', () => {
    const plaidTransactions = [purchase({ transaction_id: 'dup' }), purchase({ transaction_id: 'dup' }), refund()];

    expect(totalsOf(plaidTransactions)).toMatchObject({ income: 0, expenses: 0 });
    expect(idsOf(plaidTransactions)).toEqual([]);
  });
});
