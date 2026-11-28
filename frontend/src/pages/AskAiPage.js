import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { PaperAirplaneIcon } from '@heroicons/react/24/solid';
import toast from 'react-hot-toast';
import { api } from '../config/api';

const INPUT_CLASS =
  'flex-1 bg-slate-900/90 text-slate-100 placeholder-slate-400 border border-slate-700 rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500';

const AskAiPage = () => {
  const [messages, setMessages] = useState([
    { from: 'ai', text: "Hi! I'm Veritas, your financial advisor. How can I help you today?" }
  ]);
  const [prompt, setPrompt] = useState('');
  const [isReplying, setIsReplying] = useState(false);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const question = prompt.trim();
    if (!question || isReplying) return;

    setMessages(prev => [...prev, { from: 'user', text: question }]);
    setPrompt('');
    setIsReplying(true);

    try {
      const { data } = await api.post('/api/ai/ask', { userPrompt: question });

      setMessages(prev => [
        ...prev,
        { from: 'ai', text: data.response, notice: data.notice },
      ]);
    } catch (error) {
      const serverMessage = error.response?.data?.message || 'Sorry, I am having trouble connecting right now.';
      toast.error(serverMessage);
      setMessages(prev => [...prev, { from: 'ai', text: serverMessage }]);
    } finally {
      setIsReplying(false);
    }
  };

  return (
    <motion.div
      className="container mx-auto p-4 flex flex-col h-[calc(100vh-100px)]"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }}
    >
      <h1 className="text-4xl font-bold text-text-light my-6">Ask Veritas (AI Advisor)</h1>

      <div className="flex-1 overflow-y-auto space-y-4 p-4 bg-surface/80 backdrop-blur-xl border border-border rounded-xl shadow-2xl">
        {messages.map((msg, index) => (
          <div key={index} className={`flex ${msg.from === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-lg p-3 rounded-xl shadow whitespace-pre-line ${
                msg.from === 'user'
                ? 'bg-primary text-white'
                : 'bg-surface-dark text-text-light'
              }`}
            >
              {msg.text}
              {msg.notice && <p className="mt-2 text-xs text-text-muted">{msg.notice}</p>}
            </div>
          </div>
        ))}
        {isReplying && (
          <div className="flex justify-start">
            <div className="max-w-lg p-3 rounded-xl bg-surface-dark text-text-muted">
              Veritas is typing...
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <form onSubmit={handleSubmit} className="mt-6 flex items-center space-x-2">
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ask about your spending, budgets, or how to save..."
          className={INPUT_CLASS}
          disabled={isReplying}
        />
        <button
          type="submit"
          className="bg-primary text-white p-3 rounded-lg hover:bg-primary-hover disabled:opacity-50"
          disabled={!prompt.trim() || isReplying}
        >
          <PaperAirplaneIcon className="w-6 h-6" />
        </button>
      </form>
    </motion.div>
  );
};

export default AskAiPage;
