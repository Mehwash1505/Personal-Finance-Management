const request = require('supertest');
const express = require('express');

jest.mock('../models/Transaction.js', () => ({
  find: jest.fn(),
  countDocuments: jest.fn(),
  create: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findOneAndDelete: jest.fn(),
  insertMany: jest.fn(),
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
const aaRoutes = require('../routes/aaRoutes');
const { encrypt, decrypt } = require('../utils/encryption');
const { buildInsights, detectRecurring } = require('../services/insightsService');
const { parseStatementCsv, buildTxnHash } = require('../utils/statementParser');

const VALID_ID = '507f1f77bcf86cd799439011';

const chainable = (rows) => {
  const chain = {
    sort: jest.fn(() => chain),
    skip: jest.fn(() => chain),
    limit: jest.fn(() => chain),
    then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject),
  };
  return chain;
};

const app = express();
app.use(express.json());
app.use('/api/transactions', transactionRoutes);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('encryption', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'test-secret';
    process.env.ENCRYPTION_KEY = 'test-encryption-key-at-least-32-chars';
  });

  it('round-trips a value and marks it with the encrypted prefix', () => {
    const encrypted = encrypt('access-token-123');

    expect(encrypted.startsWith('enc:v2:')).toBe(true);
    expect(encrypted).not.toContain('access-token-123');
    expect(decrypt(encrypted)).toBe('access-token-123');
  });

  it('uses a fresh IV so the same input encrypts differently', () => {
    expect(encrypt('same')).not.toBe(encrypt('same'));
  });

  it('returns legacy plaintext values unchanged', () => {
    expect(decrypt('legacy-plain-token')).toBe('legacy-plain-token');
  });

  it('passes empty values through untouched', () => {
    expect(encrypt('')).toBe('');
    expect(decrypt(null)).toBeNull();
  });

  it('throws when the auth tag has been tampered with', () => {
    const [, , iv, , data] = encrypt('sensitive').split(':');
    const tampered = `enc:v2:${iv}:${Buffer.alloc(16).toString('base64')}:${data}`;

    expect(() => decrypt(tampered)).toThrow();
  });
});

describe('buildInsights rules', () => {
  const now = new Date('2026-06-15T12:00:00Z');

  const expense = (category, amount, date) => ({ type: 'expense', category, amount, date });
  const income = (amount, date) => ({ type: 'income', category: 'salary', amount, date });

  it('returns no insights for empty data', () => {
    expect(buildInsights({ transactions: [], budgets: [], bills: [], now })).toEqual([]);
  });

  it('warns on a spending spike above 15% and reports the top category', () => {
    const insights = buildInsights({
      transactions: [
        expense('food', 600, '2026-06-03'),
        income(1000, '2026-06-01'),
        expense('food', 400, '2026-05-10'),
      ],
      budgets: [],
      bills: [],
      now,
    });

    expect(insights).toContainEqual(
      expect.objectContaining({ type: 'warning', category: 'spending', message: expect.stringContaining('up 50%') })
    );
    expect(insights).toContainEqual(
      expect.objectContaining({ type: 'info', category: 'spending', message: expect.stringContaining('FOOD at ₹600.00') })
    );
  });

  it('flags a low savings rate and celebrates a high one', () => {
    const low = buildInsights({
      transactions: [income(1000, '2026-06-01'), expense('rent', 950, '2026-06-02')],
      budgets: [],
      bills: [],
      now,
    });
    const high = buildInsights({
      transactions: [income(1000, '2026-06-01'), expense('rent', 500, '2026-06-02')],
      budgets: [],
      bills: [],
      now,
    });

    expect(low).toContainEqual(expect.objectContaining({ type: 'warning', category: 'savings' }));
    expect(high).toContainEqual(expect.objectContaining({ type: 'success', category: 'savings' }));
  });

  it('warns when a category exceeds its budget, ignoring budgets with no limit', () => {
    const insights = buildInsights({
      transactions: [expense('food', 600, '2026-06-03')],
      budgets: [
        { category: 'food', limit: 300 },
        { category: 'travel', limit: 0 },
      ],
      bills: [],
      now,
    });
    const budgetWarnings = insights.filter((i) => i.category === 'budget');

    expect(budgetWarnings).toHaveLength(1);
    expect(budgetWarnings[0].message).toBe('You have exceeded your FOOD budget by ₹300.00.');
  });

  it('only surfaces bills due within the next five days', () => {
    const insights = buildInsights({
      transactions: [],
      budgets: [],
      bills: [
        { name: 'Internet', amount: 60, dueDate: '2026-06-17' },
        { name: 'Phone', amount: 40, dueDate: '2026-06-15' },
        { name: 'Gym', amount: 30, dueDate: '2026-06-01' },
        { name: 'Insurance', amount: 200, dueDate: '2026-07-01' },
      ],
      now,
    });
    const billMessages = insights.filter((i) => i.category === 'bills').map((i) => i.message);

    expect(billMessages).toEqual(['Internet of ₹60.00 is due in 2 day(s).', 'Phone of ₹40.00 is due today.']);
  });
});

describe('GET /api/transactions', () => {
  it('returns a plain array sorted newest first when no paging params are sent', async () => {
    const q = chainable([{ name: 'Coffee' }]);
    Transaction.find.mockReturnValue(q);

    const res = await request(app).get('/api/transactions');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ name: 'Coffee' }]);
    expect(Transaction.find).toHaveBeenCalledWith({ user: 'user-1' });
    expect(q.sort).toHaveBeenCalledWith({ date: -1, _id: -1 });
  });

  it('returns a paginated envelope and applies skip/limit when page or limit is given', async () => {
    const q = chainable([{ name: 'Rent' }]);
    Transaction.find.mockReturnValue(q);
    Transaction.countDocuments.mockResolvedValue(23);

    const res = await request(app).get('/api/transactions?page=2&limit=5');

    expect(res.body).toEqual({ transactions: [{ name: 'Rent' }], page: 2, pages: 5, total: 23 });
    expect(q.skip).toHaveBeenCalledWith(5);
    expect(q.limit).toHaveBeenCalledWith(5);
  });

  it('builds an end-of-day inclusive endDate filter', async () => {
    Transaction.find.mockReturnValue(chainable([]));

    await request(app).get('/api/transactions?startDate=2026-01-01&endDate=2026-01-31');

    const filter = Transaction.find.mock.calls[0][0];
    expect(filter.date.$gte.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(filter.date.$lte.toISOString()).toBe('2026-01-31T23:59:59.999Z');
  });

  it.each([
    ['unknown type', '?type=bogus'],
    ['unknown sort field', '?sortBy=password'],
    ['invalid order', '?order=up'],
    ['invalid startDate', '?startDate=not-a-date'],
    ['zero page', '?page=0'],
    ['fractional page', '?page=1.5'],
    ['limit above max', '?limit=101'],
    ['zero limit', '?limit=0'],
  ])('rejects %s with 400 without querying the database', async (_label, qs) => {
    const res = await request(app).get(`/api/transactions${qs}`);

    expect(res.status).toBe(400);
    expect(typeof res.body.message).toBe('string');
    expect(Transaction.find).not.toHaveBeenCalled();
  });
});

describe('POST /api/transactions', () => {
  it('rejects a payload with missing required fields', async () => {
    const res = await request(app).post('/api/transactions').send({ name: 'Coffee' });

    expect(res.status).toBe(400);
    expect(Transaction.create).not.toHaveBeenCalled();
  });

  it('creates a transaction owned by the authenticated user', async () => {
    Transaction.create.mockResolvedValue({ _id: VALID_ID, name: 'Coffee' });

    const res = await request(app)
      .post('/api/transactions')
      .send({ name: 'Coffee', amount: 4.5, category: 'food', type: 'expense' });

    expect(res.status).toBe(201);
    expect(Transaction.create).toHaveBeenCalledWith({
      user: 'user-1',
      name: 'Coffee',
      amount: 4.5,
      category: 'food',
      type: 'expense',
    });
  });
});

describe('PUT and DELETE /api/transactions/:id', () => {
  it('returns 404 for a malformed id without touching the database', async () => {
    const res = await request(app).put('/api/transactions/not-an-id').send({ name: 'X' });

    expect(res.status).toBe(404);
    expect(Transaction.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects a non-positive amount on update', async () => {
    const res = await request(app)
      .put(`/api/transactions/${VALID_ID}`)
      .send({ amount: -5 });

    expect(res.status).toBe(400);
    expect(Transaction.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('trims the name and scopes the update to the owner', async () => {
    Transaction.findOneAndUpdate.mockResolvedValue({ _id: VALID_ID, name: 'Coffee' });

    const res = await request(app)
      .put(`/api/transactions/${VALID_ID}`)
      .send({ name: '  Coffee  ' });

    expect(res.status).toBe(200);
    expect(Transaction.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: VALID_ID, user: 'user-1' },
      { $set: { name: 'Coffee' } },
      { new: true, runValidators: true }
    );
  });

  it('returns 404 when deleting a transaction the user does not own', async () => {
    Transaction.findOneAndDelete.mockResolvedValue(null);

    const res = await request(app).delete(`/api/transactions/${VALID_ID}`);

    expect(res.status).toBe(404);
    expect(Transaction.findOneAndDelete).toHaveBeenCalledWith({ _id: VALID_ID, user: 'user-1' });
  });

  it('deletes an owned transaction', async () => {
    Transaction.findOneAndDelete.mockResolvedValue({ _id: VALID_ID });

    const res = await request(app).delete(`/api/transactions/${VALID_ID}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Transaction deleted' });
  });
});

const CANARA_STATEMENT = [
  'Account Name : MEHWASH NASIR',
  'Account Number : 110012344821',
  '',
  'Sr No,Date,Description,Ref No./Cheque No.,Debit,Credit,Balance',
  '1,01/06/2026,"UPI/DR/412908331177/SWIGGY/swiggy@icici/ICIC",412908331177,486.00,,83829.40',
  '2,03/06/2026,"UPI/CR/412908331200/RAHUL S/rahul@okaxis/UTIB",412908331200,,1500.00,85329.40',
  '3,05/06/2026,NEFT CR-CNRB0001042-ACME TECHNOLOGIES SALARY,CNRB0001042,,95000.00,180329.40',
].join('\n');

const leanResult = (rows) => ({ lean: () => Promise.resolve(rows) });

describe('bank statement parsing', () => {
  it('parses a Canara Bank UPI statement with a preamble and classifies each row', () => {
    const { transactions, invalidRows } = parseStatementCsv(CANARA_STATEMENT, {
      bankName: 'Canara Bank',
      userId: 'user-1',
    });

    expect(invalidRows).toBe(0);
    expect(transactions).toHaveLength(3);
    expect(transactions[0]).toMatchObject({
      merchant: 'Swiggy',
      category: 'Food & Dining',
      type: 'expense',
      amount: 486,
      source: 'statement',
      accountName: 'Canara Bank',
    });
    expect(transactions[0].date.toISOString().slice(0, 10)).toBe('2026-06-01');
    expect(transactions[1]).toMatchObject({ merchant: 'Rahul S', type: 'income', category: 'Other' });
    expect(transactions[2]).toMatchObject({ type: 'income', category: 'Salary', amount: 95000 });
  });

  it('handles SBI-style DD-Mon-YYYY dates with hyphenated UPI narrations', () => {
    const csv = [
      'Txn Date,Description,Ref No./Cheque No.,Debit,Credit,Balance',
      '05-Jun-2026,UPI-IRCTC-irctc@sbi-SBIN0000001,412908331290,1140.00,,80000.00',
    ].join('\n');

    const { transactions } = parseStatementCsv(csv, { bankName: 'SBI', userId: 'user-1' });

    expect(transactions[0]).toMatchObject({ category: 'Transportation', type: 'expense', amount: 1140 });
    expect(transactions[0].date.toISOString().slice(0, 10)).toBe('2026-06-05');
  });

  it('rejects a file without recognisable Date and Narration columns', () => {
    expect(() => parseStatementCsv('foo,bar\n1,2', { userId: 'user-1' })).toThrow('Could not find');
  });

  it('builds a stable txnHash scoped to the user', () => {
    const base = { date: new Date('2026-06-01T12:00:00Z'), amount: -486, description: 'UPI/DR/1/SWIGGY' };

    expect(buildTxnHash({ userId: 'u1', ...base })).toMatch(/^[a-f0-9]{64}$/);
    expect(buildTxnHash({ userId: 'u1', ...base })).toBe(buildTxnHash({ userId: 'u1', ...base }));
    expect(buildTxnHash({ userId: 'u2', ...base })).not.toBe(buildTxnHash({ userId: 'u1', ...base }));
  });
});

describe('POST /api/transactions/import-statement', () => {
  beforeEach(() => {
    Transaction.find.mockReturnValue(leanResult([]));
    Transaction.insertMany.mockImplementation(async (docs) => docs);
  });

  it('imports new rows and skips rows whose txnHash already exists', async () => {
    const { transactions } = parseStatementCsv(CANARA_STATEMENT, { bankName: 'Canara Bank', userId: 'user-1' });
    Transaction.find.mockReturnValue(leanResult([{ txnHash: transactions[0].txnHash }]));

    const res = await request(app)
      .post('/api/transactions/import-statement')
      .send({ csvContent: CANARA_STATEMENT, bankName: 'Canara Bank' });

    expect(res.status).toBe(200);
    expect(res.body.importedCount).toBe(2);
    expect(res.body.skippedDuplicates).toBe(1);
    expect(Transaction.find).toHaveBeenCalledWith(
      { user: 'user-1', txnHash: { $in: transactions.map((t) => t.txnHash) } },
      { txnHash: 1 }
    );

    const inserted = Transaction.insertMany.mock.calls[0][0];
    expect(inserted.map((doc) => doc.txnHash)).not.toContain(transactions[0].txnHash);
    expect(inserted[0]).toMatchObject({ user: 'user-1', source: 'statement' });
  });

  it('skips a row repeated inside the same file', async () => {
    const lines = CANARA_STATEMENT.split('\n');
    const csv = [...lines, lines[lines.length - 1]].join('\n');

    const res = await request(app).post('/api/transactions/import-statement').send({ csvContent: csv, bankName: 'Canara Bank' });

    expect(res.body.importedCount).toBe(3);
    expect(res.body.skippedDuplicates).toBe(1);
  });

  it('returns a preview without inserting when dryRun is set', async () => {
    const res = await request(app)
      .post('/api/transactions/import-statement')
      .send({ csvContent: CANARA_STATEMENT, bankName: 'Canara Bank', dryRun: true });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ dryRun: true, previewCount: 3, duplicateCount: 0 });
    expect(res.body.transactions[0]).toMatchObject({ merchant: 'Swiggy', isDuplicate: false });
    expect(Transaction.insertMany).not.toHaveBeenCalled();
  });

  it('rejects missing content and non-statement files with 400', async () => {
    const missing = await request(app).post('/api/transactions/import-statement').send({ bankName: 'SBI' });
    const invalid = await request(app)
      .post('/api/transactions/import-statement')
      .send({ csvContent: 'foo,bar\n1,2' });

    expect(missing.status).toBe(400);
    expect(invalid.status).toBe(400);
    expect(invalid.body.message).toContain('Could not find');
    expect(Transaction.insertMany).not.toHaveBeenCalled();
  });
});

const aaApp = express();
aaApp.use(express.json());
aaApp.use('/api/aa', aaRoutes);

describe('Account Aggregator consent flow', () => {
  let fakeUser;

  beforeEach(() => {
    delete process.env.SETU_CLIENT_ID;
    delete process.env.SETU_CLIENT_SECRET;
    process.env.AA_SIMULATION_ENABLED = 'true';
    fakeUser = { linkedIndianAccounts: [], save: jest.fn().mockResolvedValue(undefined) };
    User.findById.mockResolvedValue(fakeUser);
    Transaction.find.mockReturnValue(leanResult([]));
    Transaction.insertMany.mockImplementation(async (docs) => docs);
  });

  it('links Canara Bank after OTP verification and deduplicates on re-sync', async () => {
    const init = await request(aaApp)
      .post('/api/aa/initiate-consent')
      .send({ bankName: 'Canara Bank', mobile: '9876543210', aaHandle: '9876543210@sandbox-aa' });

    expect(init.status).toBe(200);
    expect(init.body).toMatchObject({ bankName: 'Canara Bank', otpSent: true, provider: 'sandbox' });
    expect(init.body.consentId).toMatch(/^SBX-/);
    expect(fakeUser.linkedIndianAccounts[0]).toMatchObject({ consentStatus: 'PENDING', accountMasked: 'XXXXXX4821' });

    const { consentId } = init.body;

    const wrongOtp = await request(aaApp).post('/api/aa/verify-consent').send({ consentId, otp: '000000' });
    expect(wrongOtp.status).toBe(400);
    expect(fakeUser.linkedIndianAccounts[0].consentStatus).toBe('PENDING');

    const verified = await request(aaApp).post('/api/aa/verify-consent').send({ consentId, otp: '123456' });

    expect(verified.status).toBe(200);
    expect(verified.body.account).toMatchObject({ bankName: 'Canara Bank', consentStatus: 'ACTIVE' });
    expect(verified.body.account.balance).toEqual(expect.any(Number));
    expect(verified.body.importedCount).toBeGreaterThan(0);

    const inserted = Transaction.insertMany.mock.calls[0][0];
    expect(inserted.every((doc) => doc.source === 'aa' && doc.txnHash && doc.accountName.startsWith('Canara Bank'))).toBe(true);

    Transaction.find.mockReturnValue(leanResult(inserted.map((doc) => ({ txnHash: doc.txnHash }))));

    const synced = await request(aaApp).post(`/api/aa/sync/${consentId}`).send({});
    expect(synced.status).toBe(200);
    expect(synced.body.importedCount).toBe(0);
    expect(synced.body.skippedDuplicates).toBe(inserted.length);

    const accounts = await request(aaApp).get('/api/aa/accounts');
    expect(accounts.body).toHaveLength(1);
    expect(accounts.body[0]).toMatchObject({ consentStatus: 'ACTIVE', bankName: 'Canara Bank' });

    const revoked = await request(aaApp).delete(`/api/aa/${consentId}`);
    expect(revoked.status).toBe(200);

    const afterRevoke = await request(aaApp).get('/api/aa/accounts');
    expect(afterRevoke.body).toEqual([]);
  });

  it.each([
    ['unsupported bank', { bankName: 'Unknown Bank', mobile: '9876543210' }],
    ['invalid mobile', { bankName: 'SBI', mobile: '12345' }],
    ['malformed AA handle', { bankName: 'SBI', mobile: '9876543210', aaHandle: 'not a handle' }],
  ])('rejects initiate-consent with %s', async (_label, body) => {
    const res = await request(aaApp).post('/api/aa/initiate-consent').send(body);

    expect(res.status).toBe(400);
    expect(fakeUser.linkedIndianAccounts).toEqual([]);
  });

  it('returns 404 when verifying a consent that was never initiated', async () => {
    const res = await request(aaApp).post('/api/aa/verify-consent').send({ consentId: 'SBX-missing', otp: '123456' });

    expect(res.status).toBe(404);
    expect(Transaction.insertMany).not.toHaveBeenCalled();
  });

  afterEach(() => {
    delete process.env.AA_SIMULATION_ENABLED;
  });
});

describe('detectRecurring', () => {
  it('flags the same merchant and amount across two months as a subscription', () => {
    const recurring = detectRecurring([
      { name: 'Netflix', type: 'expense', amount: 649, date: '2026-05-22' },
      { name: 'NETFLIX.COM', type: 'expense', amount: 649, date: '2026-06-22' },
      { name: 'Coffee', type: 'expense', amount: 150, date: '2026-06-03' },
    ]);

    expect(recurring).toEqual([
      expect.objectContaining({ kind: 'subscription', amount: 649, months: 2, occurrences: 2 }),
    ]);
  });

  it('classifies loan instalments as EMI and ignores single occurrences', () => {
    const recurring = detectRecurring([
      { name: 'HDFC Home Loan EMI', type: 'expense', amount: 21500, date: '2026-04-05' },
      { name: 'HDFC Home Loan EMI', type: 'expense', amount: 21500, date: '2026-05-05' },
      { name: 'Gym', type: 'expense', amount: 999, date: '2026-06-01' },
    ]);

    expect(recurring).toEqual([expect.objectContaining({ kind: 'emi', amount: 21500 })]);
  });
});
