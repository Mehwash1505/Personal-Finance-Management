import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import toast from 'react-hot-toast';

import BillsPage from './BillsPage';
import { api } from '../config/api';

jest.mock('../config/api', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn() },
}));

const overdueBill = {
  _id: 'b1',
  name: 'Electricity',
  amount: 1250.5,
  category: 'Utilities',
  dueDate: '2000-01-15T00:00:00.000Z',
  dueDateKey: '2000-01-15',
  isRecurring: false,
  isPaid: false,
  paidAt: null,
  status: 'overdue',
};

const upcomingBill = {
  _id: 'b2',
  name: 'Netflix',
  amount: 199,
  category: 'Subscriptions',
  dueDate: '2999-01-15T00:00:00.000Z',
  dueDateKey: '2999-01-15',
  isRecurring: false,
  isPaid: false,
  paidAt: null,
  status: 'upcoming',
};

const paidBill = {
  _id: 'b3',
  name: 'Rent',
  amount: 900,
  category: 'Housing',
  dueDate: '2026-01-04T18:30:00.000Z',
  dueDateKey: '2026-01-05',
  isRecurring: false,
  isPaid: true,
  paidAt: '2026-01-04T10:00:00.000Z',
  status: 'paid',
};

const summary = {
  upcomingCount: 1,
  upcomingTotal: 199,
  overdueCount: 1,
  overdueTotal: 1250.5,
  paidCount: 1,
  paidTotal: 900,
};

const useBills = (bills = [overdueBill, upcomingBill, paidBill]) => {
  api.get.mockResolvedValue({ data: { bills, summary } });
};

const billRow = (name) => screen.getByText(name).closest('li');

beforeEach(() => {
  jest.clearAllMocks();
  window.confirm = jest.fn(() => true);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('BillsPage', () => {
  it('shows overdue, upcoming and paid totals with every bill', async () => {
    useBills();

    render(<BillsPage />);

    expect(await screen.findByText('Netflix')).toBeInTheDocument();
    expect(screen.getAllByText('₹1,250.50').length).toBeGreaterThan(1);
    expect(screen.getAllByText('₹199.00').length).toBeGreaterThan(1);
    expect(screen.getAllByText('₹900.00').length).toBeGreaterThan(1);
    expect(within(billRow('Electricity')).getByText(/Overdue/)).toBeInTheDocument();
    expect(within(billRow('Rent')).getByText(/^Paid on/)).toBeInTheDocument();
  });

  it('filters the list by status', async () => {
    useBills();

    render(<BillsPage />);
    await screen.findByText('Netflix');

    fireEvent.click(screen.getByRole('tab', { name: 'Overdue' }));

    expect(screen.getByText('Electricity')).toBeInTheDocument();
    expect(screen.queryByText('Netflix')).not.toBeInTheDocument();
    expect(screen.queryByText('Rent')).not.toBeInTheDocument();
  });

  it('shows the empty state when no bills exist', async () => {
    api.get.mockResolvedValue({
      data: {
        bills: [],
        summary: { upcomingCount: 0, upcomingTotal: 0, overdueCount: 0, overdueTotal: 0, paidCount: 0, paidTotal: 0 },
      },
    });

    render(<BillsPage />);

    expect(await screen.findByText(/No bills yet/)).toBeInTheDocument();
  });

  it('shows a load error with a retry that reloads the list', async () => {
    api.get.mockRejectedValueOnce({ response: { data: { message: 'Failed to load bills' } } });

    render(<BillsPage />);

    expect(await screen.findByText('Failed to load bills')).toBeInTheDocument();

    useBills([upcomingBill]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Netflix')).toBeInTheDocument();
  });

  it('marks an unpaid bill as paid and refreshes the list', async () => {
    useBills();
    api.put.mockResolvedValue({ data: {} });

    render(<BillsPage />);
    await screen.findByText('Netflix');

    fireEvent.click(within(billRow('Netflix')).getByRole('button', { name: 'Mark paid' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/bills/b2/payment', { isPaid: true }));
    expect(toast.success).toHaveBeenCalledWith('Marked as paid');
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  it('marks a paid bill as unpaid', async () => {
    useBills();
    api.put.mockResolvedValue({ data: {} });

    render(<BillsPage />);
    await screen.findByText('Rent');

    fireEvent.click(within(billRow('Rent')).getByRole('button', { name: 'Mark unpaid' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/bills/b3/payment', { isPaid: false }));
  });

  it('reports a duplicate payment from the server and refreshes instead of applying it again', async () => {
    useBills();
    api.put.mockRejectedValue({
      response: { status: 409, data: { message: 'This bill is already marked as paid' } },
    });

    render(<BillsPage />);
    await screen.findByText('Netflix');

    fireEvent.click(within(billRow('Netflix')).getByRole('button', { name: 'Mark paid' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This bill is already marked as paid'));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  it('adds a bill after validating the amount', async () => {
    useBills();
    api.post.mockResolvedValue({ data: {} });

    const { container } = render(<BillsPage />);
    await screen.findByText('Netflix');
    const dateInput = container.querySelector('input[type="date"]');

    fireEvent.change(screen.getByPlaceholderText('e.g., Netflix'), { target: { value: 'Gym' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., 199'), { target: { value: '10.555' } });
    fireEvent.change(dateInput, { target: { value: '2027-03-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Bill' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/two decimals/)));
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('e.g., 199'), { target: { value: '999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Bill' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/api/bills', {
        name: 'Gym',
        amount: 999,
        category: 'Utilities',
        dueDate: '2027-03-01',
      })
    );
  });

  it('deletes a bill only after confirmation', async () => {
    useBills();
    api.delete.mockResolvedValue({ data: {} });

    render(<BillsPage />);
    await screen.findByText('Netflix');

    fireEvent.click(within(billRow('Netflix')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/bills/b2'));
  });
});
