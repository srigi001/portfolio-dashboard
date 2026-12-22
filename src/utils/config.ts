// Authentication configuration
export const USE_GOOGLE_AUTH = true;

// Development configuration (Vite-native)
export const IS_DEVELOPMENT = import.meta.env.DEV;

// Frontend origin for OAuth redirects
export const API_BASE_URL =
  typeof window !== 'undefined'
    ? window.location.origin
    : 'http://localhost:5173';

// Backend API endpoints (configurable via Vite env vars)
export const BACKEND_API_BASE =
  import.meta.env.VITE_BACKEND_URL ||
  'https://investment-dashboard-backend-gm79.onrender.com';

export const YFINANCE_API_BASE =
  import.meta.env.VITE_YFINANCE_URL ||
  'https://yfinance-backend.onrender.com';

// Owner email for Real Portfolio tab visibility (also enforced server-side)
export const OWNER_EMAIL =
  import.meta.env.VITE_OWNER_EMAIL || 'srigi001@gmail.com';
