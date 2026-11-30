const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Validators return undefined for invalid input so that null stays available as an explicit "clear" value.
const isValidObjectId = (value) => OBJECT_ID_PATTERN.test(String(value));

// Accepts only finite JSON numbers so that strings are never coerced silently.
const parsePositiveNumber = (value, { maxDecimals = 2, max = 1e12 } = {}) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) {
    return undefined;
  }

  const factor = 10 ** maxDecimals;

  return Math.round(value * factor) / factor === value ? value : undefined;
};

const parseText = (value, maxLength) => {
  if (typeof value !== 'string') return undefined;

  const text = value.trim();

  return text && text.length <= maxLength ? text : undefined;
};

// Expects a calendar date in YYYY-MM-DD form and returns it as UTC midnight.
const parseDateKey = (value) => {
  if (typeof value !== 'string' || !DATE_KEY_PATTERN.test(value)) return undefined;

  const date = new Date(`${value}T00:00:00.000Z`);

  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return undefined;

  return date;
};

// Applies one parser per field. Absent fields are skipped unless requireAll is set.
const readFields = (body, rules, { requireAll = false } = {}) => {
  const fields = {};

  for (const [name, { parse, message }] of Object.entries(rules)) {
    if (body[name] === undefined && !requireAll) continue;

    const value = parse(body[name]);

    if (value === undefined) return { error: message };

    fields[name] = value;
  }

  return { fields };
};

module.exports = {
  isValidObjectId,
  parsePositiveNumber,
  parseText,
  parseDateKey,
  readFields,
};
