jest.mock('../models/Transaction.js', () => ({ find: jest.fn() }));
jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({ transactionsSync: jest.fn() }),
}));

const { buildCountedTransactions, summarizeTotals } = require('../services/financialCalculations');

const plaid = (overrides = {}) => ({
  transaction_id: 'p-default',
  pending: false,
  pending_transaction_id: null,
  date: '2026-06-10',
  amount: 50,
  name: 'Merchant',
  personal_finance_category: { primary: 'GENERAL_SERVICES' },
  ...overrides,
});

const manual = (overrides = {}) => ({
  _id: 'm-default',
  name: 'Item',
  type: 'expense',
  category: 'Shopping',
  amount: 20,
  date: new Date('2026-06-10T10:00:00Z'),
  source: 'manual',
  ...overrides,
});

const totalsOf = (inputs) => summarizeTotals(buildCountedTransactions(inputs));

describe('manual duplicates', () => {
  it('counts identical manual entries without a txnHash separately, since the user may have bought twice', () => {
    const counted = buildCountedTransactions({
      manualTransactions: [manual({ _id: 'a' }), manual({ _id: 'b' })],
    });

    expect(counted).toHaveLength(2);
  });

  it('counts rows sharing a txnHash once, keeping the first', () => {
    const counted = buildCountedTransactions({
      manualTransactions: [
        manual({ _id: 'a', txnHash: 'h1' }),
        manual({ _id: 'b', txnHash: 'h1', source: 'statement' }),
      ],
    });

    expect(counted.map((t) => t.id)).toEqual(['a']);
  });

  it('never counts simulated AA rows, even when they share a txnHash with a real row', () => {
    const counted = buildCountedTransactions({
      manualTransactions: [
        manual({ _id: 'aa', txnHash: 'h2', source: 'aa', amount: 5000 }),
        manual({ _id: 'real', txnHash: 'h2', source: 'statement', amount: 20 }),
      ],
    });

    expect(counted.map((t) => t.id)).toEqual(['real']);
  });
});

describe('pending and replaced Plaid transactions', () => {
  it('drops a pending transaction that has no posted replacement yet', () => {
    const counted = buildCountedTransactions({
      plaidTransactions: [plaid({ transaction_id: 'pend', pending: true })],
    });

    expect(counted).toHaveLength(0);
  });

  it('counts the posted transaction once and drops the pending one it replaces', () => {
    const counted = buildCountedTransactions({
      plaidTransactions: [
        plaid({ transaction_id: 'pend', pending: true, amount: 40 }),
        plaid({ transaction_id: 'posted', pending: false, amount: 42, pending_transaction_id: 'pend' }),
      ],
    });

    expect(counted.map((t) => t.id)).toEqual(['posted']);
    expect(summarizeTotals(counted).expenses).toBe(42);
  });
});

describe('refunds and transfers (see transactionSemantics.test.js for the full rules)', () => {
  it('nets a matched refund against its purchase instead of counting it as income', () => {
    const totals = totalsOf({
      plaidTransactions: [plaid({ transaction_id: 'purchase', amount: 100 }), plaid({ transaction_id: 'refund', amount: -100 })],
    });

    expect(totals).toMatchObject({ income: 0, expenses: 0, netCashFlow: 0 });
  });

  it('keeps an unpaired transfer out as an expense because its counterpart is not in the data', () => {
    const totals = totalsOf({
      plaidTransactions: [
        plaid({
          transaction_id: 'xfer-out',
          amount: 500,
          personal_finance_category: { primary: 'TRANSFER_OUT' },
        }),
      ],
    });

    expect(totals.expenses).toBe(500);
  });
});

describe('date keys', () => {
  it('uses the IST calendar day for manual rows created late on the previous UTC day', () => {
    const [entry] = buildCountedTransactions({
      manualTransactions: [manual({ date: undefined, createdAt: new Date('2026-06-30T19:00:00Z') })],
    });

    expect(entry.dateKey).toBe('2026-07-01');
  });

  it('keeps Plaid calendar dates as they are reported', () => {
    const [entry] = buildCountedTransactions({
      plaidTransactions: [plaid({ date: '2026-06-30' })],
    });

    expect(entry.dateKey).toBe('2026-06-30');
  });
});
