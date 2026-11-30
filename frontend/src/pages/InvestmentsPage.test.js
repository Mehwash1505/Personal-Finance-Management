import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import toast from 'react-hot-toast';

import InvestmentsPage from './InvestmentsPage';
import { api } from '../config/api';

jest.mock('../config/api', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn() },
}));

const pricedHolding = {
  _id: 'h1',
  name: 'Infosys',
  symbol: 'INFY',
  assetType: 'stock',
  quantity: 10,
  purchasePrice: 1000,
  currentPrice: 1200,
  priceUpdatedAt: null,
  priceStatus: 'available',
  investedAmount: 10000,
  currentValue: 12000,
  profitLoss: 2000,
  profitLossPercent: 20,
};

const unpricedHolding = {
  _id: 'h2',
  name: 'Sovereign Gold Bond',
  symbol: null,
  assetType: 'gold',
  quantity: 5,
  purchasePrice: 6000,
  currentPrice: null,
  priceUpdatedAt: null,
  priceStatus: 'unavailable',
  investedAmount: 30000,
  currentValue: null,
  profitLoss: null,
  profitLossPercent: null,
};

const portfolioSummary = {
  holdingCount: 2,
  pricedCount: 1,
  unpricedCount: 1,
  totalInvested: 40000,
  pricedInvested: 10000,
  currentValue: 12000,
  profitLoss: 2000,
  profitLossPercent: 20,
  allocation: [{ assetType: 'stock', value: 12000, percent: 100 }],
};

const useInvestments = (holdings, summary) => {
  api.get.mockImplementation((url) => {
    if (url === '/api/investments') return Promise.resolve({ data: { holdings, summary } });
    if (url === '/api/plaid/investments') return Promise.reject(new Error('Plaid not linked'));
    return Promise.reject(new Error(`Unexpected GET ${url}`));
  });
};

const renderPage = () => render(<InvestmentsPage />);

beforeEach(() => {
  jest.clearAllMocks();
  window.confirm = jest.fn(() => true);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('InvestmentsPage', () => {
  it('shows totals, profit/loss, unpriced holdings and the allocation', async () => {
    useInvestments([pricedHolding, unpricedHolding], portfolioSummary);

    renderPage();

    expect(await screen.findByText('Infosys')).toBeInTheDocument();
    expect(screen.getByText('₹40,000.00')).toBeInTheDocument();
    expect(screen.getAllByText('+₹2,000.00').length).toBeGreaterThan(0);
    expect(screen.getByText('+20.0% on priced holdings')).toBeInTheDocument();
    expect(screen.getByText('Price unavailable')).toBeInTheDocument();
    expect(screen.getByText(/1 holding has no current price/)).toBeInTheDocument();
    expect(screen.getByText('Allocation by asset type')).toBeInTheDocument();
  });

  it('shows a dash instead of a value when no holding has a price', async () => {
    useInvestments([unpricedHolding], {
      ...portfolioSummary,
      holdingCount: 1,
      pricedCount: 0,
      unpricedCount: 1,
      currentValue: 0,
      profitLoss: 0,
      profitLossPercent: null,
      allocation: [],
    });

    renderPage();

    expect(await screen.findByText('Sovereign Gold Bond')).toBeInTheDocument();
    expect(screen.getByText('Add a current price to see profit or loss')).toBeInTheDocument();
    expect(screen.queryByText('Allocation by asset type')).not.toBeInTheDocument();
  });

  it('shows the empty state when there are no holdings', async () => {
    useInvestments([], { ...portfolioSummary, holdingCount: 0, pricedCount: 0, unpricedCount: 0, allocation: [] });

    renderPage();

    expect(await screen.findByText(/haven't added any holdings yet/)).toBeInTheDocument();
  });

  it('shows an error with a retry action and reloads on retry', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/api/investments') return Promise.reject({ response: { data: { message: 'Failed to load investments' } } });
      return Promise.reject(new Error('Plaid not linked'));
    });

    renderPage();

    expect(await screen.findByText('Failed to load investments')).toBeInTheDocument();

    useInvestments([pricedHolding], portfolioSummary);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Infosys')).toBeInTheDocument();
  });

  it('keeps the page usable when linked brokerage data is unavailable', async () => {
    useInvestments([pricedHolding], portfolioSummary);

    renderPage();

    expect(await screen.findByText('Infosys')).toBeInTheDocument();
    expect(await screen.findByText(/No brokerage holdings linked/)).toBeInTheDocument();
  });

  it('adds a holding with a validated payload and refreshes the list', async () => {
    useInvestments([pricedHolding], portfolioSummary);
    api.post.mockResolvedValue({ data: {} });

    renderPage();
    await screen.findByText('Infosys');

    fireEvent.change(screen.getByPlaceholderText('e.g., Infosys Ltd'), { target: { value: '  Parag Parikh  ' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., INFY'), { target: { value: 'PPFAS' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., 12.5'), { target: { value: '12.5' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., 1450'), { target: { value: '62.1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Holding' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/api/investments', {
        name: 'Parag Parikh',
        symbol: 'PPFAS',
        assetType: 'stock',
        quantity: 12.5,
        purchasePrice: 62.1234,
        currentPrice: null,
      })
    );
    expect(toast.success).toHaveBeenCalledWith('Holding added');
  });

  it('blocks a purchase price with more than four decimals before calling the API', async () => {
    useInvestments([pricedHolding], portfolioSummary);

    renderPage();
    await screen.findByText('Infosys');

    fireEvent.change(screen.getByPlaceholderText('e.g., Infosys Ltd'), { target: { value: 'Gold ETF' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., 12.5'), { target: { value: '2' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., 1450'), { target: { value: '1.23456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Holding' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Purchase price must be/)));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('loads a holding into the form and saves an edited current price', async () => {
    useInvestments([unpricedHolding, pricedHolding], portfolioSummary);
    api.put.mockResolvedValue({ data: {} });

    renderPage();
    const row = (await screen.findByText('Sovereign Gold Bond')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));

    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Leave empty if unknown'), { target: { value: '6500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/api/investments/h2', {
        name: 'Sovereign Gold Bond',
        symbol: null,
        assetType: 'gold',
        quantity: 5,
        purchasePrice: 6000,
        currentPrice: 6500,
      })
    );
  });

  it('deletes a holding only after confirmation', async () => {
    useInvestments([pricedHolding], portfolioSummary);
    api.delete.mockResolvedValue({ data: {} });

    renderPage();
    const row = (await screen.findByText('Infosys')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/investments/h1'));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Infosys'));
  });

  it('does not delete when the user cancels the confirmation', async () => {
    useInvestments([pricedHolding], portfolioSummary);
    window.confirm = jest.fn(() => false);

    renderPage();
    const row = (await screen.findByText('Infosys')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }));

    expect(api.delete).not.toHaveBeenCalled();
  });
});
