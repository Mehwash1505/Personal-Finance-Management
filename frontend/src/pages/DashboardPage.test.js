import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';

import DashboardPage from './DashboardPage';
import { api } from '../config/api';
import { formatCurrency } from '../utils/currency';

jest.mock('../config/api', () => ({
  api: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('react-plaid-link', () => ({
  usePlaidLink: () => ({ open: jest.fn(), ready: false }),
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() },
}));

jest.mock('../components/Spinner', () => () => require('react').createElement('div', null, 'Loading spinner'));
jest.mock('../components/BudgetForm', () => () => null);
jest.mock('../components/ManualTransactionForm', () => () => null);
jest.mock('../components/LinkBankAccountModal', () => () => null);
jest.mock('../components/SmartInsights', () => () => null);
jest.mock('../components/NetWorth', () => ({ bankStatus }) =>
  require('react').createElement('div', null, `NetWorth:${bankStatus}`)
);
jest.mock('../components/FinancialHealthScore', () => ({ rangeKey }) =>
  require('react').createElement('div', null, `Health:${rangeKey}`)
);

const UNAVAILABLE_TITLE = 'Bank transactions are unavailable right now.';
const ERROR_MESSAGE = 'Dashboard figures could not be loaded. Try again shortly.';

const basePayload = {
  plaidLinked: true,
  bankStatus: 'available',
  range: { key: 'all', start: null, end: null },
  budgetPeriod: { key: '2026-06', start: '2026-06-01', end: '2026-06-30' },
  totals: { income: 5000, expenses: 1200, netCashFlow: 3800, savingsRate: 76 },
  categories: [
    { name: 'FOOD_AND_DRINK', value: 800 },
    { name: 'RENT_AND_UTILITIES', value: 400 },
  ],
  budgets: [],
  monthly: [{ month: 'Jun 2026', Income: 5000, Expenses: 1200, Net: 3800 }],
  transactions: [
    { id: 'pay', name: 'Acme Payroll', amount: 5000, type: 'income', category: 'Salary', date: '2026-06-01', source: 'manual' },
    { id: 'bb', name: 'BigBasket', amount: 800, type: 'expense', category: 'FOOD_AND_DRINK', date: '2026-06-10', source: 'plaid' },
  ],
};

const emptyPayload = {
  ...basePayload,
  bankStatus: 'not_linked',
  plaidLinked: false,
  totals: { income: 0, expenses: 0, netCashFlow: 0, savingsRate: null },
  categories: [],
  monthly: [],
  transactions: [],
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>
  );

const kpi = (label) => screen.getByText(label, { selector: 'p' }).nextElementSibling;

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  api.post.mockResolvedValue({ data: { link_token: 'link-sandbox' } });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('DashboardPage figures', () => {
  it('shows the loading state until the dashboard response arrives', () => {
    api.get.mockReturnValue(new Promise(() => {}));

    renderPage();

    expect(screen.getByText('Loading spinner')).toBeInTheDocument();
  });

  it('renders KPIs exactly as the backend totals report them', async () => {
    api.get.mockResolvedValue({ data: basePayload });

    renderPage();
    await screen.findByRole('heading', { name: 'Dashboard' });

    expect(kpi('Net Cash Flow')).toHaveTextContent(formatCurrency(3800));
    expect(kpi('Income')).toHaveTextContent(formatCurrency(5000));
    expect(kpi('Expenses')).toHaveTextContent(formatCurrency(1200));
    expect(kpi('Savings Rate')).toHaveTextContent('76.0%');
  });

  it('shows category totals that add up to the expense total', async () => {
    api.get.mockResolvedValue({ data: basePayload });

    renderPage();
    await screen.findByRole('heading', { name: 'Dashboard' });

    expect(screen.getByText(`${formatCurrency(1200)} total`)).toBeInTheDocument();
  });

  it('lists recent transactions with signed amounts', async () => {
    api.get.mockResolvedValue({ data: basePayload });

    renderPage();
    await screen.findByRole('heading', { name: 'Dashboard' });

    expect(screen.getByText('Acme Payroll')).toBeInTheDocument();
    expect(screen.getByText(`+${formatCurrency(5000)}`)).toBeInTheDocument();
    expect(screen.getByText(`-${formatCurrency(800)}`)).toBeInTheDocument();
  });

  it('shows empty states when the period has no activity', async () => {
    api.get.mockResolvedValue({ data: emptyPayload });

    renderPage();
    await screen.findByRole('heading', { name: 'Dashboard' });

    expect(screen.getByText('No expenses in this period.')).toBeInTheDocument();
    expect(screen.getByText('No transactions in this period.')).toBeInTheDocument();
    expect(kpi('Net Cash Flow')).toHaveTextContent(formatCurrency(0));
    expect(kpi('Savings Rate')).toHaveTextContent('—');
  });
});

describe('DashboardPage date range', () => {
  it('refetches once with the chosen range and passes it to the health panel', async () => {
    api.get.mockResolvedValue({ data: basePayload });

    renderPage();
    await screen.findByRole('heading', { name: 'Dashboard' });
    expect(screen.getByText('Health:all')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Last 3 Months' }));

    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith('/api/plaid/dashboard', { params: { range: 'last-3-months' } })
    );
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Health:last-3-months')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Last 3 Months' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows an updating indicator while a range switch is in flight', async () => {
    api.get.mockResolvedValueOnce({ data: basePayload });

    renderPage();
    await screen.findByRole('heading', { name: 'Dashboard' });

    api.get.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'This Month' }));

    expect(await screen.findByText('Updating...')).toBeInTheDocument();
  });
});

describe('DashboardPage bank status', () => {
  it('flags every figure as incomplete when Plaid is unavailable', async () => {
    api.get.mockResolvedValue({ data: { ...basePayload, bankStatus: 'unavailable' } });

    renderPage();

    expect(await screen.findByText(UNAVAILABLE_TITLE)).toBeInTheDocument();
    expect(screen.getAllByText('Incomplete (bank data unavailable)')).toHaveLength(4);
    expect(screen.getByText('NetWorth:unavailable')).toBeInTheDocument();
  });

  it('explains manual-only figures without a bank warning when no bank is linked', async () => {
    api.get.mockResolvedValue({ data: emptyPayload });

    renderPage();
    await screen.findByRole('heading', { name: 'Dashboard' });

    expect(screen.getByText(/Showing manual transactions only/)).toBeInTheDocument();
    expect(screen.queryByText(UNAVAILABLE_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByText('Incomplete (bank data unavailable)')).not.toBeInTheDocument();
    expect(screen.getByText('NetWorth:not_linked')).toBeInTheDocument();
  });
});

describe('DashboardPage errors', () => {
  it('shows an error alert and retries the same range on Try again', async () => {
    api.get
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ data: basePayload });

    renderPage();

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(ERROR_MESSAGE)).toBeInTheDocument();

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(kpi('Income')).toHaveTextContent(formatCurrency(5000)));
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.get).toHaveBeenLastCalledWith('/api/plaid/dashboard', { params: { range: 'all' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
