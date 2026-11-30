// File: backend/__tests__/goalsAndBudgets.test.js
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app } = require('../server');

jest.mock('../services/notificationService', () => ({
  runChecks: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../models/User.js', () => ({
  findById: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  updateOne: jest.fn(),
}));

jest.mock('../models/Goal.js', () => ({
  find: jest.fn(),
  create: jest.fn(),
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findOneAndDelete: jest.fn(),
}));

const User = require('../models/User.js');
const Goal = require('../models/Goal.js');
const {
  buildBudgetStatus,
  buildGoalProgress,
  BUDGET_ALERT_THRESHOLD_PERCENT,
} = require('../services/financialCalculations');
const { buildInsights } = require('../services/insightsService');

const OWNER_ID = '507f1f77bcf86cd799439011';
const OTHER_USER_ID = '707f1f77bcf86cd799439033';
const GOAL_ID = '607f1f77bcf86cd799439022';
const REQUEST_ID = 'contrib-request-0001';
const NOW = new Date('2026-06-15T06:00:00Z');

const authHeader = (id) => `Bearer ${jwt.sign({ id }, process.env.JWT_SECRET)}`;

const makeQuery = (doc) => {
  const query = Promise.resolve(doc);
  query.select = jest.fn(() => Promise.resolve(doc));
  return query;
};

const makeUserDoc = (overrides = {}) => ({
  _id: OWNER_ID,
  id: OWNER_ID,
  name: 'Owner',
  tokenVersion: 0,
  budgets: [],
  save: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

const useUser = (doc) => User.findById.mockImplementation(() => makeQuery(doc));

const useSessionUser = (id) => useUser(makeUserDoc({ _id: id, id }));

const goalDoc = (overrides = {}) => ({
  _id: GOAL_ID,
  user: OWNER_ID,
  name: 'Trip',
  targetAmount: 1000,
  currentAmount: 400,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  movements: [],
  ...overrides,
});

beforeAll(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'goals-budgets-test-secret';
});

beforeEach(() => {
  jest.resetAllMocks();
  useUser(makeUserDoc());
});

describe('budget status calculation', () => {
  it('reports remaining amount and utilization for a budget under its limit', () => {
    expect(buildBudgetStatus({ category: 'FOOD', limit: 1000 }, 420)).toEqual({
      category: 'FOOD',
      limit: 1000,
      spent: 420,
      remaining: 580,
      overBy: 0,
      percentUsed: 42,
      status: 'ok',
    });
  });

  it('flags near-limit spending at the shared alert threshold', () => {
    expect(BUDGET_ALERT_THRESHOLD_PERCENT).toBe(90);
    expect(buildBudgetStatus({ category: 'FOOD', limit: 1000 }, 900).status).toBe('near');
    expect(buildBudgetStatus({ category: 'FOOD', limit: 1000 }, 899).status).toBe('ok');
  });

  it('reports overspending with overBy and never a negative remaining amount', () => {
    const status = buildBudgetStatus({ category: 'FOOD', limit: 1000 }, 1200);

    expect(status).toMatchObject({ status: 'over', overBy: 200, remaining: 0, percentUsed: 120 });
  });

  it('treats a zero or missing limit as no budget', () => {
    expect(buildBudgetStatus({ category: 'FOOD', limit: 0 }, 500)).toMatchObject({
      status: 'ok',
      percentUsed: 0,
      remaining: 0,
    });
  });
});

describe('goal progress calculation', () => {
  it('marks a goal completed once the target is reached', () => {
    const progress = buildGoalProgress(goalDoc({ currentAmount: 1000 }), NOW);

    expect(progress).toMatchObject({ status: 'completed', percentComplete: 100, remaining: 0, requiredMonthly: null });
  });

  it('is on track when savings meet the time-proportional expectation', () => {
    const progress = buildGoalProgress(
      goalDoc({ currentAmount: 500, deadline: new Date('2026-12-31T00:00:00Z') }),
      NOW
    );

    expect(progress.status).toBe('on_track');
    expect(progress.expectedAmount).toBeGreaterThan(400);
    expect(progress.expectedAmount).toBeLessThan(500);
  });

  it('is behind when savings fall short of the expectation and reports the monthly amount needed', () => {
    const progress = buildGoalProgress(
      goalDoc({ currentAmount: 300, deadline: new Date('2026-12-31T00:00:00Z') }),
      NOW
    );

    expect(progress.status).toBe('behind');
    expect(progress.daysLeft).toBe(199);
    expect(progress.requiredMonthly).toBeCloseTo(700 / 7, 2);
  });

  it('marks a goal overdue once its deadline day has passed', () => {
    const progress = buildGoalProgress(goalDoc({ deadline: new Date('2026-06-01T00:00:00Z') }), NOW);

    expect(progress).toMatchObject({ status: 'overdue', daysLeft: -14, requiredMonthly: null });
  });

  it('tracks progress without a deadline and ignores an invalid deadline', () => {
    expect(buildGoalProgress(goalDoc(), NOW)).toMatchObject({ status: 'no_deadline', percentComplete: 40, deadline: null });
    expect(buildGoalProgress(goalDoc({ deadline: 'not-a-date' }), NOW).status).toBe('no_deadline');
  });

  it('caps percentage at 100 and never reports a negative remaining amount', () => {
    const progress = buildGoalProgress(goalDoc({ currentAmount: 1500 }), NOW);

    expect(progress).toMatchObject({ percentComplete: 100, remaining: 0, currentAmount: 1500 });
  });
});

describe('budget and goal insights', () => {
  const expense = (category, amount, date) => ({ type: 'expense', category, amount, date: new Date(date) });

  it('warns when a budget is close to its limit', () => {
    const insights = buildInsights({
      transactions: [expense('food', 950, '2026-06-03T12:00:00Z')],
      budgets: [{ category: 'food', limit: 1000 }],
      bills: [],
      now: NOW,
    });

    expect(insights).toContainEqual(
      expect.objectContaining({ title: 'Budget Nearing Limit', category: 'budget', type: 'info' })
    );
  });

  it('reports goals that are behind schedule, overdue, or reached', () => {
    const insights = buildInsights({
      transactions: [],
      budgets: [],
      goals: [
        goalDoc({ name: 'Laptop', currentAmount: 300, deadline: new Date('2026-12-31T00:00:00Z') }),
        goalDoc({ name: 'Bike', currentAmount: 100, deadline: new Date('2026-06-01T00:00:00Z') }),
        goalDoc({ name: 'Phone', currentAmount: 1000 }),
      ],
      bills: [],
      now: NOW,
    });

    expect(insights.find((i) => i.title === 'Goal Behind Schedule').message).toContain('"Laptop"');
    expect(insights.find((i) => i.title === 'Goal Overdue').message).toContain('"Bike"');
    expect(insights.find((i) => i.title === 'Goal Reached').message).toContain('"Phone"');
  });
});

describe('goal ownership and validation', () => {
  it('lists only the requesting user goals with progress attached', async () => {
    Goal.find.mockReturnValue({ lean: () => Promise.resolve([goalDoc()]) });

    const res = await request(app).get('/api/goals').set('Authorization', authHeader(OWNER_ID));

    expect(Goal.find).toHaveBeenCalledWith({ user: OWNER_ID });
    expect(res.statusCode).toBe(200);
    expect(res.body[0].progress).toMatchObject({ status: 'no_deadline', percentComplete: 40 });
  });

  it('creates a goal owned by the requesting user', async () => {
    Goal.create.mockResolvedValue(goalDoc({ _id: GOAL_ID, name: 'Laptop', targetAmount: 2000, currentAmount: 0 }));

    const res = await request(app)
      .post('/api/goals')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ name: '  Laptop  ', targetAmount: 2000, deadline: '' });

    expect(res.statusCode).toBe(201);
    expect(Goal.create).toHaveBeenCalledWith({
      user: OWNER_ID,
      name: 'Laptop',
      targetAmount: 2000,
      deadline: undefined,
    });
  });

  it.each([
    [{ name: '   ', targetAmount: 100 }, 'name'],
    [{ name: 'Trip', targetAmount: 0 }, 'target'],
    [{ name: 'Trip', targetAmount: '100' }, 'target'],
    [{ name: 'Trip', targetAmount: 100, deadline: 'soon' }, 'deadline'],
    [{ name: 'Trip', targetAmount: 100, deadline: '2020-01-01' }, 'past'],
  ])('rejects an invalid goal %p', async (body) => {
    const res = await request(app).post('/api/goals').set('Authorization', authHeader(OWNER_ID)).send(body);

    expect(res.statusCode).toBe(400);
    expect(Goal.create).not.toHaveBeenCalled();
  });

  it('deletes only a goal owned by the requesting user', async () => {
    Goal.findOneAndDelete.mockResolvedValue(goalDoc());

    const res = await request(app).delete(`/api/goals/${GOAL_ID}`).set('Authorization', authHeader(OWNER_ID));

    expect(res.statusCode).toBe(200);
    expect(Goal.findOneAndDelete).toHaveBeenCalledWith({ _id: GOAL_ID, user: OWNER_ID });
  });

  it('returns 404 when deleting a goal that belongs to another user', async () => {
    Goal.findOneAndDelete.mockResolvedValue(null);
    useSessionUser(OTHER_USER_ID);

    const res = await request(app).delete(`/api/goals/${GOAL_ID}`).set('Authorization', authHeader(OTHER_USER_ID));

    expect(res.statusCode).toBe(404);
    expect(Goal.findOneAndDelete).toHaveBeenCalledWith({ _id: GOAL_ID, user: OTHER_USER_ID });
  });

  it('rejects a malformed goal id before touching the database', async () => {
    const res = await request(app).delete('/api/goals/not-an-id').set('Authorization', authHeader(OWNER_ID));

    expect(res.statusCode).toBe(400);
    expect(Goal.findOneAndDelete).not.toHaveBeenCalled();
  });

  it('requires authentication for goal movements', async () => {
    const res = await request(app)
      .post(`/api/goals/${GOAL_ID}/withdrawals`)
      .send({ amount: 100, requestId: REQUEST_ID });

    expect(res.statusCode).toBe(401);
    expect(Goal.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('goal contributions and withdrawals', () => {
  const post = (path, body, userId = OWNER_ID) =>
    request(app).post(`/api/goals/${GOAL_ID}/${path}`).set('Authorization', authHeader(userId)).send(body);

  it.each([
    [{ amount: 0, requestId: REQUEST_ID }],
    [{ amount: -50, requestId: REQUEST_ID }],
    [{ amount: '250', requestId: REQUEST_ID }],
    [{ amount: 10.123, requestId: REQUEST_ID }],
    [{ amount: 100 }],
    [{ amount: 100, requestId: 'short' }],
  ])('rejects an invalid contribution %p', async (body) => {
    const res = await post('contributions', body);

    expect(res.statusCode).toBe(400);
    expect(Goal.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('adds a contribution atomically, scoped to the owner and guarded by requestId', async () => {
    Goal.findOneAndUpdate.mockResolvedValue(goalDoc({ currentAmount: 650 }));

    const res = await post('contributions', { amount: 250, requestId: REQUEST_ID });

    expect(res.statusCode).toBe(200);
    expect(res.body.progress.currentAmount).toBe(650);
    expect(Goal.findOneAndUpdate).toHaveBeenCalledTimes(1);

    const [filter, update] = Goal.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: GOAL_ID, user: OWNER_ID, 'movements.requestId': { $ne: REQUEST_ID } });
    expect(update.$inc).toEqual({ currentAmount: 250 });
    expect(update.$push.movements.$each[0]).toMatchObject({ type: 'contribution', amount: 250, requestId: REQUEST_ID });
  });

  it('withdraws atomically only when the goal holds enough saved money', async () => {
    Goal.findOneAndUpdate.mockResolvedValue(goalDoc({ currentAmount: 300 }));

    const res = await post('withdrawals', { amount: 100, requestId: REQUEST_ID });

    expect(res.statusCode).toBe(200);
    const [filter, update] = Goal.findOneAndUpdate.mock.calls[0];
    expect(filter).toMatchObject({ _id: GOAL_ID, user: OWNER_ID, currentAmount: { $gte: 100 } });
    expect(update.$inc).toEqual({ currentAmount: -100 });
    expect(update.$push.movements.$each[0]).toMatchObject({ type: 'withdrawal', amount: 100 });
  });

  it('rejects a withdrawal larger than the saved balance without changing the goal', async () => {
    Goal.findOneAndUpdate.mockResolvedValue(null);
    Goal.findOne.mockReturnValue({ lean: () => Promise.resolve(goalDoc({ currentAmount: 40 })) });

    const res = await post('withdrawals', { amount: 100, requestId: REQUEST_ID });

    expect(res.statusCode).toBe(409);
    expect(Goal.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('treats a retried request as already applied instead of moving money twice', async () => {
    Goal.findOneAndUpdate.mockResolvedValue(null);
    Goal.findOne.mockReturnValue({
      lean: () =>
        Promise.resolve(
          goalDoc({ currentAmount: 650, movements: [{ type: 'contribution', amount: 250, requestId: REQUEST_ID }] })
        ),
    });

    const res = await post('contributions', { amount: 250, requestId: REQUEST_ID });

    expect(res.statusCode).toBe(200);
    expect(res.body.currentAmount).toBe(650);
    expect(Goal.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(Goal.findOneAndUpdate.mock.calls[0][0]['movements.requestId']).toEqual({ $ne: REQUEST_ID });
  });

  it('returns 404 and never modifies a goal owned by another user', async () => {
    Goal.findOneAndUpdate.mockResolvedValue(null);
    Goal.findOne.mockReturnValue({ lean: () => Promise.resolve(null) });
    useSessionUser(OTHER_USER_ID);

    const res = await post('withdrawals', { amount: 10, requestId: REQUEST_ID }, OTHER_USER_ID);

    expect(res.statusCode).toBe(404);
    expect(Goal.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ _id: GOAL_ID, user: OTHER_USER_ID });
    expect(Goal.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('rejects a PUT that sets a non-positive target amount', async () => {
    const res = await request(app)
      .put(`/api/goals/${GOAL_ID}`)
      .set('Authorization', authHeader(OWNER_ID))
      .send({ targetAmount: 0 });

    expect(res.statusCode).toBe(400);
    expect(Goal.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('budget validation and monthly budget', () => {
  const put = (path, body) =>
    request(app).put(`/api/budgets${path}`).set('Authorization', authHeader(OWNER_ID)).send(body);

  it.each([[{ category: 'FOOD', limit: 'abc' }], [{ category: 'FOOD', limit: -10 }], [{ category: 'FOOD', limit: 'Infinity' }]])(
    'rejects an invalid budget %p',
    async (body) => {
      const res = await request(app).post('/api/budgets').set('Authorization', authHeader(OWNER_ID)).send(body);

      expect(res.statusCode).toBe(400);
    }
  );

  it('rejects a monthly budget that is not a positive amount', async () => {
    const res = await put('/monthly', { limit: 0 });

    expect(res.statusCode).toBe(400);
    expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('sets the overall monthly budget on the requesting user only', async () => {
    User.findByIdAndUpdate.mockResolvedValue({ monthlyBudgetLimit: 5000 });

    const res = await put('/monthly', { limit: '5000' });

    expect(res.statusCode).toBe(200);
    expect(res.body.monthlyBudgetLimit).toBe(5000);
    expect(User.findByIdAndUpdate).toHaveBeenCalledWith(
      OWNER_ID,
      { $set: { monthlyBudgetLimit: 5000 } },
      { new: true, runValidators: true }
    );
  });

  it('removes the overall monthly budget for the requesting user', async () => {
    User.updateOne.mockResolvedValue({ modifiedCount: 1 });

    const res = await request(app).delete('/api/budgets/monthly').set('Authorization', authHeader(OWNER_ID));

    expect(res.statusCode).toBe(200);
    expect(User.updateOne).toHaveBeenCalledWith({ _id: OWNER_ID }, { $unset: { monthlyBudgetLimit: '' } });
  });

  it('upserts a category budget instead of duplicating it', async () => {
    const userDoc = makeUserDoc({ budgets: [{ category: 'FOOD_AND_DRINK', limit: 300 }] });
    useUser(userDoc);

    const res = await request(app)
      .post('/api/budgets')
      .set('Authorization', authHeader(OWNER_ID))
      .send({ category: 'food_and_drink', limit: '600' });

    expect(res.statusCode).toBe(200);
    expect(userDoc.budgets).toEqual([{ category: 'FOOD_AND_DRINK', limit: 600 }]);
  });
});
