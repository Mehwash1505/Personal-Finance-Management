// File: backend/models/Transaction.js
const mongoose = require('mongoose');

const transactionSchema = mongoose.Schema(
  {
    user: { 
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
    },
    name: { 
      type: String,
      required: [true, 'Please add a transaction name'],
    },
    amount: {
      type: Number,
      required: [true, 'Please add an amount'],
    },
    category: {
      type: String,
      required: [true, 'Please add a category'],
    },
    type: {
      type: String, // 'income' or 'expense'
      required: [true, 'Please specify the type'],
    },
    date: {
      type: Date,
      default: Date.now,
    },
    source: {
      type: String,
      enum: ['manual', 'statement', 'aa', 'plaid'],
      default: 'manual',
    },
    merchant: {
      type: String,
    },
    accountName: {
      type: String,
    },
    txnHash: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

transactionSchema.index({ user: 1, date: -1 });
transactionSchema.index({ user: 1, txnHash: 1 }, { sparse: true });

module.exports = mongoose.model('Transaction', transactionSchema);
