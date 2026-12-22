// Express backend for Google Sheets proxy & Monte Carlo simulations

import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { sheets as createSheetsClient } from '@googleapis/sheets';
import { GoogleAuth } from 'google-auth-library';
import { createClient } from '@supabase/supabase-js';
import { runMonteCarloSimulation } from './simulationEngine.js';

const app = express();

// Restrict CORS to allowed origins (configurable via ALLOWED_ORIGINS env var)
const allowedOrigins = (
  process.env.ALLOWED_ORIGINS ||
  'http://localhost:5173,http://localhost:4173,https://tubular-seahorse-98b084.netlify.app,https://portfolio-prophet.netlify.app'
)
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Allow requests with no Origin header (health checks, server-to-server)
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
  })
);
app.use(express.json({ limit: '100kb' }));

// Rate limiters
const simulateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many simulation requests, please try again shortly.' },
});

const sheetsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many Google Sheets requests, please try again shortly.' },
});

// Supabase client for JWT verification
const supabaseUrl =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  'https://swoxrmhukrhvssyynyzv.supabase.co';
const supabaseAnonKey =
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN3b3hybWh1a3JodnNzeXlueXp2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDcxNDgyMDUsImV4cCI6MjA2MjcyNDIwNX0.c4pPDmlRp40uZ2zi5rkuIVHBJrJ2Wz-jKX2d6c2qNAw';

const supabase = createClient(supabaseUrl, supabaseAnonKey);

const allowedSheetsEmails = (
  process.env.ALLOWED_SHEETS_EMAILS || 'srigi001@gmail.com'
)
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

async function requireSheetsAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: 'Invalid or expired session token' });
    }

    const userEmail = (data.user.email || '').toLowerCase();
    if (allowedSheetsEmails.length > 0 && !allowedSheetsEmails.includes(userEmail)) {
      return res.status(403).json({ error: 'Forbidden: unauthorized user' });
    }

    req.user = data.user;
    return next();
  } catch (err) {
    console.error('Auth verification error:', err.message);
    return res.status(401).json({ error: 'Authentication verification failed' });
  }
}

// Google Sheets API setup with environment variable support
let sheets = null;

try {
  if (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) {
    const auth = new GoogleAuth({
      credentials: {
        client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
        private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      },
      scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });
    sheets = createSheetsClient({ version: 'v4', auth });
    console.log('Google Sheets API initialized with environment variables');
  } else {
    const auth = new GoogleAuth({
      keyFile: './google-credentials.json',
      scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });
    sheets = createSheetsClient({ version: 'v4', auth });
    console.log('Google Sheets API initialized with key file');
  }
} catch (error) {
  console.warn('Google Sheets API not available:', error.message);
  sheets = null;
}

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Authenticated Google Sheets endpoint
app.post('/api/google-sheets', sheetsLimiter, requireSheetsAuth, async (req, res) => {
  try {
    if (!sheets) {
      return res.status(500).json({
        error: 'Google Sheets API not configured',
      });
    }

    const { spreadsheetId, range = 'Sheet1!A:Z' } = req.body || {};

    if (!spreadsheetId || typeof spreadsheetId !== 'string' || !/^[a-zA-Z0-9-_]{10,100}$/.test(spreadsheetId.trim())) {
      return res.status(400).json({ error: 'Valid Spreadsheet ID is required' });
    }

    if (typeof range !== 'string' || range.length > 100) {
      return res.status(400).json({ error: 'Invalid range parameter' });
    }

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: spreadsheetId.trim(),
      range,
    });

    const rows = response.data.values || [];

    return res.json({
      success: true,
      rows,
      spreadsheetId: spreadsheetId.trim(),
      range,
    });
  } catch (error) {
    console.error('Google Sheets API error:', error.message);
    return res.status(500).json({
      error: 'Failed to fetch Google Sheets data',
    });
  }
});

// Single Monte Carlo simulation endpoint
app.post('/api/simulate', simulateLimiter, (req, res) => {
  try {
    const result = runMonteCarloSimulation(req.body);
    return res.json(result);
  } catch (error) {
    const statusCode = error.statusCode || 500;
    if (statusCode >= 500) {
      console.error('Simulation error:', error);
    }
    return res.status(statusCode).json({
      error: statusCode < 500 ? error.message : 'Simulation error',
    });
  }
});

// Batch Monte Carlo simulation endpoint (1 HTTP round-trip for all assets)
const MAX_BATCH_SIMULATIONS = 50;
app.post('/api/simulate/batch', simulateLimiter, (req, res) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items must be a non-empty array' });
  }
  if (items.length > MAX_BATCH_SIMULATIONS) {
    return res.status(400).json({ error: `Maximum ${MAX_BATCH_SIMULATIONS} simulations per batch` });
  }

  const results = {};
  const errors = {};

  for (const item of items) {
    const key = typeof item?.key === 'string' && item.key.trim() ? item.key.trim() : null;
    if (!key) continue;
    try {
      results[key] = runMonteCarloSimulation(item.payload);
    } catch (error) {
      errors[key] = error.statusCode && error.statusCode < 500 ? error.message : 'Simulation error';
    }
  }

  return res.json({ results, errors });
});

const port = process.env.PORT || 3001;
app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});