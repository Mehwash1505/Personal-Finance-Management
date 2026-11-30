import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import TransactionsPage from './TransactionsPage';
import { api } from '../config/api';

jest.mock('../config/api', () => ({
  api: { get: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() },
}));

beforeEach(() => {
  jest.clearAllMocks();
});

describe('TransactionsPage', () => {
  it('keeps manual rows and marks bank data unavailable when Plaid is down', async () => {
    api.get.mockResolvedValue({
      data: {
        bankStatus: 'unavailable',
        transactions: [
          { id: 'm1', name: 'Monthly pay', amount: 100, type: 'income', category: 'Salary', date: '2026-11-01', source: 'manual' },
        ],
      },
    });

    render(<TransactionsPage />);

    expect(await screen.findByText('Bank transactions are unavailable right now.')).toBeInTheDocument();
    expect(screen.getByText('Monthly pay')).toBeInTheDocument();
    expect(screen.getByText(/Incomplete \(bank data unavailable\)/)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/api/transactions/ledger');
  });

  it('shows a generic error with retry when the ledger cannot be loaded', async () => {
    api.get.mockRejectedValue(new Error('network'));

    render(<TransactionsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load transactions.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('renders counted rows with editable flags and net cash flow', async () => {
    api.get.mockResolvedValue({
      data: {
        bankStatus: 'available',
        transactions: [
          { id: 'm1', name: 'Monthly pay', amount: 100, type: 'income', category: 'Salary', date: '2026-11-01', source: 'manual' },
          { id: 'p1', name: 'Coffee', amount: 40, type: 'expense', category: 'Food & Dining', date: '2026-11-10', source: 'plaid' },
        ],
      },
    });

    render(<TransactionsPage />);

    expect(await screen.findByText('Monthly pay')).toBeInTheDocument();
    expect(screen.getByText('Coffee')).toBeInTheDocument();
    expect(screen.getByText('Read-only')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
    expect(screen.getByText(/Net cash flow/)).toBeInTheDocument();
    expect(screen.getByText(new Date(2026, 10, 1).toLocaleDateString())).toBeInTheDocument();
  });
});
