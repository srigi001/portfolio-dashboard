// Google Sheets API utilities
import { BACKEND_API_BASE } from './config';
import { supabase } from './supabaseClient';

/**
 * Parse a numeric cell value that may contain currency symbols or thousands separators
 * (e.g. "$1,234.56", "₪500", "1,000.5").
 */
export function parseNumericCell(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value !== 'string') return 0;
  const cleaned = value.replace(/[^0-9.-]/g, '');
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Read spreadsheet data from the authenticated backend API
 */
export async function readSpreadsheet(spreadsheetId, range = 'Universal!H:M') {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;

  const headers = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${BACKEND_API_BASE}/api/google-sheets`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      spreadsheetId,
      range,
    }),
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const errBody = await response.json();
      if (errBody?.error) detail = errBody.error;
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new Error(`API Error: ${detail}`);
  }

  const data = await response.json();
  return data.rows || [];
}

/**
 * Parse portfolio data from spreadsheet rows
 * @param {Array} rows - Raw spreadsheet data
 * @param {Object} customRates - Optional custom exchange rates { ilsRate, gbpRate }
 * @returns {Array} - Parsed asset data
 */
export function parsePortfolioData(rows, customRates = {}) {
  const dataRowsRaw = rows || [];
  if (dataRowsRaw.length < 1) {
    throw new Error('Spreadsheet data is empty');
  }

  // 1. Detect the header row (search first 10 rows for keywords)
  let headerRowIndex = -1;
  let headers = [];

  for (let i = 0; i < Math.min(dataRowsRaw.length, 10); i++) {
    const row = dataRowsRaw[i];
    if (!Array.isArray(row)) continue;
    const rowStr = row.join(' ').toLowerCase();
    const hasAsset = rowStr.includes('asset') || rowStr.includes('symbol');
    const hasDate = rowStr.includes('date');
    const hasShares = rowStr.includes('shares');
    const hasPrice = rowStr.includes('price');
    const hasPortfolio = rowStr.includes('portfolio') || rowStr.includes('account');

    const score =
      (hasAsset ? 1 : 0) +
      (hasDate ? 1 : 0) +
      (hasShares ? 1 : 0) +
      (hasPrice ? 1 : 0) +
      (hasPortfolio ? 1 : 0);

    if (score >= 2) {
      headerRowIndex = i;
      headers = row;
      break;
    }
  }

  if (headerRowIndex === -1) {
    headerRowIndex = 0;
    headers = dataRowsRaw[0];
  }

  const dataRows = dataRowsRaw.slice(headerRowIndex + 1);
  const normalizedHeaders = headers.map((h) => String(h || '').toLowerCase());

  const portfolioIndex = normalizedHeaders.findIndex(
    (val) =>
      val.includes('portfolio') ||
      val.includes('account') ||
      val.includes('pension') ||
      val.includes('gemel')
  );
  const symbolIndex = normalizedHeaders.findIndex(
    (val) => val.includes('asset') || val.includes('symbol')
  );
  const dateIndex = normalizedHeaders.findIndex(
    (val) => val.includes('purchase date') || val.includes('date')
  );
  const sharesIndex = normalizedHeaders.findIndex(
    (val) => val.includes('# of shares') || val.includes('shares') || val.includes('qty')
  );
  const priceIndex = normalizedHeaders.findIndex(
    (val) => val.includes('purchase price raw') || val.includes('price')
  );
  const currencyIndex = normalizedHeaders.findIndex((val) => val.includes('currency'));

  if (symbolIndex === -1 || dateIndex === -1 || sharesIndex === -1 || priceIndex === -1) {
    throw new Error(
      'Required columns (Asset, Date, Shares, Price) not found. Check your spreadsheet headers.'
    );
  }

  const exchangeRates = {
    USD: 1.0,
    ILS: customRates.ilsRate ? 1 / customRates.ilsRate : 0.2933,
    GBP: customRates.gbpRate ? customRates.gbpRate : 1.27,
  };

  const assetsBySymbol = {};

  dataRows.forEach((row) => {
    if (!Array.isArray(row)) return;
    const symbol = row[symbolIndex]?.trim();
    if (!symbol || /^\d+\.?\d*$/.test(symbol)) {
      return;
    }

    const shares = parseNumericCell(row[sharesIndex]);
    const price = parseNumericCell(row[priceIndex]);
    const date = row[dateIndex]?.trim() || '';
    const currency =
      currencyIndex !== -1 ? row[currencyIndex]?.trim().toUpperCase() || 'USD' : 'USD';

    if (shares <= 0 || price <= 0) return;

    if (!assetsBySymbol[symbol]) {
      assetsBySymbol[symbol] = {
        symbol,
        purchases: [],
        totalShares: 0,
        totalInvested: 0,
        averageCostBasis: 0,
        currency,
      };
    }

    const usdRate = exchangeRates[currency] ?? 1.0;
    const priceUSD = price * usdRate;
    const portfolio =
      portfolioIndex !== -1 ? row[portfolioIndex]?.trim() || 'Default' : 'Default';

    assetsBySymbol[symbol].purchases.push({
      date,
      shares,
      portfolio,
      priceUSD,
      priceOriginal: price,
      currency,
      totalUSD: shares * priceUSD,
    });
  });

  Object.values(assetsBySymbol).forEach((asset) => {
    asset.totalShares = asset.purchases.reduce((sum, p) => sum + p.shares, 0);
    asset.totalInvested = asset.purchases.reduce((sum, p) => sum + p.totalUSD, 0);
    asset.averageCostBasis =
      asset.totalShares > 0 ? asset.totalInvested / asset.totalShares : 0;
  });

  return Object.values(assetsBySymbol);
}

/**
 * Fetch and parse portfolio data from Google Sheets
 */
export async function fetchPortfolioData(spreadsheetId, range = 'Universal!H:M', customRates = {}) {
  const rows = await readSpreadsheet(spreadsheetId, range);
  return parsePortfolioData(rows, customRates);
}