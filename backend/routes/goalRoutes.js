// File: backend/routes/goalRoutes.js
const express = require('express');
const router = express.Router();
const {
  getGoals,
  createGoal,
  updateGoal,
  deleteGoal,
  addContribution,
  withdrawFromGoal,
} = require('../controllers/goalController');
const { protect } = require('../middlewares/authMiddleware');

router.route('/').get(protect, getGoals).post(protect, createGoal);
router.route('/:id').put(protect, updateGoal).delete(protect, deleteGoal);
router.route('/:id/contributions').post(protect, addContribution);
router.route('/:id/withdrawals').post(protect, withdrawFromGoal);

module.exports = router;
