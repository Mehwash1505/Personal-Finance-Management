const { getPlaidEnvironment, createPlaidClient } = require('../config/plaid');
const { PlaidEnvironments } = require('plaid');

describe('getPlaidEnvironment', () => {
  it('defaults to sandbox when PLAID_ENV is unset', () => {
    expect(getPlaidEnvironment(undefined)).toBe('sandbox');
    expect(getPlaidEnvironment('')).toBe('sandbox');
  });

  it('accepts sandbox and production', () => {
    expect(getPlaidEnvironment('sandbox')).toBe('sandbox');
    expect(getPlaidEnvironment('production')).toBe('production');
  });

  it('normalises case and surrounding whitespace', () => {
    expect(getPlaidEnvironment(' Production ')).toBe('production');
  });

  it('rejects unknown environments', () => {
    expect(() => getPlaidEnvironment('development')).toThrow('PLAID_ENV must be one of');
    expect(() => getPlaidEnvironment('live')).toThrow('PLAID_ENV must be one of');
  });
});

describe('createPlaidClient', () => {
  const saved = process.env.PLAID_ENV;

  afterEach(() => {
    if (saved === undefined) delete process.env.PLAID_ENV;
    else process.env.PLAID_ENV = saved;
  });

  const basePathFor = (value) => {
    if (value === undefined) delete process.env.PLAID_ENV;
    else process.env.PLAID_ENV = value;

    return createPlaidClient().configuration.basePath;
  };

  it('targets the sandbox API by default', () => {
    expect(basePathFor(undefined)).toBe(PlaidEnvironments.sandbox);
  });

  it('targets the production API when PLAID_ENV=production', () => {
    expect(basePathFor('production')).toBe(PlaidEnvironments.production);
  });

  it('throws on an invalid PLAID_ENV instead of silently using sandbox', () => {
    expect(() => basePathFor('nonsense')).toThrow('PLAID_ENV must be one of');
  });
});
