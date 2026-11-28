const crypto = require('crypto');

const MAX_NAME_LENGTH = 100;
const MAX_ROWS = 5000;
const HEADER_SCAN_LINES = 50;

class StatementParseError extends Error {}

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

const COLUMN_PATTERNS = {
  date: [/^(txn |transaction |value )?dat(e)?$/i, /^txn dt$/i, /^value dt$/i],
  description: [/narration/i, /description/i, /particulars/i, /details/i, /remarks/i],
  debit: [/withdrawal/i, /debit/i],
  credit: [/deposit/i, /credit/i],
  amount: [/^(txn )?amount/i],
  drCr: [/^dr\s*\/?\s*cr/i, /^cr\s*\/\s*dr/i, /^type$/i],
};

const CATEGORY_RULES = [
  { category: 'Salary', pattern: /\bSALARY\b|\bPAYROLL\b|\bSAL CR\b/ },
  { category: 'Investment', pattern: /\bZERODHA\b|\bGROWW\b|\bSIP\b|\bMUTUAL FUND\b|\bUPSTOX\b|\bANGEL ONE\b|\bKUVERA\b|\bNPS\b/ },
  { category: 'Entertainment', pattern: /\bNETFLIX\b|\bSPOTIFY\b|\bBOOKMYSHOW\b|\bHOTSTAR\b|\bPRIME VIDEO\b|\bAMAZON PRIME\b|\bYOUTUBE\b/ },
  { category: 'Food & Dining', pattern: /\bSWIGGY\b|\bZOMATO\b|\bUBER EATS\b|\bDOMINOS\b|\bMCDONALD\b|\bSTARBUCKS\b|\bRESTAURANT\b|\bCAFE\b|\bKFC\b/ },
  { category: 'Transportation', pattern: /\bIRCTC\b|\bUBER\b|\bOLA\b|\bRAPIDO\b|\bREDBUS\b|\bFASTAG\b|\bPETROL\b|\bMETRO\b/ },
  { category: 'Utilities', pattern: /\bAIRTEL\b|\bJIO\b|\bBESCOM\b|\bTATA POWER\b|\bBSES\b|\bVODAFONE\b|\bBSNL\b|\bFIBERNET\b|\bRECHARGE\b/ },
  { category: 'Healthcare', pattern: /\bAPOLLO\b|\bPHARMEASY\b|\b1MG\b|\bPRACTO\b|\bMEDPLUS\b|\bHOSPITAL\b|\bPHARMACY\b/ },
  { category: 'Housing', pattern: /\bRENT\b|\bMAINTENANCE\b|\bHOUSING\b/ },
  { category: 'Shopping', pattern: /\bAMAZON\b|\bFLIPKART\b|\bMYNTRA\b|\bAJIO\b|\bMEESHO\b/ },
];

const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const NON_MERCHANT_PREFIX = /^(NEFT|IMPS|RTGS|NACH|ACH|POS|ATM|CR|DR|UPI|CHQ|CHEQUE|TRANSFER)\b/i;

const normalizeSpaces = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const toTitleCase = (text) => text.toLowerCase().replace(/\b[a-z]/g, (char) => char.toUpperCase());

const parseCsvText = (text) => {
  const source = String(text).replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i++) {
    const char = source[i];

    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }

  return rows
    .map((cells) => cells.map((cell) => cell.trim()))
    .filter((cells) => cells.some((cell) => cell !== ''));
};

const findColumn = (headers, patterns) => {
  for (const pattern of patterns) {
    const index = headers.findIndex((header) => pattern.test(header));
    if (index !== -1) return index;
  }
  return -1;
};

const findHeaderRow = (rows) => {
  for (let index = 0; index < Math.min(rows.length, HEADER_SCAN_LINES); index++) {
    const headers = rows[index];
    const columns = Object.fromEntries(
      Object.entries(COLUMN_PATTERNS).map(([key, patterns]) => [key, findColumn(headers, patterns)])
    );

    const hasAmount = columns.debit !== -1 || columns.credit !== -1 || columns.amount !== -1;

    if (columns.date !== -1 && columns.description !== -1 && hasAmount) {
      return { index, columns };
    }
  }

  return null;
};

const toUtcDate = (year, monthIndex, day) => {
  const date = new Date(Date.UTC(year, monthIndex, day, 12));

  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== monthIndex || date.getUTCDate() !== day) {
    return null;
  }

  return date;
};

const expandYear = (value) => (value.length === 2 ? 2000 + Number(value) : Number(value));

const parseDate = (value) => {
  const text = String(value ?? '').trim();
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);

  if (match) return toUtcDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]));

  match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})/);

  if (match) return toUtcDate(expandYear(match[3]), Number(match[2]) - 1, Number(match[1]));

  match = text.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s,-]+(\d{4}|\d{2})/);

  if (match) {
    const monthIndex = MONTHS[match[2].toLowerCase()];
    if (monthIndex === undefined) return null;
    return toUtcDate(expandYear(match[3]), monthIndex, Number(match[1]));
  }

  return null;
};

const parseAmount = (value) => {
  const cleaned = String(value ?? '').replace(/[₹,\s]|Rs\.?|INR/gi, '');
  if (!cleaned) return null;

  const amount = Number(cleaned);
  return Number.isFinite(amount) ? amount : null;
};

const readAmount = (row, columns) => {
  if (columns.debit !== -1 || columns.credit !== -1) {
    const debit = columns.debit !== -1 ? parseAmount(row[columns.debit]) : null;
    const credit = columns.credit !== -1 ? parseAmount(row[columns.credit]) : null;

    if (debit) return { amount: Math.abs(debit), type: 'expense' };
    if (credit) return { amount: Math.abs(credit), type: 'income' };
    return null;
  }

  const amount = parseAmount(row[columns.amount]);
  if (!amount) return null;

  const indicator = columns.drCr !== -1 ? row[columns.drCr] : '';
  const type = /^(cr|credit|c)/i.test(indicator) ? 'income' : 'expense';

  return { amount: Math.abs(amount), type };
};

const extractMerchant = (narration) => {
  const text = normalizeSpaces(narration);
  if (!text) return '';

  const segments = text.split(/[/-]/).map((segment) => segment.trim()).filter(Boolean);

  if (/^UPI\b/i.test(text)) {
    const directionIndex = segments.findIndex((segment) => /^(DR|CR)$/i.test(segment));
    const start = directionIndex === -1 ? 1 : directionIndex + 1;
    const candidate = segments
      .slice(start)
      .find((segment) => /[A-Za-z]/.test(segment) && !/^(DR|CR)$/i.test(segment));

    if (!candidate) return '';

    const handle = candidate.split('@')[0].trim();
    return /[A-Za-z]/.test(handle) ? toTitleCase(handle) : '';
  }

  const parts = segments.filter(
    (segment) =>
      /[A-Za-z]/.test(segment) &&
      !IFSC_PATTERN.test(segment.replace(/\s/g, '')) &&
      !NON_MERCHANT_PREFIX.test(segment)
  );

  return parts.length ? toTitleCase(parts[0]) : '';
};

const categorizeTransaction = (narration, type) => {
  const text = normalizeSpaces(narration).toUpperCase();

  if (type === 'income' && /\bNEFT CR\b/.test(text)) return 'Salary';

  const rule = CATEGORY_RULES.find(({ pattern }) => pattern.test(text));
  return rule ? rule.category : 'Other';
};

const buildTxnHash = ({ userId, date, amount, description }) => {
  const dateKey = new Date(date).toISOString().slice(0, 10);
  const payload = [
    String(userId),
    dateKey,
    Number(amount).toFixed(2),
    normalizeSpaces(description).toUpperCase(),
  ].join('|');

  return crypto.createHash('sha256').update(payload).digest('hex');
};

const toTransactionRow = ({
  userId,
  date,
  description,
  amount,
  type,
  source = 'statement',
  accountName = '',
}) => {
  const cleanDescription = normalizeSpaces(description);
  const merchant = extractMerchant(cleanDescription);
  const signedAmount = type === 'income' ? amount : -amount;

  return {
    date,
    name: (merchant || toTitleCase(cleanDescription)).slice(0, MAX_NAME_LENGTH),
    merchant,
    category: categorizeTransaction(cleanDescription, type),
    amount,
    type,
    source,
    accountName,
    txnHash: buildTxnHash({ userId, date, amount: signedAmount, description: cleanDescription }),
  };
};

const parseStatementCsv = (csvContent, { bankName = 'Other', userId } = {}) => {
  const rows = parseCsvText(csvContent);
  const header = findHeaderRow(rows);

  if (!header) {
    throw new StatementParseError(
      'Could not find Date, Narration and Debit/Credit columns. Export the statement as CSV from net banking.'
    );
  }

  const transactions = [];
  let invalidRows = 0;

  rows.slice(header.index + 1).forEach((row) => {
    const date = parseDate(row[header.columns.date]);
    const description = normalizeSpaces(row[header.columns.description]);
    const amounts = readAmount(row, header.columns);

    if (!date || !description || !amounts) {
      invalidRows++;
      return;
    }

    transactions.push(
      toTransactionRow({
        userId,
        date,
        description,
        amount: amounts.amount,
        type: amounts.type,
        source: 'statement',
        accountName: bankName,
      })
    );
  });

  if (transactions.length > MAX_ROWS) {
    throw new StatementParseError(`Statement has too many rows (max ${MAX_ROWS}).`);
  }

  return { transactions, invalidRows };
};

module.exports = {
  StatementParseError,
  parseCsvText,
  parseDate,
  parseStatementCsv,
  extractMerchant,
  categorizeTransaction,
  buildTxnHash,
  toTransactionRow,
};
