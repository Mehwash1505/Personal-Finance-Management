import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { api } from '../config/api';
import { parsePositiveAmount, getApiErrorMessage } from '../utils/money';

const BudgetForm = ({ onBudgetSet }) => {
  const [category, setCategory] = useState('FOOD_AND_DRINK');
  const [limit, setLimit] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();

    const parsedLimit = parsePositiveAmount(limit);
    if (parsedLimit === null) {
      toast.error('Enter a limit greater than zero.');
      return;
    }

    setIsSaving(true);
    try {
      await api.post('/api/budgets', { category, limit: parsedLimit });
      toast.success('Budget saved');
      onBudgetSet?.();
      setLimit('');
    } catch (error) {
      console.error('Failed to set budget', error);
      toast.error(getApiErrorMessage(error, 'Could not save budget.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h3 className="text-lg font-semibold text-text-light">Set a Budget</h3>
      <div>
        <label className="block text-sm font-medium text-text-muted mb-1">Category</label>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="field">
          <option value="FOOD_AND_DRINK">Food & Drink</option>
          <option value="TRAVEL">Travel</option>
          <option value="TRANSPORTATION">Transportation</option>
          <option value="GENERAL_MERCHANDISE">Merchandise</option>
          <option value="ENTERTAINMENT">Entertainment</option>
          <option value="GENERAL_SERVICES">Services</option>
          <option value="PERSONAL_CARE">Personal Care</option>
        </select>
      </div>
      <div>
        <label className="block text-sm font-medium text-text-muted mb-1">Limit (₹)</label>
        <input
          type="number"
          min="0"
          step="0.01"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          placeholder="e.g., 500"
          className="field"
          required
        />
      </div>
      <button
        type="submit"
        disabled={isSaving}
        className="w-full py-2 bg-secondary text-white font-semibold rounded-lg hover:bg-opacity-90 transition-colors shadow-lg shadow-green-500/20 disabled:opacity-50"
      >
        {isSaving ? 'Saving...' : 'Set Budget'}
      </button>
    </form>
  );
};

export default BudgetForm;
