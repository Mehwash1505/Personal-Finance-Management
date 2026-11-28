export const formatCurrency = (amount, currency = 'INR') => {
  const value = Number(amount);

  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(
    Number.isFinite(value) ? value : 0
  );
};
