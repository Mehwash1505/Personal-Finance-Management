import { parsePositiveDecimal } from './money';

export const ASSET_TYPE_OPTIONS = [
  { value: 'stock', label: 'Stock' },
  { value: 'mutual_fund', label: 'Mutual fund' },
  { value: 'etf', label: 'ETF' },
  { value: 'bond', label: 'Bond' },
  { value: 'fixed_deposit', label: 'Fixed deposit' },
  { value: 'gold', label: 'Gold' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'other', label: 'Other' },
];

const SYMBOL_PATTERN = /^[A-Za-z0-9.&-]{1,20}$/;
const MAX_NAME_LENGTH = 100;

export const assetTypeLabel = (value) =>
  ASSET_TYPE_OPTIONS.find((option) => option.value === value)?.label || 'Other';

export const emptyHoldingForm = () => ({
  name: '',
  symbol: '',
  assetType: 'stock',
  quantity: '',
  purchasePrice: '',
  currentPrice: '',
});

export const holdingToForm = (holding) => ({
  name: holding.name,
  symbol: holding.symbol || '',
  assetType: holding.assetType,
  quantity: String(holding.quantity),
  purchasePrice: String(holding.purchasePrice),
  currentPrice: holding.currentPrice === null ? '' : String(holding.currentPrice),
});

export const validateHoldingForm = (form) => {
  const name = form.name.trim();

  if (!name) return 'Holding name is required.';
  if (name.length > MAX_NAME_LENGTH) return `Holding name must be ${MAX_NAME_LENGTH} characters or fewer.`;
  if (!ASSET_TYPE_OPTIONS.some((option) => option.value === form.assetType)) return 'Choose an asset type.';
  if (form.symbol.trim() && !SYMBOL_PATTERN.test(form.symbol.trim())) {
    return 'Symbol can use letters, digits, dots, ampersands and hyphens (up to 20 characters).';
  }
  if (parsePositiveDecimal(form.quantity, 4) === null) {
    return 'Quantity must be a positive number with at most four decimals.';
  }
  if (parsePositiveDecimal(form.purchasePrice, 4) === null) {
    return 'Purchase price must be a positive number with at most four decimals.';
  }
  if (form.currentPrice.trim() !== '' && parsePositiveDecimal(form.currentPrice, 4) === null) {
    return 'Current price must be a positive number, or left empty if unavailable.';
  }

  return null;
};

// An empty current price is sent as null so that an edit clears a previously entered price.
export const toHoldingPayload = (form) => ({
  name: form.name.trim(),
  symbol: form.symbol.trim() || null,
  assetType: form.assetType,
  quantity: parsePositiveDecimal(form.quantity, 4),
  purchasePrice: parsePositiveDecimal(form.purchasePrice, 4),
  currentPrice: form.currentPrice.trim() === '' ? null : parsePositiveDecimal(form.currentPrice, 4),
});

export const formatSignedPercent = (value) => {
  if (value === null || value === undefined) return '—';

  const rounded = Math.sign(value) * (Math.round(Math.abs(value) * 10) / 10);
  const sign = rounded > 0 ? '+' : '';

  return `${sign}${rounded.toFixed(1)}%`;
};
