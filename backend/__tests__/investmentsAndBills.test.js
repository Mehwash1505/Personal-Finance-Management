// File: backend/__tests__/investmentsAndBills.test.js
const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');

jest.mock('../models/User.js', () => ({
  findById: jest.fn(),
}));

jest.mock('../models/Bill.js', () => ({
  find: jest.fn(),
  create: jest.fn(),
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findOneAndDelete: jest.fn(),
}));

jest.mock('../models/Investment.js', () => ({
  find: jest.fn(),
  create: jest.fn(),
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findOneAndDelete: jest.fn(),
}));

const User = require('../models/User.js');
const Bill = require('../models/Bill.js');
const Investment = require('../models/Investment.js');
const billRoutes = require('../routes/billRoutes');
const investmentRoutes = require('../routes/investmentRoutes');
const { getBillStatus, toBillView, summarizeBills } = require('../services/billService');
const { ASSET_TYPES, toHoldingView, summarizePortfolio } = require('../services/investmentService');
const { parsePositiveNumber, parseDateKey, parseText } = require('../utils/validation');

const OWNER_ID = '507f1f77bcf86cd799439011';
const OTHER_ID = '707f1f77bcf86cd799439033';
const ITEM_ID = '607f1f77bcf86cd799439022';
const FAR_FUTURE = '2999-01-15';
const FAR_PAST = '2000-01-15';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const authHeader = (id) => `Bearer ${jwt.sign({ id }, process.env.JWT_SECRET)}`;

const userQuery = (doc) => {
  const query = Promise.resolve(doc);
  query.select = jest.fn(() => Promise.resolve(doc));
  return query;
};

const sessionUser = (id) => ({ _id: id, id, tokenVersion: 0 });

const chainOf = (value) => {
  const chain = { sort: jest.fn(() => chain), lean: jest.fn(() => Promise.resolve(value)) };
  return chain;
};

const leanOf = (value) => ({ lean: jest.fn(() => Promise.resolve(value)) });

const app = express();
app.use(express.json());
app.use('/api/bills', billRoutes);
app.use('/api/investments', investmentRoutes);

beforeEach(() => {
  jest.clearAllMocks();
  User.findById.mockImplementation((id) => userQuery(sessionUser(id)));
});

describe('validation helpers', () => {
  it('accepts positive numbers within the decimal limit and rejects everything else', () => {
    expect(parsePositiveNumber(15.99)).toBe(15.99);
    expect(parsePositiveNumber(0.0001, { maxDecimals: 4 })).toBe(0.0001);
    expect(parsePositiveNumber(0)).toBeUndefined();
    expect(parsePositiveNumber(-5)).toBeUndefined();
    expect(parsePositiveNumber(1.005)).toBeUndefined();
    expect(parsePositiveNumber('15.99')).toBeUndefined();
    expect(parsePositiveNumber(NaN)).toBeUndefined();
    expect(parsePositiveNumber(Infinity)).toBeUndefined();
    expect(parsePositiveNumber(2e12)).toBeUndefined();
  });

  it('accepts only real calendar dates in YYYY-MM-DD form', () => {
    expect(parseDateKey('2026-12-05')).toEqual(new Date('2026-12-05T00:00:00.000Z'));
    expect(parseDateKey('2026-02-30')).toBeUndefined();
    expect(parseDateKey('05/12/2026')).toBeUndefined();
    expect(parseDateKey('2026-12-05T10:00')).toBeUndefined();
    expect(parseDateKey(undefined)).toBeUndefined();
  });

  it('trims text and enforces the maximum length', () => {
    expect(parseText('  Netflix  ', 100)).toBe('Netflix');
    expect(parseText('   ', 100)).toBeUndefined();
    expect(parseText('x'.repeat(101), 100)).toBeUndefined();
    expect(parseText(42, 100)).toBeUndefined();
  });
});

describe('bill status and due dates', () => {
  const now = new Date('2026-06-15T00:00:00Z'); // 05:30 IST on 15 June

  it('treats a bill due today (IST) as upcoming, not overdue', () => {
    // 2026-06-15 00:00 IST
    expect(getBillStatus({ dueDate: new Date('2026-06-14T18:30:00Z'), isPaid: false }, now)).toBe('upcoming');
  });

  it('marks an unpaid bill due before today (IST) as overdue', () => {
    // 2026-06-14 05:30 IST
    expect(getBillStatus({ dueDate: new Date('2026-06-14T00:00:00Z'), isPaid: false }, now)).toBe('overdue');
  });

  it('reports paid bills as paid regardless of their due date', () => {
    expect(getBillStatus({ dueDate: new Date('2000-01-01T00:00:00Z'), isPaid: true }, now)).toBe('paid');
  });

  it('sums upcoming, overdue and paid totals separately and rounds them', () => {
    const views = [
      { amount: 0.1, status: 'upcoming' },
      { amount: 0.2, status: 'upcoming' },
      { amount: 500, status: 'overdue' },
      { amount: 250.5, status: 'paid' },
    ];

    expect(summarizeBills(views)).toEqual({
      upcomingCount: 2,
      upcomingTotal: 0.3,
      overdueCount: 1,
      overdueTotal: 500,
      paidCount: 1,
      paidTotal: 250.5,
    });
  });

  it('exposes the IST due-date key and status on each bill view', () => {
    const view = toBillView({ _id: 'b1', name: 'Rent', amount: 1, dueDate: new Date(FAR_FUTURE), isPaid: false });

    expect(view.dueDateKey).toBe(FAR_FUTURE);
    expect(view.status).toBe('upcoming');
    expect(view.paidAt).toBeNull();
  });
});

describe('investment valuation and portfolio summary', () => {
  it('computes invested amount, current value and profit/loss for a priced holding', () => {
    const view = toHoldingView({
      _id: 'h1',
      name: 'Infosys',
      assetType: 'stock',
      quantity: 10,
      purchasePrice: 100,
      currentPrice: 120,
    });

    expect(view).toMatchObject({
      investedAmount: 1000,
      currentValue: 1200,
      profitLoss: 200,
      profitLossPercent: 20,
      priceStatus: 'available',
    });
  });

  it('reports a loss as a negative profit/loss', () => {
    const view = toHoldingView({ assetType: 'mutual_fund', quantity: 4, purchasePrice: 50, currentPrice: 40 });

    expect(view).toMatchObject({ profitLoss: -40, profitLossPercent: -20 });
  });

  it('leaves value and profit/loss empty when no current price exists instead of guessing', () => {
    const view = toHoldingView({ assetType: 'stock', quantity: 3, purchasePrice: 200, currentPrice: null });

    expect(view).toMatchObject({
      investedAmount: 600,
      currentValue: null,
      profitLoss: null,
      profitLossPercent: null,
      priceStatus: 'unavailable',
    });
  });

  it('keeps unpriced holdings in total invested but out of value, profit/loss and allocation', () => {
    const summary = summarizePortfolio([
      toHoldingView({ _id: 'a', assetType: 'stock', quantity: 10, purchasePrice: 100, currentPrice: 150 }),
      toHoldingView({ _id: 'b', assetType: 'mutual_fund', quantity: 10, purchasePrice: 100, currentPrice: 100 }),
      toHoldingView({ _id: 'c', assetType: 'gold', quantity: 5, purchasePrice: 1000, currentPrice: null }),
    ]);

    expect(summary).toMatchObject({
      holdingCount: 3,
      pricedCount: 2,
      unpricedCount: 1,
      totalInvested: 7000,
      pricedInvested: 2000,
      currentValue: 2500,
      profitLoss: 500,
      profitLossPercent: 25,
    });
    expect(summary.allocation).toEqual([
      { assetType: 'stock', value: 1500, percent: 60 },
      { assetType: 'mutual_fund', value: 1000, percent: 40 },
    ]);
  });

  it('returns no allocation or profit percentage when nothing is priced', () => {
    const summary = summarizePortfolio([
      toHoldingView({ assetType: 'bond', quantity: 1, purchasePrice: 1000, currentPrice: null }),
    ]);

    expect(summary).toMatchObject({
      pricedCount: 0,
      currentValue: 0,
      profitLoss: 0,
      profitLossPercent: null,
      allocation: [],
    });
  });

  it('defines the supported asset types', () => {
    expect(ASSET_TYPES).toEqual(expect.arrayContaining(['stock', 'mutual_fund', 'etf', 'fixed_deposit']));
  });
});

describe('bills API', () => {
  it('rejects requests without a token', async () => {
    const res = await request(app).get('/api/bills');

    expect(res.status).toBe(401);
    expect(Bill.find).not.toHaveBeenCalled();
  });

  it('lists only the signed-in user bills with summary totals', async () => {
    Bill.find.mockReturnValue(
      chainOf([{ _id: ITEM_ID, name: 'Rent', amount: 900, dueDate: new Date(FAR_FUTURE), isPaid: false }])
    );

    const res = await request(app).get('/api/bills').set('Authorization', authHeader(OWNER_ID));

    expect(res.status).toBe(200);
    expect(Bill.find).toHaveBeenCalledWith({ user: OWNER_ID });
    expect(res.body.bills[0]).toMatchObject({ name: 'Rent', status: 'upcoming' });
    expect(res.body.summary).toMatchObject({ upcomingCount: 1, upcomingTotal: 900, overdueTotal: 0 });
  });

  it('creates a bill owned by the signed-in user with a validated date and default category', async () => {
    Bill.create.mockImplementation(async (doc) => ({ _id: ITEM_ID, ...doc, isPaid: false }));

    const res = await request(app)
      .post('/api/bills')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ name: '  Electricity ', amount: 1250.5, dueDate: FAR_FUTURE });

    expect(res.status).toBe(201);
    expect(Bill.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user: OWNER_ID,
        name: 'Electricity',
        amount: 1250.5,
        dueDate: new Date(`${FAR_FUTURE}T00:00:00.000Z`),
        category: 'Utilities',
        isRecurring: false,
      })
    );
    expect(res.body).toMatchObject({ dueDateKey: FAR_FUTURE, status: 'upcoming', isPaid: false });
  });

  it.each([
    ['missing name', { amount: 10, dueDate: FAR_FUTURE }],
    ['amount sent as a string', { name: 'Gym', amount: '10', dueDate: FAR_FUTURE }],
    ['zero amount', { name: 'Gym', amount: 0, dueDate: FAR_FUTURE }],
    ['three decimal places', { name: 'Gym', amount: 10.123, dueDate: FAR_FUTURE }],
    ['impossible calendar date', { name: 'Gym', amount: 10, dueDate: '2026-02-30' }],
    ['unknown category', { name: 'Gym', amount: 10, dueDate: FAR_FUTURE, category: 'Gambling' }],
    ['non-boolean recurring flag', { name: 'Gym', amount: 10, dueDate: FAR_FUTURE, isRecurring: 'yes' }],
  ])('rejects a bill with %s', async (_label, body) => {
    const res = await request(app).post('/api/bills').set('Authorization', authHeader(OWNER_ID)).send(body);

    expect(res.status).toBe(400);
    expect(res.body.message).toEqual(expect.any(String));
    expect(Bill.create).not.toHaveBeenCalled();
  });

  it('updates a bill only within the caller ownership filter', async () => {
    Bill.findOneAndUpdate.mockResolvedValue({ _id: ITEM_ID, name: 'Water', amount: 300, dueDate: new Date(FAR_FUTURE) });

    const res = await request(app)
      .put(`/api/bills/${ITEM_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ name: 'Water', amount: 300 });

    expect(res.status).toBe(200);
    expect(Bill.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: ITEM_ID, user: OWNER_ID },
      { $set: { name: 'Water', amount: 300 } },
      expect.any(Object)
    );
  });

  it('does not let an edit change payment status', async () => {
    const res = await request(app)
      .put(`/api/bills/${ITEM_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ isPaid: true });

    expect(res.status).toBe(400);
    expect(Bill.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('returns 404 when editing a bill owned by someone else', async () => {
    Bill.findOneAndUpdate.mockResolvedValue(null);

    const res = await request(app)
      .put(`/api/bills/${ITEM_ID}`)
      .set('Authorization', authHeader(OTHER_ID))
      .send({ amount: 10 });

    expect(res.status).toBe(404);
    expect(Bill.findOneAndUpdate).toHaveBeenCalledWith({ _id: ITEM_ID, user: OTHER_ID }, expect.anything(), expect.anything());
  });

  it('rejects malformed bill ids before touching the database', async () => {
    const res = await request(app)
      .delete('/api/bills/not-an-id')
      .set('Authorization', authHeader(OWNER_ID));

    expect(res.status).toBe(400);
    expect(Bill.findOneAndDelete).not.toHaveBeenCalled();
  });

  it('deletes only bills owned by the caller', async () => {
    Bill.findOneAndDelete.mockResolvedValue(null);

    const res = await request(app)
      .delete(`/api/bills/${ITEM_ID}`)
      .set('Authorization', authHeader(OTHER_ID));

    expect(res.status).toBe(404);
    expect(Bill.findOneAndDelete).toHaveBeenCalledWith({ _id: ITEM_ID, user: OTHER_ID });
  });

  it('marks an unpaid bill as paid with a conditional update and a paid timestamp', async () => {
    Bill.findOneAndUpdate.mockResolvedValue({ _id: ITEM_ID, name: 'Rent', amount: 900, dueDate: new Date(FAR_FUTURE), isPaid: true });

    const res = await request(app)
      .put(`/api/bills/${ITEM_ID}/payment`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ isPaid: true });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ isPaid: true, status: 'paid' });
    const [filter, update] = Bill.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: ITEM_ID, user: OWNER_ID, isPaid: { $ne: true } });
    expect(update.$set.isPaid).toBe(true);
    expect(update.$set.paidAt).toBeInstanceOf(Date);
  });

  it('marks a paid bill as unpaid and clears the paid timestamp', async () => {
    Bill.findOneAndUpdate.mockResolvedValue({ _id: ITEM_ID, name: 'Rent', amount: 900, dueDate: new Date(FAR_FUTURE), isPaid: false });

    const res = await request(app)
      .put(`/api/bills/${ITEM_ID}/payment`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ isPaid: false });

    expect(res.status).toBe(200);
    const [filter, update] = Bill.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: ITEM_ID, user: OWNER_ID, isPaid: true });
    expect(update.$set).toEqual({ isPaid: false, paidAt: null });
  });

  it('returns 409 instead of re-applying a duplicate payment', async () => {
    Bill.findOneAndUpdate.mockResolvedValue(null);
    Bill.findOne.mockReturnValue(leanOf({ _id: ITEM_ID, isPaid: true }));

    const res = await request(app)
      .put(`/api/bills/${ITEM_ID}/payment`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ isPaid: true });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already marked as paid/);
  });

  it('returns 404 when paying a bill the caller does not own', async () => {
    Bill.findOneAndUpdate.mockResolvedValue(null);
    Bill.findOne.mockReturnValue(leanOf(null));

    const res = await request(app)
      .put(`/api/bills/${ITEM_ID}/payment`)
      .set('Authorization', authHeader(OTHER_ID))
      .send({ isPaid: true });

    expect(res.status).toBe(404);
  });

  it('rejects a payment status that is not a boolean', async () => {
    const res = await request(app)
      .put(`/api/bills/${ITEM_ID}/payment`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ isPaid: 'true' });

    expect(res.status).toBe(400);
    expect(Bill.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('reports a database failure as a server error without leaking details', async () => {
    Bill.find.mockReturnValue({ sort: () => ({ lean: () => Promise.reject(new Error('db down')) }) });

    const res = await request(app).get('/api/bills').set('Authorization', authHeader(OWNER_ID));

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Failed to load bills');
  });
});

describe('investments API', () => {
  const validHolding = {
    name: 'Parag Parikh Flexi Cap',
    symbol: 'ppfas',
    assetType: 'mutual_fund',
    quantity: 12.5,
    purchasePrice: 62.1234,
    currentPrice: 70.5,
  };

  it('rejects requests without a token', async () => {
    const res = await request(app).get('/api/investments');

    expect(res.status).toBe(401);
    expect(Investment.find).not.toHaveBeenCalled();
  });

  it('lists only the signed-in user holdings with a portfolio summary', async () => {
    Investment.find.mockReturnValue(
      chainOf([{ _id: ITEM_ID, name: 'TCS', assetType: 'stock', quantity: 2, purchasePrice: 3000, currentPrice: 3300 }])
    );

    const res = await request(app).get('/api/investments').set('Authorization', authHeader(OWNER_ID));

    expect(res.status).toBe(200);
    expect(Investment.find).toHaveBeenCalledWith({ user: OWNER_ID });
    expect(res.body.holdings[0]).toMatchObject({ investedAmount: 6000, currentValue: 6600, profitLoss: 600 });
    expect(res.body.summary).toMatchObject({ holdingCount: 1, pricedCount: 1, profitLoss: 600 });
  });

  it('creates a holding with an upper-cased symbol and a timestamped current price', async () => {
    Investment.create.mockImplementation(async (doc) => ({ _id: ITEM_ID, ...doc }));

    const res = await request(app)
      .post('/api/investments')
      .set('Authorization', authHeader(OWNER_ID))
      .send(validHolding);

    expect(res.status).toBe(201);
    expect(Investment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user: OWNER_ID,
        symbol: 'PPFAS',
        quantity: 12.5,
        purchasePrice: 62.1234,
        currentPrice: 70.5,
        priceUpdatedAt: expect.any(Date),
      })
    );
    expect(res.body).toMatchObject({ priceStatus: 'available', investedAmount: 776.54 });
  });

  it('stores a holding without a price as unavailable rather than inventing one', async () => {
    Investment.create.mockImplementation(async (doc) => ({ _id: ITEM_ID, ...doc }));

    const res = await request(app)
      .post('/api/investments')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ name: 'Sovereign Gold Bond', assetType: 'gold', quantity: 5, purchasePrice: 6000 });

    expect(res.status).toBe(201);
    expect(Investment.create).toHaveBeenCalledWith(
      expect.objectContaining({ currentPrice: null, priceUpdatedAt: null })
    );
    expect(res.body).toMatchObject({ priceStatus: 'unavailable', currentValue: null, profitLoss: null });
  });

  it.each([
    ['missing name', { ...validHolding, name: '' }],
    ['unknown asset type', { ...validHolding, assetType: 'lottery' }],
    ['zero quantity', { ...validHolding, quantity: 0 }],
    ['quantity with five decimals', { ...validHolding, quantity: 1.23456 }],
    ['negative purchase price', { ...validHolding, purchasePrice: -1 }],
    ['price sent as a string', { ...validHolding, purchasePrice: '60' }],
    ['non-numeric current price', { ...validHolding, currentPrice: 'abc' }],
    ['symbol with spaces', { ...validHolding, symbol: 'TATA MOTORS' }],
    ['invested amount too large', { ...validHolding, quantity: 1e9, purchasePrice: 1e9 }],
  ])('rejects a holding with %s', async (_label, body) => {
    const res = await request(app).post('/api/investments').set('Authorization', authHeader(OWNER_ID)).send(body);

    expect(res.status).toBe(400);
    expect(Investment.create).not.toHaveBeenCalled();
  });

  it('updates a holding price and sets the price timestamp', async () => {
    Investment.findOne.mockReturnValue(leanOf({ _id: ITEM_ID, quantity: 4, purchasePrice: 100, currentPrice: null }));
    Investment.findOneAndUpdate.mockResolvedValue({
      _id: ITEM_ID,
      assetType: 'stock',
      quantity: 4,
      purchasePrice: 100,
      currentPrice: 130,
    });

    const res = await request(app)
      .put(`/api/investments/${ITEM_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ currentPrice: 130 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ currentValue: 520, profitLoss: 120, profitLossPercent: 30 });
    expect(Investment.findOne).toHaveBeenCalledWith({ _id: ITEM_ID, user: OWNER_ID });
    const [filter, update] = Investment.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: ITEM_ID, user: OWNER_ID });
    expect(update.$set.priceUpdatedAt).toBeInstanceOf(Date);
  });

  it('clears a current price when null is sent', async () => {
    Investment.findOne.mockReturnValue(leanOf({ _id: ITEM_ID, quantity: 4, purchasePrice: 100, currentPrice: 90 }));
    Investment.findOneAndUpdate.mockResolvedValue({ _id: ITEM_ID, assetType: 'stock', quantity: 4, purchasePrice: 100, currentPrice: null });

    const res = await request(app)
      .put(`/api/investments/${ITEM_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ currentPrice: null });

    expect(res.status).toBe(200);
    expect(res.body.priceStatus).toBe('unavailable');
    expect(Investment.findOneAndUpdate.mock.calls[0][1].$set).toEqual({ currentPrice: null, priceUpdatedAt: null });
  });

  it('checks the invested limit against the stored quantity when only the price changes', async () => {
    Investment.findOne.mockReturnValue(leanOf({ _id: ITEM_ID, quantity: 1e6, purchasePrice: 1e5, currentPrice: null }));

    const res = await request(app)
      .put(`/api/investments/${ITEM_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ purchasePrice: 1e7 });

    expect(res.status).toBe(400);
    expect(Investment.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('returns 404 when updating a holding owned by someone else', async () => {
    Investment.findOne.mockReturnValue(leanOf(null));

    const res = await request(app)
      .put(`/api/investments/${ITEM_ID}`)
      .set('Authorization', authHeader(OTHER_ID))
      .send({ name: 'Hijacked' });

    expect(res.status).toBe(404);
    expect(Investment.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects an empty update', async () => {
    const res = await request(app)
      .put(`/api/investments/${ITEM_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({});

    expect(res.status).toBe(400);
    expect(Investment.findOne).not.toHaveBeenCalled();
  });

  it('deletes only holdings owned by the caller', async () => {
    Investment.findOneAndDelete.mockResolvedValue({ _id: ITEM_ID });

    const res = await request(app)
      .delete(`/api/investments/${ITEM_ID}`)
      .set('Authorization', authHeader(OWNER_ID));

    expect(res.status).toBe(200);
    expect(Investment.findOneAndDelete).toHaveBeenCalledWith({ _id: ITEM_ID, user: OWNER_ID });
  });

  it('reports a database failure on create as a server error', async () => {
    Investment.create.mockRejectedValue(new Error('write failed'));

    const res = await request(app)
      .post('/api/investments')
      .set('Authorization', authHeader(OWNER_ID))
      .send(validHolding);

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Failed to create investment');
  });
});
