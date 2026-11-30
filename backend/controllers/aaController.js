// controllers/aaController.js
const crypto = require('crypto');
const User = require('../models/User.js');
const { toTransactionRow } = require('../utils/statementParser.js');
const { insertUniqueTransactions } = require('../services/transactionImportService.js');

const DEMO_OTP = '123456';
const MOBILE_PATTERN = /^[6-9]\d{9}$/;
const AA_HANDLE_PATTERN = /^[\w.-]+@[\w.-]+$/;
const SETU_BASE_URL = process.env.SETU_AA_BASE_URL || 'https://fiu-sandbox.setu.co';

const SUPPORTED_BANKS = {
  'Canara Bank': { tail: '4821', openingBalance: 84315.4 },
  SBI: { tail: '3190', openingBalance: 52760.25 },
  HDFC: { tail: '7712', openingBalance: 129480.9 },
  ICICI: { tail: '9034', openingBalance: 61205.7 },
  Axis: { tail: '6248', openingBalance: 73890.15 },
};

// Recurring-style narrations for the simulated FIP feed. Day-of-month is fixed so
// repeated syncs regenerate identical rows, which the txnHash dedupe then skips.
const SANDBOX_FEED = [
  { day: 1, narration: 'NEFT CR-CNRB0001042-ACME TECHNOLOGIES SALARY', type: 'income', amount: 95000 },
  { day: 2, narration: 'UPI/DR/{ref}/SWIGGY/swiggy@icici/ICIC', type: 'expense', amount: 486 },
  { day: 4, narration: 'UPI/DR/{ref}/ZOMATO/zomato@hdfcbank/HDFC', type: 'expense', amount: 312.5 },
  { day: 5, narration: 'UPI/DR/{ref}/IRCTC/irctc@sbi/SBIN', type: 'expense', amount: 1140 },
  { day: 6, narration: 'UPI/DR/{ref}/AIRTEL/airtel@axl/AXIS', type: 'expense', amount: 599 },
  { day: 7, narration: 'UPI/DR/{ref}/AMAZON/amazon@apl/YESB', type: 'expense', amount: 2199 },
  { day: 9, narration: 'UPI/DR/{ref}/ZERODHA BROKING/zerodha@icici/ICIC', type: 'expense', amount: 2000 },
  { day: 10, narration: 'UPI/DR/{ref}/JIO/paytm@ptsbi/PYTM', type: 'expense', amount: 239 },
  { day: 12, narration: 'UPI/DR/{ref}/APOLLO PHARMACY/apollo@ybl/YESB', type: 'expense', amount: 780 },
  { day: 15, narration: 'NEFT DR-HOUSE RENT-SURESH KUMAR', type: 'expense', amount: 18000 },
  { day: 18, narration: 'UPI/DR/{ref}/BESCOM/bescom@ybl/YESB', type: 'expense', amount: 1260 },
  { day: 22, narration: 'UPI/DR/{ref}/NETFLIX/netflix@axl/UTIB', type: 'expense', amount: 649 },
];

const isSetuConfigured = () => Boolean(process.env.SETU_CLIENT_ID && process.env.SETU_CLIENT_SECRET);

// Setu creates a real consent, but the balance and transactions are still generated locally,
// so the simulation must stay off whenever Setu is configured.
const isAaSimulationEnabled = () =>
  process.env.AA_SIMULATION_ENABLED === 'true' &&
  process.env.NODE_ENV !== 'production' &&
  !isSetuConfigured();

const createSetuConsent = async ({ mobile, aaHandle }) => {
  const response = await fetch(`${SETU_BASE_URL}/v2/consents`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': process.env.SETU_CLIENT_ID,
      'x-client-secret': process.env.SETU_CLIENT_SECRET,
    },
    body: JSON.stringify({ mobileNumber: mobile, aaHandle }),
  });

  if (!response.ok) {
    throw new Error(`Setu consent request failed with status ${response.status}`);
  }

  const data = await response.json();
  return data.consentId || data.id;
};

const createConsent = async ({ mobile, aaHandle }) => {
  if (isSetuConfigured()) {
    return { consentId: await createSetuConsent({ mobile, aaHandle }), provider: 'setu' };
  }

  return { consentId: `SBX-${crypto.randomUUID()}`, provider: 'sandbox' };
};

const maskAccount = (tail) => `XXXXXX${tail}`;
const maskMobile = (mobile) => `XXXXXX${String(mobile).slice(-4)}`;

const buildFeedRows = (userId, bankName, now = new Date()) => {
  const bank = SUPPORTED_BANKS[bankName];
  const accountName = `${bankName} ${maskAccount(bank.tail)}`;
  const rows = [];

  [-1, 0].forEach((monthOffset) => {
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, 1));
    const year = monthStart.getUTCFullYear();
    const month = monthStart.getUTCMonth();
    const monthKey = `${year}${String(month + 1).padStart(2, '0')}`;

    SANDBOX_FEED.forEach((item, index) => {
      const date = new Date(Date.UTC(year, month, item.day, 12));
      if (date > now) return;

      const ref = `${bank.tail}${monthKey}${String(index + 1).padStart(3, '0')}`;

      rows.push(
        toTransactionRow({
          userId,
          date,
          description: item.narration.replace('{ref}', ref),
          amount: item.amount,
          type: item.type,
          source: 'aa',
          accountName,
        })
      );
    });
  });

  return rows;
};

const computeBalance = (bankName, rows) => {
  const net = rows.reduce(
    (total, row) => total + (row.type === 'income' ? row.amount : -row.amount),
    0
  );

  return Number((SUPPORTED_BANKS[bankName].openingBalance + net).toFixed(2));
};

const serializeAccount = (account) => ({
  bankName: account.bankName,
  accountMasked: account.accountMasked,
  accountType: account.accountType,
  balance: account.balance,
  mobileMasked: account.mobileMasked,
  aaHandle: account.aaHandle,
  consentId: account.consentId,
  consentStatus: account.consentStatus,
  lastSynced: account.lastSynced,
  isSimulated: true,
});

const findAccount = (user, consentId, statuses) =>
  user.linkedIndianAccounts.find(
    (account) => account.consentId === consentId && statuses.includes(account.consentStatus)
  );

const syncAccount = async (user, account, userId) => {
  const now = new Date();
  const rows = buildFeedRows(userId, account.bankName, now);
  const { importedCount, skippedDuplicates } = await insertUniqueTransactions(userId, rows);

  account.balance = computeBalance(account.bankName, rows);
  account.lastSynced = now;
  await user.save();

  return { balance: account.balance, lastSynced: now, importedCount, skippedDuplicates };
};

// @desc    Start an Account Aggregator consent request for a bank
// @route   POST /api/aa/initiate-consent
// @access  Private
const initiateConsent = async (req, res) => {
  try {
    const { bankName, mobile, aaHandle } = req.body;

    if (!Object.hasOwn(SUPPORTED_BANKS, bankName)) {
      return res.status(400).json({ message: 'Unsupported bank. Choose Canara Bank, SBI, HDFC, ICICI or Axis.' });
    }

    if (!MOBILE_PATTERN.test(String(mobile || ''))) {
      return res.status(400).json({ message: 'Enter a valid 10-digit mobile number.' });
    }

    const handle = String(aaHandle || '').trim() || `${mobile}@sandbox-aa`;

    if (!AA_HANDLE_PATTERN.test(handle)) {
      return res.status(400).json({ message: 'Enter a valid AA handle, for example name@aa-handle.' });
    }

    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    if (user.linkedIndianAccounts.some((a) => a.bankName === bankName && a.consentStatus === 'ACTIVE')) {
      return res.status(409).json({ message: `${bankName} is already linked to your account.` });
    }

    let consent;

    try {
      consent = await createConsent({ mobile, aaHandle: handle });
    } catch (error) {
      console.error('Setu consent request failed:', error.message);
      return res.status(502).json({ message: 'Could not reach the Account Aggregator. Please try again.' });
    }

    user.linkedIndianAccounts = user.linkedIndianAccounts.filter(
      (a) => !(a.bankName === bankName && a.consentStatus === 'PENDING')
    );
    user.linkedIndianAccounts.push({
      bankName,
      accountMasked: maskAccount(SUPPORTED_BANKS[bankName].tail),
      accountType: 'SAVINGS',
      balance: 0,
      mobileMasked: maskMobile(mobile),
      aaHandle: handle.replace(String(mobile), maskMobile(mobile)),
      consentId: consent.consentId,
      consentStatus: 'PENDING',
    });
    await user.save();

    res.status(200).json({
      consentId: consent.consentId,
      bankName,
      otpSent: true,
      provider: consent.provider,
    });
  } catch (error) {
    console.error('Error initiating AA consent:', error);
    res.status(500).json({ message: 'Failed to start consent request.' });
  }
};

// @desc    Verify the consent OTP and link the account with its initial transactions
// @route   POST /api/aa/verify-consent
// @access  Private
const verifyConsent = async (req, res) => {
  try {
    const { consentId, otp } = req.body;
    const user = await User.findById(req.user.id);
    const pending = user && findAccount(user, consentId, ['PENDING']);

    if (!pending) {
      return res.status(404).json({ message: 'Consent request not found.' });
    }

    if (String(otp || '') !== DEMO_OTP) {
      return res.status(400).json({ message: 'Invalid OTP. Please try again.' });
    }

    const now = new Date();
    const rows = buildFeedRows(req.user.id, pending.bankName, now);
    const { importedCount, skippedDuplicates } = await insertUniqueTransactions(req.user.id, rows);

    pending.consentStatus = 'ACTIVE';
    pending.balance = computeBalance(pending.bankName, rows);
    pending.lastSynced = now;
    await user.save();

    res.status(200).json({
      account: serializeAccount(pending),
      importedCount,
      skippedDuplicates,
    });
  } catch (error) {
    console.error('Error verifying AA consent:', error);
    res.status(500).json({ message: 'Failed to verify consent.' });
  }
};

// @desc    Re-sync balance and transactions for a linked account
// @route   POST /api/aa/sync/:consentId
// @access  Private
const syncConsent = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    const account = user && findAccount(user, req.params.consentId, ['ACTIVE']);

    if (!account) {
      return res.status(404).json({ message: 'Active account not found.' });
    }

    res.status(200).json(await syncAccount(user, account, req.user.id));
  } catch (error) {
    console.error('Error syncing AA account:', error);
    res.status(500).json({ message: 'Failed to sync account.' });
  }
};

// @desc    Revoke an AA consent; previously imported transactions are kept
// @route   DELETE /api/aa/:consentId
// @access  Private
const revokeConsent = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    const account = user && findAccount(user, req.params.consentId, ['PENDING', 'ACTIVE']);

    if (!account) {
      return res.status(404).json({ message: 'Account not found.' });
    }

    account.consentStatus = 'REVOKED';
    await user.save();

    res.status(200).json({ message: 'Consent revoked. Previously imported transactions are kept.' });
  } catch (error) {
    console.error('Error revoking AA consent:', error);
    res.status(500).json({ message: 'Failed to revoke consent.' });
  }
};

// @desc    List linked Indian bank accounts
// @route   GET /api/aa/accounts
// @access  Private
const getAccounts = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    res.status(200).json(
      user.linkedIndianAccounts
        .filter((account) => account.consentStatus === 'ACTIVE')
        .map(serializeAccount)
    );
  } catch (error) {
    console.error('Error fetching AA accounts:', error);
    res.status(500).json({ message: 'Failed to fetch linked accounts.' });
  }
};

module.exports = {
  initiateConsent,
  verifyConsent,
  syncConsent,
  revokeConsent,
  getAccounts,
  isAaSimulationEnabled,
};
