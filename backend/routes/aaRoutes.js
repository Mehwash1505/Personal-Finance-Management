const express = require('express');
const router = express.Router();
const {
  initiateConsent,
  verifyConsent,
  syncConsent,
  revokeConsent,
  getAccounts,
} = require('../controllers/aaController');
const { protect } = require('../middlewares/authMiddleware');

router.get('/accounts', protect, getAccounts);
router.post('/initiate-consent', protect, initiateConsent);
router.post('/verify-consent', protect, verifyConsent);
router.post('/sync/:consentId', protect, syncConsent);
router.delete('/:consentId', protect, revokeConsent);

module.exports = router;
