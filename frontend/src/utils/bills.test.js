import { billToForm, toBillPayload, validateBillForm } from './bills';

const validForm = {
  name: '  Electricity ',
  amount: '1250.50',
  category: 'Utilities',
  dueDate: '2026-12-05',
};

describe('bill form validation', () => {
  it('accepts a complete bill', () => {
    expect(validateBillForm(validForm)).toBeNull();
  });

  it.each([
    [{ name: ' ' }, /name is required/],
    [{ amount: '0' }, /Amount must be/],
    [{ amount: '10.555' }, /Amount must be/],
    [{ dueDate: '' }, /valid due date/],
    [{ dueDate: '05/12/2026' }, /valid due date/],
    [{ category: 'Gambling' }, /Choose a category/],
  ])('reports a clear message for %j', (override, message) => {
    expect(validateBillForm({ ...validForm, ...override })).toMatch(message);
  });
});

describe('bill payload and edit form', () => {
  it('builds a trimmed payload with a numeric amount', () => {
    expect(toBillPayload(validForm)).toEqual({
      name: 'Electricity',
      amount: 1250.5,
      category: 'Utilities',
      dueDate: '2026-12-05',
    });
  });

  it('prefills the edit form from a saved bill using its IST due-date key', () => {
    expect(
      billToForm({ name: 'Rent', amount: 900, category: 'Housing', dueDateKey: '2026-12-01', dueDate: '2026-11-30T18:30:00.000Z' })
    ).toEqual({ name: 'Rent', amount: '900', category: 'Housing', dueDate: '2026-12-01' });
  });
});
