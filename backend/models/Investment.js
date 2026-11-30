// File: backend/models/Investment.js
const mongoose = require('mongoose');

const investmentSchema = mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
    },
    name: {
      type: String,
      required: [true, 'Please add a holding name'],
      trim: true,
    },
    symbol: {
      type: String,
      trim: true,
      uppercase: true,
      default: null,
    },
    assetType: {
      type: String,
      required: [true, 'Please choose an asset type'],
    },
    quantity: {
      type: Number,
      required: [true, 'Please add a quantity'],
      min: 0,
    },
    purchasePrice: {
      type: Number,
      required: [true, 'Please add a purchase price'],
      min: 0,
    },
    currentPrice: {
      type: Number,
      default: null,
      min: 0,
    },
    priceUpdatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('Investment', investmentSchema);
