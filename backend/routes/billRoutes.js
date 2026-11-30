// billRoute for js
const express = require('express');
const router = express.Router();
const {
  getBills,
  addBill,
  updateBill,
  deleteBill,
  setBillPaymentStatus,
} = require('../controllers/billController');
const { protect } = require('../middlewares/authMiddleware');

router.route('/').get(protect, getBills).post(protect, addBill);
router.route('/:id').put(protect, updateBill).delete(protect, deleteBill);
router.route('/:id/payment').put(protect, setBillPaymentStatus);

module.exports = router;
