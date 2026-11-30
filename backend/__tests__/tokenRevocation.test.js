const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const speakeasy = require('speakeasy');

jest.mock('../models/User.js', () => ({
  findById: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));

const User = require('../models/User.js');
const { protect } = require('../middlewares/authMiddleware.js');
const {
  registerUser,
  loginUser,
  changePassword,
  verify2FALogin,
} = require('../controllers/userController.js');

const SECRET = 'test-token-revocation-secret';
const OWNER_ID = '507f1f77bcf86cd799439011';
const EMAIL = 'owner@example.com';
const PASSWORD = 'correct-password';
const NEW_PASSWORD = 'brand-new-password';
const TOTP_SECRET = speakeasy.generateSecret({ length: 20 }).base32;

let db;

const makeQuery = (value) => {
  const query = Promise.resolve(value);
  query.select = jest.fn(() => Promise.resolve(value));
  return query;
};

const snapshot = () => {
  if (!db.user) return null;

  const doc = { ...db.user };
  doc.save = async () => {
    const { save, ...fields } = doc;
    db.user = { ...db.user, ...fields };
    return doc;
  };

  return doc;
};

const buildUser = (overrides = {}) => ({
  _id: OWNER_ID,
  id: OWNER_ID,
  name: 'Owner',
  email: EMAIL,
  password: bcrypt.hashSync(PASSWORD, 4),
  isTwoFactorEnabled: false,
  tokenVersion: 0,
  ...overrides,
});

const legacyUser = () => {
  const user = buildUser();
  delete user.tokenVersion;
  return user;
};

const legacyToken = () => jwt.sign({ id: OWNER_ID }, SECRET, { expiresIn: '30d' });

const app = express();
app.use(express.json());
app.post('/register', registerUser);
app.post('/login', loginUser);
app.post('/verify-2fa', verify2FALogin);
app.put('/change-password', protect, changePassword);
app.get('/protected', protect, (req, res) => res.json({ id: String(req.user._id) }));

const getProtected = (token) =>
  request(app).get('/protected').set('Authorization', `Bearer ${token}`);

const login = (password = PASSWORD) => request(app).post('/login').send({ email: EMAIL, password });

const changePw = (token, overrides = {}) =>
  request(app)
    .put('/change-password')
    .set('Authorization', `Bearer ${token}`)
    .send({ oldPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD, ...overrides });

const loginToken = async () => (await login()).body.token;

beforeAll(() => {
  process.env.JWT_SECRET = SECRET;
});

beforeEach(() => {
  jest.clearAllMocks();
  db = { user: buildUser() };

  User.findById.mockImplementation(() => makeQuery(snapshot()));
  User.findOne.mockImplementation(async ({ email }) =>
    db.user && db.user.email === email ? snapshot() : null
  );
  User.create.mockImplementation(async (data) => {
    db.user = {
      _id: OWNER_ID,
      id: OWNER_ID,
      isTwoFactorEnabled: false,
      tokenVersion: 0,
      ...data,
    };
    return snapshot();
  });
  User.findOneAndUpdate.mockImplementation((filter, update) => {
    const matches =
      db.user &&
      String(db.user._id) === String(filter._id) &&
      (filter.password === undefined || filter.password === db.user.password);

    if (!matches) return makeQuery(null);

    db.user = {
      ...db.user,
      password: update.$set.password,
      tokenVersion: (db.user.tokenVersion ?? 0) + update.$inc.tokenVersion,
    };

    return makeQuery({ _id: db.user._id, tokenVersion: db.user.tokenVersion });
  });
});

describe('JWT revocation via tokenVersion', () => {
  it('tokens issued at login work before a password change', async () => {
    const res = await login();
    expect(res.statusCode).toBe(200);
    expect(jwt.decode(res.body.token).tokenVersion).toBe(0);

    const protectedRes = await getProtected(res.body.token);
    expect(protectedRes.statusCode).toBe(200);
  });

  it('old tokens fail after a password change while the returned token works', async () => {
    const oldToken = await loginToken();

    const changeRes = await changePw(oldToken);
    expect(changeRes.statusCode).toBe(200);
    expect(changeRes.body.token).toEqual(expect.any(String));

    expect((await getProtected(oldToken)).statusCode).toBe(401);
    expect((await getProtected(changeRes.body.token)).statusCode).toBe(200);
  });

  it('a new login after the change uses the new password and a working token', async () => {
    const oldToken = await loginToken();
    await changePw(oldToken);

    expect((await login()).statusCode).toBe(400);

    const relogin = await login(NEW_PASSWORD);
    expect(relogin.statusCode).toBe(200);
    expect(jwt.decode(relogin.body.token).tokenVersion).toBe(1);
    expect((await getProtected(relogin.body.token)).statusCode).toBe(200);
  });

  it('password change increments tokenVersion through one conditional atomic update', async () => {
    const token = await loginToken();

    await changePw(token);

    expect(User.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(User.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: OWNER_ID, password: expect.any(String) }),
      expect.objectContaining({ $inc: { tokenVersion: 1 } }),
      { new: true }
    );
    expect(db.user.tokenVersion).toBe(1);
  });

  it('a failed password change with a wrong old password does not revoke sessions', async () => {
    const token = await loginToken();

    const res = await changePw(token, { oldPassword: 'wrong-password' });

    expect(res.statusCode).toBe(400);
    expect(User.findOneAndUpdate).not.toHaveBeenCalled();
    expect(db.user.tokenVersion).toBe(0);
    expect((await getProtected(token)).statusCode).toBe(200);
  });

  it('validation failures do not revoke sessions', async () => {
    const token = await loginToken();

    const mismatch = await changePw(token, { confirmPassword: 'something-else' });
    const tooShort = await changePw(token, { newPassword: 'short', confirmPassword: 'short' });

    expect(mismatch.statusCode).toBe(400);
    expect(tooShort.statusCode).toBe(400);
    expect(User.findOneAndUpdate).not.toHaveBeenCalled();
    expect((await getProtected(token)).statusCode).toBe(200);
  });

  it('a password change that loses a concurrent race returns 409 and does not revoke', async () => {
    const token = await loginToken();
    User.findOneAndUpdate.mockImplementationOnce(() => makeQuery(null));

    const res = await changePw(token);

    expect(res.statusCode).toBe(409);
    expect(db.user.tokenVersion).toBe(0);
    expect((await getProtected(token)).statusCode).toBe(200);
  });

  it('existing users without a tokenVersion field and their tokens remain compatible', async () => {
    db.user = legacyUser();

    expect((await getProtected(legacyToken())).statusCode).toBe(200);

    const loginRes = await login();
    expect(loginRes.statusCode).toBe(200);
    expect(jwt.decode(loginRes.body.token).tokenVersion).toBe(0);
    expect((await getProtected(loginRes.body.token)).statusCode).toBe(200);
  });

  it('a legacy user who changes password is revoked from legacy tokens and gets version 1', async () => {
    db.user = legacyUser();
    const legacy = legacyToken();

    const res = await changePw(legacy);

    expect(res.statusCode).toBe(200);
    expect(db.user.tokenVersion).toBe(1);
    expect((await getProtected(legacy)).statusCode).toBe(401);
    expect((await getProtected(res.body.token)).statusCode).toBe(200);
  });

  it('tokens issued at registration carry tokenVersion 0 and work', async () => {
    db.user = null;

    const res = await request(app)
      .post('/register')
      .send({ name: 'New User', email: 'new@example.com', password: 'registration-pass' });

    expect(res.statusCode).toBe(201);
    expect(jwt.decode(res.body.token).tokenVersion).toBe(0);
    expect((await getProtected(res.body.token)).statusCode).toBe(200);
  });

  it('2FA login issues a compatible token that a later password change revokes', async () => {
    db.user = buildUser({ isTwoFactorEnabled: true, twoFactorSecret: { base32: TOTP_SECRET } });

    const loginRes = await login();
    expect(loginRes.body.requires2FA).toBe(true);
    expect((await getProtected(loginRes.body.tempToken)).statusCode).toBe(401);

    const code = speakeasy.totp({ secret: TOTP_SECRET, encoding: 'base32' });
    const verifyRes = await request(app)
      .post('/verify-2fa')
      .send({ tempToken: loginRes.body.tempToken, token: code });

    expect(verifyRes.statusCode).toBe(200);
    expect(jwt.decode(verifyRes.body.token).tokenVersion).toBe(0);
    expect((await getProtected(verifyRes.body.token)).statusCode).toBe(200);

    const changeRes = await changePw(verifyRes.body.token);
    expect(changeRes.statusCode).toBe(200);
    expect((await getProtected(verifyRes.body.token)).statusCode).toBe(401);
    expect((await getProtected(changeRes.body.token)).statusCode).toBe(200);
  });

  it('a token claiming a different tokenVersion than the user is rejected', async () => {
    const forged = jwt.sign({ id: OWNER_ID, tokenVersion: 5 }, SECRET, { expiresIn: '30d' });

    expect((await getProtected(forged)).statusCode).toBe(401);
  });

  it('2FA pending tokens remain rejected by protect', async () => {
    const pending = jwt.sign({ id: OWNER_ID, is2FAPending: true }, SECRET, { expiresIn: '5m' });

    expect((await getProtected(pending)).statusCode).toBe(401);
  });
});
