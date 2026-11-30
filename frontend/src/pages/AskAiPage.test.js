import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import toast from 'react-hot-toast';

import AskAiPage from './AskAiPage';
import { api } from '../config/api';

jest.mock('../config/api', () => ({
  api: { post: jest.fn() },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { error: jest.fn() },
}));

const askQuestion = (text) => {
  fireEvent.change(screen.getByPlaceholderText(/Ask about your spending/i), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: /send question/i }));
};

beforeEach(() => {
  jest.clearAllMocks();
  Element.prototype.scrollIntoView = jest.fn();
});

describe('AskAiPage', () => {
  it('shows the greeting and an explanation of the data limits before any question is asked', () => {
    render(<AskAiPage />);

    expect(screen.getByText(/Hi! I'm Veritas/)).toBeInTheDocument();
    expect(screen.getByText(/Live bank balances and market prices are not tracked/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send question/i })).toBeDisabled();
  });

  it('sends the trimmed question and shows the Gemini answer', async () => {
    api.post.mockResolvedValue({ data: { response: 'Your expenses are ₹20,000.', source: 'gemini' } });
    render(<AskAiPage />);

    askQuestion('  How much did I spend?  ');

    expect(await screen.findByText('Your expenses are ₹20,000.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith(
      '/api/ai/ask',
      { userPrompt: 'How much did I spend?' },
      { timeout: 15000 }
    );
  });

  it('shows the fallback notice from the smart engine answer', async () => {
    api.post.mockResolvedValue({
      data: {
        response: 'No budgets are set.',
        source: 'smart-engine',
        notice: 'Live AI is busy right now, so this answer is built from your financial data.',
      },
    });
    render(<AskAiPage />);

    askQuestion('Budget check');

    expect(await screen.findByText('Live AI is busy right now, so this answer is built from your financial data.')).toBeInTheDocument();
  });

  it('does not send an empty or whitespace-only question', () => {
    render(<AskAiPage />);

    fireEvent.change(screen.getByPlaceholderText(/Ask about your spending/i), { target: { value: '   ' } });
    fireEvent.submit(screen.getByPlaceholderText(/Ask about your spending/i).closest('form'));

    expect(api.post).not.toHaveBeenCalled();
  });

  it('caps the input at the backend question limit', () => {
    render(<AskAiPage />);

    expect(screen.getByPlaceholderText(/Ask about your spending/i)).toHaveAttribute('maxLength', '2000');
  });

  it('shows a thinking state with a live region while the request is pending', async () => {
    let resolveRequest;
    api.post.mockReturnValue(new Promise((resolve) => { resolveRequest = resolve; }));
    render(<AskAiPage />);

    askQuestion('Check upcoming bills');

    expect(await screen.findByRole('status')).toHaveTextContent('Veritas is thinking...');
    expect(screen.getByPlaceholderText(/Ask about your spending/i)).toBeDisabled();

    resolveRequest({ data: { response: 'No upcoming bills are recorded.', source: 'smart-engine' } });
    expect(await screen.findByText('No upcoming bills are recorded.')).toBeInTheDocument();
  });

  it('explains a timeout and offers to retry the same question', async () => {
    api.post.mockRejectedValueOnce({ code: 'ECONNABORTED' });
    api.post.mockResolvedValueOnce({ data: { response: 'Here you go.', source: 'gemini' } });
    render(<AskAiPage />);

    askQuestion('Summary?');

    expect(await screen.findByText(/took too long to respond/)).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('took too long'));

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByText('Here you go.')).toBeInTheDocument();
    expect(api.post).toHaveBeenLastCalledWith('/api/ai/ask', { userPrompt: 'Summary?' }, { timeout: 15000 });
    expect(screen.getAllByText('Summary?')).toHaveLength(1);
  });

  it('uses the backend rate-limit message for 429 responses', async () => {
    api.post.mockRejectedValue({ response: { status: 429, data: { message: 'Too many AI requests. Please slow down.' } } });
    render(<AskAiPage />);

    askQuestion('Hello');

    expect(await screen.findByText('Too many AI requests. Please slow down.')).toBeInTheDocument();
  });

  it('explains network failures separately from server errors', async () => {
    api.post.mockRejectedValue({ message: 'Network Error' });
    render(<AskAiPage />);

    askQuestion('Hello');

    expect(await screen.findByText(/Can't reach Veritas right now/)).toBeInTheDocument();
  });

  it('shows the server message for validation and server errors', async () => {
    api.post.mockRejectedValue({ response: { status: 500, data: { message: 'AI is temporarily unavailable. Please try again later.' } } });
    render(<AskAiPage />);

    askQuestion('Hello');

    expect(await screen.findByText('AI is temporarily unavailable. Please try again later.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('sends a quick ask as a question', async () => {
    api.post.mockResolvedValue({ data: { response: 'Bills look fine.', source: 'smart-engine' } });
    render(<AskAiPage />);

    fireEvent.click(screen.getByRole('button', { name: /Check upcoming bills/i }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/api/ai/ask',
      { userPrompt: 'Check upcoming bills' },
      { timeout: 15000 }
    ));
    expect(await screen.findByText('Bills look fine.')).toBeInTheDocument();
  });
});
