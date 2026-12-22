// Pure, validated Monte Carlo portfolio simulation engine

export const MAX_CYCLES = 20000;
export const MAX_YEARS = 50;
export const DEFAULT_CYCLES = 15000;
export const DEFAULT_YEARS = 15;

/**
 * Parse a YYYY-MM-DD (or ISO) date string into { year, month } (1-based month)
 * without local-timezone drift.
 */
export function parseYearMonth(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month >= 1 && month <= 12) {
      return { year, month };
    }
  }
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    year: parsed.getUTCFullYear(),
    month: parsed.getUTCMonth() + 1,
  };
}

export function getMonthDiff(startYM, targetYM) {
  return (targetYM.year - startYM.year) * 12 + (targetYM.month - startYM.month);
}

/**
 * Validate and normalize simulation input payload.
 * Throws an Error with `statusCode = 400` on invalid input.
 */
export function validateSimulationInput(body) {
  if (!body || typeof body !== 'object') {
    const err = new Error('Request body must be a JSON object');
    err.statusCode = 400;
    throw err;
  }

  const {
    allocations,
    oneTimeDeposits = [],
    monthlyChanges = [],
    cycles = DEFAULT_CYCLES,
    years = DEFAULT_YEARS,
  } = body;

  if (!Array.isArray(allocations) || allocations.length === 0) {
    const err = new Error('No allocations provided');
    err.statusCode = 400;
    throw err;
  }

  if (!Array.isArray(oneTimeDeposits) || !Array.isArray(monthlyChanges)) {
    const err = new Error('oneTimeDeposits and monthlyChanges must be arrays');
    err.statusCode = 400;
    throw err;
  }

  const parsedCycles = Math.floor(Number(cycles));
  if (!Number.isFinite(parsedCycles) || parsedCycles < 1 || parsedCycles > MAX_CYCLES) {
    const err = new Error(`cycles must be between 1 and ${MAX_CYCLES}`);
    err.statusCode = 400;
    throw err;
  }

  const parsedYears = Math.floor(Number(years));
  if (!Number.isFinite(parsedYears) || parsedYears < 1 || parsedYears > MAX_YEARS) {
    const err = new Error(`years must be between 1 and ${MAX_YEARS}`);
    err.statusCode = 400;
    throw err;
  }

  const normalizedAllocations = allocations.map((a) => {
    const allocation = Number(a?.allocation);
    const cagr = Number(a?.cagr);
    const volatility = Number(a?.volatility);
    if (
      !Number.isFinite(allocation) || allocation < 0 ||
      !Number.isFinite(cagr) || cagr <= -1 || cagr > 5 ||
      !Number.isFinite(volatility) || volatility < 0 || volatility > 5
    ) {
      const err = new Error('Invalid allocation parameters (allocation, cagr, volatility)');
      err.statusCode = 400;
      throw err;
    }
    return { allocation, cagr, volatility };
  });

  const totalAllocation = normalizedAllocations.reduce((sum, a) => sum + a.allocation, 0);
  if (totalAllocation <= 0) {
    const err = new Error('Total allocation must be greater than 0');
    err.statusCode = 400;
    throw err;
  }

  return {
    allocations: normalizedAllocations,
    totalAllocation,
    oneTimeDeposits,
    monthlyChanges,
    cycles: parsedCycles,
    years: parsedYears,
  };
}

function randnBoxMuller(rng = Math.random) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function getPercentile(sortedValues, p) {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.floor(sortedValues.length * p))
  );
  return sortedValues[idx];
}

/**
 * Run Monte Carlo simulation using Geometric Brownian Motion (log-normal returns).
 *
 * Portfolio expected annual return: mu_p = sum(w_i * r_i)
 * Portfolio annual volatility (conservative weighted average): sigma_p = sum(w_i * sigma_i)
 *   - For a single-asset portfolio (w=1), this is exact GBM.
 *   - For multi-asset portfolios, this avoids both the zero-correlation volatility
 *     understatement and the Ito drift bias of multiplying separate exp((r - 0.5*sigma^2)*w).
 *
 * Deposit timing:
 *   - Month 0: opening deposit(s) added, no growth yet.
 *   - Month t >= 1: prior balance grows for 1 month, then month t's deposit(s) are added.
 */
export function runMonteCarloSimulation(body, rng = Math.random) {
  const {
    allocations,
    totalAllocation,
    oneTimeDeposits,
    monthlyChanges,
    cycles,
    years,
  } = validateSimulationInput(body);

  // Determine simulation start date from earliest valid deposit date (or current UTC month)
  const validDates = [
    ...oneTimeDeposits.map((d) => d?.date),
    ...monthlyChanges.map((d) => d?.date),
  ]
    .map((dateStr) => ({ dateStr, ym: parseYearMonth(dateStr) }))
    .filter((entry) => entry.ym !== null)
    .sort((a, b) => getMonthDiff(b.ym, a.ym));

  const now = new Date();
  const defaultDateStr = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
  const startEntry = validDates.length > 0 ? validDates[0] : { dateStr: defaultDateStr, ym: parseYearMonth(defaultDateStr) };
  const firstDepositDateStr = startEntry.dateStr;
  const startYM = startEntry.ym;

  const totalMonths = years * 12;

  // Pre-process deposits into a deterministic monthly map
  const monthlyDepositsMap = new Float64Array(totalMonths + 1);

  for (const d of oneTimeDeposits) {
    const amount = Number(d?.amount);
    const ym = parseYearMonth(d?.date);
    if (!ym || !Number.isFinite(amount)) continue;
    const idx = getMonthDiff(startYM, ym);
    if (idx >= 0 && idx <= totalMonths) {
      monthlyDepositsMap[idx] += amount;
    }
  }

  for (const d of monthlyChanges) {
    const amount = Number(d?.amount);
    const ym = parseYearMonth(d?.date);
    if (!ym || !Number.isFinite(amount)) continue;
    const startIdx = getMonthDiff(startYM, ym);
    const endYM = d?.endDate ? parseYearMonth(d.endDate) : null;
    const endIdx = endYM ? getMonthDiff(startYM, endYM) : totalMonths;

    for (let i = Math.max(0, startIdx); i <= Math.min(totalMonths, endIdx); i++) {
      monthlyDepositsMap[i] += amount;
    }
  }

  // Deterministic cumulative invested curve
  const investedCurve = new Float64Array(totalMonths + 1);
  let runningInvested = 0;
  for (let t = 0; t <= totalMonths; t++) {
    runningInvested += monthlyDepositsMap[t];
    investedCurve[t] = runningInvested;
  }

  // Compute normalized portfolio drift & volatility
  let portfolioCagr = 0;
  let portfolioVol = 0;
  for (const asset of allocations) {
    const weight = asset.allocation / totalAllocation;
    portfolioCagr += asset.cagr * weight;
    portfolioVol += asset.volatility * weight;
  }

  const dt = 1 / 12;
  const driftStep = (portfolioCagr - 0.5 * portfolioVol * portfolioVol) * dt;
  const diffusionScale = portfolioVol * Math.sqrt(dt);

  // Store values transposed by month [month][cycle] in Float32Array (50% less RAM)
  const monthBuckets = Array.from({ length: totalMonths + 1 }, () => new Float32Array(cycles));

  for (let i = 0; i < cycles; i++) {
    let balance = monthlyDepositsMap[0];
    monthBuckets[0][i] = balance;

    for (let t = 1; t <= totalMonths; t++) {
      if (balance > 0) {
        const z = randnBoxMuller(rng);
        balance *= Math.exp(driftStep + diffusionScale * z);
      }
      balance += monthlyDepositsMap[t];
      if (balance < 0) balance = 0;
      monthBuckets[t][i] = balance;
    }
  }

  // Aggregate paths into percentiles
  const months = [];
  const mean = [];
  const median = [];
  const percentile10 = [];
  const percentile30 = [];
  const percentile70 = [];
  const percentile90 = [];

  for (let month = 0; month <= totalMonths; month++) {
    const values = monthBuckets[month];
    values.sort();

    let sum = 0;
    for (let i = 0; i < cycles; i++) sum += values[i];
    const avg = sum / cycles;

    months.push(month);
    mean.push(Math.round(Number.isFinite(avg) ? avg : 0));
    median.push(Math.round(getPercentile(values, 0.5)));
    percentile10.push(Math.round(getPercentile(values, 0.1)));
    percentile30.push(Math.round(getPercentile(values, 0.3)));
    percentile70.push(Math.round(getPercentile(values, 0.7)));
    percentile90.push(Math.round(getPercentile(values, 0.9)));
  }

  return {
    simulationStartDate: firstDepositDateStr,
    months,
    mean,
    median,
    percentile10,
    percentile30,
    percentile70,
    percentile90,
    invested: Array.from(investedCurve, (v) => Math.round(v)),
  };
}
