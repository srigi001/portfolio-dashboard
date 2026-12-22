import dayjs from 'dayjs';
import { TAX_RULES, getTaxCategory, normalizeDate } from './realPortfolioUtils';

/**
 * Compute annualized Money-Weighted Return (XIRR) using Newton-Raphson with bisection fallback.
 * @param {Array<{ date: string, amount: number }>} cashFlows - Negative for outflows (buys), positive for inflows (terminal value)
 * @returns {number | null} Annualized rate (e.g. 0.142 for 14.2%), or null if unsolvable
 */
export function calculateXIRR(cashFlows) {
  if (!Array.isArray(cashFlows) || cashFlows.length < 2) return null;

  const parsed = cashFlows
    .map((cf) => ({
      time: new Date(cf.date).getTime(),
      amount: Number(cf.amount),
    }))
    .filter((cf) => Number.isFinite(cf.time) && Number.isFinite(cf.amount) && cf.amount !== 0)
    .sort((a, b) => a.time - b.time);

  if (parsed.length < 2) return null;
  const hasNeg = parsed.some((cf) => cf.amount < 0);
  const hasPos = parsed.some((cf) => cf.amount > 0);
  if (!hasNeg || !hasPos) return null;

  const t0 = parsed[0].time;
  const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;
  const years = parsed.map((cf) => (cf.time - t0) / MS_PER_YEAR);
  if (years[years.length - 1] < 1 / 365.25) return null;

  const npv = (rate) => {
    let sum = 0;
    for (let i = 0; i < parsed.length; i++) {
      sum += parsed[i].amount / Math.pow(1 + rate, years[i]);
    }
    return sum;
  };

  const dNpv = (rate) => {
    let sum = 0;
    for (let i = 0; i < parsed.length; i++) {
      if (years[i] === 0) continue;
      sum -= (years[i] * parsed[i].amount) / Math.pow(1 + rate, years[i] + 1);
    }
    return sum;
  };

  // Newton-Raphson first
  let guess = 0.1;
  for (let iter = 0; iter < 50; iter++) {
    const f = npv(guess);
    if (Math.abs(f) < 1e-6) return guess;
    const df = dNpv(guess);
    if (!Number.isFinite(df) || Math.abs(df) < 1e-12) break;
    const next = guess - f / df;
    if (!Number.isFinite(next) || next <= -0.9999 || next > 100) break;
    if (Math.abs(next - guess) < 1e-7) return next;
    guess = next;
  }

  // Bisection fallback on [-0.95, 10.0]
  let low = -0.95;
  let high = 10.0;
  let fLow = npv(low);
  let fHigh = npv(high);
  if (fLow * fHigh > 0) return null;

  for (let iter = 0; iter < 100; iter++) {
    const mid = (low + high) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-6 || (high - low) / 2 < 1e-7) return mid;
    if (fLow * fMid <= 0) {
      high = mid;
      fHigh = fMid;
    } else {
      low = mid;
      fLow = fMid;
    }
  }
  return (low + high) / 2;
}

/**
 * Build daily portfolio series: market value, cumulative invested capital,
 * true Time-Weighted Return (TWR), drawdown (underwater) curve, risk metrics, and monthly returns.
 */
export function calculatePortfolioAnalyticsSeries(assets, priceHistoryData, getUsdRate, rangeKey = 'ALL') {
  const empty = {
    dates: [],
    values: [],
    invested: [],
    twrPercent: [],
    drawdownPercent: [],
    totalTWR: 0,
    xirr: null,
    maxDrawdown: 0,
    maxDrawdownDate: null,
    annualizedVolatility: 0,
    sharpeRatio: 0,
    sortinoRatio: 0,
    monthlyReturns: [],
    positiveMonthsPct: 0,
  };

  if (!assets?.length || !priceHistoryData) return empty;

  // Prepare sorted purchases and price histories per asset
  const prepared = [];
  let earliestPurchaseDate = null;

  for (const asset of assets) {
    if (!asset?.purchases?.length) continue;
    const sortedPurchases = asset.purchases
      .map((p) => ({
        date: normalizeDate(p.date),
        shares: p.shares || 0,
        totalUSD: p.totalUSD || 0,
      }))
      .filter((p) => p.date && p.shares > 0)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    if (sortedPurchases.length === 0) continue;
    if (!earliestPurchaseDate || sortedPurchases[0].date < earliestPurchaseDate) {
      earliestPurchaseDate = sortedPurchases[0].date;
    }

    const history = (priceHistoryData[asset.symbol] || [])
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    prepared.push({
      symbol: asset.symbol,
      rate: getUsdRate(asset.currency),
      purchases: sortedPurchases,
      history,
      pIdx: 0,
      hIdx: -1,
      cumShares: 0,
      cumInvested: 0,
      lastPrice: null,
    });
  }

  if (!earliestPurchaseDate || prepared.length === 0) return empty;

  // Collect union of all trading dates >= earliestPurchaseDate
  const dateSet = new Set();
  for (const item of prepared) {
    for (const pt of item.history) {
      if (pt.date >= earliestPurchaseDate) dateSet.add(pt.date);
    }
  }
  const allDates = Array.from(dateSet).sort();
  if (allDates.length === 0) return empty;

  // Two-pointer sweep across allDates
  const rawDates = [];
  const rawValues = [];
  const rawInvested = [];
  const dailyCashFlows = [];

  for (const date of allDates) {
    let totalValue = 0;
    let totalInvested = 0;
    let dayCashFlow = 0;

    for (const item of prepared) {
      while (item.pIdx < item.purchases.length && item.purchases[item.pIdx].date <= date) {
        item.cumShares += item.purchases[item.pIdx].shares;
        item.cumInvested += item.purchases[item.pIdx].totalUSD;
        dayCashFlow += item.purchases[item.pIdx].totalUSD;
        item.pIdx++;
      }

      while (item.hIdx + 1 < item.history.length && item.history[item.hIdx + 1].date <= date) {
        item.hIdx++;
        item.lastPrice = item.history[item.hIdx].price;
      }

      if (item.lastPrice && item.cumShares > 0) {
        totalValue += item.lastPrice * item.rate * item.cumShares;
      }
      totalInvested += item.cumInvested;
    }

    if (totalValue > 0) {
      rawDates.push(date);
      rawValues.push(totalValue);
      rawInvested.push(totalInvested);
      dailyCashFlows.push(dayCashFlow);
    }
  }

  if (rawDates.length === 0) return empty;

  // Compute full-history daily TWR factors (eliminating deposit distortion)
  const fullTwrFactor = new Array(rawDates.length).fill(1);
  const fullDailyRets = new Array(rawDates.length).fill(0);

  for (let i = 1; i < rawDates.length; i++) {
    const prevVal = rawValues[i - 1];
    const cf = dailyCashFlows[i];
    // End-of-day cashflow convention: existing holdings earn day i's return; new purchases start compounding on day i+1
    let r = 0;
    if (prevVal > 0) {
      r = (rawValues[i] - cf - prevVal) / prevVal;
      // Guard against extreme stale-price spikes
      if (!Number.isFinite(r) || r < -0.95 || r > 5) r = 0;
    }
    fullDailyRets[i] = r;
    fullTwrFactor[i] = fullTwrFactor[i - 1] * (1 + r);
  }

  // Apply range filter (3M, 6M, YTD, 1Y, ALL)
  const lastDate = dayjs(rawDates[rawDates.length - 1]);
  let cutoffStr = null;
  if (rangeKey === '3M') cutoffStr = lastDate.subtract(3, 'month').format('YYYY-MM-DD');
  else if (rangeKey === '6M') cutoffStr = lastDate.subtract(6, 'month').format('YYYY-MM-DD');
  else if (rangeKey === 'YTD') cutoffStr = `${lastDate.year()}-01-01`;
  else if (rangeKey === '1Y') cutoffStr = lastDate.subtract(1, 'year').format('YYYY-MM-DD');

  let startIdx = 0;
  if (cutoffStr) {
    const found = rawDates.findIndex((d) => d >= cutoffStr);
    if (found > 0) startIdx = found;
  }

  const dates = rawDates.slice(startIdx);
  const values = rawValues.slice(startIdx).map((v) => Math.round(v * 100) / 100);
  const invested = rawInvested.slice(startIdx).map((v) => Math.round(v * 100) / 100);
  const baseFactor = fullTwrFactor[startIdx] || 1;
  const twrPercent = fullTwrFactor
    .slice(startIdx)
    .map((f) => Math.round(((f / baseFactor) - 1) * 10000) / 100);

  // Drawdown curve (based on TWR growth index so deposits don't mask drawdowns)
  let peak = -Infinity;
  let maxDrawdown = 0;
  let maxDrawdownDate = null;
  const drawdownPercent = [];

  for (let i = 0; i < dates.length; i++) {
    const nav = fullTwrFactor[startIdx + i] / baseFactor;
    if (nav > peak) peak = nav;
    const dd = peak > 0 ? ((nav - peak) / peak) * 100 : 0;
    drawdownPercent.push(Math.round(dd * 100) / 100);
    if (dd < maxDrawdown) {
      maxDrawdown = dd;
      maxDrawdownDate = dates[i];
    }
  }

  // Risk-adjusted metrics (Annualized Vol, Sharpe, Sortino) on sliced daily returns
  const sliceRets = fullDailyRets.slice(startIdx + 1);
  let annualizedVolatility = 0;
  let sharpeRatio = 0;
  let sortinoRatio = 0;
  const RISK_FREE_ANNUAL = 0.04;

  if (sliceRets.length >= 2) {
    const mean = sliceRets.reduce((s, r) => s + r, 0) / sliceRets.length;
    const variance =
      sliceRets.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (sliceRets.length - 1);
    annualizedVolatility = Math.sqrt(variance) * Math.sqrt(252);

    const annualizedReturn = Math.pow(1 + mean, 252) - 1;
    if (annualizedVolatility > 0) {
      sharpeRatio = (annualizedReturn - RISK_FREE_ANNUAL) / annualizedVolatility;
    }

    const rfDaily = RISK_FREE_ANNUAL / 252;
    const downsideSqSum = sliceRets.reduce((s, r) => {
      const diff = Math.min(0, r - rfDaily);
      return s + diff * diff;
    }, 0);
    const downsideDev = Math.sqrt(downsideSqSum / sliceRets.length) * Math.sqrt(252);
    if (downsideDev > 0) {
      sortinoRatio = (annualizedReturn - RISK_FREE_ANNUAL) / downsideDev;
    }
  }

  // Monthly returns (calendar year x month) computed from full TWR index
  const monthEndNav = new Map();
  for (let i = 0; i < rawDates.length; i++) {
    const ym = rawDates[i].slice(0, 7); // YYYY-MM
    monthEndNav.set(ym, fullTwrFactor[i]);
  }
  const sortedMonths = Array.from(monthEndNav.keys()).sort();
  const monthlyReturns = [];
  let prevNav = 1;
  for (const ym of sortedMonths) {
    const nav = monthEndNav.get(ym);
    const pct = prevNav > 0 ? ((nav / prevNav) - 1) * 100 : 0;
    const [yStr, mStr] = ym.split('-');
    monthlyReturns.push({
      year: Number(yStr),
      month: Number(mStr) - 1, // 0..11
      returnPct: Math.round(pct * 100) / 100,
    });
    prevNav = nav;
  }

  const positiveMonthsPct =
    monthlyReturns.length > 0
      ? Math.round(
          (monthlyReturns.filter((m) => m.returnPct >= 0).length / monthlyReturns.length) * 1000
        ) / 10
      : 0;

  // XIRR over all purchases + current terminal value
  const xirrFlows = [];
  let currentTotalValue = 0;
  for (const asset of assets) {
    currentTotalValue += asset.currentValue || 0;
    for (const p of asset.purchases || []) {
      const norm = normalizeDate(p.date);
      if (norm && p.totalUSD > 0) {
        xirrFlows.push({ date: norm, amount: -p.totalUSD });
      }
    }
  }
  if (currentTotalValue > 0) {
    xirrFlows.push({ date: rawDates[rawDates.length - 1], amount: currentTotalValue });
  }
  const xirr = calculateXIRR(xirrFlows);

  return {
    dates,
    values,
    invested,
    twrPercent,
    drawdownPercent,
    totalTWR: twrPercent.length > 0 ? twrPercent[twrPercent.length - 1] : 0,
    xirr,
    maxDrawdown: Math.round(maxDrawdown * 100) / 100,
    maxDrawdownDate,
    annualizedVolatility,
    sharpeRatio: Math.round(sharpeRatio * 100) / 100,
    sortinoRatio: Math.round(sortinoRatio * 100) / 100,
    monthlyReturns,
    positiveMonthsPct,
  };
}

/**
 * Align a benchmark price history (e.g. SPY or VT) to the portfolio's date array as TWR %.
 */
export function calculateBenchmarkTWR(benchmarkHistory, portfolioDates) {
  if (!benchmarkHistory?.length || !portfolioDates?.length) return [];

  const sorted = benchmarkHistory
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  let idx = -1;
  let lastPrice = null;
  let basePrice = null;

  return portfolioDates.map((date) => {
    while (idx + 1 < sorted.length && sorted[idx + 1].date <= date) {
      idx++;
      lastPrice = sorted[idx].price;
    }
    if (!lastPrice) return null;
    if (basePrice === null) basePrice = lastPrice;
    return Math.round(((lastPrice / basePrice) - 1) * 10000) / 100;
  });
}

/**
 * Compute pairwise Pearson correlation matrix of daily log returns across portfolio assets.
 */
export function calculateCorrelationMatrix(symbols, priceHistoryData) {
  if (!symbols?.length || !priceHistoryData) return { symbols: [], matrix: [] };

  const validSymbols = symbols.filter((s) => (priceHistoryData[s]?.length || 0) >= 10);
  if (validSymbols.length === 0) return { symbols: [], matrix: [] };

  // Build date -> daily log return map per symbol
  const retMaps = new Map();
  for (const sym of validSymbols) {
    const pts = priceHistoryData[sym]
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const map = new Map();
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].price > 0 && pts[i - 1].price > 0) {
        map.set(pts[i].date, Math.log(pts[i].price / pts[i - 1].price));
      }
    }
    retMaps.set(sym, map);
  }

  const n = validSymbols.length;
  const matrix = Array.from({ length: n }, () => new Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      const mapA = retMaps.get(validSymbols[i]);
      const mapB = retMaps.get(validSymbols[j]);

      const xs = [];
      const ys = [];
      for (const [date, rA] of mapA.entries()) {
        if (mapB.has(date)) {
          xs.push(rA);
          ys.push(mapB.get(date));
        }
      }

      let corr = 0;
      if (xs.length >= 5) {
        const meanX = xs.reduce((s, v) => s + v, 0) / xs.length;
        const meanY = ys.reduce((s, v) => s + v, 0) / ys.length;
        let num = 0;
        let denX = 0;
        let denY = 0;
        for (let k = 0; k < xs.length; k++) {
          const dx = xs[k] - meanX;
          const dy = ys[k] - meanY;
          num += dx * dy;
          denX += dx * dx;
          denY += dy * dy;
        }
        if (denX > 0 && denY > 0) {
          corr = Math.max(-1, Math.min(1, num / Math.sqrt(denX * denY)));
        }
      }
      const rounded = Math.round(corr * 100) / 100;
      matrix[i][j] = rounded;
      matrix[j][i] = rounded;
    }
  }

  return { symbols: validSymbols, matrix };
}

/**
 * Compute today's Pre-Tax vs Post-Tax liquidation value across Israeli tax wrappers,
 * plus Hishtalmut 6-year maturity tracking.
 */
export function calculateTaxBreakdownToday(assets, getUsdRate, referenceDate = dayjs()) {
  const buckets = {
    [TAX_RULES.PENSION]: { label: 'Pension / Gemel (35% flat)', gross: 0, invested: 0, tax: 0, net: 0 },
    [TAX_RULES.HISHTALMUT]: { label: 'Hishtalmut (0% at 6y / 47% early)', gross: 0, invested: 0, tax: 0, net: 0 },
    [TAX_RULES.INVESTMENT]: { label: 'Taxable / Joint / RSU (25% cap gains)', gross: 0, invested: 0, tax: 0, net: 0 },
  };

  const hishtalmutByAccount = new Map();

  for (const asset of assets || []) {
    const currentPriceUSD =
      asset.currentPriceUSD !== undefined
        ? asset.currentPriceUSD
        : (asset.currentPrice || 0) * getUsdRate(asset.currency);

    for (const p of asset.purchases || []) {
      const cat = getTaxCategory(p.portfolio);
      const effectivePrice = currentPriceUSD || p.priceUSD || 0;
      const lotGross = effectivePrice * (p.shares || 0);
      const lotInvested = p.totalUSD || 0;

      buckets[cat].gross += lotGross;
      buckets[cat].invested += lotInvested;

      if (cat === TAX_RULES.HISHTALMUT) {
        const acctName = p.portfolio || 'Hishtalmut';
        const normDate = normalizeDate(p.date);
        if (!hishtalmutByAccount.has(acctName)) {
          hishtalmutByAccount.set(acctName, {
            account: acctName,
            earliestDate: normDate,
            gross: 0,
          });
        }
        const rec = hishtalmutByAccount.get(acctName);
        rec.gross += lotGross;
        if (normDate && (!rec.earliestDate || normDate < rec.earliestDate)) {
          rec.earliestDate = normDate;
        }
      }
    }
  }

  // Pension tax: 35% of gross
  buckets[TAX_RULES.PENSION].tax = buckets[TAX_RULES.PENSION].gross * 0.35;
  buckets[TAX_RULES.PENSION].net = buckets[TAX_RULES.PENSION].gross - buckets[TAX_RULES.PENSION].tax;

  // Hishtalmut tax: per-account 6-year maturity
  const hishtalmutTrackers = [];
  for (const rec of hishtalmutByAccount.values()) {
    const start = rec.earliestDate ? dayjs(rec.earliestDate) : null;
    const taxFreeDate = start ? start.add(6, 'year') : null;
    const monthsElapsed = start ? Math.max(0, referenceDate.diff(start, 'month')) : 0;
    const monthsRemaining = taxFreeDate ? Math.max(0, taxFreeDate.diff(referenceDate, 'month')) : 72;
    const isTaxFree = monthsElapsed >= 72;
    const tax = isTaxFree ? 0 : rec.gross * 0.47;

    buckets[TAX_RULES.HISHTALMUT].tax += tax;
    hishtalmutTrackers.push({
      account: rec.account,
      earliestDate: rec.earliestDate,
      taxFreeDate: taxFreeDate ? taxFreeDate.format('MMM YYYY') : 'Unknown',
      gross: Math.round(rec.gross * 100) / 100,
      monthsElapsed,
      monthsRemaining,
      pctComplete: Math.min(100, Math.round((monthsElapsed / 72) * 100)),
      isTaxFree,
    });
  }
  buckets[TAX_RULES.HISHTALMUT].net =
    buckets[TAX_RULES.HISHTALMUT].gross - buckets[TAX_RULES.HISHTALMUT].tax;

  // Investment tax: 25% of positive gain
  const invGain = Math.max(0, buckets[TAX_RULES.INVESTMENT].gross - buckets[TAX_RULES.INVESTMENT].invested);
  buckets[TAX_RULES.INVESTMENT].tax = invGain * 0.25;
  buckets[TAX_RULES.INVESTMENT].net =
    buckets[TAX_RULES.INVESTMENT].gross - buckets[TAX_RULES.INVESTMENT].tax;

  const totalGross = Object.values(buckets).reduce((s, b) => s + b.gross, 0);
  const totalTax = Object.values(buckets).reduce((s, b) => s + b.tax, 0);
  const totalNet = totalGross - totalTax;
  const effectiveTaxRate = totalGross > 0 ? (totalTax / totalGross) * 100 : 0;

  return {
    buckets: Object.entries(buckets).map(([key, b]) => ({
      key,
      ...b,
      gross: Math.round(b.gross * 100) / 100,
      invested: Math.round(b.invested * 100) / 100,
      tax: Math.round(b.tax * 100) / 100,
      net: Math.round(b.net * 100) / 100,
    })),
    totalGross: Math.round(totalGross * 100) / 100,
    totalTax: Math.round(totalTax * 100) / 100,
    totalNet: Math.round(totalNet * 100) / 100,
    effectiveTaxRate: Math.round(effectiveTaxRate * 100) / 100,
    hishtalmutTrackers,
  };
}

/**
 * Compute currency exposure, FX sensitivity (+₪0.10 move in USD/ILS),
 * top-3 holding concentration, and Herfindahl-Hirschman Index (HHI).
 */
export function calculateExposureMetrics(assets) {
  if (!assets?.length) {
    return {
      currencies: [],
      totalValueUSD: 0,
      ilsSensitivityPer10Agorot: 0,
      top3ConcentrationPct: 0,
      hhi: 0,
      topHoldings: [],
    };
  }

  const totalValueUSD = assets.reduce((s, a) => s + (a.currentValue || 0), 0);
  const currencyMap = new Map();

  for (const asset of assets) {
    const curr = asset.currency || 'USD';
    currencyMap.set(curr, (currencyMap.get(curr) || 0) + (asset.currentValue || 0));
  }

  const currencies = Array.from(currencyMap.entries())
    .map(([currency, valueUSD]) => ({
      currency,
      valueUSD: Math.round(valueUSD * 100) / 100,
      pct: totalValueUSD > 0 ? Math.round((valueUSD / totalValueUSD) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.valueUSD - a.valueUSD);

  const sortedAssets = [...assets].sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0));
  const top3Val = sortedAssets.slice(0, 3).reduce((s, a) => s + (a.currentValue || 0), 0);
  const top3ConcentrationPct =
    totalValueUSD > 0 ? Math.round((top3Val / totalValueUSD) * 1000) / 10 : 0;

  // HHI on 0..10000 scale (<1500 diversified, 1500-2500 moderate, >2500 concentrated)
  const hhi =
    totalValueUSD > 0
      ? Math.round(
          assets.reduce((s, a) => {
            const pct = ((a.currentValue || 0) / totalValueUSD) * 100;
            return s + pct * pct;
          }, 0)
        )
      : 0;

  // Non-ILS USD value * 0.10 = ₪ impact per +₪0.10 move in USD/ILS rate
  const nonIlsValueUSD = assets
    .filter((a) => (a.currency || 'USD') !== 'ILS')
    .reduce((s, a) => s + (a.currentValue || 0), 0);
  const ilsSensitivityPer10Agorot = Math.round(nonIlsValueUSD * 0.1);

  return {
    currencies,
    totalValueUSD: Math.round(totalValueUSD * 100) / 100,
    ilsSensitivityPer10Agorot,
    top3ConcentrationPct,
    hhi,
    topHoldings: sortedAssets.slice(0, 5).map((a) => ({
      symbol: a.symbol,
      valueUSD: Math.round((a.currentValue || 0) * 100) / 100,
      pct: totalValueUSD > 0 ? Math.round(((a.currentValue || 0) / totalValueUSD) * 1000) / 10 : 0,
    })),
  };
}

/**
 * Compute Safe Withdrawal Rate (SWR) milestones and 15-year Growth Attribution
 * (Starting Balance vs Future Deposits vs Compounded Growth).
 */
export function calculateWealthMetrics({
  combinedSimulation,
  allAssetSimulations,
  selectedSymbols,
  netValueTodayUSD,
  swrRate = 0.04,
}) {
  const toMonthly = (val) => Math.round((val * swrRate) / 12);

  const milestones = [
    {
      label: 'Today',
      years: 0,
      p10PostTax: Math.round(netValueTodayUSD),
      medianPostTax: Math.round(netValueTodayUSD),
      p10Monthly: toMonthly(netValueTodayUSD),
      medianMonthly: toMonthly(netValueTodayUSD),
    },
  ];

  const attribution = [];

  if (combinedSimulation?.months?.length) {
    const activeSims = (selectedSymbols || [])
      .map((s) => allAssetSimulations?.[s])
      .filter((sim) => sim && Array.isArray(sim.invested));

    const getInvestedAt = (mIdx) =>
      activeSims.reduce((s, sim) => s + (sim.invested[mIdx] ?? sim.invested[sim.invested.length - 1] ?? 0), 0);

    const startBalance = getInvestedAt(0);

    for (const yr of [5, 10, 15]) {
      const mIdx = Math.min(yr * 12, combinedSimulation.months.length - 1);
      const p10 = combinedSimulation.postTaxP10?.[mIdx] ?? 0;
      const med = combinedSimulation.postTaxMedian?.[mIdx] ?? 0;
      milestones.push({
        label: `Year ${yr}`,
        years: yr,
        p10PostTax: Math.round(p10),
        medianPostTax: Math.round(med),
        p10Monthly: toMonthly(p10),
        medianMonthly: toMonthly(med),
      });
    }

    const totalYears = Math.floor((combinedSimulation.months.length - 1) / 12);
    for (let yr = 1; yr <= totalYears; yr++) {
      const mIdx = Math.min(yr * 12, combinedSimulation.months.length - 1);
      const totalInvestedAtYr = getInvestedAt(mIdx);
      const futureDeposits = Math.max(0, totalInvestedAtYr - startBalance);
      const medianPreTax = combinedSimulation.median?.[mIdx] ?? 0;
      const compoundedGrowth = Math.max(0, medianPreTax - totalInvestedAtYr);

      attribution.push({
        year: `Yr ${yr}`,
        startingBalance: Math.round(startBalance),
        futureDeposits: Math.round(futureDeposits),
        compoundedGrowth: Math.round(compoundedGrowth),
      });
    }
  }

  return { milestones, attribution };
}
