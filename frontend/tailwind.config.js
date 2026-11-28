/** @type {import('tailwindcss').Config} */
const defaultTheme = require('tailwindcss/defaultTheme');

const themed = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

module.exports = {
  darkMode: 'class',
  content: ["./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Poppins', ...defaultTheme.fontFamily.sans],
      },
      colors: {
        'primary': '#3B82F6',
        'primary-hover': '#2563EB',
        'secondary': '#10B981',
        'danger': '#EF4444',
        'background': themed('background'),
        'surface': themed('surface'),
        'surface-dark': themed('surface-dark'),
        'border': themed('border'),
        'border-dark': themed('border'),
        'text-light': themed('text-light'),
        'text-muted': themed('text-muted'),
      },
    },
  },
  plugins: [],
};
