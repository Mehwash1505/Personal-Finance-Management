
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../models/User.js');
const speakeasy = require('speakeasy');
const qrcode = require('qrcode');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

const isString = (value) => typeof value === 'string' && value.length > 0;

const TOTP_WINDOW = 1;
const TOTP_STEP_SECONDS = 30;

// Accepts a TOTP code once: a code whose time step was already used is rejected, so a
// shoulder-surfed or intercepted code cannot be replayed within its validity window.
const consumeTotp = (user, token) => {
  const match = speakeasy.totp.verifyDelta({
    secret: user.twoFactorSecret.base32,
    encoding: 'base32',
    token,
    window: TOTP_WINDOW,
  });

  if (!match) return false;

  const counter = Math.floor(Date.now() / 1000 / TOTP_STEP_SECONDS) + match.delta;

  if (user.twoFactorLastCounter != null && counter <= user.twoFactorLastCounter) return false;

  user.twoFactorLastCounter = counter;
  return true;
};

// Generate JWT
const generateToken = (user) => {
  return jwt.sign(
    { id: user._id, tokenVersion: user.tokenVersion ?? 0 },
    process.env.JWT_SECRET,
    { expiresIn: '30d' }
  );
};

// Register User
const registerUser = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!isNonEmptyString(name) || !isNonEmptyString(email) || !isString(password)) {
      return res.status(400).json({ message: 'Please add all fields' });
    }

    if (!EMAIL_PATTERN.test(email.trim())) {
      return res.status(400).json({ message: 'Please enter a valid email address' });
    }

    if (password.length < 8) {
      return res.status(400).json({ message: 'Password must be at least 8 characters' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const userExists = await User.findOne({ email: normalizedEmail });

    if (userExists) {
      return res.status(400).json({ message: 'User already exists' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const user = await User.create({
      name,
      email: normalizedEmail,
      password: hashedPassword,
    });

    return res.status(201).json({
      _id: user.id,
      name: user.name,
      email: user.email,
      token: generateToken(user),
    });
  } catch (error) {
    console.error('Registration error:', error);
    return res.status(500).json({ message: 'Registration failed' });
  }
};

// Login User
const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!isNonEmptyString(email) || !isString(password)) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });

    // Prevent bcrypt from receiving undefined values
    if (!user || !user.password) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    if (user.isTwoFactorEnabled) {
      const tempToken = jwt.sign(
        { id: user._id, is2FAPending: true },
        process.env.JWT_SECRET,
        { expiresIn: '5m' }
      );

      return res.json({
        message: 'Please verify 2FA',
        requires2FA: true,
        tempToken,
      });
    }

    return res.json({
      _id: user.id,
      name: user.name,
      email: user.email,
      token: generateToken(user),
      notificationPreferences: user.notificationPreferences,
      isTwoFactorEnabled: user.isTwoFactorEnabled,
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ message: 'Login failed' });
  }
};

// Update User Profile
const updateUserProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    user.name = req.body.name || user.name;

    if (['INR', 'USD'].includes(req.body.currency)) {
      user.currency = req.body.currency;
    }

    if (req.body.preferences) {
      user.notificationPreferences = {
        ...user.notificationPreferences?.toObject?.(),
        sendBillAlerts: req.body.preferences.sendBillAlerts,
        sendBudgetAlerts: req.body.preferences.sendBudgetAlerts,
      };
    }

    const updatedUser = await user.save();

    return res.status(200).json({
      _id: updatedUser._id,
      name: updatedUser.name,
      email: updatedUser.email,
      token: req.headers.authorization?.split(' ')[1],
      notificationPreferences: updatedUser.notificationPreferences,
      isTwoFactorEnabled: updatedUser.isTwoFactorEnabled,
      currency: updatedUser.currency,
    });
  } catch (error) {
    console.error('Profile update error:', error);
    return res.status(500).json({ message: 'Profile update failed' });
  }
};

// Change Password
const changePassword = async (req, res) => {
  try {
    const { oldPassword, newPassword, confirmPassword } = req.body;

    if (!isString(oldPassword) || !isString(newPassword) || !isString(confirmPassword)) {
      return res.status(400).json({ message: 'Please fill all password fields' });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ message: 'New passwords do not match' });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ message: 'New password must be at least 8 characters' });
    }

    const user = await User.findById(req.user.id);

    if (!user || !user.password) {
      return res.status(404).json({ message: 'User not found or password unavailable' });
    }

    const isMatch = await bcrypt.compare(oldPassword, user.password);

    if (!isMatch) {
      return res.status(400).json({ message: 'Incorrect old password' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    const updated = await User.findOneAndUpdate(
      { _id: user._id, password: user.password },
      { $set: { password: hashedPassword }, $inc: { tokenVersion: 1 } },
      { new: true }
    ).select('tokenVersion');

    if (!updated) {
      return res.status(409).json({ message: 'Password was changed elsewhere. Please try again.' });
    }

    return res.status(200).json({
      message: 'Password changed successfully',
      token: generateToken(updated),
    });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ message: 'Password change failed' });
  }
};

// Generate 2FA Secret
const generate2FASecret = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (user.isTwoFactorEnabled) {
      return res.status(400).json({ message: 'Disable 2FA before generating a new secret' });
    }

    const secret = speakeasy.generateSecret({
      name: `PFM Dashboard (${user.email})`,
    });

    user.twoFactorSecret = {
      base32: secret.base32,
      otpauth_url: secret.otpauth_url,
    };
    user.twoFactorLastCounter = undefined;

    await user.save();

    const qrCodeUrl = await qrcode.toDataURL(secret.otpauth_url);

    return res.json({ qrCodeUrl });
  } catch (error) {
    console.error('2FA generation error:', error);
    return res.status(500).json({ message: 'Error generating 2FA secret' });
  }
};

// Verify 2FA and Enable It
const verify2FA = async (req, res) => {
  try {
    const { token } = req.body;

    if (!isNonEmptyString(token)) {
      return res.status(400).json({ message: '2FA token is required' });
    }

    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (!user.twoFactorSecret?.base32) {
      return res.status(400).json({ message: 'Generate a 2FA secret first' });
    }

    if (!consumeTotp(user, token)) {
      return res.status(400).json({ message: 'Invalid 2FA token. Please try again.' });
    }

    user.isTwoFactorEnabled = true;
    await user.save();

    return res.status(200).json({
      message: '2FA enabled successfully!',
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        token: req.headers.authorization?.split(' ')[1],
        notificationPreferences: user.notificationPreferences,
        isTwoFactorEnabled: user.isTwoFactorEnabled,
      },
    });
  } catch (error) {
    console.error('2FA verification error:', error);
    return res.status(500).json({ message: 'Error verifying 2FA' });
  }
};

// Disable 2FA
const disable2FA = async (req, res) => {
  try {
    const { password, token } = req.body;

    if (typeof password !== 'string' || !password || typeof token !== 'string' || !token) {
      return res.status(400).json({ message: 'Password and 2FA code are required' });
    }

    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (!user.isTwoFactorEnabled || !user.twoFactorSecret?.base32) {
      return res.status(400).json({ message: '2FA is not enabled' });
    }

    const isPasswordMatch = await bcrypt.compare(password, user.password);

    if (!isPasswordMatch) {
      return res.status(400).json({ message: 'Incorrect password' });
    }

    if (!consumeTotp(user, token)) {
      return res.status(400).json({ message: 'Invalid 2FA code' });
    }

    user.isTwoFactorEnabled = false;
    user.twoFactorSecret = undefined;
    user.twoFactorLastCounter = undefined;

    await user.save();

    return res.status(200).json({
      message: '2FA disabled successfully.',
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        token: req.headers.authorization?.split(' ')[1],
        notificationPreferences: user.notificationPreferences,
        isTwoFactorEnabled: user.isTwoFactorEnabled,
      },
    });
  } catch (error) {
    console.error('2FA disable error:', error);
    return res.status(500).json({ message: 'Error disabling 2FA' });
  }
};

// Verify 2FA During Login
const verify2FALogin = async (req, res) => {
  try {
    const { tempToken, token } = req.body;

    if (!isNonEmptyString(tempToken) || !isNonEmptyString(token)) {
      return res.status(400).json({ message: 'Temporary token and 2FA code are required' });
    }

    const decodedTemp = jwt.verify(tempToken, process.env.JWT_SECRET);

    if (!decodedTemp.is2FAPending) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const user = await User.findById(decodedTemp.id);

    if (!user || !user.isTwoFactorEnabled || !user.twoFactorSecret?.base32) {
      return res.status(401).json({ message: 'User not found or 2FA not enabled' });
    }

    if (!consumeTotp(user, token)) {
      return res.status(400).json({ message: 'Invalid 2FA token' });
    }

    await user.save();

    return res.json({
      _id: user.id,
      name: user.name,
      email: user.email,
      token: generateToken(user),
      notificationPreferences: user.notificationPreferences,
      isTwoFactorEnabled: user.isTwoFactorEnabled,
    });
  } catch (error) {
    console.error('2FA login verification error:', error);
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
};

module.exports = {
  registerUser,
  loginUser,
  updateUserProfile,
  changePassword,
  generate2FASecret,
  verify2FA,
  disable2FA,
  verify2FALogin,
};
