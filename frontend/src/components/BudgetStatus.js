import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { api } from '../config/api';
import { formatCategoryLabel } from '../utils/transactions';
import { formatCurrency } from '../utils/currency';

const getBarColor = (progress) => {
  if (progress > 100) return 'bg-danger';
  if (progress >= 75) return 'bg-yellow-500';
  return 'bg-secondary';
};

const BudgetStatus = ({ budgets, summary, onBudgetDeleted }) => {
  const [deletingCategory, setDeletingCategory] = useState(null);

  // Create a map for quick lookups of spending summary
  const spendingMap = summary.reduce((acc, item) => {
    acc[item.name] = item.value;
    return acc;
  }, {});

  const handleDelete = async (category) => {
    if (!window.confirm(`Remove the budget for ${formatCategoryLabel(category)}?`)) return;

    setDeletingCategory(category);
    try {
      await api.delete(`/api/budgets/${encodeURIComponent(category)}`);
      toast.success('Budget removed');
      onBudgetDeleted?.();
    } catch (error) {
      console.error('Failed to delete budget:', error);
      toast.error('Could not remove budget.');
    } finally {
      setDeletingCategory(null);
    }
  };

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold text-text-light">Budget Status</h3>
      {budgets.length > 0 ? (
        budgets.map((budget) => {
          const limit = Number(budget.limit) || 0;
          const spent = spendingMap[budget.category] || 0;
          const progress = limit > 0 ? (spent / limit) * 100 : 0;

          return (
            <div key={budget.category}>
              <div className="flex justify-between items-center mb-1 text-sm">
                <span className="font-medium text-text-light">{formatCategoryLabel(budget.category)}</span>
                <div className="flex items-center gap-3">
                  <span className="text-text-muted">
                    {formatCurrency(spent)} / {formatCurrency(limit)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDelete(budget.category)}
                    disabled={deletingCategory === budget.category}
                    className="text-xs text-danger hover:underline disabled:opacity-50"
                  >
                    Delete
                  </button>
                </div>
              </div>
              <div className="w-full bg-border rounded-full h-2.5">
                <div
                  className={`h-2.5 rounded-full transition-all ${getBarColor(progress)}`}
                  style={{ width: `${Math.min(progress, 100)}%` }}
                ></div>
              </div>
              <p className="text-xs text-text-muted mt-1">{Math.round(progress)}% used</p>
            </div>
          );
        })
      ) : (
        <p className="text-sm text-text-muted">No budgets set yet. Use the form above to add one.</p>
      )}
    </div>
  );
};

export default BudgetStatus;
