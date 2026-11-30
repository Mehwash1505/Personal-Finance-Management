import {
  emptyHoldingForm,
  formatSignedPercent,
  holdingToForm,
  toHoldingPayload,
  validateHoldingForm,
} from './investments';
import { parsePositiveAmount, parsePositiveDecimal } from './money';

const validForm = {
  name: '  Parag Parikh Flexi Cap  ',
  symbol: ' PPFAS ',
  assetType: 'mutual_fund',
  quantity: '12.5',
  purchasePrice: '62.1234',
  currentPrice: '',
};

describe('money parsing', () => {
  it('limits the number of decimals per call', () => {
    expect(parsePositiveDecimal('62.1234', 4)).toBe(62.1234);
    expect(parsePositiveDecimal('62.12345', 4)).toBeNull();
    expect(parsePositiveAmount('10.5')).toBe(10.5);
    expect(parsePositiveAmount('10.555')).toBeNull();
  });

  it('rejects empty, zero, negative and non-numeric values', () => {
    expect(parsePositiveDecimal('', 4)).toBeNull();
    expect(parsePositiveDecimal('0', 4)).toBeNull();
    expect(parsePositiveDecimal('-1', 4)).toBeNull();
    expect(parsePositiveDecimal('abc', 4)).toBeNull();
  });
});

describe('holding form validation', () => {
  it('accepts a complete holding without a current price', () => {
    expect(validateHoldingForm(validForm)).toBeNull();
  });

  it.each([
    [{ name: '   ' }, /name is required/],
    [{ name: 'x'.repeat(101) }, /100 characters/],
    [{ assetType: 'lottery' }, /asset type/],
    [{ symbol: 'TATA MOTORS' }, /Symbol can use/],
    [{ quantity: '0' }, /Quantity must be/],
    [{ quantity: '1.23456' }, /Quantity must be/],
    [{ purchasePrice: '' }, /Purchase price must be/],
    [{ currentPrice: 'free' }, /Current price must be/],
  ])('reports a clear message for %j', (override, message) => {
    expect(validateHoldingForm({ ...validForm, ...override })).toMatch(message);
  });
});

describe('holding payload', () => {
  it('trims text and converts numbers, sending an empty current price as null', () => {
    expect(toHoldingPayload(validForm)).toEqual({
      name: 'Parag Parikh Flexi Cap',
      symbol: 'PPFAS',
      assetType: 'mutual_fund',
      quantity: 12.5,
      purchasePrice: 62.1234,
      currentPrice: null,
    });
  });

  it('sends a filled current price as a number', () => {
    expect(toHoldingPayload({ ...validForm, currentPrice: '70.5' }).currentPrice).toBe(70.5);
  });

  it('round-trips an existing holding into the edit form', () => {
    const form = holdingToForm({
      name: 'TCS',
      symbol: null,
      assetType: 'stock',
      quantity: 2,
      purchasePrice: 3000,
      currentPrice: null,
    });

    expect(form).toEqual({
      name: 'TCS',
      symbol: '',
      assetType: 'stock',
      quantity: '2',
      purchasePrice: '3000',
      currentPrice: '',
    });
    expect(validateHoldingForm(form)).toBeNull();
    expect(emptyHoldingForm().assetType).toBe('stock');
  });
});

describe('formatSignedPercent', () => {
  it('shows a sign for gains and a dash when there is no basis', () => {
    expect(formatSignedPercent(20)).toBe('+20.0%');
    expect(formatSignedPercent(-4.25)).toBe('-4.3%');
    expect(formatSignedPercent(0)).toBe('0.0%');
    expect(formatSignedPercent(null)).toBe('—');
  });
});
