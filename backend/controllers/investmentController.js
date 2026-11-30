// File: backend/controllers/investmentController.js
const Investment = require('../models/Investment.js');
const { ASSET_TYPES, toHoldingView, summarizePortfolio } = require('../services/investmentService.js');
const {
  isValidObjectId,
  parsePositiveNumber,
  parseText,
  readFields,
} = require('../utils/validation.js');

const MAX_NAME_LENGTH = 100;
const MAX_SYMBOL_LENGTH = 20;
const SYMBOL_PATTERN = /^[A-Za-z0-9.&-]{1,20}$/;
const MAX_UNITS = 1e9;
const MAX_UNIT_PRICE = 1e9;
const MAX_INVESTED_AMOUNT = 1e12;

const parseUnitPrice = (value) => parsePositiveNumber(value, { maxDecimals: 4, max: MAX_UNIT_PRICE });

const parseSymbol = (value) => {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !SYMBOL_PATTERN.test(value.trim())) return undefined;

  return value.trim().toUpperCase();
};

const HOLDING_RULES = {
  name: {
    parse: (value) => parseText(value, MAX_NAME_LENGTH),
    message: `Please provide a holding name up to ${MAX_NAME_LENGTH} characters`,
  },
  symbol: {
    parse: parseSymbol,
    message: `Symbol must be up to ${MAX_SYMBOL_LENGTH} letters, digits, dots, ampersands or hyphens`,
  },
  assetType: {
    parse: (value) => (ASSET_TYPES.includes(value) ? value : undefined),
    message: 'Please choose a valid asset type',
  },
  quantity: {
    parse: (value) => parsePositiveNumber(value, { maxDecimals: 4, max: MAX_UNITS }),
    message: 'Quantity must be a positive number with at most four decimals',
  },
  purchasePrice: {
    parse: parseUnitPrice,
    message: 'Purchase price must be a positive number with at most four decimals',
  },
  currentPrice: {
    parse: (value) => (value === null || value === '' ? null : parseUnitPrice(value)),
    message: 'Current price must be a positive number with at most four decimals, or empty',
  },
};

const withinInvestedLimit = (quantity, purchasePrice) =>
  quantity * purchasePrice <= MAX_INVESTED_AMOUNT;

const priceFields = (fields, now) =>
  'currentPrice' in fields
    ? { ...fields, priceUpdatedAt: fields.currentPrice === null ? null : now }
    : fields;

// @desc    Get the user's manual holdings with valuation and portfolio summary
// @route   GET /api/investments
// @access  Private
const getInvestments = async (req, res) => {
  try {
    const holdings = await Investment.find({ user: req.user.id }).sort({ createdAt: 1 }).lean();
    const views = holdings.map(toHoldingView);

    res.status(200).json({ holdings: views, summary: summarizePortfolio(views) });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load investments' });
  }
};

// @desc    Add a holding
// @route   POST /api/investments
// @access  Private
const createInvestment = async (req, res) => {
  const body = req.body ?? {};
  const { fields, error } = readFields(
    { ...body, symbol: body.symbol ?? null, currentPrice: body.currentPrice ?? null },
    HOLDING_RULES,
    { requireAll: true }
  );

  if (error) {
    return res.status(400).json({ message: error });
  }

  if (!withinInvestedLimit(fields.quantity, fields.purchasePrice)) {
    return res.status(400).json({ message: 'Invested amount is too large' });
  }

  try {
    const now = new Date();
    const holding = await Investment.create({
      user: req.user.id,
      ...priceFields(fields, now),
    });

    res.status(201).json(toHoldingView(holding));
  } catch (error) {
    res.status(500).json({ message: 'Failed to create investment' });
  }
};

// @desc    Update a holding's details or price
// @route   PUT /api/investments/:id
// @access  Private
const updateInvestment = async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid investment id' });
  }

  const { fields, error } = readFields(req.body ?? {}, HOLDING_RULES);

  if (error) {
    return res.status(400).json({ message: error });
  }

  if (Object.keys(fields).length === 0) {
    return res.status(400).json({ message: 'No valid investment fields to update' });
  }

  try {
    const existing = await Investment.findOne({ _id: req.params.id, user: req.user.id }).lean();

    if (!existing) {
      return res.status(404).json({ message: 'Investment not found' });
    }

    const quantity = fields.quantity ?? existing.quantity;
    const purchasePrice = fields.purchasePrice ?? existing.purchasePrice;

    if (!withinInvestedLimit(quantity, purchasePrice)) {
      return res.status(400).json({ message: 'Invested amount is too large' });
    }

    const holding = await Investment.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      { $set: priceFields(fields, new Date()) },
      { new: true, runValidators: true }
    );

    if (!holding) {
      return res.status(404).json({ message: 'Investment not found' });
    }

    res.status(200).json(toHoldingView(holding));
  } catch (error) {
    res.status(500).json({ message: 'Failed to update investment' });
  }
};

// @desc    Delete a holding
// @route   DELETE /api/investments/:id
// @access  Private
const deleteInvestment = async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid investment id' });
  }

  try {
    const holding = await Investment.findOneAndDelete({ _id: req.params.id, user: req.user.id });

    if (!holding) {
      return res.status(404).json({ message: 'Investment not found' });
    }

    res.status(200).json({ message: 'Investment deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete investment' });
  }
};

module.exports = {
  getInvestments,
  createInvestment,
  updateInvestment,
  deleteInvestment,
};
