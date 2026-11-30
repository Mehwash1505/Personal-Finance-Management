// File: backend/controllers/billController.js
const Bill = require('../models/Bill.js');
const { BILL_CATEGORIES, toBillView, summarizeBills } = require('../services/billService.js');
const {
  isValidObjectId,
  parsePositiveNumber,
  parseText,
  parseDateKey,
  readFields,
} = require('../utils/validation.js');

const MAX_NAME_LENGTH = 100;
const DEFAULT_CATEGORY = 'Utilities';

const BILL_RULES = {
  name: {
    parse: (value) => parseText(value, MAX_NAME_LENGTH),
    message: `Please provide a bill name up to ${MAX_NAME_LENGTH} characters`,
  },
  amount: {
    parse: (value) => parsePositiveNumber(value),
    message: 'Amount must be a positive number with at most two decimals',
  },
  dueDate: {
    parse: parseDateKey,
    message: 'Due date must be a valid date',
  },
  category: {
    parse: (value) => (BILL_CATEGORIES.includes(value) ? value : undefined),
    message: 'Please choose a valid category',
  },
  isRecurring: {
    parse: (value) => (typeof value === 'boolean' ? value : undefined),
    message: 'Recurring must be true or false',
  },
};

// @desc    Get all bills for a user with status and totals
// @route   GET /api/bills
// @access  Private
const getBills = async (req, res) => {
  try {
    const now = new Date();
    const bills = await Bill.find({ user: req.user.id }).sort({ dueDate: 1 }).lean();
    const views = bills.map((bill) => toBillView(bill, now));

    res.status(200).json({ bills: views, summary: summarizeBills(views) });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load bills' });
  }
};

// @desc    Add a new bill
// @route   POST /api/bills
// @access  Private
const addBill = async (req, res) => {
  const body = req.body ?? {};
  const { fields, error } = readFields(
    { ...body, category: body.category ?? DEFAULT_CATEGORY, isRecurring: body.isRecurring ?? false },
    BILL_RULES,
    { requireAll: true }
  );

  if (error) {
    return res.status(400).json({ message: error });
  }

  try {
    const now = new Date();
    const bill = await Bill.create({ user: req.user.id, ...fields });

    res.status(201).json(toBillView(bill, now));
  } catch (error) {
    res.status(500).json({ message: 'Failed to create bill' });
  }
};

// @desc    Update a bill's details (payment status is changed separately)
// @route   PUT /api/bills/:id
// @access  Private
const updateBill = async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid bill id' });
  }

  const { fields, error } = readFields(req.body ?? {}, BILL_RULES);

  if (error) {
    return res.status(400).json({ message: error });
  }

  if (Object.keys(fields).length === 0) {
    return res.status(400).json({ message: 'No valid bill fields to update' });
  }

  try {
    const now = new Date();
    const bill = await Bill.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      { $set: fields },
      { new: true, runValidators: true }
    );

    if (!bill) {
      return res.status(404).json({ message: 'Bill not found' });
    }

    res.status(200).json(toBillView(bill, now));
  } catch (error) {
    res.status(500).json({ message: 'Failed to update bill' });
  }
};

// @desc    Delete a bill
// @route   DELETE /api/bills/:id
// @access  Private
const deleteBill = async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid bill id' });
  }

  try {
    const bill = await Bill.findOneAndDelete({ _id: req.params.id, user: req.user.id });

    if (!bill) {
      return res.status(404).json({ message: 'Bill not found' });
    }

    res.status(200).json({ message: 'Bill deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete bill' });
  }
};

// The conditional filter makes the transition atomic: a repeated or concurrent
// request that finds the bill already in the target state gets a 409 instead of re-applying it.
// @desc    Mark a bill as paid or unpaid
// @route   PUT /api/bills/:id/payment
// @access  Private
const setBillPaymentStatus = async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid bill id' });
  }

  const { isPaid } = req.body ?? {};

  if (typeof isPaid !== 'boolean') {
    return res.status(400).json({ message: 'isPaid must be true or false' });
  }

  const now = new Date();
  const filter = {
    _id: req.params.id,
    user: req.user.id,
    isPaid: isPaid ? { $ne: true } : true,
  };

  try {
    const bill = await Bill.findOneAndUpdate(
      filter,
      { $set: { isPaid, paidAt: isPaid ? now : null } },
      { new: true }
    );

    if (bill) {
      return res.status(200).json(toBillView(bill, now));
    }

    const existing = await Bill.findOne({ _id: req.params.id, user: req.user.id }).lean();

    if (!existing) {
      return res.status(404).json({ message: 'Bill not found' });
    }

    return res.status(409).json({
      message: isPaid ? 'This bill is already marked as paid' : 'This bill is already unpaid',
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update payment status' });
  }
};

module.exports = {
  getBills,
  addBill,
  updateBill,
  deleteBill,
  setBillPaymentStatus,
};
