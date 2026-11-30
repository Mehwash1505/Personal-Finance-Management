import React, { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { motion } from 'framer-motion';
import { api } from '../config/api';
import Spinner from '../components/Spinner';
import { formatCurrency } from '../utils/currency';
import { getApiErrorMessage } from '../utils/money';
import {
  ASSET_TYPE_OPTIONS,
  assetTypeLabel,
  emptyHoldingForm,
  formatSignedPercent,
  holdingToForm,
  toHoldingPayload,
  validateHoldingForm,
} from '../utils/investments';

const formatSignedCurrency = (value) => `${value > 0 ? '+' : ''}${formatCurrency(value)}`;

const SummaryCard = ({ label, value, detail, className = 'text-text-light' }) => (
  <div className="bg-surface/80 backdrop-blur-xl border border-border p-5 rounded-xl shadow-2xl">
    <p className="text-sm text-text-muted">{label}</p>
    <p className={`text-2xl font-bold ${className}`}>{value}</p>
    {detail && <p className="text-xs text-text-muted mt-1">{detail}</p>}
  </div>
);

const AllocationBars = ({ allocation }) => (
  <div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl mb-8">
    <h3 className="text-lg font-semibold text-text-light mb-4">Allocation by asset type</h3>
    <ul className="space-y-3">
      {allocation.map((slice) => (
        <li key={slice.assetType}>
          <div className="flex justify-between text-sm text-text-muted mb-1">
            <span>{assetTypeLabel(slice.assetType)}</span>
            <span>
              {formatCurrency(slice.value)} · {slice.percent.toFixed(1)}%
            </span>
          </div>
          <div className="w-full bg-border rounded-full h-2">
            <div className="bg-primary h-2 rounded-full transition-all" style={{ width: `${slice.percent}%` }}></div>
          </div>
        </li>
      ))}
    </ul>
  </div>
);

const LinkedHoldings = ({ linked }) => (
  <div className="mt-10">
    <h2 className="text-2xl font-bold text-text-light mb-4">Linked brokerage holdings</h2>
    {linked.status === 'loading' ? (
      <Spinner />
    ) : linked.holdings.length > 0 ? (
      <div className="bg-surface/80 backdrop-blur-xl border border-border rounded-xl shadow-2xl overflow-x-auto">
        <table className="w-full min-w-[600px] text-left">
          <thead>
            <tr className="border-b border-border">
              <th className="p-4 text-sm font-semibold text-text-muted">NAME</th>
              <th className="p-4 text-sm font-semibold text-text-muted text-right">QUANTITY</th>
              <th className="p-4 text-sm font-semibold text-text-muted text-right">CURRENT VALUE</th>
            </tr>
          </thead>
          <tbody>
            {linked.holdings.map((holding) => {
              const security = linked.securities.find((s) => s.security_id === holding.security_id);
              return (
                <tr key={holding.account_id + holding.security_id} className="border-b border-border hover:bg-background">
                  <td className="p-4">
                    <div className="font-semibold text-text-light">{security?.name || 'Unknown security'}</div>
                    <div className="text-sm text-text-muted">{security?.ticker_symbol}</div>
                  </td>
                  <td className="p-4 text-right font-mono text-text-light">{holding.quantity}</td>
                  <td className="p-4 text-right font-mono text-secondary">
                    {formatCurrency(holding.institution_value)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    ) : (
      <p className="text-text-muted">No brokerage holdings linked. Link a brokerage account to see them here.</p>
    )}
  </div>
);

const HoldingRow = ({ holding, isBusy, onEdit, onDelete }) => {
  const hasPrice = holding.priceStatus === 'available';
  const profitLossClass = holding.profitLoss >= 0 ? 'text-secondary' : 'text-danger';

  return (
    <tr className="border-b border-border hover:bg-background">
      <td className="p-4">
        <div className="font-semibold text-text-light">{holding.name}</div>
        <div className="text-sm text-text-muted">
          {holding.symbol ? `${holding.symbol} · ` : ''}
          {assetTypeLabel(holding.assetType)}
        </div>
      </td>
      <td className="p-4 text-right font-mono text-text-light">{holding.quantity}</td>
      <td className="p-4 text-right font-mono text-text-light">{formatCurrency(holding.purchasePrice)}</td>
      <td className="p-4 text-right font-mono text-text-light">{formatCurrency(holding.investedAmount)}</td>
      <td className="p-4 text-right font-mono text-text-light">
        {hasPrice ? (
          formatCurrency(holding.currentPrice)
        ) : (
          <span className="text-sm italic text-text-muted">Price unavailable</span>
        )}
      </td>
      <td className="p-4 text-right font-mono text-text-light">
        {hasPrice ? formatCurrency(holding.currentValue) : '—'}
      </td>
      <td className="p-4 text-right font-mono">
        {hasPrice ? (
          <>
            <div className={profitLossClass}>{formatSignedCurrency(holding.profitLoss)}</div>
            <div className={`text-xs ${profitLossClass}`}>{formatSignedPercent(holding.profitLossPercent)}</div>
          </>
        ) : (
          '—'
        )}
      </td>
      <td className="p-4 text-right whitespace-nowrap">
        <button
          type="button"
          onClick={() => onEdit(holding)}
          disabled={isBusy}
          className="text-primary hover:underline mr-3 disabled:opacity-50"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={() => onDelete(holding)}
          disabled={isBusy}
          className="text-danger hover:underline disabled:opacity-50"
        >
          Delete
        </button>
      </td>
    </tr>
  );
};

const InvestmentsPage = () => {
  const [holdings, setHoldings] = useState([]);
  const [summary, setSummary] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState(emptyHoldingForm);
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [linked, setLinked] = useState({ status: 'loading', holdings: [], securities: [] });

  const fetchHoldings = useCallback(async () => {
    try {
      const { data } = await api.get('/api/investments');
      setHoldings(Array.isArray(data?.holdings) ? data.holdings : []);
      setSummary(data?.summary ?? null);
      setLoadError(null);
    } catch (error) {
      console.error('Failed to fetch investments', error);
      setLoadError(getApiErrorMessage(error, 'Could not load your investments.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchHoldings();
  }, [fetchHoldings]);

  useEffect(() => {
    let active = true;

    api
      .get('/api/plaid/investments')
      .then(({ data }) => {
        if (!active) return;
        setLinked({
          status: 'loaded',
          holdings: Array.isArray(data?.holdings) ? data.holdings : [],
          securities: Array.isArray(data?.securities) ? data.securities : [],
        });
      })
      .catch((error) => {
        console.error('Failed to fetch linked brokerage holdings', error);
        if (active) setLinked({ status: 'error', holdings: [], securities: [] });
      });

    return () => {
      active = false;
    };
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setFormData(emptyHoldingForm());
  };

  const saveHolding = async (e) => {
    e.preventDefault();

    const error = validateHoldingForm(formData);
    if (error) {
      toast.error(error);
      return;
    }

    setIsSaving(true);
    try {
      const payload = toHoldingPayload(formData);

      if (editingId) {
        await api.put(`/api/investments/${editingId}`, payload);
        toast.success('Holding updated');
      } else {
        await api.post('/api/investments', payload);
        toast.success('Holding added');
      }

      resetForm();
      fetchHoldings();
    } catch (error) {
      console.error('Failed to save holding', error);
      toast.error(getApiErrorMessage(error, 'Could not save holding.'));
    } finally {
      setIsSaving(false);
    }
  };

  const removeHolding = async (holding) => {
    if (!window.confirm(`Delete "${holding.name}" from your portfolio?`)) return;

    setBusyId(holding._id);
    try {
      await api.delete(`/api/investments/${holding._id}`);
      toast.success('Holding deleted');
      if (editingId === holding._id) resetForm();
    } catch (error) {
      console.error('Failed to delete holding', error);
      toast.error(getApiErrorMessage(error, 'Could not delete holding.'));
    } finally {
      setBusyId(null);
      fetchHoldings();
    }
  };

  const startEdit = (holding) => {
    setEditingId(holding._id);
    setFormData(holdingToForm(holding));
  };

  if (isLoading) return <Spinner />;

  const hasPricedHoldings = summary && summary.pricedCount > 0;
  const profitLossClass = summary && summary.profitLoss >= 0 ? 'text-secondary' : 'text-danger';

  return (
    <motion.div className="container mx-auto p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <h1 className="text-4xl font-bold text-text-light my-6">Investment Portfolio</h1>

      {summary && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
            <SummaryCard
              label="Total invested"
              value={formatCurrency(summary.totalInvested)}
              detail={`${summary.holdingCount} ${summary.holdingCount === 1 ? 'holding' : 'holdings'}`}
            />
            <SummaryCard
              label="Current portfolio value"
              value={hasPricedHoldings ? formatCurrency(summary.currentValue) : '—'}
              detail={`${summary.pricedCount} of ${summary.holdingCount} holdings have a price`}
            />
            <SummaryCard
              label="Profit / loss"
              value={hasPricedHoldings ? formatSignedCurrency(summary.profitLoss) : '—'}
              className={hasPricedHoldings ? profitLossClass : 'text-text-light'}
              detail={
                hasPricedHoldings
                  ? `${formatSignedPercent(summary.profitLossPercent)} on priced holdings`
                  : 'Add a current price to see profit or loss'
              }
            />
          </div>
          {summary.unpricedCount > 0 && (
            <p className="text-sm text-text-muted mb-6">
              {summary.unpricedCount} {summary.unpricedCount === 1 ? 'holding has' : 'holdings have'} no current price.
              They count toward total invested but are left out of value, profit and allocation until you add a price.
            </p>
          )}
          {summary.allocation.length > 0 && <AllocationBars allocation={summary.allocation} />}
        </>
      )}

      <div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl mb-8">
        <form onSubmit={saveHolding} className="space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-lg font-semibold text-text-light">{editingId ? 'Edit Holding' : 'Add Holding'}</h3>
            {editingId && (
              <button type="button" onClick={resetForm} disabled={isSaving} className="text-sm text-text-muted hover:underline">
                Cancel
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-text-muted mb-1">Name</label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g., Infosys Ltd"
                className="field"
                maxLength={100}
                required
                disabled={isSaving}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text-muted mb-1">Symbol (optional)</label>
              <input
                type="text"
                value={formData.symbol}
                onChange={(e) => setFormData({ ...formData, symbol: e.target.value })}
                placeholder="e.g., INFY"
                className="field"
                maxLength={20}
                disabled={isSaving}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text-muted mb-1">Asset type</label>
              <select
                value={formData.assetType}
                onChange={(e) => setFormData({ ...formData, assetType: e.target.value })}
                className="field"
                disabled={isSaving}
              >
                {ASSET_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-text-muted mb-1">Quantity (units)</label>
              <input
                type="number"
                min="0"
                step="any"
                value={formData.quantity}
                onChange={(e) => setFormData({ ...formData, quantity: e.target.value })}
                placeholder="e.g., 12.5"
                className="field"
                required
                disabled={isSaving}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text-muted mb-1">Purchase price per unit (₹)</label>
              <input
                type="number"
                min="0"
                step="any"
                value={formData.purchasePrice}
                onChange={(e) => setFormData({ ...formData, purchasePrice: e.target.value })}
                placeholder="e.g., 1450"
                className="field"
                required
                disabled={isSaving}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text-muted mb-1">Current price per unit (₹, optional)</label>
              <input
                type="number"
                min="0"
                step="any"
                value={formData.currentPrice}
                onChange={(e) => setFormData({ ...formData, currentPrice: e.target.value })}
                placeholder="Leave empty if unknown"
                className="field"
                disabled={isSaving}
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={isSaving}
                className="w-full py-2 bg-primary text-white font-bold rounded-lg hover:bg-primary-hover shadow-lg disabled:opacity-50"
              >
                {isSaving ? 'Saving...' : editingId ? 'Save Changes' : 'Add Holding'}
              </button>
            </div>
          </div>
          <p className="text-xs text-text-muted">
            Prices are entered by you. Veritas does not fetch live market prices, so update the current price to see
            its value.
          </p>
        </form>
      </div>

      {loadError ? (
        <div className="text-center py-10">
          <p className="text-danger mb-3">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              fetchHoldings();
            }}
            className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover"
          >
            Try again
          </button>
        </div>
      ) : holdings.length === 0 ? (
        <p className="text-text-muted">You haven't added any holdings yet. Use the form above to add your first one.</p>
      ) : (
        <div className="bg-surface/80 backdrop-blur-xl border border-border rounded-xl shadow-2xl overflow-x-auto">
          <table className="w-full min-w-[900px] text-left">
            <thead>
              <tr className="border-b border-border">
                <th className="p-4 text-sm font-semibold text-text-muted">HOLDING</th>
                <th className="p-4 text-sm font-semibold text-text-muted text-right">QUANTITY</th>
                <th className="p-4 text-sm font-semibold text-text-muted text-right">BUY PRICE</th>
                <th className="p-4 text-sm font-semibold text-text-muted text-right">INVESTED</th>
                <th className="p-4 text-sm font-semibold text-text-muted text-right">CURRENT PRICE</th>
                <th className="p-4 text-sm font-semibold text-text-muted text-right">CURRENT VALUE</th>
                <th className="p-4 text-sm font-semibold text-text-muted text-right">P / L</th>
                <th className="p-4 text-sm font-semibold text-text-muted text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {holdings.map((holding) => (
                <HoldingRow
                  key={holding._id}
                  holding={holding}
                  isBusy={busyId === holding._id}
                  onEdit={startEdit}
                  onDelete={removeHolding}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <LinkedHoldings linked={linked} />
    </motion.div>
  );
};

export default InvestmentsPage;
