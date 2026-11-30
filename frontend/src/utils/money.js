// Returns the number when it is positive with at most `maxDecimals` decimals, otherwise null.
export const parsePositiveDecimal = (value, maxDecimals) => {
  if (value === '' || value === null || value === undefined) return null;

  const amount = Number(value);
  const factor = 10 ** maxDecimals;

  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (Math.round(amount * factor) / factor !== amount) return null;

  return amount;
};

// Returns the amount when it is a positive number with at most two decimals, otherwise null.
export const parsePositiveAmount = (value) => parsePositiveDecimal(value, 2);

export const getApiErrorMessage = (error, fallback) => error?.response?.data?.message || fallback;

// Each money movement carries a request id so a retried request is never applied twice.
export const newRequestId = () =>
  typeof window !== 'undefined' && window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
