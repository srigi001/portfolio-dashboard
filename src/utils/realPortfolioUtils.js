import dayjs from 'dayjs';

export const TAX_RULES = {
  PENSION: 'pension',
  HISHTALMUT: 'hishtalmut',
  INVESTMENT: 'investment', // Joint + RSU
};

export function getCurrentMonthStart() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

export function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function safeStorageSet(key, value) {
  try {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    localStorage.setItem(key, serialized);
    return true;
  } catch (err) {
    console.warn(`Failed to write localStorage key "${key}":`, err?.message || err);
    return false;
  }
}

export function getTaxCategory(portfolioName) {
  const name = (portfolioName || '').toLowerCase();
  if (name.includes('pension') || name.includes('gemel')) return TAX_RULES.PENSION;
  if (name.includes('hishtalmut')) return TAX_RULES.HISHTALMUT;
  return TAX_RULES.INVESTMENT;
}

export function normalizeDate(dateStr) {
  if (!dateStr) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
    return dateStr.split('T')[0];
  }
  try {
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return null;
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  } catch {
    return null;
  }
}

/**
 * Compute post-tax value for an asset at simulation month `monthIndex`,
 * properly attributing shares to each purchase's portfolio tax category
 * (Pension 35%, Hishtalmut 0% after 6y / 47% early, Investment 25% capital gains).
 */
export function calculateAssetPostTaxValue(asset, grossValue, sim, monthIndex) {
  if (!grossValue || grossValue <= 0) return 0;

  const purchases = asset?.purchases || [];
  const totalShares = purchases.reduce((sum, p) => sum + (p.shares || 0), 0);

  // Fallback if asset has no purchase breakdown
  if (totalShares <= 0) {
    const initialSimBalance = sim?.invested ? sim.invested[0] : grossValue;
    const currentSimInvested = sim?.invested ? sim.invested[monthIndex] : grossValue;
    const futureInvested = Math.max(0, currentSimInvested - initialSimBalance);
    const totalBasis = (asset?.totalInvested || 0) + futureInvested;
    const gain = Math.max(0, grossValue - totalBasis);
    return grossValue - gain * 0.25;
  }

  // Group shares, invested basis, and earliest date by tax category
  const buckets = {
    [TAX_RULES.PENSION]: { shares: 0, invested: 0 },
    [TAX_RULES.HISHTALMUT]: { shares: 0, invested: 0, earliestDate: null },
    [TAX_RULES.INVESTMENT]: { shares: 0, invested: 0 },
  };

  for (const p of purchases) {
    const cat = getTaxCategory(p.portfolio);
    buckets[cat].shares += p.shares || 0;
    buckets[cat].invested += p.totalUSD || 0;
    if (cat === TAX_RULES.HISHTALMUT && p.date) {
      const norm = normalizeDate(p.date);
      if (norm && (!buckets[cat].earliestDate || norm < buckets[cat].earliestDate)) {
        buckets[cat].earliestDate = norm;
      }
    }
  }

  const initialSimBalance = sim?.invested ? sim.invested[0] : grossValue;
  const currentSimInvested = sim?.invested ? sim.invested[monthIndex] : grossValue;
  const futureInvested = Math.max(0, currentSimInvested - initialSimBalance);
  const simStart = dayjs(sim?.simulationStartDate || getCurrentMonthStart());
  const targetDate = simStart.add(monthIndex, 'month');

  let postTaxTotal = 0;

  // 1. Pension: 35% flat tax on total value
  if (buckets[TAX_RULES.PENSION].shares > 0) {
    const weight = buckets[TAX_RULES.PENSION].shares / totalShares;
    postTaxTotal += grossValue * weight * 0.65;
  }

  // 2. Hishtalmut: tax-free after 6 years from earliest purchase, else 47%
  if (buckets[TAX_RULES.HISHTALMUT].shares > 0) {
    const weight = buckets[TAX_RULES.HISHTALMUT].shares / totalShares;
    const bucketGross = grossValue * weight;
    const earliest = buckets[TAX_RULES.HISHTALMUT].earliestDate;
    const isTaxFree = earliest
      ? targetDate.diff(dayjs(earliest), 'month') >= 72
      : monthIndex >= 36;
    postTaxTotal += isTaxFree ? bucketGross : bucketGross * 0.53;
  }

  // 3. Regular Investment / RSU: 25% capital gains tax on profit above cost basis
  if (buckets[TAX_RULES.INVESTMENT].shares > 0) {
    const weight = buckets[TAX_RULES.INVESTMENT].shares / totalShares;
    const bucketGross = grossValue * weight;
    const bucketBasis = buckets[TAX_RULES.INVESTMENT].invested + futureInvested * weight;
    const gain = Math.max(0, bucketGross - bucketBasis);
    postTaxTotal += bucketGross - gain * 0.25;
  }

  return postTaxTotal;
}

/**
 * Resolve all monthly and one-time deposits affecting a given asset symbol.
 * Supports both portfolio-keyed deposits (split proportionally across assets in that portfolio)
 * and any legacy symbol-keyed deposits for backward compatibility.
 */
export function getEffectiveDepositsForAsset({
  symbol,
  portfoliosData = [],
  monthlyDepositsMap = {},
  oneTimeDepositsMap = {},
}) {
  const effectiveMonthly = [];
  const effectiveOneTime = [];

  // 1. Legacy symbol-keyed deposits (if any still exist in saved metadata)
  if (Array.isArray(monthlyDepositsMap[symbol])) {
    effectiveMonthly.push(...monthlyDepositsMap[symbol]);
  }
  if (oneTimeDepositsMap[symbol]?.date && oneTimeDepositsMap[symbol]?.amount > 0) {
    effectiveOneTime.push(oneTimeDepositsMap[symbol]);
  }

  // 2. Portfolio-keyed deposits distributed proportionally by asset weight within each portfolio
  for (const port of portfoliosData) {
    const assetInPort = port.assetsMap?.[symbol];
    if (!assetInPort || port.currentValue <= 0) continue;

    // Avoid double-counting if a portfolio happens to share the exact same name as the ticker
    if (port.name === symbol) continue;

    const weight = assetInPort.currentValue / port.currentValue;
    if (weight <= 0) continue;

    const portMonthly = monthlyDepositsMap[port.name];
    if (Array.isArray(portMonthly)) {
      for (const d of portMonthly) {
        effectiveMonthly.push({
          ...d,
          amount: Math.round(d.amount * weight * 100) / 100,
        });
      }
    }

    const portOneTime = oneTimeDepositsMap[port.name];
    if (portOneTime?.date && portOneTime?.amount > 0) {
      effectiveOneTime.push({
        ...portOneTime,
        amount: Math.round(portOneTime.amount * weight * 100) / 100,
      });
    }
  }

  return {
    monthlyDepositsList: effectiveMonthly,
    oneTimeDepositsList: effectiveOneTime,
  };
}

/**
 * Unified simulation payload builder shared by simulateAllAssets and reSimulateAsset.
 * Always normalizes dates to YYYY-MM-01 and clamps past monthly deposits to currentMonthStart.
 */
export function buildAssetSimulationPayload({
  asset,
  cagrType = '5Y',
  monthlyDepositsList = [],
  oneTimeDeposit = null,
  oneTimeDepositsList = null,
  currentMonthStart = getCurrentMonthStart(),
  years = 15,
  cycles = 15000,
}) {
  let cagr;
  let volatility;

  switch (cagrType) {
    case '10Y':
      cagr = asset.cagr10Y ?? 0.08;
      volatility = asset.volatility10Y ?? 0.15;
      break;
    case 'Blended':
      cagr = asset.cagrBlended ?? 0.08;
      volatility = asset.volatilityBlended ?? 0.15;
      break;
    default:
      cagr = asset.cagr5Y ?? 0.08;
      volatility = asset.volatility5Y ?? 0.15;
  }

  const normalizeToMonthStart = (dateStr) => {
    if (!dateStr) return null;
    const parts = dateStr.split('-');
    return parts.length === 3 ? `${parts[0]}-${parts[1]}-01` : dateStr;
  };

  const assetMonthlyDeposits = (monthlyDepositsList || [])
    .map((d) => ({
      date: normalizeToMonthStart(d.date),
      endDate: d.endDate ? normalizeToMonthStart(d.endDate) : null,
      amount: d.amount,
    }))
    .filter((d) => d.date && (!d.endDate || d.endDate >= currentMonthStart))
    .map((d) => ({
      ...d,
      date: d.date < currentMonthStart ? currentMonthStart : d.date,
    }));

  const oneTimeDepositsArray = [
    {
      date: currentMonthStart,
      amount: asset.currentValue,
    },
  ];

  const userOneTimes = Array.isArray(oneTimeDepositsList)
    ? oneTimeDepositsList
    : oneTimeDeposit
    ? [oneTimeDeposit]
    : [];

  for (const dep of userOneTimes) {
    if (dep && dep.date && dep.amount > 0) {
      const normalizedDate = normalizeToMonthStart(dep.date);
      if (normalizedDate && normalizedDate >= currentMonthStart) {
        oneTimeDepositsArray.push({
          date: normalizedDate,
          amount: dep.amount,
        });
      }
    }
  }

  return {
    allocations: [
      {
        allocation: 100,
        cagr,
        volatility,
      },
    ],
    oneTimeDeposits: oneTimeDepositsArray,
    monthlyChanges: assetMonthlyDeposits,
    years,
    cycles,
  };
}

/**
 * O(D * A) historical portfolio valuation using pre-sorted purchases and two-pointer sweeps.
 */
export function calculateHistoricalPortfolioValue(
  assets,
  priceHistoryData,
  selectedSymbols,
  getUsdRate
) {
  if (!assets?.length || !priceHistoryData || !selectedSymbols?.length) {
    return { values: [], mostRecentPurchaseDate: null };
  }

  const assetBySymbol = new Map(assets.map((a) => [a.symbol, a]));
  const preparedAssets = [];
  let earliestDate = null;
  let mostRecentPurchaseDate = null;

  for (const symbol of selectedSymbols) {
    const asset = assetBySymbol.get(symbol);
    if (!asset?.purchases?.length) continue;

    const sortedPurchases = asset.purchases
      .map((p) => ({ date: normalizeDate(p.date), shares: p.shares || 0 }))
      .filter((p) => p.date && p.shares > 0)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    if (sortedPurchases.length === 0) continue;

    const firstP = sortedPurchases[0].date;
    const lastP = sortedPurchases[sortedPurchases.length - 1].date;
    if (!earliestDate || firstP < earliestDate) earliestDate = firstP;
    if (!mostRecentPurchaseDate || lastP > mostRecentPurchaseDate) {
      mostRecentPurchaseDate = lastP;
    }

    const history = (priceHistoryData[symbol] || [])
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    preparedAssets.push({
      symbol,
      rate: getUsdRate(asset.currency),
      purchases: sortedPurchases,
      history,
      pIdx: 0,
      hIdx: -1,
      cumShares: 0,
      lastPrice: null,
    });
  }

  if (!earliestDate || preparedAssets.length === 0) {
    return { values: [], mostRecentPurchaseDate: null };
  }

  const allDatesSet = new Set();
  for (const item of preparedAssets) {
    for (const pt of item.history) {
      if (pt.date >= earliestDate) {
        allDatesSet.add(pt.date);
      }
    }
  }

  const sortedDates = Array.from(allDatesSet).sort();
  if (sortedDates.length === 0) {
    return { values: [], mostRecentPurchaseDate };
  }

  // Two-pointer sweep across sortedDates
  const values = sortedDates.map((date) => {
    let portfolioValue = 0;

    for (const item of preparedAssets) {
      while (item.pIdx < item.purchases.length && item.purchases[item.pIdx].date <= date) {
        item.cumShares += item.purchases[item.pIdx].shares;
        item.pIdx++;
      }

      while (
        item.hIdx + 1 < item.history.length &&
        item.history[item.hIdx + 1].date <= date
      ) {
        item.hIdx++;
        item.lastPrice = item.history[item.hIdx].price;
      }

      if (item.lastPrice && item.cumShares > 0) {
        portfolioValue += item.lastPrice * item.rate * item.cumShares;
      }
    }

    return { date, value: portfolioValue };
  });

  return { values, mostRecentPurchaseDate };
}

/**
 * Build ECharts option for combined historical + projected Monte Carlo chart in O(D).
 */
export function buildCombinedSimulationOption({
  combinedSimulation,
  historicalResult,
  ilsExchangeRate,
}) {
  if (!combinedSimulation) return {};

  const {
    months,
    median,
    percentile10,
    percentile90,
    postTaxP10 = [],
    postTaxP30 = [],
    postTaxMedian = [],
    postTaxP70 = [],
    postTaxP90 = [],
  } = combinedSimulation;
  const percentile30 = combinedSimulation.percentile30 || median;
  const percentile70 = combinedSimulation.percentile70 || median;

  const historicalData = historicalResult?.values || [];
  const mostRecentPurchaseDate = historicalResult?.mostRecentPurchaseDate;

  if (historicalData.length === 0) {
    return {};
  }

  let projectionStartDate;
  let monthOffset = 0;
  if (mostRecentPurchaseDate) {
    const purchaseDate = dayjs(mostRecentPurchaseDate);
    projectionStartDate = purchaseDate.add(1, 'month').startOf('month').format('YYYY-MM-DD');

    const simulationStartDate = combinedSimulation.simulationStartDate || getCurrentMonthStart();
    const simStart = dayjs(simulationStartDate);
    const projStart = dayjs(projectionStartDate);
    if (projStart.isAfter(simStart)) {
      monthOffset = projStart.diff(simStart, 'month');
    }
  } else {
    projectionStartDate = combinedSimulation.simulationStartDate || getCurrentMonthStart();
  }

  const startDate = dayjs(projectionStartDate);
  const historicalMap = new Map(historicalData.map((d) => [d.date, d.value]));
  const projectedIndexMap = new Map();

  for (let index = monthOffset; index < months.length; index++) {
    const dateKey = startDate.add(index - monthOffset, 'month').format('YYYY-MM-01');
    projectedIndexMap.set(dateKey, index);
  }

  const allDates = [
    ...new Set([...historicalMap.keys(), ...projectedIndexMap.keys()]),
  ].sort();

  const lastHistoricalDate = historicalData[historicalData.length - 1].date;
  const lastHistoricalIndex = allDates.indexOf(lastHistoricalDate);

  let finalProjectionStartIndex = allDates.findIndex(
    (d) => projectedIndexMap.has(d) && d >= projectionStartDate
  );
  if (finalProjectionStartIndex < 0) {
    finalProjectionStartIndex = allDates.findIndex((d) => projectedIndexMap.has(d));
  }

  // Single O(D) pass to build all series arrays
  const n = allDates.length;
  const historicalValuesArray = new Array(n).fill(null);
  const medianArray = new Array(n).fill(null);
  const percentile10Array = new Array(n).fill(null);
  const percentile30Array = new Array(n).fill(null);
  const percentile70Array = new Array(n).fill(null);
  const percentile90Array = new Array(n).fill(null);
  const postTaxP10Array = new Array(n).fill(null);
  const postTaxP30Array = new Array(n).fill(null);
  const postTaxMedianArray = new Array(n).fill(null);
  const postTaxP70Array = new Array(n).fill(null);
  const postTaxP90Array = new Array(n).fill(null);

  let totalHistoricalCount = 0;

  for (let idx = 0; idx < n; idx++) {
    const date = allDates[idx];

    if (idx <= lastHistoricalIndex && historicalMap.has(date)) {
      historicalValuesArray[idx] = historicalMap.get(date);
      totalHistoricalCount++;
    }

    if (idx >= finalProjectionStartIndex && projectedIndexMap.has(date)) {
      const simIdx = projectedIndexMap.get(date);
      if (simIdx < median.length) medianArray[idx] = median[simIdx];
      if (simIdx < percentile10.length) percentile10Array[idx] = percentile10[simIdx];
      if (simIdx < percentile30.length) percentile30Array[idx] = percentile30[simIdx];
      if (simIdx < percentile70.length) percentile70Array[idx] = percentile70[simIdx];
      if (simIdx < percentile90.length) percentile90Array[idx] = percentile90[simIdx];
      if (simIdx < postTaxP10.length) postTaxP10Array[idx] = postTaxP10[simIdx];
      if (simIdx < postTaxP30.length) postTaxP30Array[idx] = postTaxP30[simIdx];
      if (simIdx < postTaxMedian.length) postTaxMedianArray[idx] = postTaxMedian[simIdx];
      if (simIdx < postTaxP70.length) postTaxP70Array[idx] = postTaxP70[simIdx];
      if (simIdx < postTaxP90.length) postTaxP90Array[idx] = postTaxP90[simIdx];
    }
  }

  let minValue = Infinity;
  const scanMin = (arr) => {
    for (const v of arr) {
      if (v > 0 && v < minValue) minValue = v;
    }
  };
  scanMin(historicalData.map((d) => d.value));
  scanMin(median);
  scanMin(percentile10);
  scanMin(percentile90);
  scanMin(postTaxP10);
  const yAxisMin = Number.isFinite(minValue) ? Math.max(0, minValue * 0.95) : 0;

  const baseColor = '59, 130, 246';

  return {
    title: {
      text: 'Combined Portfolio - Historical & Projected',
      left: 'center',
      top: 10,
      textStyle: { color: '#1f2937', fontSize: 14 },
    },
    tooltip: {
      trigger: 'axis',
      formatter: (params) => {
        const idx = params[0]?.dataIndex || 0;
        const date = dayjs(allDates[idx]);

        const formatBoth = (v) => {
          if (v === undefined || v === null) return 'N/A';
          const usd = `$${Math.round(v).toLocaleString('en-US')}`;
          if (ilsExchangeRate > 0) {
            const ils = `₪${Math.round(v * ilsExchangeRate).toLocaleString('en-US')}`;
            return `${usd} | ${ils}`;
          }
          return usd;
        };

        const isHistoricalData = historicalValuesArray[idx] !== null;
        const dateFormat = isHistoricalData
          ? date.format('MMM DD, YYYY')
          : date.format('MMM YYYY');

        let tooltipContent = `
          <div style="font-weight: bold; margin-bottom: 8px; font-size: 14px; border-bottom: 1px solid #eee; padding-bottom: 4px;">
            ${dateFormat}
          </div>
        `;

        if (isHistoricalData) {
          tooltipContent += `
            <div style="margin-bottom: 4px;">
              <span style="color: #6366f1;">●</span> Historical: ${formatBoth(historicalValuesArray[idx])}
            </div>
          `;
        }

        if (medianArray[idx] !== null) {
          const formatRow = (label, color, pre, post) => `
            <tr>
              <td style="padding: 3px 10px 3px 0; color: #374151;">
                <span style="display:inline-block;margin-right:6px;border-radius:10px;width:10px;height:10px;background-color:${color};"></span>
                ${label}
              </td>
              <td style="padding: 3px 10px; text-align: right; color: #4b5563;">${formatBoth(pre)}</td>
              <td style="padding: 3px 0; text-align: right; color: #111827; font-weight: bold;">${formatBoth(post)}</td>
            </tr>
          `;

          tooltipContent += `
            <table style="width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 4px;">
              <thead>
                <tr style="color: #6b7280; border-bottom: 1px solid #f3f4f6;">
                  <th style="text-align: left; font-weight: 500; padding-bottom: 4px;">Percentile</th>
                  <th style="text-align: right; font-weight: 500; padding-bottom: 4px; padding-right: 10px;">Pre Tax</th>
                  <th style="text-align: right; font-weight: 500; padding-bottom: 4px;">Post Tax</th>
                </tr>
              </thead>
              <tbody>
                ${formatRow('90th', `rgba(${baseColor}, 0.20)`, percentile90Array[idx], postTaxP90Array[idx])}
                ${formatRow('70th', `rgba(${baseColor}, 0.40)`, percentile70Array[idx], postTaxP70Array[idx])}
                ${formatRow('Median', `rgba(${baseColor}, 0.60)`, medianArray[idx], postTaxMedianArray[idx])}
                ${formatRow('30th', `rgba(${baseColor}, 0.80)`, percentile30Array[idx], postTaxP30Array[idx])}
                ${formatRow('10th', `rgba(${baseColor}, 1)`, percentile10Array[idx], postTaxP10Array[idx])}
              </tbody>
            </table>
          `;
        }

        return tooltipContent;
      },
    },
    legend: {
      data: [
        'Historical Portfolio Value',
        '10th Percentile',
        '30th Percentile',
        'Median',
        '70th Percentile',
        '90th Percentile',
      ],
      top: 30,
    },
    grid: {
      left: '3%',
      right: '4%',
      bottom: '15%',
      top: '15%',
      containLabel: true,
    },
    dataZoom: [
      {
        type: 'slider',
        show: true,
        xAxisIndex: [0],
        start: 0,
        end: 100,
        bottom: 10,
        height: 20,
      },
      {
        type: 'inside',
        xAxisIndex: [0],
        start: 0,
        end: 100,
        zoomOnMouseWheel: true,
        moveOnMouseMove: true,
        moveOnMouseWheel: false,
      },
    ],
    xAxis: {
      type: 'category',
      data: allDates.map((date, idx) =>
        historicalValuesArray[idx] !== null
          ? dayjs(date).format('MMM DD')
          : dayjs(date).format('MMM YYYY')
      ),
      axisLabel: {
        fontSize: 10,
        rotate: 45,
        interval: (index) => {
          if (historicalValuesArray[index] !== null) {
            if (totalHistoricalCount > 365) return index % 7 === 0;
            if (totalHistoricalCount > 90) return index % 3 === 0;
            return true;
          }
          return true;
        },
      },
    },
    yAxis: {
      type: 'value',
      min: yAxisMin,
      axisLabel: {
        formatter: (value) => {
          if (value >= 1000000) return `$${(value / 1000000).toFixed(0)}M`;
          if (value >= 1000) return `$${(value / 1000).toFixed(0)}k`;
          return `$${value}`;
        },
        fontSize: 10,
      },
    },
    series: [
      {
        name: 'Historical Portfolio Value',
        data: historicalValuesArray,
        type: 'line',
        smooth: true,
        lineStyle: { color: '#6366f1', width: 2 },
        itemStyle: { color: '#6366f1' },
      },
      {
        name: '90th Percentile',
        data: percentile90Array,
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: `rgba(${baseColor}, 0.20)`, width: 1 },
        itemStyle: { color: `rgba(${baseColor}, 0.20)` },
      },
      {
        name: '70th Percentile',
        data: percentile70Array,
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: `rgba(${baseColor}, 0.40)`, width: 1 },
        itemStyle: { color: `rgba(${baseColor}, 0.40)` },
      },
      {
        name: 'Median',
        data: medianArray,
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: `rgba(${baseColor}, 0.60)`, width: 1 },
        itemStyle: { color: `rgba(${baseColor}, 0.60)` },
      },
      {
        name: '30th Percentile',
        data: percentile30Array,
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: `rgba(${baseColor}, 0.80)`, width: 1.5 },
        itemStyle: { color: `rgba(${baseColor}, 0.80)` },
      },
      {
        name: '10th Percentile',
        data: percentile10Array,
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: `rgba(${baseColor}, 1)`, width: 2 },
        itemStyle: { color: `rgba(${baseColor}, 1)` },
      },
    ],
  };
}

/**
 * Shared ECharts pie chart builder for both Portfolio Distribution and Asset Distribution.
 */
export function buildDistributionPieOption({
  title,
  subtitle,
  seriesName,
  items,
  formatCurrency,
}) {
  if (!items || items.length === 0) return {};

  return {
    title: {
      text: title,
      left: 'center',
      top: 20,
      textStyle: {
        color: '#1e293b',
        fontSize: 18,
        fontWeight: 'bold',
      },
    },
    tooltip: {
      trigger: 'item',
      backgroundColor: 'rgba(255, 255, 255, 0.95)',
      borderWidth: 0,
      padding: [10, 15],
      textStyle: { color: '#1e293b' },
      shadowBlur: 10,
      shadowColor: 'rgba(0, 0, 0, 0.1)',
      formatter: (params) => `<div style="font-family: inherit;">
        <div style="font-size: 12px; color: #64748b; margin-bottom: 4px;">${subtitle}</div>
        <div style="font-weight: bold; font-size: 14px; margin-bottom: 4px;">${params.name}</div>
        <div style="font-size: 16px; color: #3b82f6; font-weight: 600;">
          ${formatCurrency(params.value)} <span style="font-size: 12px; font-weight: normal; color: #64748b; margin-left: 4px;">(${params.percent}%)</span>
        </div>
      </div>`,
    },
    legend: {
      bottom: '5%',
      left: 'center',
      icon: 'circle',
      itemGap: 20,
      textStyle: { color: '#64748b', fontSize: 12 },
    },
    series: [
      {
        name: seriesName,
        type: 'pie',
        radius: ['45%', '70%'],
        center: ['50%', '45%'],
        avoidLabelOverlap: false,
        itemStyle: {
          borderRadius: 12,
          borderColor: '#fff',
          borderWidth: 3,
        },
        label: { show: false, position: 'center' },
        emphasis: {
          label: {
            show: true,
            fontSize: '18',
            fontWeight: 'bold',
            formatter: '{b}',
          },
          itemStyle: {
            shadowBlur: 20,
            shadowOffsetX: 0,
            shadowColor: 'rgba(0, 0, 0, 0.15)',
          },
        },
        labelLine: { show: false },
        data: items,
        color: [
          '#3b82f6',
          '#10b981',
          '#f59e0b',
          '#6366f1',
          '#8b5cf6',
          '#ec4899',
          '#06b6d4',
          '#f97316',
        ],
      },
    ],
  };
}
