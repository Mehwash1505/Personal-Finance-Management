export const formatCurrency = (amount, currency = 'INR') => {
  const value = Number(amount);

  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(
    Number.isFinite(value) ? value : 0
  );
};

const trimTrailingZero = (text) => text.replace(/\.0$/, '');

export const formatCompactCurrency = (amount) => {
  const value = Number(amount);
  const abs = Number.isFinite(value) ? Math.abs(value) : 0;
  const sign = value < 0 ? '-' : '';

  if (abs >= 10000000) return `${sign}₹${trimTrailingZero((abs / 10000000).toFixed(1))}Cr`;
  if (abs >= 100000) return `${sign}₹${trimTrailingZero((abs / 100000).toFixed(1))}L`;
  if (abs >= 1000) return `${sign}₹${trimTrailingZero((abs / 1000).toFixed(1))}k`;

  return `${sign}₹${Math.round(abs)}`;
};
