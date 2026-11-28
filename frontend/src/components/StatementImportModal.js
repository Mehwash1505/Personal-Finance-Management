import React, { useState } from 'react';
import toast from 'react-hot-toast';

import { api } from '../config/api';
import { formatCurrency } from '../utils/currency';
import { formatCategoryLabel, formatDate } from '../utils/transactions';

const CARD_CLASS = 'bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl';
const FIELD_CLASS =
  'w-full bg-slate-900/90 text-slate-100 placeholder-slate-400 border border-slate-700 rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500';
const BANKS = ['Canara Bank', 'SBI', 'HDFC', 'ICICI', 'Other'];
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const PREVIEW_ROWS = 50;

const StatementImportModal = ({ onClose, onImported }) => {
  const [bankName, setBankName] = useState(BANKS[0]);
  const [fileName, setFileName] = useState('');
  const [csvContent, setCsvContent] = useState('');
  const [preview, setPreview] = useState(null);
  const [isBusy, setIsBusy] = useState(false);

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!/\.csv$/i.test(file.name)) {
      toast.error('Please select a .csv file.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast.error('File is too large. The limit is 2 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setCsvContent(String(reader.result || ''));
      setFileName(file.name);
      setPreview(null);
    };
    reader.onerror = () => toast.error('Could not read the file.');
    reader.readAsText(file);
  };

  const requestPreview = async () => {
    setIsBusy(true);
    try {
      const { data } = await api.post('/api/transactions/import-statement', {
        csvContent,
        bankName,
        dryRun: true,
      });
      setPreview(data);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not parse this statement.');
    } finally {
      setIsBusy(false);
    }
  };

  const runImport = async () => {
    setIsBusy(true);
    try {
      const { data } = await api.post('/api/transactions/import-statement', { csvContent, bankName });
      toast.success(`Imported ${data.importedCount} transactions. Skipped ${data.skippedDuplicates} duplicates.`);
      onImported();
      onClose();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Import failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const newCount = preview ? preview.previewCount - preview.duplicateCount : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className={`${CARD_CLASS} w-full max-w-3xl space-y-4 max-h-[90vh] overflow-y-auto`}>
        <h2 className="text-xl font-semibold text-text-light">Import Bank Statement (CSV)</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Bank</label>
            <select value={bankName} onChange={(e) => { setBankName(e.target.value); setPreview(null); }} className={FIELD_CLASS}>
              {BANKS.map((bank) => (
                <option key={bank} value={bank}>{bank}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-text-muted mb-1">Statement file (.csv, max 2 MB)</label>
            <input type="file" accept=".csv,text/csv" onChange={handleFile} className="w-full text-sm text-text-muted" />
            {fileName && <p className="text-xs text-text-muted mt-1">Selected: {fileName}</p>}
          </div>
        </div>

        {csvContent && !preview && (
          <button
            type="button"
            onClick={requestPreview}
            disabled={isBusy}
            className="py-2 px-4 rounded-lg bg-primary text-white font-bold hover:bg-primary-hover transition-colors disabled:opacity-60"
          >
            {isBusy ? 'Parsing...' : 'Preview'}
          </button>
        )}

        {preview && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-4 text-sm">
              <span className="text-secondary font-semibold">New: {newCount}</span>
              <span className="text-yellow-500 font-semibold">Duplicates: {preview.duplicateCount}</span>
              <span className="text-danger font-semibold">Invalid rows: {preview.invalidRows}</span>
            </div>

            <div className="overflow-x-auto border border-border rounded-lg max-h-80">
              <table className="w-full text-xs">
                <thead className="bg-background/60 text-text-muted sticky top-0">
                  <tr>
                    <th className="p-2 text-left">Date</th>
                    <th className="p-2 text-left">Merchant / Narration</th>
                    <th className="p-2 text-left">Category</th>
                    <th className="p-2 text-left">Type</th>
                    <th className="p-2 text-right">Amount</th>
                    <th className="p-2 text-left">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.transactions.slice(0, PREVIEW_ROWS).map((t) => (
                    <tr key={t.txnHash} className="border-t border-border">
                      <td className="p-2 whitespace-nowrap text-text-muted">{formatDate(t.date)}</td>
                      <td className="p-2 text-text-light">{t.merchant || t.name}</td>
                      <td className="p-2 text-text-muted">{formatCategoryLabel(t.category)}</td>
                      <td className="p-2 text-text-muted">{formatCategoryLabel(t.type)}</td>
                      <td className={`p-2 text-right whitespace-nowrap ${t.type === 'income' ? 'text-secondary' : 'text-danger'}`}>
                        {formatCurrency(t.amount)}
                      </td>
                      <td className="p-2">
                        {t.isDuplicate ? (
                          <span className="px-2 py-0.5 rounded-full bg-yellow-500/20 text-yellow-500 font-semibold">Duplicate</span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-secondary/20 text-secondary font-semibold">New</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.transactions.length > PREVIEW_ROWS && (
              <p className="text-xs text-text-muted">Showing first {PREVIEW_ROWS} of {preview.transactions.length} rows.</p>
            )}
          </div>
        )}

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="py-2 px-4 rounded-lg border border-border text-text-light hover:border-primary transition-colors"
          >
            Cancel
          </button>
          {preview && (
            <button
              type="button"
              onClick={runImport}
              disabled={isBusy || newCount === 0}
              className="py-2 px-4 rounded-lg bg-secondary text-white font-bold hover:bg-opacity-90 transition-colors disabled:opacity-60"
            >
              {isBusy ? 'Importing...' : `Import ${newCount} new`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default StatementImportModal;
