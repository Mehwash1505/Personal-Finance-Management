
import React, { useState, useEffect, useCallback, useRef } from 'react';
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
  formatCategoryLabel,
  formatDateKey,
} from '../utils/transactions';

const CARD_CLASS = 'card p-6';
const DASHBOARD_ERROR_MESSAGE = 'Dashboard figures could not be loaded. Try again shortly.';
const SOURCE_LABELS = { manual: 'Manual', statement: 'Statement', plaid: 'Plaid' };

const KpiCard = ({ label, value, tone, incomplete }) => (
  <div className={`${CARD_CLASS} p-5`}>
    <p className="text-sm text-text-muted">{label}</p>
    <p className={`mt-2 text-2xl font-bold ${tone}`}>{value}</p>
    {incomplete && <p className="mt-1 text-xs font-semibold text-danger">Incomplete (bank data unavailable)</p>}
  </div>
);

const formatRate = (rate) => (rate === null || rate === undefined ? '—' : `${rate.toFixed(1)}%`);

const DashboardPage = () => {
  const [dashboard, setDashboard] = useState(null);
  const [dashboardError, setDashboardError] = useState(null);
  const [linkToken, setLinkToken] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  const [rangeKey, setRangeKey] = useState('all');
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const latestRequestRef = useRef(0);

  // Only the latest request may update state, so fast range switches cannot show stale figures.
  const fetchDashboard = useCallback(async (key) => {
    const requestId = latestRequestRef.current + 1;
    latestRequestRef.current = requestId;
    setIsFetching(true);

    try {
      const { data } = await api.get('/api/plaid/dashboard', { params: { range: key } });

      if (requestId !== latestRequestRef.current) return;

      setDashboard(data);
      setDashboardError(null);
    } catch (error) {
      if (requestId !== latestRequestRef.current) return;

      console.error('Failed to load dashboard:', error);
      setDashboard(null);
      setDashboardError(DASHBOARD_ERROR_MESSAGE);
    } finally {
      if (requestId === latestRequestRef.current) {
        setIsLoading(false);
        setIsFetching(false);
      }
    }
  }, []);

  const refreshDashboard = useCallback(() => fetchDashboard(rangeKey), [fetchDashboard, rangeKey]);

  useEffect(() => {
    fetchDashboard(rangeKey);
  }, [fetchDashboard, rangeKey]);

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
  }, []);

  // Plaid bank linking
  const { open, ready } = usePlaidLink({
    token: linkToken,

    onSuccess: async (public_token) => {
      try {
        await api.post('/api/plaid/exchange_public_token', { public_token });
        toast.success('Bank account connected successfully!');
        await refreshDashboard();
      } catch (error) {
        console.error('Failed to exchange Plaid public token:', error);
        toast.error('Unable to connect bank account.');
      }
    },
  });

  // Export manual transactions as CSV
  const handleDownload = async () => {
    const toastId = toast.loading('Preparing your download...');

    try {
      const { data, headers } = await api.get('/api/transactions/export', { responseType: 'blob' });
      const incomplete = headers['x-bank-data-status'] === 'unavailable';

      downloadBlob(data, incomplete ? 'transactions_INCOMPLETE.csv' : 'transactions.csv');

      if (incomplete) {
        toast.error('Bank transactions were unavailable. This CSV is marked incomplete.');
      } else {
        toast.success('Download started!');
      }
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

  const totals = dashboard?.totals;
  const transactions = dashboard?.transactions ?? [];
  const incomplete = dashboard?.bankStatus === 'unavailable';
  const rangeLabel = DATE_RANGES.find((range) => range.key === rangeKey)?.label;
  const cashFlowTone = !totals
    ? 'text-text-light'
    : totals.netCashFlow >= 0
      ? 'text-secondary'
      : 'text-danger';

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
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Date range">
          {DATE_RANGES.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={rangeKey === key}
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
          {isFetching && !isLoading && <span className="text-xs text-text-muted">Updating...</span>}
        </div>
        <p className="text-xs text-text-muted">
          KPIs, charts, categories and recent transactions show {rangeLabel?.toLowerCase()}. Budgets show this month.
        </p>
      </div>

      {dashboard && !dashboard.plaidLinked && (
        <p className="mb-4 text-xs text-text-muted">
          Showing manual transactions only. Link a bank account to include bank transactions.
        </p>
      )}

      {dashboardError && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger"
        >
          <p>{dashboardError}</p>
          <button
            type="button"
            onClick={refreshDashboard}
            className="mt-2 font-medium text-primary hover:text-primary-hover"
          >
            Try again
          </button>
        </div>
      )}

      {incomplete && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger"
        >
          <p className="font-semibold">Bank transactions are unavailable right now.</p>
          <p className="mt-1 text-text-muted">
            Figures below include manual transactions only. Totals, categories, budgets and charts are incomplete until bank data loads.
          </p>
          <button
            type="button"
            onClick={refreshDashboard}
            className="mt-2 font-medium text-primary hover:text-primary-hover"
          >
            Try again
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-2">
        <KpiCard
          label="Net Cash Flow"
          value={totals ? formatCurrency(totals.netCashFlow) : '—'}
          tone={cashFlowTone}
          incomplete={incomplete}
        />
        <KpiCard
          label="Income"
          value={totals ? formatCurrency(totals.income) : '—'}
          tone="text-secondary"
          incomplete={incomplete}
        />
        <KpiCard
          label="Expenses"
          value={totals ? formatCurrency(totals.expenses) : '—'}
          tone="text-danger"
          incomplete={incomplete}
        />
        <KpiCard
          label="Savings Rate"
          value={totals ? formatRate(totals.savingsRate) : '—'}
          tone={totals && totals.savingsRate !== null && totals.savingsRate < 0 ? 'text-danger' : 'text-text-light'}
          incomplete={incomplete}
        />
      </div>
      <p className="text-xs text-text-muted mb-6">
        Net Cash Flow is income minus expenses for the selected period. Pending bank transactions are excluded.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        <div className="lg:col-span-1 space-y-6">

          <div className={CARD_CLASS}>
            <NetWorth bankStatus={dashboard ? dashboard.bankStatus : 'unavailable'} />
            <Link to="/profile" className="inline-block mt-4 text-sm text-primary hover:text-primary-hover font-medium">
              Manage Indian bank accounts
            </Link>
          </div>

          <div className={CARD_CLASS}>
            <FinancialHealthScore rangeKey={rangeKey} />
          </div>

          <div className={CARD_CLASS}>
            <ManualTransactionForm onTransactionAdded={refreshDashboard} />
          </div>

          <div className={CARD_CLASS}>
            <BudgetForm onBudgetSet={refreshDashboard} />
          </div>

          <div className={CARD_CLASS}>
            <BudgetStatus
              budgets={dashboard?.budgets ?? []}
              monthlyBudget={dashboard?.monthlyBudget ?? null}
              unavailable={!dashboard || incomplete}
              onChanged={refreshDashboard}
            />
          </div>

        </div>

        <div className="lg:col-span-2 space-y-6">

          <div>
            <MonthlySummaryChart data={dashboard?.monthly ?? []} unavailable={!dashboard} />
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

              {!dashboard ? (
                <p className="text-text-muted">Transactions are unavailable until figures load.</p>
              ) : transactions.length > 0 ? (
                transactions.map((t) => {
                  const isIncome = t.type === 'income';

                  return (
                    <li
                      key={`${t.source}-${t.id}`}
                      className="flex justify-between items-center border-b border-border pb-2"
                    >
                      <div>
                        <p className="font-medium text-text-light">
                          {t.name}
                        </p>

                        <p className="text-sm text-text-muted">
                          {formatCategoryLabel(t.category)}
                        </p>

                        <p className="text-xs text-text-muted">
                          {formatDateKey(t.date)}
                          {' · '}
                          {SOURCE_LABELS[t.source] || 'Manual'}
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
                <p className="text-text-muted">
                  No transactions in this period. Add a manual transaction or link your bank account.
                </p>
              )}

            </ul>
          </div>

          <CategoryChart
            categories={dashboard?.categories ?? []}
            unavailable={!dashboard}
            periodLabel={rangeLabel}
          />

          {/* Export Data */}
          <div className={CARD_CLASS}>

            <h3 className="text-lg font-semibold text-text-light mb-4">
              Export Data
            </h3>

            <button
              onClick={handleDownload}
              className="inline-block bg-secondary text-white font-bold py-2 px-4 rounded-lg hover:bg-opacity-90 transition-colors shadow-lg shadow-green-500/20"
            >
              Download Transactions (CSV)
            </button>

            <p className="text-xs text-text-muted mt-2">
              Same rows as the Transactions page. If bank data is unavailable, the file is named _INCOMPLETE and marked as such.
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
        onLinked={refreshDashboard}
      />
    </div>
  );
};

export default DashboardPage;
