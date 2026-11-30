import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { PaperAirplaneIcon, SparklesIcon } from '@heroicons/react/24/solid';
import toast from 'react-hot-toast';
import { api } from '../config/api';

const REQUEST_TIMEOUT_MS = 15000;
const MAX_QUESTION_LENGTH = 2000;

const QUICK_ASKS = [
  'Analyze my spending this month',
  'How can I save more?',
  'Review my linked bank balance',
  'Check upcoming bills',
];

const AskAiPage = () => {
  const [messages, setMessages] = useState([
    { from: 'ai', text: "Hi! I'm Veritas, your financial advisor. Ask me anything about your money." },
  ]);
  const [prompt, setPrompt] = useState('');
  const [isReplying, setIsReplying] = useState(false);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isReplying]);

  const getErrorText = (error) => {
    if (error.code === 'ECONNABORTED') {
      return 'Veritas took too long to respond. Please try again in a moment.';
    }
    if (!error.response) {
      return "Can't reach Veritas right now. Check your connection and try again.";
    }
    if (error.response.status === 429) {
      return error.response.data?.message || 'You are asking too quickly. Please wait a minute and try again.';
    }
    return error.response.data?.message || 'Sorry, I am having trouble connecting right now.';
  };

  const requestAnswer = async (question) => {
    setIsReplying(true);

    try {
      const { data } = await api.post(
        '/api/ai/ask',
        { userPrompt: question },
        { timeout: REQUEST_TIMEOUT_MS }
      );

      setMessages((prev) => [
        ...prev,
        { from: 'ai', text: data.response, notice: data.notice, source: data.source },
      ]);
    } catch (error) {
      const text = getErrorText(error);
      toast.error(text);
      setMessages((prev) => [...prev, { from: 'ai', text, error: true, question }]);
    } finally {
      setIsReplying(false);
    }
  };

  const sendQuestion = (text) => {
    const question = text.trim();
    if (!question || isReplying) return;

    setMessages((prev) => [...prev, { from: 'user', text: question }]);
    setPrompt('');
    requestAnswer(question);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendQuestion(prompt);
  };

  return (
    <motion.div
      className="container mx-auto flex h-[calc(100vh-120px)] max-w-4xl flex-col px-2 py-6"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
    >
      <div className="mb-4">
        <h1 className="text-3xl font-bold tracking-tight text-text-light">Ask Veritas</h1>
        <p className="text-sm text-text-muted">Your AI advisor, grounded in your own balances and spending.</p>
      </div>

      <div className="card flex flex-1 flex-col overflow-hidden">
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {messages.map((msg, index) => (
            <div key={index} className={`flex items-end gap-2 ${msg.from === 'user' ? 'justify-end' : 'justify-start'}`}>
              {msg.from === 'ai' && (
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-indigo-600 text-xs font-bold text-white">
                  V
                </span>
              )}
              <div
                className={`max-w-[80%] whitespace-pre-line rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm ${
                  msg.from === 'user'
                    ? 'rounded-br-sm bg-indigo-600 text-white'
                    : msg.error
                      ? 'rounded-bl-sm border border-rose-500/40 bg-rose-500/10 text-rose-200'
                      : 'rounded-bl-sm bg-surface-dark text-text-light'
                }`}
              >
                {msg.text}
                {msg.notice && <p className="mt-2 text-xs text-text-muted">{msg.notice}</p>}
                {msg.error && msg.question && (
                  <button
                    type="button"
                    disabled={isReplying}
                    onClick={() => requestAnswer(msg.question)}
                    className="mt-2 text-xs font-semibold text-rose-100 underline-offset-2 hover:underline disabled:opacity-50"
                  >
                    Try again
                  </button>
                )}
              </div>
            </div>
          ))}

          {isReplying && (
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-indigo-600 text-xs font-bold text-white">
                V
              </span>
              <div role="status" aria-live="polite" className="rounded-2xl rounded-bl-sm bg-surface-dark px-4 py-3 text-sm text-text-muted">
                <span className="animate-pulse">Veritas is thinking...</span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="border-t border-border p-4">
          <div className="mb-3 flex flex-wrap gap-2">
            {QUICK_ASKS.map((item) => (
              <button
                key={item}
                type="button"
                disabled={isReplying}
                onClick={() => sendQuestion(item)}
                className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 transition-colors hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:bg-indigo-500/20"
              >
                <SparklesIcon className="h-3.5 w-3.5" />
                {item}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask about your spending, budgets, goals, bills or investments..."
              aria-label="Your question"
              maxLength={MAX_QUESTION_LENGTH}
              className="field"
              disabled={isReplying}
            />
            <button
              type="submit"
              aria-label="Send question"
              className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl bg-primary text-white shadow-sm transition-colors hover:bg-primary-hover disabled:opacity-50"
              disabled={!prompt.trim() || isReplying}
            >
              <PaperAirplaneIcon className="h-5 w-5" />
            </button>
          </form>
          <p className="mt-2 text-xs text-text-muted">
            Answers use only the transactions, budgets, goals, bills and holdings recorded in Veritas. Live bank balances and market prices are not tracked.
          </p>
        </div>
      </div>
    </motion.div>
  );
};

export default AskAiPage;
