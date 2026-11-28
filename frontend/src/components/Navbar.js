import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRightOnRectangleIcon,
  Bars3Icon,
  BuildingLibraryIcon,
  ChevronDownIcon,
  MoonIcon,
  ShieldCheckIcon,
  SunIcon,
  UserCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';

import AuthContext from '../context/AuthContext';
import ThemeContext from '../context/ThemeContext';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', end: true },
  { to: '/transactions', label: 'Transactions' },
  { to: '/dashboard/goals', label: 'Goals' },
  { to: '/investments', label: 'Investments' },
  { to: '/bills', label: 'Bills' },
  { to: '/ask-ai', label: 'Ask AI' },
];

const pillClass = ({ isActive }) =>
  `rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
    isActive
      ? 'bg-indigo-50 text-indigo-700 font-semibold dark:bg-indigo-500/15 dark:text-indigo-300'
      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
  }`;

const getInitials = (name = '') =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || 'U';

const Logo = () => (
  <Link to="/" className="flex items-center gap-2 z-50">
    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-indigo-600 text-sm font-extrabold text-white shadow-sm">
      V
    </span>
    <span className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Veritas</span>
  </Link>
);

const ThemeToggle = () => {
  const { theme, toggleTheme } = useContext(ThemeContext);
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
    >
      {isDark ? <SunIcon className="h-5 w-5" /> : <MoonIcon className="h-5 w-5" />}
    </button>
  );
};

const AvatarMenu = ({ user, onLogout }) => {
  const { theme, setTheme } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const navigate = useNavigate();
  const firstName = (user.name || 'User').split(' ')[0];

  useEffect(() => {
    if (!open) return undefined;

    const handleClick = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setOpen(false);
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const go = (path) => {
    setOpen(false);
    navigate(path);
  };

  const itemClass =
    'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800';

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-3 shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-indigo-600 text-xs font-bold text-white">
          {getInitials(user.name)}
        </span>
        <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{firstName}</span>
        <ChevronDownIcon className={`h-4 w-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-64 origin-top-right rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="mb-2 border-b border-slate-200 px-3 pb-3 pt-1 dark:border-slate-800">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{user.name}</p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{user.email}</p>
          </div>

          <button type="button" role="menuitem" className={itemClass} onClick={() => go('/profile')}>
            <UserCircleIcon className="h-5 w-5 text-slate-400" /> My Profile
          </button>
          <button type="button" role="menuitem" className={itemClass} onClick={() => go('/profile#accounts')}>
            <BuildingLibraryIcon className="h-5 w-5 text-slate-400" /> Linked Bank Accounts
          </button>
          <button type="button" role="menuitem" className={itemClass} onClick={() => go('/profile#security')}>
            <ShieldCheckIcon className="h-5 w-5 text-slate-400" /> Security &amp; 2FA
          </button>

          <div className="my-2 border-t border-slate-200 pt-2 dark:border-slate-800">
            <p className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Theme</p>
            <div className="grid grid-cols-2 gap-2 px-1">
              {['light', 'dark'].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setTheme(mode)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                    theme === mode
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={onLogout}
            className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium text-danger transition-colors hover:bg-red-50 dark:hover:bg-red-500/10"
          >
            <ArrowRightOnRectangleIcon className="h-5 w-5" /> Logout
          </button>
        </div>
      )}
    </div>
  );
};

const Navbar = () => {
  const navigate = useNavigate();
  const { user, logout } = useContext(AuthContext);
  const [isOpen, setIsOpen] = useState(false);

  const onLogout = () => {
    logout();
    setIsOpen(false);
    navigate('/login');
  };

  const closeMenu = () => setIsOpen(false);

  return (
    <header className="sticky top-0 z-50 border-b border-slate-200 bg-white/90 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/90">
      <nav className="container mx-auto flex items-center justify-between gap-4 px-4 py-3">
        <Logo />

        {user && (
          <ul className="hidden items-center gap-1 lg:flex">
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} className={pillClass}>
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        )}

        <div className="hidden items-center gap-3 lg:flex">
          {user ? (
            <>
              <ThemeToggle />
              <AvatarMenu user={user} onLogout={onLogout} />
            </>
          ) : (
            <>
              <ThemeToggle />
              <Link to="/login" className="text-sm font-medium text-slate-600 hover:text-primary dark:text-slate-300">
                Login
              </Link>
              <Link
                to="/register"
                className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-primary-hover"
              >
                Register
              </Link>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 lg:hidden">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setIsOpen((value) => !value)}
            aria-label="Toggle menu"
            className="rounded-lg p-2 text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {isOpen ? <XMarkIcon className="h-7 w-7" /> : <Bars3Icon className="h-7 w-7" />}
          </button>
        </div>

        {isOpen && (
          <motion.ul
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            className="fixed inset-x-0 top-[61px] z-40 flex h-[calc(100vh-61px)] flex-col items-center justify-start gap-4 overflow-y-auto bg-white p-8 dark:bg-slate-950 lg:hidden"
          >
            {user ? (
              <>
                {NAV_ITEMS.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={closeMenu}
                      className={({ isActive }) =>
                        `text-xl ${isActive ? 'font-semibold text-indigo-600 dark:text-indigo-300' : 'text-slate-700 dark:text-slate-200'}`
                      }
                    >
                      {item.label}
                    </NavLink>
                  </li>
                ))}
                <li><Link to="/profile" onClick={closeMenu} className="text-xl text-slate-700 dark:text-slate-200">My Profile</Link></li>
                <li>
                  <button onClick={onLogout} className="rounded-lg bg-danger px-6 py-3 text-lg font-bold text-white">
                    Logout
                  </button>
                </li>
              </>
            ) : (
              <>
                <li><Link to="/login" onClick={closeMenu} className="text-xl text-slate-700 dark:text-slate-200">Login</Link></li>
                <li><Link to="/register" onClick={closeMenu} className="rounded-lg bg-primary px-6 py-3 text-lg font-bold text-white">Register</Link></li>
              </>
            )}
          </motion.ul>
        )}
      </nav>
    </header>
  );
};

export default Navbar;
