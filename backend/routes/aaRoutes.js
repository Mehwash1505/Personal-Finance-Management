const express = require('express');
const router = express.Router();
const {
  initiateConsent,
  verifyConsent,
  syncConsent,
  revokeConsent,
  getAccounts,
  isAaSimulationEnabled,
} = require('../controllers/aaController');
const { protect } = require('../middlewares/authMiddleware');

const requireAaSimulation = (req, res, next) => {
  if (!isAaSimulationEnabled()) {
    return res.status(503).json({
      message: 'Bank linking is unavailable. Live Account Aggregator data is not connected yet.',
    });
  }

  next();
};

router.get('/accounts', protect, getAccounts);
router.post('/initiate-consent', protect, requireAaSimulation, initiateConsent);
router.post('/verify-consent', protect, requireAaSimulation, verifyConsent);
router.post('/sync/:consentId', protect, requireAaSimulation, syncConsent);
router.delete('/:consentId', protect, revokeConsent);

module.exports = router;
