const request = require('supertest');
const express = require('express');

const mockTransactionsSync = jest.fn();

jest.mock('../config/plaid.js', () => ({
  createPlaidClient: () => ({
    transactionsSync: (...args) => mockTransactionsSync(...args),
  }),
}));

jest.mock('../utils/encryption.js', () => ({
  decrypt: () => 'access-token',
  encrypt: (value) => value,
}));

jest.mock('../models/Transaction.js', () => ({
  find: jest.fn(),
  countDocuments: jest.fn(),
  create: jest.fn(),
  insertMany: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findOneAndDelete: jest.fn(),
}));

jest.mock('../models/User.js', () => ({
  findById: jest.fn(),
}));

jest.mock('../middlewares/authMiddleware', () => ({
  protect: (req, res, next) => {
    req.user = { id: 'user-1' };
    next();
  },
}));

const Transaction = require('../models/Transaction.js');
const User = require('../models/User.js');
const transactionRoutes = require('../routes/transactionRoutes');
const { clearPlaidTransactionCache } = require('../services/budgetSpendService');

const app = express();
app.use(express.json());
app.use('/api/transactions', transactionRoutes);

const manualRows = [
  {
    _id: 'm1',
    name: 'Salary',
    amount: 100,
    type: 'income',
    category: 'Salary',
    source: 'manual',
    date: new Date('2026-11-01T00:00:00Z'),
    txnHash: 'hash-1',
  },
  {
    _id: 'm2',
    name: 'AA feed',
    amount: 999,
    type: 'expense',
    category: 'Other',
    source: 'aa',
    date: new Date('2026-11-02T00:00:00Z'),
  },
  {
    _id: 'm3',
    name: 'Statement copy',
    amount: 100,
    type: 'income',
    category: 'Salary',
    source: 'statement',
    date: new Date('2026-11-01T00:00:00Z'),
    txnHash: 'hash-1',
  },
  {
    _id: 'm4',
    name: 'Groceries',
    amount: 10,
    type: 'expense',
    category: 'Food & Dining',
    source: 'manual',
    createdAt: new Date('2026-11-05T00:00:00Z'),
  },
];

const plaidRows = [
  {
    transaction_id: 'p1',
    amount: 40,
    name: 'Coffee',
    date: '2026-11-10',
    pending: false,
    personal_finance_category: { primary: 'FOOD_AND_DRINK' },
  },
  { transaction_id: 'p2', amount: 20, name: 'Pending fuel', date: '2026-11-11', pending: true },
];

const setup = ({ linked = true, plaidFails = false } = {}) => {
  User.findById.mockResolvedValue({
    _id: 'user-1',
    plaidAccessToken: linked ? 'sealed-token' : undefined,
  });
  Transaction.find.mockReturnValue({ lean: () => Promise.resolve(manualRows) });

  if (plaidFails) {
    mockTransactionsSync.mockRejectedValue(new Error('Plaid is down'));
  } else {
    mockTransactionsSync.mockResolvedValue({
      data: { added: plaidRows, has_more: false, next_cursor: 'c1' },
    });
  }
};

const csvLines = (response) => response.text.trim().split('\n');

beforeEach(() => {
  clearPlaidTransactionCache();
  User.findById.mockReset();
  Transaction.find.mockReset();
  mockTransactionsSync.mockReset();
});

describe('GET /api/transactions/export (CSV)', () => {
  it('exports the same counted rows as the Transactions page', async () => {
    setup();

    const response = await request(app).get('/api/transactions/export');
    const lines = csvLines(response);

    expect(response.status).toBe(200);
    expect(response.headers['x-bank-data-status']).toBe('available');
    expect(lines).toHaveLength(4);
    expect(response.text).toContain('Salary');
    expect(response.text).toContain('Coffee');
    expect(response.text).toContain('11/5/2026');
    expect(response.text).not.toContain('AA feed');
    expect(response.text).not.toContain('Statement copy');
    expect(response.text).not.toContain('Pending fuel');
  });

  it('keeps manual rows and flags bank data as unavailable when Plaid fails', async () => {
    setup({ plaidFails: true });

    const response = await request(app).get('/api/transactions/export');

    expect(response.status).toBe(200);
    expect(response.headers['x-bank-data-status']).toBe('unavailable');
    expect(response.text).toContain('Salary');
    expect(response.text).toContain('Groceries');
    expect(response.text).not.toContain('Coffee');
    expect(csvLines(response)).toHaveLength(4);
    expect(csvLines(response).at(-1)).toContain('INCOMPLETE DATA WARNING');
    expect(response.headers['content-disposition']).toContain('transactions_INCOMPLETE.csv');
  });

  it('reports not_linked for users without a bank connection', async () => {
    setup({ linked: false });

    const response = await request(app).get('/api/transactions/export');

    expect(response.headers['x-bank-data-status']).toBe('not_linked');
    expect(response.text).not.toContain('Coffee');
  });

  it('applies the list type filter and rejects an invalid type', async () => {
    setup();

    const filtered = await request(app).get('/api/transactions/export?type=income');
    expect(csvLines(filtered)).toHaveLength(2);
    expect(filtered.text).toContain('Salary');

    const invalid = await request(app).get('/api/transactions/export?type=transfer');
    expect(invalid.status).toBe(400);
  });
});

describe('GET /api/transactions/export (CSV formula injection)', () => {
  const formulaRows = [
    { _id: 'f1', name: '=HYPERLINK("http://evil")', amount: 10, type: 'expense', category: '+cmd', source: 'manual', date: new Date('2026-11-02T00:00:00Z') },
    { _id: 'f2', name: '-2+3', amount: 20, type: 'expense', category: '@SUM(A1)', source: 'manual', date: new Date('2026-11-03T00:00:00Z') },
    { _id: 'f3', name: 'Plain merchant', amount: 30, type: 'expense', category: 'Shopping', source: 'manual', date: new Date('2026-11-04T00:00:00Z') },
  ];

  it('prefixes text cells starting with = + - or @ and leaves ordinary text and amounts unchanged', async () => {
    User.findById.mockResolvedValue({ _id: 'user-1', plaidAccessToken: undefined });
    Transaction.find.mockReturnValue({ lean: () => Promise.resolve(formulaRows) });

    const response = await request(app).get('/api/transactions/export');
    const lines = csvLines(response);

    expect(lines[0].trim()).toBe('"date","name","amount","category","type"');
    expect(response.text).toContain("'=HYPERLINK");
    expect(response.text).toContain("'-2+3");
    expect(response.text).toContain("'+cmd");
    expect(response.text).toContain("'@SUM(A1)");
    expect(response.text).not.toContain("'Plain");
    expect(response.text).toContain('Plain merchant');
    expect(lines[2]).toMatch(/,20,/);
    expect(lines.every((line) => line.split(',').length >= 5)).toBe(true);
  });
});

describe('GET /api/transactions/export-pdf', () => {
  const countCells = (html) => (html.match(/<td class="num">/g) || []).length;

  it('computes report totals from the exported rows', async () => {
    setup();

    const response = await request(app).get('/api/transactions/export-pdf');
    const html = response.text;

    expect(response.status).toBe(200);
    expect(countCells(html)).toBe(3);
    expect(html).toMatch(/<span>Income<\/span><strong>100\.00<\/strong>/);
    expect(html).toMatch(/<span>Expenses<\/span><strong>50\.00<\/strong>/);
    expect(html).toMatch(/<span>Net cash flow<\/span><strong>50\.00<\/strong>/);
    expect(html).not.toContain('AA feed');
    expect(html).not.toContain('Pending fuel');
    expect(html).not.toContain('class="notice"');
  });

  it('marks the report as incomplete when bank data is unavailable', async () => {
    setup({ plaidFails: true });

    const response = await request(app).get('/api/transactions/export-pdf');
    const html = response.text;

    expect(response.headers['x-bank-data-status']).toBe('unavailable');
    expect(html).toContain('Bank transactions were unavailable');
    expect(html).toMatch(/<span>Expenses<\/span><strong>10\.00<\/strong>/);
    expect(html).not.toContain('Coffee');
  });
});

describe('GET /api/transactions/ledger', () => {
  it('returns counted rows and the bank status', async () => {
    setup();

    const response = await request(app).get('/api/transactions/ledger');

    expect(response.status).toBe(200);
    expect(response.body.bankStatus).toBe('available');
    expect(response.body.transactions.map((t) => t.name).sort()).toEqual(['Coffee', 'Groceries', 'Salary']);
  });

  it('still returns manual rows with an unavailable bank status when Plaid fails', async () => {
    setup({ plaidFails: true });

    const response = await request(app).get('/api/transactions/ledger');

    expect(response.status).toBe(200);
    expect(response.body.bankStatus).toBe('unavailable');
    expect(response.body.transactions.map((t) => t.name).sort()).toEqual(['Groceries', 'Salary']);
  });
});
