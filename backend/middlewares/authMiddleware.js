const jwt = require('jsonwebtoken');
const User = require('../models/User.js');

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({ message: 'Not authorized, no token' });
  }

  let decoded;

  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    console.error('Token verification failed:', error.message);
    return res.status(401).json({ message: 'Not authorized, token failed' });
  }

  if (decoded.is2FAPending) {
    return res.status(401).json({ message: 'Not authorized, 2FA verification required' });
  }

  const user = await User.findById(decoded.id).select('-password');

  if (!user) {
    return res.status(401).json({ message: 'Not authorized, user not found' });
  }

  if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
    return res.status(401).json({ message: 'Not authorized, session revoked' });
  }

  req.user = user;
  next();
};

module.exports = { protect };
