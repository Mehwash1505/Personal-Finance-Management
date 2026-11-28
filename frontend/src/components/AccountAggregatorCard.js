import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';

import { api } from '../config/api';
import { formatCurrency } from '../utils/currency';

const BANKS = ['Canara Bank', 'SBI', 'HDFC', 'ICICI'];
const FIELD_CLASS =
  'w-full bg-slate-900/90 text-slate-100 placeholder-slate-400 border border-slate-700 rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500';
const MOBILE_PATTERN = /^\d{10}$/;
const PERMISSIONS = [
  'Fetch current account balance',
  'Fetch transaction history (last 12 months)',
  'Purpose: personal finance management',
  'Consent validity: 1 year',
  'You can revoke consent at any time',
];

const AccountAggregatorCard = () => {
  const [accounts, setAccounts] = useState([]);
  const [bankName, setBankName] = useState(BANKS[0]);
  const [mobile, setMobile] = useState('');
  const [aaHandle, setAaHandle] = useState('');
  const [isRequesting, setIsRequesting] = useState(false);
  const [pending, setPending] = useState(null);
  const [otp, setOtp] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [busyConsentId, setBusyConsentId] = useState(null);

  const fetchAccounts = useCallback(async () => {
    try {
      const { data } = await api.get('/api/aa/accounts');
      setAccounts(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Failed to load linked accounts:', error);
    }
  }, []);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  const defaultHandle = `${mobile || '<mobile>'}@setu-aa`;

  const requestConsent = async (e) => {
    e.preventDefault();

    if (!MOBILE_PATTERN.test(mobile)) {
      toast.error('Enter a valid 10-digit mobile number.');
      return;
    }

    setIsRequesting(true);
    try {
      const { data } = await api.post('/api/aa/initiate-consent', {
        bankName,
        mobile,
        aaHandle: aaHandle.trim() || `${mobile}@setu-aa`,
      });
      setPending(data);
      setOtp('');
      toast.success(`OTP sent to +91 ${mobile}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not start consent request.');
    } finally {
      setIsRequesting(false);
    }
  };

  const verifyConsent = async (e) => {
    e.preventDefault();
    setIsVerifying(true);
    try {
      const { data } = await api.post('/api/aa/verify-consent', { consentId: pending.consentId, otp });
      toast.success(
        `${data.account.bankName} account linked. Imported ${data.importedCount} transactions.`
      );
      setPending(null);
      setMobile('');
      setAaHandle('');
      fetchAccounts();
    } catch (error) {
      toast.error(error.response?.data?.message || 'OTP verification failed.');
    } finally {
      setIsVerifying(false);
    }
  };

  const syncAccount = async (consentId) => {
    setBusyConsentId(consentId);
    try {
      const { data } = await api.post(`/api/aa/sync/${consentId}`);
      toast.success(`Synced. Imported ${data.importedCount} new transactions.`);
      fetchAccounts();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Sync failed.');
    } finally {
      setBusyConsentId(null);
    }
  };

  const revokeConsent = async (account) => {
    if (!window.confirm(`Revoke consent for ${account.bankName} (${account.accountMasked})?`)) return;

    setBusyConsentId(account.consentId);
    try {
      await api.delete(`/api/aa/${account.consentId}`);
      toast.success('Consent revoked.');
      fetchAccounts();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not revoke consent.');
    } finally {
      setBusyConsentId(null);
    }
  };

  return (
    <div className="bg-surface/80 backdrop-blur-xl border border-border p-8 rounded-xl shadow-2xl space-y-6">
      <h2 className="text-2xl font-bold text-text-light">Indian Bank Accounts (Account Aggregator)</h2>

      <form onSubmit={requestConsent} className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-text-muted mb-1">Bank</label>
          <select value={bankName} onChange={(e) => setBankName(e.target.value)} className={FIELD_CLASS}>
            {BANKS.map((bank) => (
              <option key={bank} value={bank}>{bank}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-text-muted mb-1">Mobile number (linked to bank)</label>
          <input
            type="tel"
            inputMode="numeric"
            maxLength={10}
            value={mobile}
            onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
            placeholder="10-digit mobile"
            className={FIELD_CLASS}
            required
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-text-muted mb-1">AA handle</label>
          <input
            type="text"
            value={aaHandle}
            onChange={(e) => setAaHandle(e.target.value)}
            placeholder={defaultHandle}
            className={FIELD_CLASS}
          />
        </div>

        <div className="rounded-lg border border-border bg-background/60 p-4">
          <p className="text-sm font-semibold text-text-light mb-2">Consent permissions</p>
          <ul className="list-disc list-inside space-y-1 text-sm text-text-muted">
            {PERMISSIONS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <button
          type="submit"
          disabled={isRequesting}
          className="w-full py-3 bg-primary text-white font-bold rounded-lg hover:bg-primary-hover shadow-lg disabled:opacity-50"
        >
          {isRequesting ? 'Requesting...' : 'Request Consent'}
        </button>
      </form>

      <div className="space-y-3">
        <h3 className="text-lg font-semibold text-text-light">Linked accounts</h3>
        {accounts.length === 0 ? (
          <p className="text-sm text-text-muted">No Indian bank accounts linked yet.</p>
        ) : (
          accounts.map((account) => (
            <div key={account.consentId} className="rounded-lg border border-border bg-background/60 p-4 space-y-2">
              <div className="flex flex-wrap justify-between gap-2">
                <div>
                  <p className="font-semibold text-text-light">{account.bankName}</p>
                  <p className="text-sm text-text-muted">
                    {account.accountMasked} · {account.accountType}
                  </p>
                </div>
                <p className="text-xl font-bold text-secondary">{formatCurrency(account.balance)}</p>
              </div>
              <p className="text-xs text-text-muted">
                Last synced: {account.lastSynced ? new Date(account.lastSynced).toLocaleString() : 'Never'}
              </p>
              <div className="flex gap-4 text-sm">
                <button
                  type="button"
                  onClick={() => syncAccount(account.consentId)}
                  disabled={busyConsentId === account.consentId}
                  className="text-primary hover:underline disabled:opacity-50"
                >
                  Sync Now
                </button>
                <button
                  type="button"
                  onClick={() => revokeConsent(account)}
                  disabled={busyConsentId === account.consentId}
                  className="text-danger hover:underline disabled:opacity-50"
                >
                  Revoke Consent
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form onSubmit={verifyConsent} className="bg-surface border border-border p-6 rounded-xl shadow-2xl w-full max-w-sm space-y-4">
            <h3 className="text-xl font-semibold text-text-light">Verify OTP</h3>
            <p className="text-sm text-text-muted">
              Enter the 6-digit OTP sent to your {pending.bankName} mobile number.
            </p>
            <p className="text-xs text-text-muted">Sandbox OTP: 123456</p>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              placeholder="6-digit OTP"
              className={`${FIELD_CLASS} tracking-widest text-center text-lg`}
              autoFocus
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setPending(null)}
                className="py-2 px-4 rounded-lg border border-border text-text-light hover:border-primary transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isVerifying || otp.length !== 6}
                className="py-2 px-4 rounded-lg bg-primary text-white font-bold hover:bg-primary-hover transition-colors disabled:opacity-50"
              >
                {isVerifying ? 'Verifying...' : 'Verify'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default AccountAggregatorCard;
