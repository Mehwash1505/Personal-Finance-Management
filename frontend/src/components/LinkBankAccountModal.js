import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { XMarkIcon } from '@heroicons/react/24/outline';

import { api } from '../config/api';

const BANKS = ['Canara Bank', 'SBI', 'HDFC', 'ICICI', 'Axis'];
const AA_PROVIDERS = [
  { value: 'setu-aa', label: 'Setu AA' },
  { value: 'finvu', label: 'Finvu' },
];
const MOBILE_PATTERN = /^[6-9]\d{9}$/;
const PERMISSIONS = [
  'Fetch current account balance',
  'Fetch transaction history (last 12 months)',
  'Purpose: personal finance management',
  'Consent validity: 1 year',
  'You can revoke consent at any time',
];

const LinkBankAccountModal = ({ isOpen, onClose, onPlaidConnect, isPlaidReady = false, onLinked }) => {
  const [tab, setTab] = useState('indian');
  const [step, setStep] = useState('details');
  const [bankName, setBankName] = useState(BANKS[0]);
  const [mobile, setMobile] = useState('');
  const [provider, setProvider] = useState(AA_PROVIDERS[0].value);
  const [pending, setPending] = useState(null);
  const [otp, setOtp] = useState('');
  const [isRequesting, setIsRequesting] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  if (!isOpen) return null;

  const tabs = [
    { key: 'indian', label: 'Indian Bank (RBI AA)' },
    ...(onPlaidConnect ? [{ key: 'global', label: 'Global Bank (Plaid)' }] : []),
  ];

  const handleClose = () => {
    setTab('indian');
    setStep('details');
    setMobile('');
    setPending(null);
    setOtp('');
    onClose();
  };

  const requestOtp = async (e) => {
    e.preventDefault();

    if (!MOBILE_PATTERN.test(mobile)) {
      toast.error('Enter a valid 10-digit mobile number starting with 6-9.');
      return;
    }

    setIsRequesting(true);
    try {
      const { data } = await api.post('/api/aa/initiate-consent', {
        bankName,
        mobile,
        aaHandle: `${mobile}@${provider}`,
      });
      setPending(data);
      setOtp('');
      setStep('otp');
      toast.success(`OTP sent to +91 ${mobile}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not start consent request.');
    } finally {
      setIsRequesting(false);
    }
  };

  const verifyOtp = async (e) => {
    e.preventDefault();

    setIsVerifying(true);
    try {
      const { data } = await api.post('/api/aa/verify-consent', {
        consentId: pending.consentId,
        otp,
      });
      toast.success(`${data.account.bankName} linked. Imported ${data.importedCount} transactions.`);
      setPending(null);
      setOtp('');
      setMobile('');
      setStep('details');
      onLinked?.();
      onClose();
    } catch (error) {
      toast.error(error.response?.data?.message || 'OTP verification failed.');
    } finally {
      setIsVerifying(false);
    }
  };

  const renderIndianDetails = () => (
    <form onSubmit={requestOtp} className="space-y-5">
      <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
        Demo only. No bank data is fetched. Balances and transactions are simulated.
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-medium text-text-muted">Bank</label>
        <select value={bankName} onChange={(e) => setBankName(e.target.value)} className="field">
          {BANKS.map((bank) => (
            <option key={bank} value={bank}>{bank}</option>
          ))}
        </select>
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-medium text-text-muted">Mobile number (linked to your bank)</label>
        <input
          type="tel"
          inputMode="numeric"
          maxLength={10}
          value={mobile}
          onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
          placeholder="10-digit mobile"
          className="field"
          required
        />
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-medium text-text-muted">Account Aggregator</label>
        <select value={provider} onChange={(e) => setProvider(e.target.value)} className="field">
          {AA_PROVIDERS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
        <p className="mt-2 text-xs text-text-muted">
          AA handle: <span className="font-mono text-text-light">{mobile || '<mobile>'}@{provider}</span>
        </p>
      </div>

      <div className="rounded-xl border border-border bg-background p-4">
        <p className="mb-2 text-sm font-semibold text-text-light">Consent permissions</p>
        <ul className="list-inside list-disc space-y-1 text-sm text-text-muted">
          {PERMISSIONS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      <button
        type="submit"
        disabled={isRequesting}
        className="w-full rounded-xl bg-primary py-3 font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover disabled:opacity-50"
      >
        {isRequesting ? 'Sending OTP...' : 'Send OTP'}
      </button>
    </form>
  );

  const renderOtpStep = () => (
    <form onSubmit={verifyOtp} className="space-y-5">
      <p className="text-sm text-text-muted">
        Enter the 6-digit OTP sent to your {pending.bankName} mobile number +91 {mobile}.
      </p>

      {pending.provider === 'sandbox' && (
        <div className="inline-flex items-center rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          Sandbox Mode — use OTP 123456
        </div>
      )}

      <input
        type="text"
        inputMode="numeric"
        maxLength={6}
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
        placeholder="6-digit OTP"
        className="field text-center text-lg tracking-widest"
        autoFocus
      />

      <div className="flex justify-between gap-3">
        <button
          type="button"
          onClick={() => {
            setStep('details');
            setOtp('');
          }}
          className="rounded-xl border border-border px-4 py-2.5 font-medium text-text-light transition-colors hover:border-primary"
        >
          Back
        </button>
        <button
          type="submit"
          disabled={isVerifying || otp.length !== 6}
          className="rounded-xl bg-primary px-5 py-2.5 font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {isVerifying ? 'Verifying...' : 'Verify & link'}
        </button>
      </div>
    </form>
  );

  const renderPlaidTab = () => (
    <div className="space-y-4">
      <p className="text-sm text-text-muted">Connect international bank accounts securely through Plaid.</p>
      <button
        type="button"
        onClick={onPlaidConnect}
        disabled={!isPlaidReady}
        className="w-full rounded-xl bg-primary py-3 font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
      >
        Connect with Plaid
      </button>
      {!isPlaidReady && <p className="text-xs text-text-muted">Preparing secure connection...</p>}
    </div>
  );

  const activeTab = tabs.some((item) => item.key === tab) ? tab : 'indian';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="link-bank-title"
    >
      <div className="card w-full max-w-lg shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <h2 id="link-bank-title" className="text-lg font-semibold text-text-light">Link a bank account</h2>
          <button type="button" onClick={handleClose} aria-label="Close" className="text-text-muted hover:text-text-light">
            <XMarkIcon className="h-6 w-6" />
          </button>
        </div>

        {tabs.length > 1 && (
          <div role="tablist" className="flex gap-2 px-6 pt-4">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={activeTab === item.key}
                onClick={() => setTab(item.key)}
                className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  activeTab === item.key
                    ? 'bg-primary text-white'
                    : 'text-text-muted hover:text-text-light'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        <div className="p-6">
          {activeTab === 'indian'
            ? step === 'details' ? renderIndianDetails() : renderOtpStep()
            : renderPlaidTab()}
        </div>
      </div>
    </div>
  );
};

export default LinkBankAccountModal;
