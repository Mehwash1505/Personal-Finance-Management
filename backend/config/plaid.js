const { Configuration, PlaidApi, PlaidEnvironments } = require('plaid');

const SUPPORTED_PLAID_ENVIRONMENTS = ['sandbox', 'production'];

const getPlaidEnvironment = (value) => {
  const name = (value || 'sandbox').trim().toLowerCase();

  if (!SUPPORTED_PLAID_ENVIRONMENTS.includes(name)) {
    throw new Error(`PLAID_ENV must be one of: ${SUPPORTED_PLAID_ENVIRONMENTS.join(', ')}`);
  }

  return name;
};

const createPlaidClient = () =>
  new PlaidApi(
    new Configuration({
      basePath: PlaidEnvironments[getPlaidEnvironment(process.env.PLAID_ENV)],
      baseOptions: {
        headers: {
          'PLAID-CLIENT-ID': process.env.PLAID_CLIENT_ID,
          'PLAID-SECRET': process.env.PLAID_SECRET,
        },
      },
    })
  );

module.exports = { getPlaidEnvironment, createPlaidClient };
