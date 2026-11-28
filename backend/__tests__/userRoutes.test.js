// File: backend/__tests__/userRoutes.test.js
const request = require('supertest');
const { app, server } = require('../server');

jest.mock('../models/User.js', () => ({
  findOne: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
  deleteMany: jest.fn(),
}));

const User = require('../models/User.js');

const USER_ID = '507f1f77bcf86cd799439011';

beforeAll(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
});

afterAll(() => {
  server?.close();
});

beforeEach(() => {
  jest.clearAllMocks();
  User.create.mockImplementation(async (doc) => ({ _id: USER_ID, id: USER_ID, ...doc }));
});

describe('User API', () => {
  it('should register a new user', async () => {
    User.findOne.mockResolvedValue(null);

    const res = await request(app)
      .post('/api/users/register')
      .send({
        name: 'Test User',
        email: 'test@example.com',
        password: 'password123',
      });
    expect(res.statusCode).toEqual(201);
    expect(res.body).toHaveProperty('token');
    expect(User.create).toHaveBeenCalledTimes(1);
  });

  it('should not register a user with an existing email', async () => {
    User.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ email: 'test@example.com' });

    await request(app).post('/api/users/register').send({
      name: 'Test User',
      email: 'test@example.com',
      password: 'password123',
    });

    const res = await request(app)
      .post('/api/users/register')
      .send({
        name: 'Test User 2',
        email: 'test@example.com',
        password: 'password456',
      });
    expect(res.statusCode).toEqual(400);
    expect(res.body.message).toBe('User already exists');
    expect(User.create).toHaveBeenCalledTimes(1);
  });
});
