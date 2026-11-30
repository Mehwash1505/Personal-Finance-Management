import React, { useEffect, useState } from 'react';
import { api } from '../config/api';
import { formatCurrency } from '../utils/currency';

const SEVERITY_STYLES = {
  critical: 'border-danger',
  warning: 'border-yellow-500',
  positive: 'border-secondary',
  info: 'border-primary',
};

const normalizeInsights = (payload) => {
  const list = Array.isArray(payload) ? payload : payload?.insights;
  if (!Array.isArray(list)) return [];

  return list.map((item, index) => {
    if (typeof item === 'string') {
      return { id: index, title: 'Insight', message: item, severity: 'info' };
    }

    const rawSeverity = item.severity ?? (item.type === 'success' ? 'positive' : item.type);

    return {
      id: item.id ?? index,
      title: item.title ?? item.headline ?? item.category ?? 'Insight',
      message: item.message ?? item.description ?? item.text ?? '',
      severity: SEVERITY_STYLES[rawSeverity] ? rawSeverity : 'info',
    };
  });
};

const KIND_LABELS = {
  emi: 'EMI',
  subscription: 'Subscription',
};

const formatFrequency = (item) => {
  const months = item.months ?? 0;
  const payments = item.occurrences ?? 0;
  return `${payments} payment${payments === 1 ? '' : 's'} across ${months} month${months === 1 ? '' : 's'}`;
};

const SmartInsights = () => {
  const [insights, setInsights] = useState([]);
  const [recurring, setRecurring] = useState([]);
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    let cancelled = false;

    const loadInsights = async () => {
      try {
        const { data } = await api.get('/api/plaid/insights');
        if (cancelled) return;
        setInsights(normalizeInsights(data));
        setRecurring(Array.isArray(data?.recurring) ? data.recurring : []);
        setStatus('ready');
      } catch (error) {
        if (cancelled) return;
        if (error.response?.status === 400) {
          setStatus('unavailable');
        } else {
          console.error('Failed to load insights:', error);
          setStatus('error');
        }
      }
    };

    loadInsights();
    return () => {
      cancelled = true;
    };
  }, []);

  const renderRecurring = () => (
    <div className="mt-6 pt-6 border-t border-border">
      <h3 className="text-lg font-semibold mb-4 text-text-light">Detected Subscriptions &amp; EMIs</h3>
      {recurring.length === 0 ? (
        <p className="text-text-muted">No recurring subscriptions or EMIs detected yet.</p>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {recurring.map((item) => (
            <li
              key={`${item.name}-${item.amount}-${item.lastDate}`}
              className="bg-background/60 border border-border rounded-xl p-5 flex justify-between items-start gap-4"
            >
              <div className="min-w-0">
                <p className="font-semibold text-text-light truncate">{item.name}</p>
                <p className="text-xs text-text-muted mt-1">
                  {KIND_LABELS[item.kind] || 'Recurring'} · {formatFrequency(item)}
                </p>
              </div>
              <p className="font-semibold text-text-light whitespace-nowrap">{formatCurrency(item.amount)}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  const renderBody = () => {
    if (status === 'loading') {
      return <p className="text-text-muted">Analyzing your finances...</p>;
    }
    if (status === 'unavailable') {
      return <p className="text-text-muted">Link a bank account to unlock Smart Insights.</p>;
    }
    if (status === 'error') {
      return <p className="text-text-muted">Insights are unavailable right now.</p>;
    }
    if (insights.length === 0) {
      return <p className="text-text-muted">No insights yet. Check back once more transactions are in.</p>;
    }

    return (
      <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {insights.map((insight) => (
          <li
            key={insight.id}
            className={`bg-background/60 border border-border border-l-4 ${SEVERITY_STYLES[insight.severity]} rounded-xl p-5`}
          >
            <p className="font-semibold tracking-tight text-text-light">{insight.title}</p>
            {insight.message && <p className="mt-1.5 text-sm leading-relaxed text-text-muted">{insight.message}</p>}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="card p-6">
      <h2 className="text-xl font-semibold text-text-light">Smart Insights</h2>
      <p className="text-xs text-text-muted mb-4">All time, not affected by the date filter</p>
      {renderBody()}
      {status === 'ready' && renderRecurring()}
    </div>
  );
};

export default SmartInsights;
