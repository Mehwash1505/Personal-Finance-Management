import {
  filterByRange,
  getRangeEndKey,
  getRangeStartKey,
  normalizeCountedTransaction,
  summarizeTotals,
  toDateKey,
} from './transactions';

describe('date range filtering', () => {
  const NOW = new Date('2026-06-15T06:00:00Z');
  const rows = [
    { id: 'may', date: '2026-05-31' },
    { id: 'jun-start', date: '2026-06-01' },
    { id: 'jun-end', date: '2026-06-30' },
    { id: 'jul', date: '2026-07-02' },
    { id: 'undated', date: null },
  ];

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('ends bounded ranges on the last IST day of the current month', () => {
    expect(getRangeEndKey('this-month', NOW)).toBe('2026-06-30');
    expect(getRangeEndKey('last-3-months', NOW)).toBe('2026-06-30');
    expect(getRangeEndKey('all', NOW)).toBeNull();
  });

  it('excludes rows after the current month so Transactions matches the dashboard', () => {
    const ids = (key) => filterByRange(rows, key).map((r) => r.id);

    expect(ids('this-month')).toEqual(['jun-start', 'jun-end']);
    expect(ids('last-3-months')).toEqual(['may', 'jun-start', 'jun-end']);
    expect(ids('all')).toEqual(['may', 'jun-start', 'jun-end', 'jul', 'undated']);
  });
});

describe('toDateKey', () => {
  it('keeps backend YYYY-MM-DD keys unchanged so they do not shift by timezone', () => {
    expect(toDateKey('2026-11-01')).toBe('2026-11-01');
  });
});

describe('IST calendar days', () => {
  it('maps a UTC instant that is already the next IST day to that day', () => {
    expect(toDateKey('2026-06-30T19:00:00Z')).toBe('2026-07-01');
  });

  it('starts the this-month range on the IST month, not the browser month', () => {
    expect(getRangeStartKey('this-month', new Date('2026-06-30T19:00:00Z'))).toBe('2026-07-01');
  });

  it('starts three-month ranges on the first IST day of the month three months back', () => {
    expect(getRangeStartKey('last-3-months', new Date('2026-06-15T06:00:00Z'))).toBe('2026-04-01');
  });

  it('keeps backend date keys unchanged', () => {
    expect(toDateKey('2026-06-30')).toBe('2026-06-30');
  });
});

describe('normalizeCountedTransaction', () => {
  it('marks Plaid rows read-only and keeps the backend date key', () => {
    expect(
      normalizeCountedTransaction({
        id: 'p1',
        name: 'Coffee',
        amount: 40,
        type: 'expense',
        category: 'Food & Dining',
        date: '2026-11-10',
        source: 'plaid',
      })
    ).toMatchObject({ id: 'p1', date: '2026-11-10', source: 'Plaid', editable: false });
  });

  it('marks manual and statement rows as editable', () => {
    expect(normalizeCountedTransaction({ id: 'm1', source: 'manual' })).toMatchObject({
      source: 'Manual',
      editable: true,
    });
    expect(normalizeCountedTransaction({ id: 'm2', source: 'statement' })).toMatchObject({
      source: 'Statement',
      editable: true,
    });
  });
});

describe('summarizeTotals', () => {
  it('reports income minus expenses as netCashFlow', () => {
    expect(
      summarizeTotals([
        { type: 'income', amount: 100 },
        { type: 'expense', amount: 40 },
      ])
    ).toMatchObject({ income: 100, expenses: 40, netCashFlow: 60 });
  });
});
