const mongoose = require('mongoose');

const movementSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['contribution', 'withdrawal'], required: true },
    amount: { type: Number, required: true },
    requestId: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const goalSchema = mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
    },
    name: {
      type: String,
      required: [true, 'Please add a goal name'],
    },
    targetAmount: {
      type: Number,
      required: [true, 'Please add a target amount'],
    },
    currentAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    deadline: {
      type: Date,
      required: false,
    },
    movements: [movementSchema],
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('Goal', goalSchema);
