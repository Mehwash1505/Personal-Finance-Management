import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';

import Spinner from '../components/Spinner';
import StatementImportModal from '../components/StatementImportModal';
import { api } from '../config/api';
import { formatCurrency } from '../utils/currency';
import {
  TRANSACTION_CATEGORIES,
  DATE_RANGES,
  downloadBlob,
  escapeHtml,
  filterByRange,
  formatCategoryLabel,
  formatDateKey,
  normalizeCountedTransaction,
  summarizeTotals,
  toDateKey,
  validateTransaction,
} from '../utils/transactions';

const PAGE_SIZE = 10;
const CARD_CLASS = 'bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl';
const FIELD_CLASS =
  'field';
const EMPTY_FILTERS = { search: '', category: 'all', type: 'all', dateFrom: '', dateTo: '' };

const SORT_LABELS = { date: 'Date', name: 'Name', category: 'Category', amount: 'Amount' };
const SORTERS = {
  date: (a, b) => new Date(a.date || 0) - new Date(b.date || 0),
  name: (a, b) => a.name.localeCompare(b.name),
  category: (a, b) => a.category.localeCompare(b.category),
  amount: (a, b) => a.amount - b.amount,
};

const REPORT_STYLES = `
  body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 32px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .meta { color: #555; font-size: 12px; margin: 0 0 20px; }
  .totals { display: flex; gap: 32px; margin-bottom: 20px; font-size: 12px; color: #555; }
  .totals strong { display: block; font-size: 16px; color: #111; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border-bottom: 1px solid #ddd; padding: 6px 8px; text-align: left; }
  th { background: #f3f4f6; }
  .num { text-align: right; white-space: nowrap; }
  .notice { border: 1px solid #c0392b; color: #c0392b; border-radius: 6px; padding: 10px 14px; margin-bottom: 20px; font-size: 12px; }
  @media print { body { margin: 12mm; } }
`;

const describeFilters = (filters, rangeLabel) =>
  [
    rangeLabel && `Period: ${rangeLabel}`,
    filters.search && `Search: "${filters.search}"`,
    filters.category !== 'all' && `Category: ${filters.category}`,
    filters.type !== 'all' && `Type: ${formatCategoryLabel(filters.type)}`,
    filters.dateFrom && `From: ${filters.dateFrom}`,
    filters.dateTo && `To: ${filters.dateTo}`,
  ]
    .filter(Boolean)
    .join(' · ') || 'None';

const buildReportHtml = ({ rows, filters, rangeLabel, totals, bankStatus }) => {
  const rowsHtml = rows.length
    ? rows
        .map(
          (r) => `<tr>
            <td>${escapeHtml(formatDateKey(r.date))}</td>
            <td>${escapeHtml(r.name)}</td>
            <td>${escapeHtml(formatCategoryLabel(r.category))}</td>
            <td>${escapeHtml(formatCategoryLabel(r.type))}</td>
            <td>${escapeHtml(r.source)}</td>
            <td class="num">${escapeHtml(formatCurrency(r.amount))}</td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="6">No transactions match the current filters.</td></tr>';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Transactions Report</title>
    <style>${REPORT_STYLES}</style>
  </head>
  <body>
    <h1>Transactions Report</h1>
    <p class="meta">
      Generated ${escapeHtml(new Date().toLocaleString())} · ${rows.length} transaction(s)<br />
      Filters: ${escapeHtml(describeFilters(filters, rangeLabel))}
    </p>
    ${bankStatus === 'unavailable' ? '<div class="notice">Bank transactions were unavailable when this report was generated. It contains manual transactions only, so the totals are incomplete.</div>' : ''}
    <div class="totals">
      <div>Income<strong>${escapeHtml(formatCurrency(totals.income))}</strong></div>
      <div>Expenses<strong>${escapeHtml(formatCurrency(totals.expenses))}</strong></div>
      <div>Net cash flow<strong>${escapeHtml(formatCurrency(totals.netCashFlow))}</strong></div>
    </div>
    <table>
      <thead>
        <tr>
          <th>Date</th><th>Name</th><th>Category</th><th>Type</th><th>Source</th><th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </body>
</html>`;
};

const SortableHeader = ({ sortKey, sort, onSort, align = 'left' }) => {
  const isActive = sort.key === sortKey;
  const arrow = isActive ? (sort.dir === 'asc' ? '▲' : '▼') : '';

  return (
    <th className={`p-3 font-semibold ${align === 'right' ? 'text-right' : 'text-left'}`}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`hover:text-primary transition-colors ${isActive ? 'text-primary' : ''}`}
      >
        {SORT_LABELS[sortKey]} {arrow}
      </button>
    </th>
  );
};

const EditTransactionModal = ({ transaction, onClose, onSaved }) => {
  const [form, setForm] = useState({
    name: transaction.name,
    amount: String(transaction.amount),
    category: TRANSACTION_CATEGORIES.includes(transaction.category) ? transaction.category : '',
    type: transaction.type,
  });
  const [errors, setErrors] = useState({});
  const [isSaving, setIsSaving] = useState(false);

  const updateField = (field) => (e) => {
    const { value } = e.target;
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const onSubmit = async (e) => {
    e.preventDefault();

    const nextErrors = validateTransaction(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setIsSaving(true);
    try {
      await api.put(`/api/transactions/${transaction.id}`, {
        name: form.name.trim(),
        amount: Number(form.amount),
        category: form.category,
        type: form.type,
      });
      toast.success('Transaction updated');
      onSaved();
    } catch (error) {
      console.error('Failed to update transaction:', error);
      toast.error(error.response?.data?.message || 'Could not update transaction.');
    } finally {
      setIsSaving(false);
    }
  };

  const fieldError = (field) =>
    errors[field] ? <p className="text-xs text-danger mt-1">{errors[field]}</p> : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form onSubmit={onSubmit} noValidate className={`${CARD_CLASS} w-full max-w-md space-y-4`}>
        <h2 className="text-xl font-semibold text-text-light">Edit Transaction</h2>

        <div>
          <label className="block text-sm font-medium text-text-muted mb-1">Name</label>
          <input type="text" value={form.name} onChange={updateField('name')} maxLength={100} className={FIELD_CLASS} />
          {fieldError('name')}
        </div>

        <div>
          <label className="block text-sm font-medium text-text-muted mb-1">Amount (₹)</label>
          <input type="number" step="0.01" min="0" value={form.amount} onChange={updateField('amount')} className={FIELD_CLASS} />
          {fieldError('amount')}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Category</label>
            <select value={form.category} onChange={updateField('category')} className={FIELD_CLASS}>
              <option value="" disabled>Select category</option>
              {TRANSACTION_CATEGORIES.map((category) => (
                <option key={category} value={category}>{category}</option>
              ))}
            </select>
            {fieldError('category')}
          </div>

          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Type</label>
            <select value={form.type} onChange={updateField('type')} className={FIELD_CLASS}>
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
            {fieldError('type')}
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="py-2 px-4 rounded-lg border border-border text-text-light hover:border-primary transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="py-2 px-4 rounded-lg bg-primary text-white font-bold hover:bg-primary-hover transition-colors disabled:opacity-60"
          >
            {isSaving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
};

const TransactionsPage = () => {
  const [rows, setRows] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [bankStatus, setBankStatus] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [rangeKey, setRangeKey] = useState('all');
  const [sort, setSort] = useState({ key: 'date', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null);
  const [isExporting, setIsExporting] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const fetchTransactions = useCallback(async () => {
    try {
      const { data } = await api.get('/api/transactions/ledger');

      setRows(data.transactions.map(normalizeCountedTransaction));
      setBankStatus(data.bankStatus);
      setLoadError(null);
    } catch (error) {
      console.error('Failed to load transactions:', error);
      setRows([]);
      setBankStatus(null);
      setLoadError('Could not load transactions. Try again shortly.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  const updateFilter = (field, value) => {
    setFilters((current) => ({ ...current, [field]: value }));
    setPage(1);
  };

  const selectRange = (key) => {
    setRangeKey(key);
    setPage(1);
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setRangeKey('all');
    setPage(1);
  };

  const handleSort = (key) => {
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'date' || key === 'amount' ? 'desc' : 'asc' }
    );
    setPage(1);
  };

  const categoryOptions = useMemo(
    () => [...new Set([...TRANSACTION_CATEGORIES, ...rows.map((r) => r.category)])].sort(),
    [rows]
  );

  const visibleRows = useMemo(() => {
    const query = filters.search.trim().toLowerCase();
    const rangeRows = filterByRange(rows, rangeKey);

    const filtered = rangeRows.filter((r) => {
      if (query && !r.name.toLowerCase().includes(query) && !r.category.toLowerCase().includes(query)) {
        return false;
      }
      if (filters.category !== 'all' && r.category !== filters.category) return false;
      if (filters.type !== 'all' && r.type !== filters.type) return false;

      const key = toDateKey(r.date);
      if (filters.dateFrom && (!key || key < filters.dateFrom)) return false;
      if (filters.dateTo && (!key || key > filters.dateTo)) return false;

      return true;
    });

    const direction = sort.dir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => SORTERS[sort.key](a, b) * direction);
  }, [rows, filters, rangeKey, sort]);

  const totals = useMemo(() => summarizeTotals(visibleRows), [visibleRows]);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visibleRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleDelete = async (transaction) => {
    if (!window.confirm(`Delete "${transaction.name}"? This cannot be undone.`)) return;

    try {
      await api.delete(`/api/transactions/${transaction.id}`);
      toast.success('Transaction deleted');
      fetchTransactions();
    } catch (error) {
      console.error('Failed to delete transaction:', error);
      toast.error('Could not delete transaction.');
    }
  };

  const handleExportCsv = async () => {
    setIsExporting(true);
    const toastId = toast.loading('Preparing your download...');

    try {
      const { data, headers } = await api.get('/api/transactions/export', { responseType: 'blob' });
      const incomplete = headers['x-bank-data-status'] === 'unavailable';

      downloadBlob(data, incomplete ? 'transactions_INCOMPLETE.csv' : 'transactions.csv');

      if (incomplete) {
        toast.error('Bank transactions were unavailable. This CSV is marked incomplete.');
      } else {
        toast.success('Download started!');
      }
    } catch (error) {
      console.error('Error downloading transactions:', error);
      toast.error('Could not download file.');
    } finally {
      toast.dismiss(toastId);
      setIsExporting(false);
    }
  };

  const handleExportPdf = () => {
    const reportWindow = window.open('', '_blank', 'width=960,height=720');

    if (!reportWindow) {
      toast.error('Allow pop-ups for this site to open the report.');
      return;
    }

    const rangeLabel = DATE_RANGES.find((r) => r.key === rangeKey)?.label;
    reportWindow.document.write(
      buildReportHtml({
        rows: visibleRows,
        filters,
        rangeLabel,
        totals,
        bankStatus,
      })
    );
    reportWindow.document.close();
    setTimeout(() => {
      reportWindow.focus();
      reportWindow.print();
    }, 250);
  };

  if (isLoading) {
    return <Spinner />;
  }

  if (loadError) {
    return (
      <div className="container mx-auto">
        <h1 className="text-4xl font-bold text-text-light my-6">Transactions</h1>
        <div className={`${CARD_CLASS} text-center space-y-4`} role="alert">
          <p className="text-danger font-semibold">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              fetchTransactions();
            }}
            className="py-2 px-4 rounded-lg bg-primary text-white font-bold hover:bg-primary-hover transition-colors"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto">

      <div className="flex flex-wrap justify-between items-center gap-4 my-6">
        <h1 className="text-4xl font-bold text-text-light">Transactions</h1>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setShowImport(true)}
            className="bg-primary text-white font-bold py-2 px-4 rounded-lg hover:bg-primary-hover transition-colors shadow-lg shadow-blue-500/20"
          >
            Import Bank Statement (CSV)
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={isExporting}
            className="bg-secondary text-white font-bold py-2 px-4 rounded-lg hover:bg-opacity-90 transition-colors shadow-lg shadow-green-500/20 disabled:opacity-60"
          >
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="bg-primary text-white font-bold py-2 px-4 rounded-lg hover:bg-primary-hover transition-colors shadow-lg shadow-blue-500/20"
          >
            Export PDF Report
          </button>
        </div>
      </div>

      {bankStatus === 'unavailable' && (
        <div className={`${CARD_CLASS} mb-6 border-danger`} role="alert">
          <p className="font-semibold text-danger">Bank transactions are unavailable right now.</p>
          <p className="text-sm text-text-muted mt-1">
            Showing manual transactions only. Bank data is excluded from this list, the totals and exports, so the totals below are incomplete.
          </p>
          <button
            type="button"
            onClick={fetchTransactions}
            className="mt-3 text-primary hover:text-primary-hover font-medium"
          >
            Try again
          </button>
        </div>
      )}

      <div className={`${CARD_CLASS} mb-6`}>
        <div className="flex flex-wrap gap-2 mb-4">
          {DATE_RANGES.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => selectRange(key)}
              className={`px-4 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
                rangeKey === key
                  ? 'bg-primary text-white border-primary'
                  : 'border-border text-text-muted hover:text-text-light'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-4">
          <input
            type="text"
            value={filters.search}
            onChange={(e) => updateFilter('search', e.target.value)}
            placeholder="Search name or category..."
            className={`${FIELD_CLASS} lg:col-span-2`}
          />
          <select value={filters.category} onChange={(e) => updateFilter('category', e.target.value)} className={FIELD_CLASS}>
            <option value="all">All categories</option>
            {categoryOptions.map((category) => (
              <option key={category} value={category}>{formatCategoryLabel(category)}</option>
            ))}
          </select>
          <select value={filters.type} onChange={(e) => updateFilter('type', e.target.value)} className={FIELD_CLASS}>
            <option value="all">All types</option>
            <option value="income">Income</option>
            <option value="expense">Expense</option>
          </select>
          <input type="date" value={filters.dateFrom} onChange={(e) => updateFilter('dateFrom', e.target.value)} className={FIELD_CLASS} aria-label="From date" />
          <input type="date" value={filters.dateTo} onChange={(e) => updateFilter('dateTo', e.target.value)} className={FIELD_CLASS} aria-label="To date" />
        </div>

        <div className="flex flex-wrap justify-between items-center gap-3 mt-4 text-sm">
          <p className="text-text-muted">
            {bankStatus === 'unavailable' && (
              <span className="text-danger font-semibold">Incomplete (bank data unavailable) · </span>
            )}
            {visibleRows.length} result{visibleRows.length === 1 ? '' : 's'} · Income{' '}
            <span className="text-secondary font-semibold">{formatCurrency(totals.income)}</span> · Expenses{' '}
            <span className="text-danger font-semibold">{formatCurrency(totals.expenses)}</span> · Net cash flow{' '}
            <span className="text-text-light font-semibold">{formatCurrency(totals.netCashFlow)}</span>
          </p>
          <button type="button" onClick={clearFilters} className="text-primary hover:text-primary-hover font-medium">
            Clear filters
          </button>
        </div>
      </div>

      <div className={`${CARD_CLASS} p-0 overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-background/60 text-text-muted">
              <tr>
                <SortableHeader sortKey="date" sort={sort} onSort={handleSort} />
                <SortableHeader sortKey="name" sort={sort} onSort={handleSort} />
                <SortableHeader sortKey="category" sort={sort} onSort={handleSort} />
                <th className="p-3 text-left font-semibold">Type</th>
                <SortableHeader sortKey="amount" sort={sort} onSort={handleSort} align="right" />
                <th className="p-3 text-left font-semibold">Source</th>
                <th className="p-3 text-left font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length > 0 ? (
                pageRows.map((t) => (
                  <tr key={`${t.source}-${t.id}`} className="border-t border-border hover:bg-background/40">
                    <td className="p-3 whitespace-nowrap text-text-muted">{formatDateKey(t.date)}</td>
                    <td className="p-3 text-text-light font-medium">{t.name}</td>
                    <td className="p-3 text-text-muted">{formatCategoryLabel(t.category)}</td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                          t.type === 'income' ? 'bg-secondary/20 text-secondary' : 'bg-danger/20 text-danger'
                        }`}
                      >
                        {formatCategoryLabel(t.type)}
                      </span>
                    </td>
                    <td className={`p-3 text-right whitespace-nowrap font-semibold ${t.type === 'income' ? 'text-secondary' : 'text-danger'}`}>
                      {t.type === 'income' ? '+' : '-'}
                      {formatCurrency(t.amount)}
                    </td>
                    <td className="p-3 text-text-muted">{t.source}</td>
                    <td className="p-3 whitespace-nowrap">
                      {t.editable ? (
                        <div className="flex gap-3">
                          <button type="button" onClick={() => setEditing(t)} className="text-primary hover:underline">
                            Edit
                          </button>
                          <button type="button" onClick={() => handleDelete(t)} className="text-danger hover:underline">
                            Delete
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-text-muted">Read-only</span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-text-muted">
                    No transactions match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {visibleRows.length > PAGE_SIZE && (
        <div className="flex justify-between items-center mt-4 text-sm text-text-muted">
          <button
            type="button"
            onClick={() => setPage(currentPage - 1)}
            disabled={currentPage === 1}
            className="py-2 px-4 rounded-lg border border-border hover:border-primary disabled:opacity-40 transition-colors"
          >
            Previous
          </button>
          <span>Page {currentPage} of {pageCount}</span>
          <button
            type="button"
            onClick={() => setPage(currentPage + 1)}
            disabled={currentPage === pageCount}
            className="py-2 px-4 rounded-lg border border-border hover:border-primary disabled:opacity-40 transition-colors"
          >
            Next
          </button>
        </div>
      )}

      {showImport && (
        <StatementImportModal
          onClose={() => setShowImport(false)}
          onImported={fetchTransactions}
        />
      )}

      {editing && (
        <EditTransactionModal
          transaction={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            fetchTransactions();
          }}
        />
      )}
    </div>
  );
};

export default TransactionsPage;
