// src/utils/calcMetrics.ts
import { YFINANCE_API_BASE } from './config';

interface RawPriceResponse {
  prices?: Array<number | number[]>;
  dates?: string[];
}

export interface PricePoint {
  date: string;
  price: number;
}

export interface AssetMetrics {
  description: string;
  cagr1Y: number;
  cagr5Y: number;
  cagr10Y: number;
  cagrBlended: number;
  volatility1Y: number;
  volatility5Y: number;
  volatility10Y: number;
  volatilityBlended: number;
  currentPrice: number;
}

/**
 * Shared retryable fetch for 10Y daily price history from the yfinance backend.
 */
async function fetchRawPriceHistory(symbol: string): Promise<RawPriceResponse> {
  const encodedSymbol = encodeURIComponent(symbol.trim());
  const timestamp = Date.now();
  const requestId = Math.random().toString(36).slice(2, 9);

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(
        `${YFINANCE_API_BASE}/api/price-history?symbol=${encodedSymbol}&period=10y&interval=1d&_t=${timestamp}&_id=${requestId}&_attempt=${attempt}`,
        {
          headers: {
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            Pragma: 'no-cache',
            Expires: '0',
          },
        }
      );

      if (!res.ok) {
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
          continue;
        }
        throw new Error(`API failed for ${symbol}: HTTP ${res.status} ${res.statusText}`);
      }

      const data: RawPriceResponse = await res.json();

      if (!Array.isArray(data.prices) || data.prices.length === 0) {
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
          continue;
        }
        throw new Error(`No price data returned for ${symbol}`);
      }

      return data;
    } catch (error) {
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      } else {
        throw error;
      }
    }
  }

  throw new Error(`Failed to fetch data for ${symbol}`);
}

/**
 * Fetch the full 10Y daily price history (numbers only).
 */
export async function fetch10YPriceHistory(symbol: string): Promise<number[]> {
  const data = await fetchRawPriceHistory(symbol);
  return (data.prices ?? [])
    .map((p) => (Array.isArray(p) ? Number(p[0]) : Number(p)))
    .filter((p) => Number.isFinite(p) && p > 0);
}

/**
 * Fetch the full 10Y daily price history with dates.
 * Returns array of { date, price } objects.
 */
export async function fetch10YPriceHistoryWithDates(symbol: string): Promise<PricePoint[]> {
  const data = await fetchRawPriceHistory(symbol);
  const rawPrices = data.prices ?? [];

  if (Array.isArray(data.dates) && data.dates.length === rawPrices.length) {
    return rawPrices
      .map((p, i) => ({
        date: data.dates![i],
        price: Array.isArray(p) ? Number(p[0]) : Number(p),
      }))
      .filter((pt) => Boolean(pt.date) && Number.isFinite(pt.price) && pt.price > 0);
  }

  // Fallback when dates are omitted: approximate trading-day dates backwards from today
  const now = new Date();
  const totalTradingDays = Math.max(0, rawPrices.length - 1);
  const startDate = new Date(now);
  startDate.setUTCDate(startDate.getUTCDate() - Math.floor((totalTradingDays * 365) / 252));

  return rawPrices
    .map((p, i) => {
      const price = Array.isArray(p) ? Number(p[0]) : Number(p);
      const date = new Date(startDate);
      date.setUTCDate(date.getUTCDate() + Math.floor((i * 365) / 252));
      return { date: date.toISOString().split('T')[0], price };
    })
    .filter((pt) => Number.isFinite(pt.price) && pt.price > 0);
}

/**
 * CAGR calculated from actual time span of price data.
 * N prices span (N - 1) trading intervals (252 trading days per year).
 */
export function calculateCAGR(prices: number[]): number {
  const valid = prices.filter((p) => Number.isFinite(p) && p > 0);
  if (valid.length < 2) return 0;

  const start = valid[0];
  const end = valid[valid.length - 1];
  const actualYears = (valid.length - 1) / 252;

  if (actualYears <= 0 || start <= 0) return 0;
  return Math.pow(end / start, 1 / actualYears) - 1;
}

/**
 * Annualized volatility from daily prices (sample std dev * sqrt(252)).
 * Requires at least 3 valid positive prices (>= 2 daily log returns).
 */
export function calculateVolatility(prices: number[]): number {
  const valid = prices.filter((p) => Number.isFinite(p) && p > 0);
  if (valid.length < 3) return 0;

  const logRets: number[] = [];
  for (let i = 1; i < valid.length; i++) {
    logRets.push(Math.log(valid[i] / valid[i - 1]));
  }

  const mean = logRets.reduce((sum, r) => sum + r, 0) / logRets.length;
  const variance =
    logRets.reduce((sum, r) => sum + Math.pow(r - mean, 2), 0) /
    (logRets.length - 1);

  return Math.sqrt(variance) * Math.sqrt(252);
}

/**
 * Returns CAGR & volatility across 1Y, 5Y, 10Y, and Blended windows.
 */
export async function fetchAssetData(symbol: string): Promise<AssetMetrics> {
  // Brief throttle delay to avoid upstream rate limiting
  await new Promise((resolve) => setTimeout(resolve, 300));

  const prices10Y = await fetch10YPriceHistory(symbol);
  if (prices10Y.length === 0) {
    throw new Error(`No valid positive prices returned for ${symbol}`);
  }

  const idx5Y = Math.max(0, prices10Y.length - 1260);
  const idx1Y = Math.max(0, prices10Y.length - 252);
  const prices5Y = prices10Y.slice(idx5Y);
  const prices1Y = prices10Y.slice(idx1Y);

  const cagr10Y = calculateCAGR(prices10Y);
  const cagr5Y = calculateCAGR(prices5Y);
  const cagr1Y = calculateCAGR(prices1Y);
  const volatility10Y = calculateVolatility(prices10Y);
  const volatility5Y = calculateVolatility(prices5Y);
  const volatility1Y = calculateVolatility(prices1Y);

  const cagrBlended = 0.3 * cagr5Y + 0.7 * cagr10Y;
  const volatilityBlended = 0.3 * volatility5Y + 0.7 * volatility10Y;

  return {
    description: symbol.toUpperCase(),
    cagr1Y,
    cagr5Y,
    cagr10Y,
    cagrBlended,
    volatility1Y,
    volatility5Y,
    volatility10Y,
    volatilityBlended,
    currentPrice: prices10Y[prices10Y.length - 1],
  };
}
