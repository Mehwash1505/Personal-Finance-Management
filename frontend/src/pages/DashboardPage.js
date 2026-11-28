
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { usePlaidLink } from 'react-plaid-link';
import toast from 'react-hot-toast';

import BudgetForm from '../components/BudgetForm';
import BudgetStatus from '../components/BudgetStatus';
import CategoryChart from '../components/CategoryChart';
import FinancialHealthScore from '../components/FinancialHealthScore';
import LinkBankAccountModal from '../components/LinkBankAccountModal';
import ManualTransactionForm from '../components/ManualTransactionForm';
import MonthlySummaryChart from '../components/MonthlySummaryChart';
import NetWorth from '../components/NetWorth';
import SmartInsights from '../components/SmartInsights';
import Spinner from '../components/Spinner';

import { api } from '../config/api';
import { formatCurrency } from '../utils/currency';
import {
  DATE_RANGES,
  downloadBlob,
  filterByRange,
  normalizeManualTransaction,
  normalizePlaidTransaction,
  summarizeTotals,
} from '../utils/transactions';

const CARD_CLASS = 'bg-slate-900/80 backdrop-blur border border-slate-800 p-6 rounded-xl shadow-2xl';

const pickArray = (result) =>
  result.status === 'fulfilled' && Array.isArray(result.value.data) ? result.value.data : [];

const logFailure = (label, result) => {
  if (result.status === 'rejected' && result.reason?.response?.status !== 400) {
    console.error(`Failed to fetch ${label}:`, result.reason);
  }
};

const KpiCard = ({ label, value, tone }) => (
  <div className={`${CARD_CLASS} p-5`}>
    <p className="text-sm text-text-muted">{label}</p>
    <p className={`mt-2 text-2xl font-bold ${tone}`}>{value}</p>
  </div>
);

const DashboardPage = () => {
  const [transactions, setTransactions] = useState([]);
  const [summary, setSummary] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [monthlySummary, setMonthlySummary] = useState([]);
  const [linkToken, setLinkToken] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [rangeKey, setRangeKey] = useState('all');
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);

  // Fetch manual and Plaid transactions independently.
  const fetchData = useCallback(async () => {
    setIsLoading(true);

    try {
      const [manualResult, plaidResult, summaryResult, budgetResult, monthlyResult] =
        await Promise.allSettled([
          api.get('/api/transactions'),
          api.get('/api/plaid/transactions'),
          api.get('/api/plaid/summary'),
          api.get('/api/budgets'),
          api.get('/api/plaid/monthly-summary'),
        ]);

      const manualTransactions = pickArray(manualResult).map(normalizeManualTransaction);
      const plaidTransactions =
        plaidResult.status === 'fulfilled' && Array.isArray(plaidResult.value.data?.added)
          ? plaidResult.value.data.added.map(normalizePlaidTransaction)
          : [];

      logFailure('manual transactions', manualResult);
      logFailure('Plaid transactions', plaidResult);
      logFailure('spending summary', summaryResult);
      logFailure('monthly summary', monthlyResult);
      if (budgetResult.status === 'rejected') {
        console.error('Failed to fetch budgets:', budgetResult.reason);
      }

      setTransactions(
        [...manualTransactions, ...plaidTransactions].sort(
          (a, b) => new Date(b.date || 0) - new Date(a.date || 0)
        )
      );
      setSummary(pickArray(summaryResult));
      setBudgets(pickArray(budgetResult));
      setMonthlySummary(pickArray(monthlyResult));
    } catch (error) {
      console.error('Dashboard data fetching error:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Generate Plaid link token
  useEffect(() => {
    const generateToken = async () => {
      try {
        const { data } = await api.post('/api/plaid/create_link_token', {});
        setLinkToken(data.link_token);
      } catch (error) {
        if (error.response?.status !== 400) {
          console.error('Failed to create Plaid link token:', error);
        }
      }
    };

    generateToken();
    fetchData();
  }, [fetchData]);

  // Plaid bank linking
  const { open, ready } = usePlaidLink({
    token: linkToken,

    onSuccess: async (public_token) => {
      try {
        await api.post('/api/plaid/exchange_public_token', { public_token });
        toast.success('Bank account connected successfully!');
        await fetchData();
      } catch (error) {
        console.error('Failed to exchange Plaid public token:', error);
        toast.error('Unable to connect bank account.');
      }
    },
  });

  const periodTransactions = useMemo(
    () => filterByRange(transactions, rangeKey),
    [transactions, rangeKey]
  );

  const totals = useMemo(() => summarizeTotals(periodTransactions), [periodTransactions]);

  // Export manual transactions as CSV
  const handleDownload = async () => {
    const toastId = toast.loading('Preparing your download...');

    try {
      const { data } = await api.get('/api/transactions/export', { responseType: 'blob' });
      downloadBlob(data, 'manual_transactions.csv');
      toast.success('Download started!');
    } catch (error) {
      console.error('Error downloading transactions:', error);
      toast.error('Could not download file.');
    } finally {
      toast.dismiss(toastId);
    }
  };

  if (isLoading) {
    return <Spinner />;
  }

  return (
    <div className="container mx-auto">

      <div className="flex justify-between items-center my-6">
        <h1 className="text-4xl font-bold text-text-light">
          Dashboard
        </h1>

        <button
          onClick={() => setIsLinkModalOpen(true)}
          className="bg-primary text-white font-bold py-2 px-4 rounded-lg shadow-lg shadow-blue-500/20 hover:bg-primary-hover transition-all"
        >
          Link a Bank Account
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap gap-2">
          {DATE_RANGES.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setRangeKey(key)}
              className={`px-4 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
                rangeKey === key
                  ? 'bg-primary text-white border-primary'
                  : 'border-border text-text-muted hover:text-text-light'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-text-muted">
          KPIs and category breakdown reflect the selected period.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <KpiCard
          label="Net Balance"
          value={formatCurrency(totals.balance)}
          tone={totals.balance >= 0 ? 'text-secondary' : 'text-danger'}
        />
        <KpiCard label="Income" value={formatCurrency(totals.income)} tone="text-secondary" />
        <KpiCard label="Expenses" value={formatCurrency(totals.expenses)} tone="text-danger" />
        <KpiCard
          label="Savings Rate"
          value={totals.savingsRate === null ? '—' : `${totals.savingsRate.toFixed(1)}%`}
          tone={totals.savingsRate !== null && totals.savingsRate < 0 ? 'text-danger' : 'text-text-light'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        <div className="lg:col-span-1 space-y-6">

          <div className={CARD_CLASS}>
            <NetWorth />
            <Link to="/profile" className="inline-block mt-4 text-sm text-primary hover:text-primary-hover font-medium">
              Manage Indian bank accounts
            </Link>
          </div>

          <div className={CARD_CLASS}>
            <FinancialHealthScore />
          </div>

          <div className={CARD_CLASS}>
            <ManualTransactionForm onTransactionAdded={fetchData} />
          </div>

          <div className={CARD_CLASS}>
            <BudgetForm onBudgetSet={fetchData} />
          </div>

          <div className={CARD_CLASS}>
            <BudgetStatus
              budgets={budgets}
              summary={summary}
              onBudgetDeleted={fetchData}
            />
          </div>

        </div>

        <div className="lg:col-span-2 space-y-6">

          <div>
            <MonthlySummaryChart data={monthlySummary} />
          </div>

          <SmartInsights />

          {/* Recent Transactions */}
          <div className={CARD_CLASS}>

            <div className="flex justify-between items-baseline mb-4">
              <h2 className="text-xl font-semibold text-text-light">
                Recent Transactions
              </h2>
              <Link to="/transactions" className="text-sm text-primary hover:text-primary-hover font-medium">
                View all
              </Link>
            </div>

            <ul className="space-y-3 max-h-[400px] overflow-y-auto pr-2">

              {transactions.length > 0 ? (
                transactions.map((t) => {
                  const isIncome = t.type === 'income';

                  return (
                    <li
                      key={t.id}
                      className="flex justify-between items-center border-b border-slate-800 pb-2"
                    >
                      <div>
                        <p className="font-medium text-slate-100">
                          {t.name}
                        </p>

                        <p className="text-sm text-slate-400">
                          {t.category}
                        </p>

                        <p className="text-xs text-text-muted">
                          {t.date
                            ? new Date(t.date).toLocaleDateString()
                            : 'Date unavailable'}
                          {' · '}
                          {t.source}
                        </p>
                      </div>

                      <p
                        className={`font-semibold ${
                          isIncome ? 'text-secondary' : 'text-danger'
                        }`}
                      >
                        {isIncome ? '+' : '-'}
                        {formatCurrency(t.amount)}
                      </p>
                    </li>
                  );
                })
              ) : (
                <p className="text-slate-400">
                  No transactions to display. Add a manual transaction or link your bank account.
                </p>
              )}

            </ul>
          </div>

          <CategoryChart transactions={periodTransactions} />

          {/* Export Data */}
          <div className={CARD_CLASS}>

            <h3 className="text-lg font-semibold text-text-light mb-4">
              Export Data
            </h3>

            <button
              onClick={handleDownload}
              className="inline-block bg-secondary text-white font-bold py-2 px-4 rounded-lg hover:bg-opacity-90 transition-colors shadow-lg shadow-green-500/20"
            >
              Download Manual Transactions (CSV)
            </button>

            <p className="text-xs text-text-muted mt-2">
              Includes manually added transactions only for now.
            </p>

          </div>

        </div>
      </div>

      <LinkBankAccountModal
        isOpen={isLinkModalOpen}
        onClose={() => setIsLinkModalOpen(false)}
        onPlaidConnect={() => {
          setIsLinkModalOpen(false);
          open();
        }}
        isPlaidReady={ready}
        onLinked={fetchData}
      />
    </div>
  );
};

export default DashboardPage;
