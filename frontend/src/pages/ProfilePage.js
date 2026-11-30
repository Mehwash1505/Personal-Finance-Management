import React, { useState, useContext, useEffect, useCallback } from 'react';
import axios from 'axios';
import { motion } from 'framer-motion';
import { useLocation } from 'react-router-dom';
import { CheckBadgeIcon, MoonIcon, SunIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';

import AuthContext from '../context/AuthContext';
import ThemeContext from '../context/ThemeContext';
import API_BASE_URL from '../config/api';
import { api } from '../config/api';
import Message from '../components/Message';
import AccountAggregatorCard from '../components/AccountAggregatorCard';
import { formatCurrency } from '../utils/currency';

const CURRENCIES = [
  { value: 'INR', label: 'Indian Rupee (INR ₹)' },
  { value: 'USD', label: 'US Dollar (USD $)' },
];

const getInitials = (name = '') =>
  name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'U';

const SectionCard = ({ id, title, description, children }) => (
  <section id={id} className="card scroll-mt-24 p-6">
    <div className="mb-5">
      <h2 className="text-lg font-bold text-text-light">{title}</h2>
      {description && <p className="mt-1 text-sm text-text-muted">{description}</p>}
    </div>
    {children}
  </section>
);

const Label = ({ children }) => (
  <label className="mb-1.5 block text-sm font-medium text-text-muted">{children}</label>
);

const ProfilePage = () => {
  const { user, login } = useContext(AuthContext);
  const { theme, setTheme } = useContext(ThemeContext);
  const location = useLocation();

  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [preferences, setPreferences] = useState({ sendBillAlerts: true, sendBudgetAlerts: true });
  const [isProfileSubmitting, setIsProfileSubmitting] = useState(false);
  const [profileError, setProfileError] = useState('');

  const [passwordData, setPasswordData] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' });
  const [isPasswordSubmitting, setIsPasswordSubmitting] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const [qrCode, setQrCode] = useState(null);
  const [twoFactorToken, setTwoFactorToken] = useState('');
  const [is2FALoading, setIs2FALoading] = useState(false);
  const [twoFactorError, setTwoFactorError] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');

  const [linkedAccounts, setLinkedAccounts] = useState([]);

  const fetchLinkedAccounts = useCallback(async () => {
    try {
      const { data } = await api.get('/api/aa/accounts');
      setLinkedAccounts(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Failed to load linked accounts:', error);
    }
  }, []);

  useEffect(() => {
    fetchLinkedAccounts();
  }, [fetchLinkedAccounts]);

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setCurrency(user.currency || 'INR');
    if (user.notificationPreferences) setPreferences(user.notificationPreferences);
  }, [user]);

  useEffect(() => {
    if (!location.hash) return;
    const target = document.getElementById(location.hash.slice(1));
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [location.hash, user]);

  const authConfig = { headers: { Authorization: `Bearer ${user?.token}` } };
  const linkedBalance = linkedAccounts.reduce((sum, a) => sum + (Number(a.balance) || 0), 0);

  const onProfileSubmit = async (e) => {
    e.preventDefault();
    setIsProfileSubmitting(true);
    setProfileError('');
    try {
      const res = await axios.put(
        `${API_BASE_URL}/api/users/profile`,
        { name, currency, preferences },
        authConfig
      );
      login({ ...user, ...res.data });
      toast.success('Profile updated successfully!');
    } catch (error) {
      const message = error.response?.data?.message || 'Failed to update profile.';
      setProfileError(message);
      toast.error(message);
    } finally {
      setIsProfileSubmitting(false);
    }
  };

  const onPasswordChange = (e) => {
    setPasswordData({ ...passwordData, [e.target.name]: e.target.value });
  };

  const onPasswordSubmit = async (e) => {
    e.preventDefault();
    setPasswordError('');

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      const message = 'New passwords do not match';
      setPasswordError(message);
      toast.error(message);
      return;
    }

    setIsPasswordSubmitting(true);
    try {
      const res = await axios.put(
        `${API_BASE_URL}/api/users/profile/change-password`,
        { ...passwordData },
        authConfig
      );
      login({ ...user, token: res.data.token });
      toast.success(res.data.message || 'Password changed successfully!');
      setPasswordData({ oldPassword: '', newPassword: '', confirmPassword: '' });
    } catch (error) {
      const message = error.response?.data?.message || 'Failed to change password';
      setPasswordError(message);
      toast.error(message);
    } finally {
      setIsPasswordSubmitting(false);
    }
  };

  const handlePrefChange = (e) => {
    setPreferences({ ...preferences, [e.target.name]: e.target.checked });
  };

  const handleGenerate2FA = async () => {
    setIs2FALoading(true);
    setTwoFactorError('');
    try {
      const res = await axios.post(`${API_BASE_URL}/api/users/2fa/generate`, {}, authConfig);
      setQrCode(res.data.qrCodeUrl);
    } catch (error) {
      toast.error('Failed to generate QR code.');
    } finally {
      setIs2FALoading(false);
    }
  };

  const handleVerify2FA = async () => {
    setIs2FALoading(true);
    setTwoFactorError('');
    try {
      const res = await axios.post(`${API_BASE_URL}/api/users/2fa/verify`, { token: twoFactorToken }, authConfig);
      toast.success(res.data.message);
      setQrCode(null);
      setTwoFactorToken('');
      login(res.data.user);
    } catch (error) {
      const message = error.response?.data?.message || 'Invalid token';
      setTwoFactorError(message);
      toast.error(message);
    } finally {
      setIs2FALoading(false);
    }
  };

  const handleDisable2FA = async (e) => {
    e.preventDefault();
    if (!window.confirm('Are you sure you want to disable 2FA?')) return;
    setIs2FALoading(true);
    try {
      const res = await axios.post(
        `${API_BASE_URL}/api/users/2fa/disable`,
        { password: disablePassword, token: disableCode },
        authConfig
      );
      toast.success(res.data.message);
      setDisablePassword('');
      setDisableCode('');
      login(res.data.user);
    } catch (error) {
      toast.error('Failed to disable 2FA.');
    } finally {
      setIs2FALoading(false);
    }
  };

  if (!user) return null;

  return (
    <motion.div
      className="container mx-auto max-w-6xl px-2 py-6 space-y-6"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
    >
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-600 via-indigo-500 to-emerald-500 p-6 text-white shadow-lg sm:p-8">
        <div className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-white/20 text-3xl font-bold ring-4 ring-white/30">
            {getInitials(user.name)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-bold">{user.name}</h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold">
                <CheckBadgeIcon className="h-4 w-4" /> Account Verified
              </span>
            </div>
            <p className="truncate text-sm text-white/80">{user.email}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                Currency: {(user.currency || 'INR') === 'USD' ? 'USD $' : 'INR ₹'}
              </span>
              <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                {linkedAccounts.length} linked bank{linkedAccounts.length === 1 ? '' : 's'}
              </span>
              {linkedAccounts.length > 0 && (
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                  Simulated balance {formatCurrency(linkedBalance)}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <SectionCard
            title="Personal information & preferences"
            description="How Veritas addresses you and formats your money."
          >
            <form onSubmit={onProfileSubmit} className="space-y-5">
              {profileError && <Message>{profileError}</Message>}

              <div>
                <Label>Name</Label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="field"
                  required
                  disabled={isProfileSubmitting}
                />
              </div>

              <div>
                <Label>Email</Label>
                <input type="email" value={user.email} className="field opacity-70" disabled />
              </div>

              <div>
                <Label>Preferred currency</Label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="field"
                  disabled={isProfileSubmitting}
                >
                  {CURRENCIES.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <Label>Notifications</Label>
                <div className="space-y-2.5">
                  {[
                    { name: 'sendBillAlerts', label: 'Email me for bill reminders' },
                    { name: 'sendBudgetAlerts', label: 'Email me for budget alerts' },
                  ].map((item) => (
                    <label key={item.name} className="flex cursor-pointer items-center gap-3 text-sm text-text-light">
                      <input
                        type="checkbox"
                        name={item.name}
                        checked={!!preferences[item.name]}
                        onChange={handlePrefChange}
                        disabled={isProfileSubmitting}
                        className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary dark:border-slate-700 dark:bg-slate-800"
                      />
                      {item.label}
                    </label>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={isProfileSubmitting}
                className="w-full rounded-xl bg-primary py-3 font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isProfileSubmitting ? 'Saving...' : 'Save changes'}
              </button>
            </form>
          </SectionCard>

          <SectionCard title="Change password" description="Use at least 8 characters.">
            <form onSubmit={onPasswordSubmit} className="space-y-5">
              {passwordError && <Message>{passwordError}</Message>}
              {[
                { name: 'oldPassword', label: 'Current password' },
                { name: 'newPassword', label: 'New password' },
                { name: 'confirmPassword', label: 'Confirm new password' },
              ].map((item) => (
                <div key={item.name}>
                  <Label>{item.label}</Label>
                  <input
                    type="password"
                    name={item.name}
                    value={passwordData[item.name]}
                    onChange={onPasswordChange}
                    className="field"
                    required
                    disabled={isPasswordSubmitting}
                  />
                </div>
              ))}
              <button
                type="submit"
                disabled={isPasswordSubmitting}
                className="w-full rounded-xl bg-slate-900 py-3 font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
              >
                {isPasswordSubmitting ? 'Saving...' : 'Change password'}
              </button>
            </form>
          </SectionCard>
        </div>

        <div className="space-y-6">
          <div id="accounts" className="scroll-mt-24">
            <AccountAggregatorCard
              accounts={linkedAccounts}
              onChanged={fetchLinkedAccounts}
            />
          </div>

          <SectionCard
            id="security"
            title="Security & appearance"
            description="Protect your account and choose how Veritas looks."
          >
            <div className="space-y-6">
              <div>
                <h3 className="mb-2 text-sm font-semibold text-text-light">Two-factor authentication</h3>
                {user.isTwoFactorEnabled ? (
                  <div className="space-y-3">
                    <p className="text-sm text-text-muted">
                      2FA is <span className="font-semibold text-secondary">enabled</span> on your account.
                    </p>
                    <form onSubmit={handleDisable2FA} className="space-y-3">
                      <div>
                        <Label>Current password</Label>
                        <input
                          type="password"
                          value={disablePassword}
                          onChange={(e) => setDisablePassword(e.target.value)}
                          className="field"
                          required
                          disabled={is2FALoading}
                        />
                      </div>
                      <div>
                        <Label>6-digit code from your authenticator</Label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={disableCode}
                          onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, ''))}
                          className="field text-center tracking-widest"
                          maxLength={6}
                          required
                          disabled={is2FALoading}
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={is2FALoading || disableCode.length < 6 || !disablePassword}
                        className="w-full rounded-xl bg-danger py-2.5 font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {is2FALoading ? 'Disabling...' : 'Disable 2FA'}
                      </button>
                    </form>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-sm text-text-muted">
                      Scan the QR code with an authenticator app, then enter the 6-digit code.
                    </p>
                    {!qrCode && (
                      <button
                        type="button"
                        onClick={handleGenerate2FA}
                        disabled={is2FALoading}
                        className="w-full rounded-xl bg-secondary py-2.5 font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {is2FALoading ? 'Generating...' : 'Generate 2FA secret'}
                      </button>
                    )}

                    {qrCode && (
                      <div className="space-y-3 text-center">
                        <img src={qrCode} alt="2FA QR Code" className="mx-auto rounded-lg bg-white p-2" />
                        {twoFactorError && <Message>{twoFactorError}</Message>}
                        <div className="text-left">
                          <Label>6-digit code</Label>
                          <input
                            type="text"
                            value={twoFactorToken}
                            onChange={(e) => setTwoFactorToken(e.target.value.replace(/\D/g, ''))}
                            className="field text-center tracking-widest"
                            maxLength={6}
                            disabled={is2FALoading}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleVerify2FA}
                          disabled={is2FALoading || twoFactorToken.length < 6}
                          className="w-full rounded-xl bg-primary py-2.5 font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
                        >
                          {is2FALoading ? 'Verifying...' : 'Verify & enable'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-border pt-6">
                <h3 className="mb-3 text-sm font-semibold text-text-light">Appearance</h3>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { mode: 'light', label: 'Light', Icon: SunIcon },
                    { mode: 'dark', label: 'Dark', Icon: MoonIcon },
                  ].map(({ mode, label, Icon }) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTheme(mode)}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition-colors ${
                        theme === mode
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                          : 'border-border text-text-muted hover:text-text-light'
                      }`}
                    >
                      <Icon className="h-5 w-5" /> {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </SectionCard>
        </div>
      </div>
    </motion.div>
  );
};

export default ProfilePage;
