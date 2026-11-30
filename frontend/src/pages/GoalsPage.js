import React, { useState, useEffect, useCallback, useRef } from 'react';
import toast from 'react-hot-toast';
import { motion } from 'framer-motion';
import { api } from '../config/api';
import Spinner from '../components/Spinner';
import { formatCurrency } from '../utils/currency';
import { formatDateKey } from '../utils/transactions';
import { parsePositiveAmount, getApiErrorMessage, newRequestId } from '../utils/money';

const STATUS_META = {
  completed: { label: 'Completed', className: 'text-secondary' },
  on_track: { label: 'On track', className: 'text-secondary' },
  behind: { label: 'Behind schedule', className: 'text-yellow-600' },
  overdue: { label: 'Overdue', className: 'text-danger' },
  no_deadline: { label: 'No deadline', className: 'text-text-muted' },
};

const todayInputValue = () => new Date().toLocaleDateString('en-CA');

const describeDays = (daysLeft) => {
  if (daysLeft === 0) return 'Due today';
  if (daysLeft === 1) return '1 day left';
  return `${daysLeft} days left`;
};

const GoalCard = ({ goal, onChanged }) => {
  const { progress } = goal;
  const statusMeta = STATUS_META[progress.status] || STATUS_META.no_deadline;
  const [amount, setAmount] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({ name: '', targetAmount: '', deadline: '' });
  const [isBusy, setIsBusy] = useState(false);
  // Keeps the request id of an unconfirmed movement so a retry cannot apply it twice.
  const pendingMovement = useRef(null);

  const moveMoney = async (type) => {
    const value = parsePositiveAmount(amount);

    if (value === null) {
      toast.error('Enter an amount greater than zero, with at most two decimals.');
      return;
    }

    const previous = pendingMovement.current;
    const movement =
      previous && previous.type === type && previous.amount === value
        ? previous
        : { type, amount: value, requestId: newRequestId() };

    pendingMovement.current = movement;
    setIsBusy(true);

    try {
      const path = type === 'withdrawal' ? 'withdrawals' : 'contributions';
      await api.post(`/api/goals/${goal._id}/${path}`, { amount: value, requestId: movement.requestId });
      pendingMovement.current = null;
      setAmount('');
      toast.success(type === 'withdrawal' ? 'Withdrawal recorded' : 'Savings added');
      onChanged();
    } catch (error) {
      if (error.response && error.response.status < 500) {
        pendingMovement.current = null;
      }
      console.error('Goal movement failed', error);
      toast.error(getApiErrorMessage(error, 'Could not update this goal.'));
    } finally {
      setIsBusy(false);
    }
  };

  const startEdit = () => {
    setEditForm({ name: goal.name, targetAmount: goal.targetAmount, deadline: progress.deadline || '' });
    setIsEditing(true);
  };

  const saveEdit = async (e) => {
    e.preventDefault();

    const name = editForm.name.trim();
    const targetAmount = parsePositiveAmount(editForm.targetAmount);

    if (!name) {
      toast.error('Goal name is required.');
      return;
    }

    if (targetAmount === null) {
      toast.error('Enter a target amount greater than zero.');
      return;
    }

    setIsBusy(true);
    try {
      await api.put(`/api/goals/${goal._id}`, {
        name,
        targetAmount,
        deadline: editForm.deadline || null,
      });
      toast.success('Goal updated');
      setIsEditing(false);
      onChanged();
    } catch (error) {
      console.error('Failed to update goal', error);
      toast.error(getApiErrorMessage(error, 'Could not update goal.'));
    } finally {
      setIsBusy(false);
    }
  };

  const removeGoal = async () => {
    if (!window.confirm(`Delete "${goal.name}"? Its saved amount and history will be removed.`)) return;

    setIsBusy(true);
    try {
      await api.delete(`/api/goals/${goal._id}`);
      toast.success('Goal deleted');
      onChanged();
    } catch (error) {
      console.error('Failed to delete goal', error);
      toast.error(getApiErrorMessage(error, 'Could not delete goal.'));
      setIsBusy(false);
    }
  };

  if (isEditing) {
    return (
      <div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl">
        <form onSubmit={saveEdit} className="space-y-3">
          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Goal Name</label>
            <input
              type="text"
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              className="field"
              maxLength={100}
              required
              disabled={isBusy}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Target Amount (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={editForm.targetAmount}
              onChange={(e) => setEditForm({ ...editForm, targetAmount: e.target.value })}
              className="field"
              required
              disabled={isBusy}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Target Date (optional)</label>
            <input
              type="date"
              value={editForm.deadline}
              onChange={(e) => setEditForm({ ...editForm, deadline: e.target.value })}
              className="field"
              disabled={isBusy}
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isBusy}
              className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              disabled={isBusy}
              className="px-4 py-2 text-text-muted hover:underline disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl flex flex-col">
      <div className="flex justify-between items-start gap-2 mb-2">
        <div>
          <h3 className="text-lg font-semibold text-text-light">{goal.name}</h3>
          <span className={`text-xs font-semibold ${statusMeta.className}`}>{statusMeta.label}</span>
        </div>
        <span className="text-text-muted text-sm text-right">
          {progress.deadline ? `Due ${formatDateKey(progress.deadline)}` : 'No target date'}
        </span>
      </div>

      <div className="flex justify-between mb-1 text-sm text-text-muted">
        <span>{formatCurrency(progress.currentAmount)} saved</span>
        <span>{formatCurrency(progress.targetAmount)}</span>
      </div>
      <div className="w-full bg-border rounded-full h-2.5 mb-2">
        <div
          className="bg-primary h-2.5 rounded-full transition-all"
          style={{ width: `${progress.percentComplete}%` }}
        ></div>
      </div>
      <p className="text-xs text-text-muted mb-3">
        {Math.round(progress.percentComplete)}% complete
        {progress.status !== 'completed' && ` · ${formatCurrency(progress.remaining)} to go`}
        {progress.status !== 'completed' && progress.daysLeft !== null && progress.daysLeft >= 0 &&
          ` · ${describeDays(progress.daysLeft)}`}
      </p>
      {progress.requiredMonthly !== null && progress.status !== 'completed' && (
        <p className="text-xs text-text-muted mb-3">
          Save {formatCurrency(progress.requiredMonthly)} a month to finish on time.
        </p>
      )}

      <div className="mt-auto space-y-3">
        <div className="flex space-x-2">
          <input
            type="number"
            min="0"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Amount"
            aria-label={`Amount for ${goal.name}`}
            className="field"
            disabled={isBusy}
          />
          <button
            type="button"
            onClick={() => moveMoney('contribution')}
            disabled={isBusy}
            className="px-3 py-1 bg-secondary text-white rounded-lg hover:bg-opacity-90 transition-colors disabled:opacity-50"
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => moveMoney('withdrawal')}
            disabled={isBusy}
            className="px-3 py-1 border border-border text-text-light rounded-lg hover:bg-surface-dark transition-colors disabled:opacity-50"
          >
            Withdraw
          </button>
        </div>

        {goal.recentMovements?.length > 0 && (
          <ul className="text-xs text-text-muted space-y-1">
            {goal.recentMovements.slice(0, 3).map((movement) => (
              <li key={movement.requestId}>
                {movement.type === 'withdrawal' ? 'Withdrew' : 'Added'} {formatCurrency(movement.amount)} on{' '}
                {new Date(movement.createdAt).toLocaleDateString()}
              </li>
            ))}
          </ul>
        )}

        <div className="flex gap-4 text-xs">
          <button type="button" onClick={startEdit} disabled={isBusy} className="text-primary hover:underline disabled:opacity-50">
            Edit
          </button>
          <button type="button" onClick={removeGoal} disabled={isBusy} className="text-danger hover:underline disabled:opacity-50">
            Delete
          </button>
        </div>
      </div>
    </div>
  );
};

const GoalsPage = () => {
  const [goals, setGoals] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [isCreating, setIsCreating] = useState(false);
  const [formData, setFormData] = useState({ name: '', targetAmount: '', deadline: '' });

  const fetchGoals = useCallback(async () => {
    try {
      const { data } = await api.get('/api/goals');
      setGoals(Array.isArray(data) ? data : []);
      setLoadError(null);
    } catch (error) {
      console.error('Failed to fetch goals', error);
      setLoadError(getApiErrorMessage(error, 'Could not load your goals.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  const createGoal = async (e) => {
    e.preventDefault();

    const name = formData.name.trim();
    const targetAmount = parsePositiveAmount(formData.targetAmount);

    if (!name) {
      toast.error('Goal name is required.');
      return;
    }

    if (targetAmount === null) {
      toast.error('Enter a target amount greater than zero.');
      return;
    }

    setIsCreating(true);
    try {
      await api.post('/api/goals', {
        name,
        targetAmount,
        deadline: formData.deadline || undefined,
      });
      toast.success('Goal created');
      setFormData({ name: '', targetAmount: '', deadline: '' });
      fetchGoals();
    } catch (error) {
      console.error('Failed to create goal', error);
      toast.error(getApiErrorMessage(error, 'Could not create goal.'));
    } finally {
      setIsCreating(false);
    }
  };

  useEffect(() => {
    fetchGoals();
  }, [fetchGoals]);

  if (isLoading) return <Spinner />;

  return (
    <motion.div className="container mx-auto p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <h1 className="text-4xl font-bold text-text-light my-6">Savings Goals</h1>

      <motion.div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl mb-8">
        <form onSubmit={createGoal} className="grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
          <div className="md:col-span-2">
            <label className="block text-sm font-medium text-text-muted mb-1">Goal Name</label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="e.g., New Laptop"
              className="field"
              maxLength={100}
              required
              disabled={isCreating}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Target Amount (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={formData.targetAmount}
              onChange={(e) => setFormData({ ...formData, targetAmount: e.target.value })}
              placeholder="e.g., 2000"
              className="field"
              required
              disabled={isCreating}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Target Date (optional)</label>
            <input
              type="date"
              min={todayInputValue()}
              value={formData.deadline}
              onChange={(e) => setFormData({ ...formData, deadline: e.target.value })}
              className="field"
              disabled={isCreating}
            />
          </div>
          <button
            type="submit"
            disabled={isCreating}
            className="w-full py-2 bg-primary text-white font-bold rounded-lg hover:bg-primary-hover shadow-lg disabled:opacity-50"
          >
            {isCreating ? 'Creating...' : 'Create Goal'}
          </button>
        </form>
      </motion.div>

      {loadError ? (
        <div className="text-center py-10">
          <p className="text-danger mb-3">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              fetchGoals();
            }}
            className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover"
          >
            Try again
          </button>
        </div>
      ) : goals.length === 0 ? (
        <p className="text-text-muted">You haven't set any goals yet. Use the form above to create one!</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {goals.map((goal) => (
            <GoalCard key={goal._id} goal={goal} onChanged={fetchGoals} />
          ))}
        </div>
      )}
    </motion.div>
  );
};

export default GoalsPage;
