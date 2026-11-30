import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { api } from '../config/api';
import { formatCategoryLabel } from '../utils/transactions';
import { formatCurrency } from '../utils/currency';
import { parsePositiveAmount, getApiErrorMessage } from '../utils/money';

const STATUS_STYLES = {
  over: { bar: 'bg-danger', text: 'text-danger', label: 'Over budget' },
  near: { bar: 'bg-yellow-500', text: 'text-yellow-600', label: 'Near limit' },
  ok: { bar: 'bg-secondary', text: 'text-text-muted', label: null },
};

const LimitEditor = ({ label, initialValue, busy, onSave, onCancel }) => {
  const [value, setValue] = useState(initialValue ?? '');

  const submit = (event) => {
    event.preventDefault();
    const limit = parsePositiveAmount(value);

    if (limit === null) {
      toast.error('Enter a limit greater than zero.');
      return;
    }

    onSave(limit);
  };

  return (
    <form onSubmit={submit} className="flex items-center gap-2">
      <input
        type="number"
        min="0"
        step="0.01"
        aria-label={label}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        className="field py-1.5"
        disabled={busy}
      />
      <button
        type="submit"
        disabled={busy}
        className="px-3 py-1.5 text-sm bg-secondary text-white rounded-lg hover:bg-opacity-90 disabled:opacity-50"
      >
        Save
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="px-3 py-1.5 text-sm text-text-muted hover:underline disabled:opacity-50"
      >
        Cancel
      </button>
    </form>
  );
};

const UsageMeter = ({ budget }) => {
  const style = STATUS_STYLES[budget.status] || STATUS_STYLES.ok;
  const percent = Number(budget.percentUsed) || 0;

  return (
    <>
      <div className="w-full bg-border rounded-full h-2.5">
        <div
          className={`h-2.5 rounded-full transition-all ${style.bar}`}
          style={{ width: `${Math.min(percent, 100)}%` }}
        ></div>
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 text-xs mt-1">
        <span className="text-text-muted">
          {formatCurrency(budget.spent)} of {formatCurrency(budget.limit)} · {Math.round(percent)}% used
        </span>
        <span className={budget.status === 'over' ? 'text-danger font-medium' : 'text-text-muted'}>
          {budget.status === 'over'
            ? `${formatCurrency(budget.overBy)} over`
            : `${formatCurrency(budget.remaining)} left`}
        </span>
      </div>
      {style.label && (
        <span className={`inline-block mt-1 text-xs font-semibold ${style.text}`}>{style.label}</span>
      )}
    </>
  );
};

const BudgetStatus = ({ budgets = [], monthlyBudget = null, unavailable, onChanged }) => {
  const [editingCategory, setEditingCategory] = useState(null);
  const [editingMonthly, setEditingMonthly] = useState(false);
  const [busyKey, setBusyKey] = useState(null);

  const runChange = async (key, request, successMessage, fallbackMessage) => {
    setBusyKey(key);
    try {
      await request();
      toast.success(successMessage);
      setEditingCategory(null);
      setEditingMonthly(false);
      onChanged?.();
    } catch (error) {
      console.error(fallbackMessage, error);
      toast.error(getApiErrorMessage(error, fallbackMessage));
    } finally {
      setBusyKey(null);
    }
  };

  const saveCategory = (category, limit) =>
    runChange(
      `category:${category}`,
      () => api.post('/api/budgets', { category, limit }),
      'Budget saved',
      'Could not save budget.'
    );

  const deleteCategory = (category) => {
    if (!window.confirm(`Remove the budget for ${formatCategoryLabel(category)}?`)) return;

    runChange(
      `delete:${category}`,
      () => api.delete(`/api/budgets/${encodeURIComponent(category)}`),
      'Budget removed',
      'Could not remove budget.'
    );
  };

  const saveMonthly = (limit) =>
    runChange(
      'monthly',
      () => api.put('/api/budgets/monthly', { limit }),
      'Monthly budget saved',
      'Could not save monthly budget.'
    );

  const removeMonthly = () => {
    if (!window.confirm('Remove your overall monthly budget?')) return;

    runChange(
      'monthly',
      () => api.delete('/api/budgets/monthly'),
      'Monthly budget removed',
      'Could not remove monthly budget.'
    );
  };

  const monthlyBusy = busyKey === 'monthly';

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-text-light">Budget Status</h3>
        <p className="text-xs text-text-muted">Spending this month</p>
      </div>

      <div className="rounded-xl border border-border p-4 space-y-2">
        <div className="flex justify-between items-center">
          <span className="text-sm font-semibold text-text-light">Overall monthly budget</span>
          {monthlyBudget && !editingMonthly && (
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setEditingMonthly(true)}
                disabled={monthlyBusy}
                className="text-primary hover:underline disabled:opacity-50"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={removeMonthly}
                disabled={monthlyBusy}
                className="text-danger hover:underline disabled:opacity-50"
              >
                Remove
              </button>
            </div>
          )}
        </div>

        {editingMonthly || !monthlyBudget ? (
          <>
            {!monthlyBudget && !unavailable && (
              <p className="text-xs text-text-muted">Set a total spending limit for the month.</p>
            )}
            <LimitEditor
              label="Overall monthly budget amount"
              initialValue={monthlyBudget?.limit}
              busy={monthlyBusy}
              onSave={saveMonthly}
              onCancel={() => setEditingMonthly(false)}
            />
          </>
        ) : unavailable ? (
          <p className="text-sm text-text-muted">Budget progress is unavailable until bank data loads.</p>
        ) : (
          <UsageMeter budget={monthlyBudget} />
        )}
      </div>

      {unavailable ? (
        <p className="text-sm text-text-muted">Budget progress is unavailable until bank data loads.</p>
      ) : budgets.length > 0 ? (
        budgets.map((budget) => {
          const isEditing = editingCategory === budget.category;
          const rowBusy = busyKey === `category:${budget.category}` || busyKey === `delete:${budget.category}`;

          return (
            <div key={budget.category}>
              <div className="flex justify-between items-center mb-1 text-sm gap-2">
                <span className="font-medium text-text-light">{formatCategoryLabel(budget.category)}</span>
                {!isEditing && (
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setEditingCategory(budget.category)}
                      disabled={rowBusy}
                      className="text-primary hover:underline disabled:opacity-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCategory(budget.category)}
                      disabled={rowBusy}
                      className="text-danger hover:underline disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>

              {isEditing ? (
                <LimitEditor
                  label={`${formatCategoryLabel(budget.category)} limit`}
                  initialValue={budget.limit}
                  busy={rowBusy}
                  onSave={(limit) => saveCategory(budget.category, limit)}
                  onCancel={() => setEditingCategory(null)}
                />
              ) : (
                <UsageMeter budget={budget} />
              )}
            </div>
          );
        })
      ) : (
        <p className="text-sm text-text-muted">No category budgets set yet. Use the form above to add one.</p>
      )}
    </div>
  );
};

export default BudgetStatus;
