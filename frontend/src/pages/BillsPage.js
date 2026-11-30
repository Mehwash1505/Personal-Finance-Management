import React, { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { motion } from 'framer-motion';
import { api } from '../config/api';
import Spinner from '../components/Spinner';
import { formatCurrency } from '../utils/currency';
import { formatDateKey } from '../utils/transactions';
import { getApiErrorMessage } from '../utils/money';
import {
  BILL_CATEGORIES,
  BILL_FILTERS,
  billToForm,
  emptyBillForm,
  toBillPayload,
  validateBillForm,
} from '../utils/bills';

const STATUS_META = {
  overdue: { label: 'Overdue', className: 'text-danger' },
  upcoming: { label: 'Upcoming', className: 'text-yellow-600' },
  paid: { label: 'Paid', className: 'text-secondary' },
};

const SummaryCard = ({ label, total, count, className }) => (
  <div className="bg-surface/80 backdrop-blur-xl border border-border p-5 rounded-xl shadow-2xl">
    <p className="text-sm text-text-muted">{label}</p>
    <p className={`text-2xl font-bold ${className}`}>{formatCurrency(total)}</p>
    <p className="text-xs text-text-muted">
      {count} {count === 1 ? 'bill' : 'bills'}
    </p>
  </div>
);

const BillsPage = () => {
  const [bills, setBills] = useState([]);
  const [summary, setSummary] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState(emptyBillForm);
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const fetchBills = useCallback(async () => {
    try {
      const { data } = await api.get('/api/bills');
      setBills(Array.isArray(data?.bills) ? data.bills : []);
      setSummary(data?.summary ?? null);
      setLoadError(null);
    } catch (error) {
      console.error('Failed to fetch bills', error);
      setLoadError(getApiErrorMessage(error, 'Could not load your bills.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBills();
  }, [fetchBills]);

  const resetForm = () => {
    setEditingId(null);
    setFormData(emptyBillForm());
  };

  const saveBill = async (e) => {
    e.preventDefault();

    const error = validateBillForm(formData);
    if (error) {
      toast.error(error);
      return;
    }

    setIsSaving(true);
    try {
      const payload = toBillPayload(formData);

      if (editingId) {
        await api.put(`/api/bills/${editingId}`, payload);
        toast.success('Bill updated');
      } else {
        await api.post('/api/bills', payload);
        toast.success('Bill added');
      }

      resetForm();
      fetchBills();
    } catch (error) {
      console.error('Failed to save bill', error);
      toast.error(getApiErrorMessage(error, 'Could not save bill.'));
    } finally {
      setIsSaving(false);
    }
  };

  // Always refetch afterwards so the list reflects the server, including after a rejected duplicate.
  const setPaymentStatus = async (bill, isPaid) => {
    setBusyId(bill._id);
    try {
      await api.put(`/api/bills/${bill._id}/payment`, { isPaid });
      toast.success(isPaid ? 'Marked as paid' : 'Marked as unpaid');
    } catch (error) {
      console.error('Failed to update payment status', error);
      toast.error(getApiErrorMessage(error, 'Could not update payment status.'));
    } finally {
      setBusyId(null);
      fetchBills();
    }
  };

  const removeBill = async (bill) => {
    if (!window.confirm(`Delete "${bill.name}"?`)) return;

    setBusyId(bill._id);
    try {
      await api.delete(`/api/bills/${bill._id}`);
      toast.success('Bill deleted');
      if (editingId === bill._id) resetForm();
    } catch (error) {
      console.error('Failed to delete bill', error);
      toast.error(getApiErrorMessage(error, 'Could not delete bill.'));
    } finally {
      setBusyId(null);
      fetchBills();
    }
  };

  const startEdit = (bill) => {
    setEditingId(bill._id);
    setFormData(billToForm(bill));
  };

  const visibleBills = filter === 'all' ? bills : bills.filter((bill) => bill.status === filter);

  if (isLoading) return <Spinner />;

  return (
    <motion.div className="container mx-auto p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <h1 className="text-4xl font-bold text-text-light my-6">Bills & Subscriptions</h1>

      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
          <SummaryCard
            label="Overdue"
            total={summary.overdueTotal}
            count={summary.overdueCount}
            className="text-danger"
          />
          <SummaryCard
            label="Upcoming"
            total={summary.upcomingTotal}
            count={summary.upcomingCount}
            className="text-text-light"
          />
          <SummaryCard label="Paid" total={summary.paidTotal} count={summary.paidCount} className="text-secondary" />
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-1">
          <div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl">
            <form onSubmit={saveBill} className="space-y-4">
              <div className="flex justify-between items-center">
                <h3 className="text-lg font-semibold text-text-light">{editingId ? 'Edit Bill' : 'Add New Bill'}</h3>
                {editingId && (
                  <button type="button" onClick={resetForm} disabled={isSaving} className="text-sm text-text-muted hover:underline">
                    Cancel
                  </button>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-text-muted mb-1">Name</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g., Netflix"
                  className="field"
                  maxLength={100}
                  required
                  disabled={isSaving}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text-muted mb-1">Amount (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                  placeholder="e.g., 199"
                  className="field"
                  required
                  disabled={isSaving}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text-muted mb-1">Category</label>
                <select
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  className="field"
                  disabled={isSaving}
                >
                  {BILL_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-text-muted mb-1">Due Date</label>
                <input
                  type="date"
                  value={formData.dueDate}
                  onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
                  className="field"
                  required
                  disabled={isSaving}
                />
              </div>
              <button
                type="submit"
                disabled={isSaving}
                className="w-full py-2 bg-primary text-white font-bold rounded-lg hover:bg-primary-hover shadow-lg disabled:opacity-50"
              >
                {isSaving ? 'Saving...' : editingId ? 'Save Changes' : 'Add Bill'}
              </button>
            </form>
          </div>
        </div>

        <div className="md:col-span-2">
          <div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl">
            <div className="flex flex-wrap gap-2 mb-4" role="tablist" aria-label="Filter bills">
              {BILL_FILTERS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={filter === option.key}
                  onClick={() => setFilter(option.key)}
                  className={`px-3 py-1 rounded-lg text-sm ${
                    filter === option.key ? 'bg-primary text-white' : 'border border-border text-text-muted'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            {loadError ? (
              <div className="text-center py-10">
                <p className="text-danger mb-3">{loadError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setIsLoading(true);
                    fetchBills();
                  }}
                  className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover"
                >
                  Try again
                </button>
              </div>
            ) : bills.length === 0 ? (
              <p className="text-text-muted">No bills yet. Use the form to add your first bill.</p>
            ) : visibleBills.length === 0 ? (
              <p className="text-text-muted">No {filter} bills.</p>
            ) : (
              <ul className="space-y-3">
                {visibleBills.map((bill) => {
                  const meta = STATUS_META[bill.status] || STATUS_META.upcoming;
                  const isBusy = busyId === bill._id;

                  return (
                    <li key={bill._id} className="bg-background p-3 rounded-lg">
                      <div className="flex justify-between items-start gap-3">
                        <div>
                          <p className="font-semibold text-text-light">{bill.name}</p>
                          <p className="text-sm text-text-muted">
                            {bill.category} · Due {formatDateKey(bill.dueDateKey)}
                          </p>
                          <p className={`text-xs font-semibold ${meta.className}`}>
                            {meta.label}
                            {bill.isPaid && bill.paidAt && ` on ${new Date(bill.paidAt).toLocaleDateString()}`}
                          </p>
                        </div>
                        <p className={`text-lg font-bold whitespace-nowrap ${meta.className}`}>
                          {formatCurrency(bill.amount)}
                        </p>
                      </div>
                      <div className="flex gap-4 text-xs mt-2">
                        <button
                          type="button"
                          onClick={() => setPaymentStatus(bill, !bill.isPaid)}
                          disabled={isBusy}
                          className="text-primary hover:underline disabled:opacity-50"
                        >
                          {bill.isPaid ? 'Mark unpaid' : 'Mark paid'}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(bill)}
                          disabled={isBusy}
                          className="text-primary hover:underline disabled:opacity-50"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => removeBill(bill)}
                          disabled={isBusy}
                          className="text-danger hover:underline disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
};

export default BillsPage;
