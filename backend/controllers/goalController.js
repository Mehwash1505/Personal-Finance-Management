const Goal = require('../models/Goal.js');
const { buildGoalProgress, toIstDateKey } = require('../services/financialCalculations.js');

const MAX_AMOUNT = 1e12;
const MAX_NAME_LENGTH = 100;
const RECENT_MOVEMENTS = 10;
const MOVEMENT_HISTORY_LIMIT = 50;
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const REQUEST_ID_PATTERN = /^[\w-]{8,100}$/;

const isValidGoalId = (id) => OBJECT_ID_PATTERN.test(String(id));

const parseAmount = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (Math.round(value * 100) / 100 !== value) return null;

  return value > 0 && value <= MAX_AMOUNT ? value : null;
};

const parseName = (value) => {
  const name = typeof value === 'string' ? value.trim() : '';

  return name && name.length <= MAX_NAME_LENGTH ? name : null;
};

// Empty input clears the deadline; anything else must be a real date.
const parseDeadline = (value) => {
  if (value === undefined) return { valid: true, value: undefined };
  if (value === null || value === '') return { valid: true, value: null };

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? { valid: false } : { valid: true, value: date };
};

const toGoalView = (goal, now = new Date()) => {
  const plain = typeof goal.toObject === 'function' ? goal.toObject() : goal;
  const { movements = [], ...rest } = plain;

  return {
    ...rest,
    progress: buildGoalProgress(plain, now),
    recentMovements: movements.slice(-RECENT_MOVEMENTS).reverse(),
  };
};

// @desc    Get all goals for a user
// @route   GET /api/goals
// @access  Private
const getGoals = async (req, res) => {
  try {
    const goals = await Goal.find({ user: req.user.id }).lean();
    const now = new Date();

    res.status(200).json(goals.map((goal) => toGoalView(goal, now)));
  } catch (error) {
    res.status(500).json({ message: 'Failed to load goals' });
  }
};

// @desc    Create a new goal
// @route   POST /api/goals
// @access  Private
const createGoal = async (req, res) => {
  const name = parseName(req.body.name);
  const targetAmount = parseAmount(req.body.targetAmount);
  const deadline = parseDeadline(req.body.deadline);

  if (!name) {
    return res.status(400).json({ message: 'Please provide a goal name up to 100 characters' });
  }

  if (targetAmount === null) {
    return res.status(400).json({ message: 'Target amount must be a positive number' });
  }

  if (!deadline.valid) {
    return res.status(400).json({ message: 'Deadline must be a valid date' });
  }

  const now = new Date();

  if (deadline.value && toIstDateKey(deadline.value) < toIstDateKey(now)) {
    return res.status(400).json({ message: 'Deadline cannot be in the past' });
  }

  try {
    const goal = await Goal.create({
      user: req.user.id,
      name,
      targetAmount,
      deadline: deadline.value ?? undefined,
    });

    res.status(201).json(toGoalView(goal, now));
  } catch (error) {
    res.status(500).json({ message: 'Failed to create goal' });
  }
};

const EDITABLE_GOAL_FIELDS = ['name', 'targetAmount', 'deadline'];

// @desc    Update a goal's details or add a contribution
// @route   PUT /api/goals/:id
// @access  Private
const updateGoal = async (req, res) => {
  if (!isValidGoalId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid goal id' });
  }

  const set = {};

  if (req.body.name !== undefined) {
    const name = parseName(req.body.name);
    if (!name) {
      return res.status(400).json({ message: 'Please provide a goal name up to 100 characters' });
    }
    set.name = name;
  }

  if (req.body.targetAmount !== undefined) {
    const targetAmount = parseAmount(req.body.targetAmount);
    if (targetAmount === null) {
      return res.status(400).json({ message: 'Target amount must be a positive number' });
    }
    set.targetAmount = targetAmount;
  }

  if (req.body.deadline !== undefined) {
    const deadline = parseDeadline(req.body.deadline);
    if (!deadline.valid) {
      return res.status(400).json({ message: 'Deadline must be a valid date' });
    }
    set.deadline = deadline.value;
  }

  const update = {};

  if (req.body.contribution !== undefined) {
    const { contribution } = req.body;

    if (typeof contribution !== 'number' || !Number.isFinite(contribution) || contribution <= 0) {
      return res.status(400).json({ message: 'Contribution must be a positive number' });
    }

    update.$inc = { currentAmount: contribution };
  }

  if (Object.keys(set).length > 0) update.$set = set;

  if (Object.keys(update).length === 0) {
    return res.status(400).json({ message: 'No valid goal fields to update' });
  }

  try {
    const goal = await Goal.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      update,
      { new: true, runValidators: true }
    );

    if (!goal) {
      return res.status(404).json({ message: 'Goal not found' });
    }

    res.status(200).json(toGoalView(goal));
  } catch (error) {
    res.status(500).json({ message: 'Failed to update goal' });
  }
};

// @desc    Delete a goal
// @route   DELETE /api/goals/:id
// @access  Private
const deleteGoal = async (req, res) => {
  if (!isValidGoalId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid goal id' });
  }

  try {
    const goal = await Goal.findOneAndDelete({ _id: req.params.id, user: req.user.id });

    if (!goal) {
      return res.status(404).json({ message: 'Goal not found' });
    }

    res.status(200).json({ message: 'Goal deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete goal' });
  }
};

// A requestId makes retries safe: a movement already recorded under that id is never applied twice.
// The conditional update is a single atomic write, so concurrent withdrawals cannot overdraw a goal.
const recordMovement = (type) => async (req, res) => {
  if (!isValidGoalId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid goal id' });
  }

  const amount = parseAmount(req.body.amount);
  if (amount === null) {
    return res.status(400).json({ message: 'Amount must be a positive number' });
  }

  const { requestId } = req.body;
  if (typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) {
    return res.status(400).json({ message: 'A valid requestId is required' });
  }

  const isWithdrawal = type === 'withdrawal';
  const filter = {
    _id: req.params.id,
    user: req.user.id,
    'movements.requestId': { $ne: requestId },
  };

  if (isWithdrawal) {
    filter.currentAmount = { $gte: amount };
  }

  try {
    const goal = await Goal.findOneAndUpdate(
      filter,
      {
        $inc: { currentAmount: isWithdrawal ? -amount : amount },
        $push: {
          movements: {
            $each: [{ type, amount, requestId, createdAt: new Date() }],
            $slice: -MOVEMENT_HISTORY_LIMIT,
          },
        },
      },
      { new: true }
    );

    if (goal) {
      return res.status(200).json(toGoalView(goal));
    }

    const existing = await Goal.findOne({ _id: req.params.id, user: req.user.id }).lean();

    if (!existing) {
      return res.status(404).json({ message: 'Goal not found' });
    }

    if ((existing.movements || []).some((movement) => movement.requestId === requestId)) {
      return res.status(200).json(toGoalView(existing));
    }

    return res.status(409).json({ message: 'Withdrawal exceeds the amount saved in this goal' });
  } catch (error) {
    res.status(500).json({ message: 'Failed to record goal movement' });
  }
};

module.exports = {
  getGoals,
  createGoal,
  updateGoal,
  deleteGoal,
  addContribution: recordMovement('contribution'),
  withdrawFromGoal: recordMovement('withdrawal'),
};
