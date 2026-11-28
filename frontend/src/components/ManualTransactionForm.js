// File: src/components/ManualTransactionForm.js
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { api } from '../config/api';
import { TRANSACTION_CATEGORIES, validateTransaction } from '../utils/transactions';

const EMPTY_FORM = {
  name: '',
  amount: '',
  category: TRANSACTION_CATEGORIES[0],
  type: 'expense',
};

const inputClass = (error) =>
  `w-full p-2 border rounded ${error ? 'border-danger' : ''}`;

const FieldError = ({ message }) =>
  message ? <p className="text-xs text-danger mt-1">{message}</p> : null;

const ManualTransactionForm = ({ onTransactionAdded }) => {
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const updateField = (field) => (e) => {
    const { value } = e.target;
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const onSubmit = async (e) => {
    e.preventDefault();

    const nextErrors = validateTransaction(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setIsSubmitting(true);
    try {
      await api.post('/api/transactions', {
        name: form.name.trim(),
        amount: Number(form.amount),
        category: form.category,
        type: form.type,
      });
      toast.success('Transaction added');
      setForm((current) => ({ ...EMPTY_FORM, category: current.category, type: current.type }));
      onTransactionAdded();
    } catch (error) {
      console.error('Failed to add transaction', error);
      toast.error(error.response?.data?.message || 'Failed to add transaction.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <h3 className="text-lg font-semibold">Add Transaction</h3>
      <div>
        <input
          type="text"
          value={form.name}
          onChange={updateField('name')}
          placeholder="Transaction Name"
          maxLength={100}
          className={inputClass(errors.name)}
        />
        <FieldError message={errors.name} />
      </div>
      <div>
        <input
          type="number"
          step="0.01"
          min="0"
          value={form.amount}
          onChange={updateField('amount')}
          placeholder="Amount"
          className={inputClass(errors.amount)}
        />
        <FieldError message={errors.amount} />
      </div>
      <div className="flex space-x-2">
        <div className="w-1/2">
          <select
            value={form.category}
            onChange={updateField('category')}
            className={`w-full p-2 bg-background border text-text-primary rounded-lg focus:ring-primary focus:border-primary ${errors.category ? 'border-danger' : 'border-border'}`}
          >
            {TRANSACTION_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
          <FieldError message={errors.category} />
        </div>
        <div className="w-1/2">
          <select
            value={form.type}
            onChange={updateField('type')}
            className="w-full p-2 bg-background border border-border text-text-primary rounded-lg focus:ring-primary focus:border-primary"
          >
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </select>
          <FieldError message={errors.type} />
        </div>
      </div>
      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full py-2 bg-indigo-500 text-white rounded disabled:opacity-60"
      >
        {isSubmitting ? 'Adding...' : 'Add'}
      </button>
    </form>
  );
};

export default ManualTransactionForm;
