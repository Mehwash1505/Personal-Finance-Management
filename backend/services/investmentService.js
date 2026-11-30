const { roundCurrency } = require('./financialCalculations.js');

const ASSET_TYPES = ['stock', 'mutual_fund', 'etf', 'bond', 'fixed_deposit', 'gold', 'crypto', 'other'];

const roundPercent = (value) => Math.round(value * 100) / 100;

const toHoldingView = (holding) => {
  const plain = typeof holding.toObject === 'function' ? holding.toObject() : holding;
  const hasPrice = typeof plain.currentPrice === 'number' && Number.isFinite(plain.currentPrice);
  const investedAmount = roundCurrency(plain.quantity * plain.purchasePrice);
  const currentValue = hasPrice ? roundCurrency(plain.quantity * plain.currentPrice) : null;
  const profitLoss = hasPrice ? roundCurrency(currentValue - investedAmount) : null;

  return {
    _id: plain._id,
    name: plain.name,
    symbol: plain.symbol || null,
    assetType: plain.assetType,
    quantity: plain.quantity,
    purchasePrice: plain.purchasePrice,
    currentPrice: hasPrice ? plain.currentPrice : null,
    priceUpdatedAt: plain.priceUpdatedAt ?? null,
    priceStatus: hasPrice ? 'available' : 'unavailable',
    investedAmount,
    currentValue,
    profitLoss,
    profitLossPercent:
      hasPrice && investedAmount > 0 ? roundPercent((profitLoss / investedAmount) * 100) : null,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
};

const sumBy = (items, key) => roundCurrency(items.reduce((total, item) => total + item[key], 0));

// Allocation and profit/loss use only holdings with a price, so unpriced holdings are never guessed at.
const buildAllocation = (pricedViews, currentValue) => {
  const byType = new Map();

  pricedViews.forEach((view) => {
    byType.set(view.assetType, (byType.get(view.assetType) || 0) + view.currentValue);
  });

  return [...byType.entries()]
    .map(([assetType, value]) => ({
      assetType,
      value: roundCurrency(value),
      percent: currentValue > 0 ? roundPercent((value / currentValue) * 100) : 0,
    }))
    .sort((a, b) => b.value - a.value);
};

const summarizePortfolio = (views) => {
  const priced = views.filter((view) => view.currentValue !== null);
  const totalInvested = sumBy(views, 'investedAmount');
  const pricedInvested = sumBy(priced, 'investedAmount');
  const currentValue = sumBy(priced, 'currentValue');
  const profitLoss = roundCurrency(currentValue - pricedInvested);

  return {
    holdingCount: views.length,
    pricedCount: priced.length,
    unpricedCount: views.length - priced.length,
    totalInvested,
    pricedInvested,
    currentValue,
    profitLoss,
    profitLossPercent: pricedInvested > 0 ? roundPercent((profitLoss / pricedInvested) * 100) : null,
    allocation: buildAllocation(priced, currentValue),
  };
};

module.exports = { ASSET_TYPES, toHoldingView, summarizePortfolio };
