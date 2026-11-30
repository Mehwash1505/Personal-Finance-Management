import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import toast from 'react-hot-toast';

import GoalsPage from './GoalsPage';
import { api } from '../config/api';

jest.mock('../config/api', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn() },
}));

const laptopGoal = {
  _id: 'goal-1',
  name: 'Laptop',
  targetAmount: 2000,
  currentAmount: 300,
  deadline: '2026-12-31T00:00:00.000Z',
  recentMovements: [
    { type: 'contribution', amount: 300, requestId: 'seed-request-1', createdAt: '2026-06-01T00:00:00.000Z' },
  ],
  progress: {
    targetAmount: 2000,
    currentAmount: 300,
    remaining: 1700,
    percentComplete: 15,
    deadline: '2026-12-31',
    daysLeft: 199,
    expectedAmount: 900,
    requiredMonthly: 242.86,
    status: 'behind',
  },
};

const emptyGoalPayload = { data: [] };

const renderPage = () => render(<GoalsPage />);

beforeEach(() => {
  jest.clearAllMocks();
  window.confirm = jest.fn(() => true);
  jest.spyOn(console, 'error').mockImplementation(() => {});
  api.get.mockResolvedValue({ data: [laptopGoal] });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('GoalsPage display', () => {
  it('shows saved amount, status, and the monthly saving needed to finish on time', async () => {
    renderPage();

    expect(await screen.findByText('Behind schedule')).toBeInTheDocument();
    expect(screen.getByText('15% complete · ₹1,700.00 to go · 199 days left')).toBeInTheDocument();
    expect(screen.getByText('Save ₹242.86 a month to finish on time.')).toBeInTheDocument();
    expect(screen.getByText('Added ₹300.00 on ' + new Date('2026-06-01T00:00:00.000Z').toLocaleDateString())).toBeInTheDocument();
  });

  it('shows an empty state when there are no goals', async () => {
    api.get.mockResolvedValue(emptyGoalPayload);

    renderPage();

    expect(await screen.findByText(/You haven't set any goals yet/)).toBeInTheDocument();
  });

  it('shows an error with retry when goals cannot be loaded, and retry reloads them', async () => {
    api.get.mockRejectedValueOnce({ response: { status: 500, data: { message: 'Failed to load goals' } } });

    renderPage();

    expect(await screen.findByText('Failed to load goals')).toBeInTheDocument();

    api.get.mockResolvedValueOnce({ data: [laptopGoal] });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Laptop')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
  });
});

describe('GoalsPage contributions and withdrawals', () => {
  it('adds savings with an amount and a request id, then refreshes the goal', async () => {
    api.post.mockResolvedValue({ data: laptopGoal });
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.change(screen.getByLabelText('Amount for Laptop'), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(api.post).toHaveBeenCalledWith('/api/goals/goal-1/contributions', {
      amount: 250,
      requestId: expect.stringMatching(/^[\w-]{8,100}$/),
    });
    expect(toast.success).toHaveBeenCalledWith('Savings added');
  });

  it('withdraws savings through the withdrawal endpoint', async () => {
    api.post.mockResolvedValue({ data: laptopGoal });
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.change(screen.getByLabelText('Amount for Laptop'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0][0]).toBe('/api/goals/goal-1/withdrawals');
    expect(api.post.mock.calls[0][1]).toMatchObject({ amount: 100 });
  });

  it('shows the server reason when a withdrawal exceeds the saved balance', async () => {
    api.post.mockRejectedValue({
      response: { status: 409, data: { message: 'Withdrawal exceeds the amount saved in this goal' } },
    });
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.change(screen.getByLabelText('Amount for Laptop'), { target: { value: '999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Withdrawal exceeds the amount saved in this goal')
    );
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('reuses the same request id when a failed server response is retried, so money is not moved twice', async () => {
    api.post
      .mockRejectedValueOnce({ response: { status: 500, data: { message: 'Server Error' } } })
      .mockResolvedValueOnce({ data: laptopGoal });
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.change(screen.getByLabelText('Amount for Laptop'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));

    const [first, second] = api.post.mock.calls.map((call) => call[1].requestId);
    expect(first).toBe(second);
  });

  it('uses a new request id after a definitive rejection', async () => {
    api.post
      .mockRejectedValueOnce({ response: { status: 409, data: { message: 'Not enough' } } })
      .mockResolvedValueOnce({ data: laptopGoal });
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.change(screen.getByLabelText('Amount for Laptop'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));

    const [first, second] = api.post.mock.calls.map((call) => call[1].requestId);
    expect(first).not.toBe(second);
  });

  it('rejects an invalid amount without calling the API', async () => {
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.change(screen.getByLabelText('Amount for Laptop'), { target: { value: '10.555' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(api.post).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Enter an amount greater than zero, with at most two decimals.');
  });
});

describe('GoalsPage goal management', () => {
  it('creates a goal without a target date when the date is left empty', async () => {
    api.post.mockResolvedValue({ data: laptopGoal });
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.change(screen.getByPlaceholderText('e.g., New Laptop'), { target: { value: 'Bike' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., 2000'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Goal' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/api/goals', { name: 'Bike', targetAmount: 500, deadline: undefined });
  });

  it('rejects a new goal with a zero target before calling the API', async () => {
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.change(screen.getByPlaceholderText('e.g., New Laptop'), { target: { value: 'Bike' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., 2000'), { target: { value: '0' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Create Goal' }).closest('form'));

    expect(api.post).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Enter a target amount greater than zero.');
  });

  it('edits a goal and clears the deadline when the date is removed', async () => {
    api.put.mockResolvedValue({ data: laptopGoal });
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByDisplayValue('Laptop'), { target: { value: 'Laptop Pro' } });
    fireEvent.change(screen.getByDisplayValue('2000'), { target: { value: '2500' } });
    fireEvent.change(screen.getByDisplayValue('2026-12-31'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put).toHaveBeenCalledWith('/api/goals/goal-1', {
      name: 'Laptop Pro',
      targetAmount: 2500,
      deadline: null,
    });
  });

  it('deletes a goal after confirmation', async () => {
    api.delete.mockResolvedValue({ data: { message: 'Goal deleted' } });
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/goals/goal-1'));
    expect(toast.success).toHaveBeenCalledWith('Goal deleted');
  });

  it('keeps the goal when deletion is cancelled', async () => {
    window.confirm = jest.fn(() => false);
    renderPage();

    await screen.findByText('Laptop');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(api.delete).not.toHaveBeenCalled();
  });
});
