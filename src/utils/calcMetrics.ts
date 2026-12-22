// src/utils/calcMetrics.ts
import { YFINANCE_API_BASE } from './config';

interface RawPriceResponse {
  symbol?: string;
  prices?: Array<number | number[]>;
  dates?: string[];
  stale?: boolean;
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

function normalizePricePoints(data: RawPriceResponse): PricePoint[] {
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
 * Shared retryable fetch for 10Y daily price history from the yfinance backend.
 * Does not send cache-busting query params so HTTP Cache-Control works properly.
 */
async function fetchRawPriceHistory(symbol: string): Promise<RawPriceResponse> {
  const encodedSymbol = encodeURIComponent(symbol.trim());

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(
        `${YFINANCE_API_BASE}/api/price-history?symbol=${encodedSymbol}&period=10y&interval=1d`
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
 */
export async function fetch10YPriceHistoryWithDates(symbol: string): Promise<PricePoint[]> {
  const data = await fetchRawPriceHistory(symbol);
  return normalizePricePoints(data);
}

/**
 * Batch-fetch 10Y price histories (with real trading dates) for multiple symbols in 1 request.
 * Automatically falls back to individual calls if the batch endpoint is unavailable.
 */
export async function fetchBatchAssetHistory(
  symbols: string[]
): Promise<{ historyBySymbol: Record<string, PricePoint[]>; errorsBySymbol: Record<string, string> }> {
  const uniqueSymbols = Array.from(new Set(symbols.map((s) => s.trim()).filter(Boolean)));
  const historyBySymbol: Record<string, PricePoint[]> = {};
  const errorsBySymbol: Record<string, string> = {};

  if (uniqueSymbols.length === 0) {
    return { historyBySymbol, errorsBySymbol };
  }

  try {
    const encoded = uniqueSymbols.map(encodeURIComponent).join(',');
    const res = await fetch(
      `${YFINANCE_API_BASE}/api/price-history/batch?symbols=${encoded}&period=10y&interval=1d`
    );

    if (res.ok) {
      const data: {
        results?: Record<string, RawPriceResponse>;
        errors?: Record<string, string>;
      } = await res.json();

      for (const sym of uniqueSymbols) {
        const raw = data.results?.[sym];
        if (raw && Array.isArray(raw.prices) && raw.prices.length > 0) {
          historyBySymbol[sym] = normalizePricePoints(raw);
        } else if (data.errors?.[sym]) {
          errorsBySymbol[sym] = data.errors[sym];
        } else {
          errorsBySymbol[sym] = `No price data returned for ${sym}`;
        }
      }
      return { historyBySymbol, errorsBySymbol };
    }
  } catch {
    // Fall back to individual symbol requests below
  }

  for (const sym of uniqueSymbols) {
    try {
      const points = await fetch10YPriceHistoryWithDates(sym);
      if (points.length > 0) {
        historyBySymbol[sym] = points;
      } else {
        errorsBySymbol[sym] = `No valid prices returned for ${sym}`;
      }
    } catch (err) {
      errorsBySymbol[sym] = err instanceof Error ? err.message : 'Failed to fetch data';
    }
  }

  return { historyBySymbol, errorsBySymbol };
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
 * Compute all CAGR/volatility windows + currentPrice from an already-fetched PricePoint array.
 * Avoids making a second HTTP request when history is already loaded.
 */
export function computeMetricsFromHistory(symbol: string, points: PricePoint[]): AssetMetrics {
  const prices10Y = points.map((pt) => pt.price).filter((p) => Number.isFinite(p) && p > 0);
  if (prices10Y.length === 0) {
    throw new Error(`No valid positive prices available for ${symbol}`);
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

  return {
    description: symbol.toUpperCase(),
    cagr1Y,
    cagr5Y,
    cagr10Y,
    cagrBlended: 0.3 * cagr5Y + 0.7 * cagr10Y,
    volatility1Y,
    volatility5Y,
    volatility10Y,
    volatilityBlended: 0.3 * volatility5Y + 0.7 * volatility10Y,
    currentPrice: prices10Y[prices10Y.length - 1],
  };
}

/**
 * Fetch 10Y series for a single symbol and compute all CAGR & volatility metrics.
 */
export async function fetchAssetData(symbol: string): Promise<AssetMetrics> {
  const points = await fetch10YPriceHistoryWithDates(symbol);
  return computeMetricsFromHistory(symbol, points);
}
