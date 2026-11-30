import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { PlusIcon } from '@heroicons/react/24/outline';

import { api } from '../config/api';
import { formatCurrency } from '../utils/currency';
import LinkBankAccountModal from './LinkBankAccountModal';

const BANK_STYLES = {
  'Canara Bank': 'from-amber-400 to-orange-500',
  SBI: 'from-sky-500 to-blue-700',
  HDFC: 'from-blue-600 to-indigo-800',
  ICICI: 'from-orange-500 to-rose-600',
  Axis: 'from-rose-500 to-purple-700',
};

const bankInitials = (name = '') =>
  name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('');

const AccountAggregatorCard = ({ accounts = [], onChanged }) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [busyConsentId, setBusyConsentId] = useState(null);

  const syncAccount = async (consentId) => {
    setBusyConsentId(consentId);
    try {
      const { data } = await api.post(`/api/aa/sync/${consentId}`);
      toast.success(`Synced. Imported ${data.importedCount} new transactions.`);
      onChanged?.();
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
      onChanged?.();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not revoke consent.');
    } finally {
      setBusyConsentId(null);
    }
  };

  return (
    <section className="card p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-text-light">Linked bank accounts (demo)</h2>
          <p className="mt-1 text-sm text-text-muted">Indian banks via RBI Account Aggregator</p>
        </div>
        <button
          type="button"
          onClick={() => setIsModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover"
        >
          <PlusIcon className="h-4 w-4" /> Link Bank Account
        </button>
      </div>

      <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
        Demo only. Balances and transactions shown here are simulated and are not from your bank.
      </div>

      {accounts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <p className="text-sm font-medium text-text-light">No bank accounts linked yet</p>
          <p className="mt-1 text-xs text-text-muted">Link an account to see live balances and transactions.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {accounts.map((account) => {
            const busy = busyConsentId === account.consentId;
            return (
              <li
                key={account.consentId}
                className="flex flex-col gap-4 rounded-xl border border-border bg-background/60 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-sm font-bold text-white ${
                      BANK_STYLES[account.bankName] || 'from-slate-500 to-slate-700'
                    }`}
                  >
                    {bankInitials(account.bankName)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-text-light">{account.bankName}</p>
                    <p className="truncate text-xs text-text-muted">
                      {account.accountMasked} · {account.accountType}
                      {account.mobileMasked ? ` · ${account.mobileMasked}` : ''}
                    </p>
                    <p className="text-xs text-text-muted">
                      Synced {account.lastSynced ? new Date(account.lastSynced).toLocaleString('en-IN') : 'never'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
                  <div className="text-right">
                    <p className="text-lg font-bold text-text-light">{formatCurrency(account.balance)}</p>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-300">Simulated</p>
                  </div>
                  <div className="flex gap-3 text-sm font-medium">
                    <button
                      type="button"
                      onClick={() => syncAccount(account.consentId)}
                      disabled={busy}
                      className="text-primary hover:underline disabled:opacity-50"
                    >
                      Sync now
                    </button>
                    <button
                      type="button"
                      onClick={() => revokeConsent(account)}
                      disabled={busy}
                      className="text-danger hover:underline disabled:opacity-50"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <LinkBankAccountModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onLinked={onChanged}
      />
    </section>
  );
};

export default AccountAggregatorCard;
