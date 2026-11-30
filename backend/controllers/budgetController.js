// File: backend/controllers/budgetController.js
const User = require('../models/User.js');
const { normalizeCategory } = require('../utils/categories.js');

const MAX_CATEGORY_LENGTH = 64;
const MAX_LIMIT = 1e12;

const parseLimit = (value) => {
  const limit = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

  if (typeof limit !== 'number' || !Number.isFinite(limit)) return null;
  if (Math.round(limit * 100) / 100 !== limit) return null;

  return limit > 0 && limit <= MAX_LIMIT ? limit : null;
};

// @desc    Get user's budgets
// @route   GET /api/budgets
// @access  Private
const getBudgets = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    res.status(200).json(user.budgets);
  } catch (error) {
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Set or update a budget for a category
// @route   POST /api/budgets
// @access  Private
const setBudget = async (req, res) => {
  const { category, limit } = req.body;
  if (!category || !limit) {
    return res.status(400).json({ message: 'Please provide category and limit' });
  }

  const normalized = normalizeCategory(category);
  const parsedLimit = parseLimit(limit);

  if (normalized.length > MAX_CATEGORY_LENGTH) {
    return res.status(400).json({ message: 'Category name is too long' });
  }

  if (parsedLimit === null) {
    return res.status(400).json({ message: 'Limit must be a positive amount' });
  }

  try {
    const user = await User.findById(req.user.id);
    const budgetIndex = user.budgets.findIndex((b) => normalizeCategory(b.category) === normalized);

    if (budgetIndex > -1) {
      user.budgets[budgetIndex].category = normalized;
      user.budgets[budgetIndex].limit = parsedLimit;
    } else {
      user.budgets.push({ category: normalized, limit: parsedLimit });
    }

    await user.save();
    res.status(200).json(user.budgets);
  } catch (error) {
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Delete a budget for a category
// @route   DELETE /api/budgets/:category
// @access  Private
const deleteBudget = async (req, res) => {
  try {
    const normalized = normalizeCategory(req.params.category);
    const user = await User.findById(req.user.id);

    const budgetIndex = user.budgets.findIndex((b) => normalizeCategory(b.category) === normalized);

    if (budgetIndex === -1) {
      return res.status(404).json({ message: 'Budget not found' });
    }

    user.budgets.splice(budgetIndex, 1);
    await user.save();

    res.status(200).json(user.budgets);
  } catch (error) {
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Set the overall monthly budget
// @route   PUT /api/budgets/monthly
// @access  Private
const setMonthlyBudget = async (req, res) => {
  const limit = parseLimit(req.body.limit);

  if (limit === null) {
    return res.status(400).json({ message: 'Monthly budget must be a positive amount' });
  }

  try {
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $set: { monthlyBudgetLimit: limit } },
      { new: true, runValidators: true }
    );

    res.status(200).json({ monthlyBudgetLimit: user.monthlyBudgetLimit });
  } catch (error) {
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Remove the overall monthly budget
// @route   DELETE /api/budgets/monthly
// @access  Private
const deleteMonthlyBudget = async (req, res) => {
  try {
    await User.updateOne({ _id: req.user.id }, { $unset: { monthlyBudgetLimit: '' } });

    res.status(200).json({ monthlyBudgetLimit: null });
  } catch (error) {
    res.status(500).json({ message: 'Server Error' });
  }
};

module.exports = {
  getBudgets,
  setBudget,
  deleteBudget,
  setMonthlyBudget,
  deleteMonthlyBudget,
};
