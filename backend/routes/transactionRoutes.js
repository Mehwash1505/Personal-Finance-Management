const express = require('express');
const router = express.Router();
const {
  getTransactions,
  addTransaction,
  updateTransaction,
  deleteTransaction,
  getLedger,
  exportTransactions,
  exportTransactionsPdf,
  importStatement,
} = require('../controllers/transactionController');
const { protect } = require('../middlewares/authMiddleware');

router.route('/').get(protect, getTransactions).post(protect, addTransaction);
router.route('/ledger').get(protect, getLedger);
router.route('/export').get(protect, exportTransactions);
router.route('/export-pdf').get(protect, exportTransactionsPdf);
router.post('/import-statement', protect, importStatement);
router.route('/:id').put(protect, updateTransaction).delete(protect, deleteTransaction);

module.exports = router;
