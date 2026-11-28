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
const FIELD_CLASS =
  'w-full bg-slate-900/90 text-slate-100 placeholder-slate-400 border border-slate-700 rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500';
const PERMISSIONS = [
  'Fetch current account balance',
  'Fetch transaction history (last 12 months)',
  'Purpose: personal finance management',
  'Consent validity: 1 year',
  'You can revoke consent at any time',
];
const TABS = [
  { key: 'indian', label: 'Indian Bank (RBI AA)' },
  { key: 'global', label: 'Global Bank (Plaid)' },
];

const LinkBankAccountModal = ({ isOpen, onClose, onPlaidConnect, isPlaidReady, onLinked }) => {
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
    <form onSubmit={requestOtp} className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-slate-400 mb-1.5">Bank</label>
        <select value={bankName} onChange={(e) => setBankName(e.target.value)} className={FIELD_CLASS}>
          {BANKS.map((bank) => (
            <option key={bank} value={bank}>{bank}</option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-400 mb-1.5">Mobile number (linked to your bank)</label>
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
        <label className="block text-sm font-medium text-slate-400 mb-1.5">Account Aggregator</label>
        <select value={provider} onChange={(e) => setProvider(e.target.value)} className={FIELD_CLASS}>
          {AA_PROVIDERS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
        <p className="mt-2 text-xs text-slate-400">
          AA handle: <span className="font-mono text-slate-200">{mobile || '<mobile>'}@{provider}</span>
        </p>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-4">
        <p className="mb-2 text-sm font-semibold text-slate-100">Consent permissions</p>
        <ul className="list-disc list-inside space-y-1 text-sm text-slate-400">
          {PERMISSIONS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      <button
        type="submit"
        disabled={isRequesting}
        className="w-full py-2.5 rounded-lg bg-primary text-white font-semibold hover:bg-primary-hover shadow-lg shadow-blue-500/20 disabled:opacity-50"
      >
        {isRequesting ? 'Sending OTP...' : 'Send OTP'}
      </button>
    </form>
  );

  const renderOtpStep = () => (
    <form onSubmit={verifyOtp} className="space-y-4">
      <p className="text-sm text-slate-300">
        Enter the 6-digit OTP sent to your {pending.bankName} mobile number +91 {mobile}.
      </p>

      {pending.provider === 'sandbox' && (
        <div className="inline-flex items-center rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300">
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
        className={`${FIELD_CLASS} tracking-widest text-center text-lg`}
        autoFocus
      />

      <div className="flex justify-between gap-3">
        <button
          type="button"
          onClick={() => {
            setStep('details');
            setOtp('');
          }}
          className="py-2 px-4 rounded-lg border border-slate-700 text-slate-200 hover:border-blue-500 transition-colors"
        >
          Back
        </button>
        <button
          type="submit"
          disabled={isVerifying || otp.length !== 6}
          className="py-2 px-4 rounded-lg bg-primary text-white font-semibold hover:bg-primary-hover disabled:opacity-50"
        >
          {isVerifying ? 'Verifying...' : 'Verify & Link'}
        </button>
      </div>
    </form>
  );

  const renderPlaidTab = () => (
    <div className="space-y-4">
      <p className="text-sm text-slate-400">
        Connect international bank accounts securely through Plaid.
      </p>
      <button
        type="button"
        onClick={onPlaidConnect}
        disabled={!isPlaidReady}
        className="w-full py-2.5 rounded-lg bg-primary text-white font-semibold hover:bg-primary-hover disabled:opacity-50"
      >
        Connect with Plaid
      </button>
      {!isPlaidReady && <p className="text-xs text-slate-500">Preparing secure connection...</p>}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="link-bank-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/95 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <h2 id="link-bank-title" className="text-lg font-semibold text-slate-100">Link a Bank Account</h2>
          <button type="button" onClick={handleClose} aria-label="Close" className="text-slate-400 hover:text-slate-100">
            <XMarkIcon className="h-6 w-6" />
          </button>
        </div>

        <div role="tablist" className="flex gap-2 px-6 pt-4">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              onClick={() => setTab(item.key)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                tab === item.key
                  ? 'bg-primary text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-6">
          {tab === 'indian'
            ? step === 'details' ? renderIndianDetails() : renderOtpStep()
            : renderPlaidTab()}
        </div>
      </div>
    </div>
  );
};

export default LinkBankAccountModal;
