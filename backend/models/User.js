const mongoose = require('mongoose');

const userSchema = mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please add a name'],
    }, 
    email: {
      type: String,
      required: [true, 'Please add an email'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, 'Please add a password'],
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    plaidAccessToken: {
      type: String,
      required: false, // Not required at registration
    },
    plaidItemId: {
      type: String,
      required: false,
    },
    // --- ADD THIS NEW FIELD FOR BUDGETS ---
    budgets: [
      {
        category: { type: String, required: true },
        limit: { type: Number, required: true },
      },
    ],

    monthlyBudgetLimit: {
      type: Number,
      min: 0,
    },

    notificationPreferences: {
      sendBillAlerts: { type: Boolean, default: true },
      sendBudgetAlerts: { type: Boolean, default: true },
    },

    budgetAlertLog: [
      {
        _id: false,
        period: { type: String, required: true },
        category: { type: String, required: true },
        threshold: { type: Number, required: true },
        sentAt: { type: Date, default: Date.now },
      },
    ],

    twoFactorSecret: {
      base32: { type: String },
      otpauth_url: { type: String },
    },
    twoFactorLastCounter: {
      type: Number,
    },
    isTwoFactorEnabled: {
      type: Boolean,
      default: false,
    },

    linkedIndianAccounts: [
      {
        bankName: { type: String, required: true },
        accountMasked: { type: String },
        accountType: { type: String },
        balance: { type: Number, default: 0 },
        mobileMasked: { type: String },
        aaHandle: { type: String },
        consentId: { type: String, required: true },
        consentStatus: {
          type: String,
          enum: ['PENDING', 'ACTIVE', 'REVOKED'],
          default: 'PENDING',
        },
        lastSynced: { type: Date },
      },
    ],

    currency: {
      type: String,
      default: 'INR',
    },
  },
  {
    timestamps: true, // Automatically creates createdAt and updatedAt fields
  }
);

module.exports = mongoose.model('User', userSchema);
