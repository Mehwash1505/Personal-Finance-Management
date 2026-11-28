// File: frontend/src/config/api.js
import axios from 'axios';

// Use Render's URL if available, otherwise use localhost
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:5001';

const PUBLIC_PATHS = ['/', '/login', '/register', '/verify-2fa'];

export const api = axios.create({ baseURL: API_BASE_URL });

api.interceptors.request.use((config) => {
  try {
    const stored = JSON.parse(localStorage.getItem('user'));
    if (stored?.token) {
      config.headers.Authorization = `Bearer ${stored.token}`;
    }
  } catch (error) {
    console.error('Unable to read authentication details:', error);
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('user');
      if (!PUBLIC_PATHS.includes(window.location.pathname)) {
        window.location.assign('/login');
      }
    }
    return Promise.reject(error);
  }
);

export default API_BASE_URL;
