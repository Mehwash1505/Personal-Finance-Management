const normalizeCategory = (category) =>
  String(category ?? '').trim().toUpperCase() || 'UNCATEGORIZED';

module.exports = { normalizeCategory };
