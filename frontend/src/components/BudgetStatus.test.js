import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import toast from 'react-hot-toast';

import BudgetStatus from './BudgetStatus';
import { api } from '../config/api';

jest.mock('../config/api', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn() },
}));

const food = {
  category: 'FOOD_AND_DRINK',
  limit: 1000,
  spent: 420,
  remaining: 580,
  overBy: 0,
  percentUsed: 42,
  status: 'ok',
};

const dining = {
  category: 'DINING',
  limit: 500,
  spent: 650,
  remaining: 0,
  overBy: 150,
  percentUsed: 130,
  status: 'over',
};

const monthly = {
  category: 'OVERALL',
  limit: 5000,
  spent: 4600,
  remaining: 400,
  overBy: 0,
  percentUsed: 92,
  status: 'near',
};

const renderCard = (props = {}) => {
  const onChanged = jest.fn();
  render(<BudgetStatus budgets={[food, dining]} monthlyBudget={null} onChanged={onChanged} {...props} />);
  return { onChanged };
};

const categoryEditor = (label) => within(screen.getByLabelText(label).closest('form'));

beforeEach(() => {
  jest.clearAllMocks();
  window.confirm = jest.fn(() => true);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('BudgetStatus display', () => {
  it('shows remaining amount for a budget under its limit', () => {
    renderCard();

    expect(screen.getByText(/₹580\.00 left/)).toBeInTheDocument();
    expect(screen.getByText(/42% used/)).toBeInTheDocument();
  });

  it('flags overspending with the amount over the limit', () => {
    renderCard();

    expect(screen.getByText('₹150.00 over')).toBeInTheDocument();
    expect(screen.getByText('Over budget')).toBeInTheDocument();
  });

  it('shows a near-limit badge from the server status', () => {
    renderCard({ budgets: [], monthlyBudget: monthly });

    expect(screen.getByText('Near limit')).toBeInTheDocument();
    expect(screen.getByText('₹400.00 left')).toBeInTheDocument();
  });

  it('shows an empty state when no budgets exist and no monthly budget is set', () => {
    renderCard({ budgets: [] });

    expect(screen.getByText(/No category budgets set yet/)).toBeInTheDocument();
    expect(screen.getByText('Set a total spending limit for the month.')).toBeInTheDocument();
  });

  it('hides progress and explains why while bank data is unavailable', () => {
    renderCard({ unavailable: true, monthlyBudget: monthly });

    expect(screen.getAllByText('Budget progress is unavailable until bank data loads.')).toHaveLength(2);
    expect(screen.queryByText(/left/)).not.toBeInTheDocument();
  });
});

describe('BudgetStatus editing', () => {
  it('saves an edited category limit as a number and refreshes the dashboard', async () => {
    api.post.mockResolvedValue({ data: [] });
    const { onChanged } = renderCard({ budgets: [food] });

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Food And Drink limit'), { target: { value: '1200.50' } });
    fireEvent.click(categoryEditor('Food And Drink limit').getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/api/budgets', { category: 'FOOD_AND_DRINK', limit: 1200.5 });
    expect(toast.success).toHaveBeenCalledWith('Budget saved');
  });

  it('rejects a zero or malformed limit without calling the API', () => {
    renderCard({ budgets: [food] });

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Food And Drink limit'), { target: { value: '0' } });
    fireEvent.click(categoryEditor('Food And Drink limit').getByRole('button', { name: 'Save' }));

    expect(api.post).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Enter a limit greater than zero.');
  });

  it('shows the server message when saving fails', async () => {
    api.post.mockRejectedValue({ response: { status: 400, data: { message: 'Limit must be a positive amount' } } });
    const { onChanged } = renderCard({ budgets: [food] });

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Food And Drink limit'), { target: { value: '300' } });
    fireEvent.click(categoryEditor('Food And Drink limit').getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Limit must be a positive amount'));
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('sets the overall monthly budget through the monthly endpoint', async () => {
    api.put.mockResolvedValue({ data: { monthlyBudgetLimit: 7500 } });
    const { onChanged } = renderCard({ budgets: [] });

    fireEvent.change(screen.getByLabelText('Overall monthly budget amount'), { target: { value: '7500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(api.put).toHaveBeenCalledWith('/api/budgets/monthly', { limit: 7500 });
  });
});

describe('BudgetStatus deletion', () => {
  it('does nothing when the user cancels the confirmation', () => {
    window.confirm = jest.fn(() => false);
    renderCard({ budgets: [food] });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(api.delete).not.toHaveBeenCalled();
  });

  it('deletes a category budget using an encoded category and refreshes', async () => {
    api.delete.mockResolvedValue({ data: [] });
    const { onChanged } = renderCard({ budgets: [food] });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(api.delete).toHaveBeenCalledWith('/api/budgets/FOOD_AND_DRINK');
    expect(toast.success).toHaveBeenCalledWith('Budget removed');
  });

  it('reports a failed deletion without refreshing', async () => {
    api.delete.mockRejectedValue(new Error('Network Error'));
    const { onChanged } = renderCard({ budgets: [food] });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not remove budget.'));
    expect(onChanged).not.toHaveBeenCalled();
  });
});
