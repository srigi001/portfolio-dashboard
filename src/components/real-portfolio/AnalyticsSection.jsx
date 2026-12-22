import React, { useState, useEffect, useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import InfoTooltip from '../ui/InfoTooltip';
import { fetch10YPriceHistoryWithDates } from '../../utils/calcMetrics';
import { safeJsonParse, safeStorageSet } from '../../utils/realPortfolioUtils';
import {
  calculatePortfolioAnalyticsSeries,
  calculateBenchmarkTWR,
  calculateCorrelationMatrix,
  calculateTaxBreakdownToday,
  calculateExposureMetrics,
  calculateWealthMetrics,
} from '../../utils/analyticsUtils';

const RANGE_OPTIONS = ['3M', '6M', 'YTD', '1Y', 'ALL'];
const BENCHMARK_OPTIONS = [
  { key: 'SPY', label: 'S&P 500 (SPY)' },
  { key: 'VT', label: 'Total World (VT)' },
  { key: 'NONE', label: 'None' },
];
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function AnalyticsSection({
  assets,
  priceHistory,
  combinedSimulation,
  allAssetSimulations,
  selectedSymbols,
  ilsExchangeRate,
  getUsdRate,
  formatCurrency,
  formatCurrencyBoth,
}) {
  const [rangeKey, setRangeKey] = useState('ALL');
  const [benchmarkKey, setBenchmarkKey] = useState('SPY');
  const [swrRate, setSwrRate] = useState(0.04);
  const [benchmarkCache, setBenchmarkCache] = useState(() =>
    safeJsonParse(localStorage.getItem('analytics_benchmarkCache'), {})
  );
  const [failedBenchmarks, setFailedBenchmarks] = useState(() => new Set());

  const loadingBenchmark =
    benchmarkKey !== 'NONE' &&
    !(benchmarkCache[benchmarkKey]?.length > 0) &&
    !failedBenchmarks.has(benchmarkKey);

  // Lazy-fetch selected benchmark (SPY or VT) once and cache locally
  useEffect(() => {
    if (!loadingBenchmark) return;

    let cancelled = false;

    fetch10YPriceHistoryWithDates(benchmarkKey)
      .then((points) => {
        if (cancelled) return;
        if (points?.length) {
          setBenchmarkCache((prev) => {
            const next = { ...prev, [benchmarkKey]: points };
            safeStorageSet('analytics_benchmarkCache', next);
            return next;
          });
        } else {
          setFailedBenchmarks((prev) => new Set(prev).add(benchmarkKey));
        }
      })
      .catch((err) => {
        console.warn(`Failed to fetch benchmark ${benchmarkKey}:`, err);
        if (!cancelled) {
          setFailedBenchmarks((prev) => new Set(prev).add(benchmarkKey));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [benchmarkKey, loadingBenchmark]);

  const series = useMemo(
    () => calculatePortfolioAnalyticsSeries(assets, priceHistory, getUsdRate, rangeKey),
    [assets, priceHistory, getUsdRate, rangeKey]
  );

  const benchmarkTWR = useMemo(() => {
    if (benchmarkKey === 'NONE') return [];
    return calculateBenchmarkTWR(benchmarkCache[benchmarkKey], series.dates);
  }, [benchmarkKey, benchmarkCache, series.dates]);

  const correlation = useMemo(
    () => calculateCorrelationMatrix((assets || []).map((a) => a.symbol), priceHistory),
    [assets, priceHistory]
  );

  const taxBreakdown = useMemo(
    () => calculateTaxBreakdownToday(assets, getUsdRate),
    [assets, getUsdRate]
  );

  const exposure = useMemo(() => calculateExposureMetrics(assets), [assets]);

  const wealth = useMemo(
    () =>
      calculateWealthMetrics({
        combinedSimulation,
        allAssetSimulations,
        selectedSymbols,
        netValueTodayUSD: taxBreakdown.totalNet,
        swrRate,
      }),
    [combinedSimulation, allAssetSimulations, selectedSymbols, taxBreakdown.totalNet, swrRate]
  );

  const effectiveIlsRate = ilsExchangeRate > 0 ? ilsExchangeRate : 3.4;

  const formatXAxisDate = (dateStr) => {
    if (!dateStr) return '';
    const d = new Date(`${dateStr}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return dateStr;
    if (rangeKey === '3M' || rangeKey === '6M') {
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    }
    return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  };

  // 1. Invested vs Market Value Chart
  const investedVsValueOption = useMemo(() => {
    if (!series.dates.length) return {};
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross', label: { backgroundColor: '#334155' } },
        formatter: (params) => {
          const idx = params[0]?.dataIndex ?? 0;
          const date = series.dates[idx];
          const val = series.values[idx] ?? 0;
          const inv = series.invested[idx] ?? 0;
          const gain = val - inv;
          const pct = inv > 0 ? (gain / inv) * 100 : 0;
          return `
            <div style="font-weight:bold;margin-bottom:6px;">${date}</div>
            <div><span style="color:#2563eb;">●</span> Market Value: <strong>${formatCurrency(val)}</strong></div>
            <div><span style="color:#64748b;">●</span> Invested Capital: ${formatCurrency(inv)}</div>
            <div style="margin-top:4px;color:${gain >= 0 ? '#059669' : '#e11d48'};font-weight:600;">
              Unrealized P/L: ${gain >= 0 ? '+' : ''}${formatCurrency(gain)} (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)
            </div>
          `;
        },
      },
      legend: { data: ['Market Value', 'Invested Capital'], top: 0 },
      dataZoom: [{ type: 'inside', xAxisIndex: [0] }],
      grid: { left: '3%', right: '3%', top: 36, bottom: 28, containLabel: true },
      xAxis: {
        type: 'category',
        data: series.dates,
        boundaryGap: false,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { show: true, alignWithLabel: true },
        axisLabel: {
          fontSize: 10,
          color: '#64748b',
          hideOverlap: true,
          formatter: formatXAxisDate,
        },
      },
      yAxis: {
        type: 'value',
        scale: true,
        splitLine: { lineStyle: { color: '#f1f5f9', type: 'dashed' } },
        axisLabel: {
          fontSize: 10,
          color: '#64748b',
          formatter: (v) => (v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${v}`),
        },
      },
      series: [
        {
          name: 'Market Value',
          type: 'line',
          data: series.values,
          showSymbol: false,
          smooth: true,
          lineStyle: { color: '#2563eb', width: 2.5 },
          areaStyle: { color: 'rgba(37, 99, 235, 0.10)' },
        },
        {
          name: 'Invested Capital',
          type: 'line',
          data: series.invested,
          showSymbol: false,
          step: 'end',
          lineStyle: { color: '#64748b', width: 1.8, type: 'dashed' },
        },
      ],
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, formatCurrency, rangeKey]);

  // 2. TWR vs Benchmark Chart
  const twrVsBenchmarkOption = useMemo(() => {
    if (!series.dates.length) return {};
    const chartSeries = [
      {
        name: 'My Portfolio (TWR)',
        type: 'line',
        data: series.twrPercent,
        showSymbol: false,
        smooth: true,
        lineStyle: { color: '#10b981', width: 2.5 },
      },
    ];
    if (benchmarkKey !== 'NONE' && benchmarkTWR.length > 0) {
      chartSeries.push({
        name: benchmarkKey,
        type: 'line',
        data: benchmarkTWR,
        showSymbol: false,
        smooth: true,
        lineStyle: { color: '#f59e0b', width: 2, type: 'dashed' },
      });
    }
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross', label: { backgroundColor: '#334155' } },
        valueFormatter: (v) => (v != null ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}%` : 'N/A'),
      },
      legend: { top: 0 },
      dataZoom: [{ type: 'inside', xAxisIndex: [0] }],
      grid: { left: '3%', right: '3%', top: 36, bottom: 28, containLabel: true },
      xAxis: {
        type: 'category',
        data: series.dates,
        boundaryGap: false,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { show: true, alignWithLabel: true },
        axisLabel: {
          fontSize: 10,
          color: '#64748b',
          hideOverlap: true,
          formatter: formatXAxisDate,
        },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#f1f5f9', type: 'dashed' } },
        axisLabel: {
          fontSize: 10,
          color: '#64748b',
          formatter: (v) => `${v >= 0 ? '+' : ''}${v}%`,
        },
      },
      series: chartSeries,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, benchmarkKey, benchmarkTWR, rangeKey]);

  // 3. Underwater Drawdown Chart
  const drawdownOption = useMemo(() => {
    if (!series.dates.length) return {};
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross', label: { backgroundColor: '#334155' } },
        valueFormatter: (v) => `${Number(v).toFixed(2)}%`,
      },
      dataZoom: [{ type: 'inside', xAxisIndex: [0] }],
      grid: { left: '3%', right: '3%', top: 16, bottom: 28, containLabel: true },
      xAxis: {
        type: 'category',
        data: series.dates,
        boundaryGap: false,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { show: true, alignWithLabel: true },
        axisLabel: {
          fontSize: 10,
          color: '#64748b',
          hideOverlap: true,
          formatter: formatXAxisDate,
        },
      },
      yAxis: {
        type: 'value',
        max: 0,
        splitLine: { lineStyle: { color: '#f1f5f9', type: 'dashed' } },
        axisLabel: {
          fontSize: 10,
          color: '#64748b',
          formatter: (v) => `${v}%`,
        },
      },
      series: [
        {
          name: 'Drawdown',
          type: 'line',
          data: series.drawdownPercent,
          showSymbol: false,
          lineStyle: { color: '#e11d48', width: 1.5 },
          areaStyle: { color: 'rgba(225, 29, 72, 0.18)' },
        },
      ],
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, rangeKey]);

  // 4. Correlation Matrix Heatmap
  const correlationOption = useMemo(() => {
    if (correlation.symbols.length < 2) return {};
    const data = [];
    for (let i = 0; i < correlation.symbols.length; i++) {
      for (let j = 0; j < correlation.symbols.length; j++) {
        data.push([j, i, correlation.matrix[i][j]]);
      }
    }
    return {
      tooltip: {
        position: 'top',
        formatter: (p) =>
          `${correlation.symbols[p.data[1]]} vs ${correlation.symbols[p.data[0]]}: <strong>${p.data[2].toFixed(2)}</strong>`,
      },
      grid: { left: 70, right: 20, top: 16, bottom: 60 },
      xAxis: {
        type: 'category',
        data: correlation.symbols,
        axisLabel: { fontSize: 11, rotate: 30 },
        splitArea: { show: true },
      },
      yAxis: {
        type: 'category',
        data: correlation.symbols,
        axisLabel: { fontSize: 11 },
        splitArea: { show: true },
      },
      visualMap: {
        min: -1,
        max: 1,
        calculable: false,
        orient: 'horizontal',
        left: 'center',
        bottom: 0,
        inRange: { color: ['#2563eb', '#f8fafc', '#ef4444'] },
      },
      series: [
        {
          type: 'heatmap',
          data,
          label: {
            show: correlation.symbols.length <= 10,
            fontSize: 10,
            formatter: (p) => p.data[2].toFixed(2),
          },
        },
      ],
    };
  }, [correlation]);

  // 5. Growth Attribution Stacked Bar Chart
  const attributionOption = useMemo(() => {
    if (!wealth.attribution.length) return {};
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        valueFormatter: (v) => formatCurrency(v),
      },
      legend: { top: 0 },
      grid: { left: '3%', right: '3%', top: 36, bottom: 24, containLabel: true },
      xAxis: {
        type: 'category',
        data: wealth.attribution.map((d) => d.year),
        axisLabel: { fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        axisLabel: {
          fontSize: 10,
          formatter: (v) =>
            v >= 1000000 ? `$${(v / 1000000).toFixed(1)}M` : `$${Math.round(v / 1000)}k`,
        },
      },
      series: [
        {
          name: 'Starting Balance',
          type: 'bar',
          stack: 'wealth',
          data: wealth.attribution.map((d) => d.startingBalance),
          itemStyle: { color: '#64748b' },
        },
        {
          name: 'Future Deposits',
          type: 'bar',
          stack: 'wealth',
          data: wealth.attribution.map((d) => d.futureDeposits),
          itemStyle: { color: '#3b82f6' },
        },
        {
          name: 'Compounded Growth',
          type: 'bar',
          stack: 'wealth',
          data: wealth.attribution.map((d) => d.compoundedGrowth),
          itemStyle: { color: '#10b981' },
        },
      ],
    };
  }, [wealth.attribution, formatCurrency]);

  // Group monthly returns into Year -> [12 months]
  const monthlyGrid = useMemo(() => {
    const byYear = new Map();
    for (const item of series.monthlyReturns) {
      if (!byYear.has(item.year)) {
        byYear.set(item.year, { year: item.year, months: Array(12).fill(null) });
      }
      byYear.get(item.year).months[item.month] = item.returnPct;
    }
    return Array.from(byYear.values())
      .map((row) => {
        const factor = row.months.reduce(
          (acc, pct) => (pct !== null ? acc * (1 + pct / 100) : acc),
          1
        );
        return { ...row, ytd: Math.round((factor - 1) * 1000) / 10 };
      })
      .sort((a, b) => b.year - a.year);
  }, [series.monthlyReturns]);

  if (!assets || assets.length === 0) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-8 text-center text-slate-500">
        Sync your portfolio from Google Sheets to unlock Analytics.
      </div>
    );
  }

  const lastBenchmarkPct =
    benchmarkKey !== 'NONE' && benchmarkTWR.length > 0
      ? benchmarkTWR[benchmarkTWR.length - 1]
      : null;
  const alphaVsBenchmark =
    lastBenchmarkPct !== null ? series.totalTWR - lastBenchmarkPct : null;

  return (
    <div className="space-y-8">
      {/* Top Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1 mr-1">
            Window
            <InfoTooltip
              align="left"
              title="Time Window"
              text="Filters the historical return curves, TWR, max drawdown, and Sharpe/Sortino ratios to the selected lookback period. Personal XIRR and current tax/exposure always reflect your full portfolio."
            />
          </span>
          <div className="inline-flex bg-white border border-slate-200 rounded-lg p-0.5">
            {RANGE_OPTIONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRangeKey(r)}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                  rangeKey === r
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1">
            Benchmark
            <InfoTooltip
              align="right"
              title="Benchmark Comparison"
              text="Overlays a market index (S&P 500 via SPY or Total World via VT) rebased to 0% at the start of the chosen window so you can see whether your portfolio is outperforming a simple index."
            />
          </span>
          <select
            value={benchmarkKey}
            onChange={(e) => setBenchmarkKey(e.target.value)}
            className="text-xs font-medium bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-800"
          >
            {BENCHMARK_OPTIONS.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>
          {loadingBenchmark && (
            <span className="text-xs text-blue-600">Loading {benchmarkKey}...</span>
          )}
        </div>
      </div>

      {/* KPI Scorecard Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500 flex items-center justify-between gap-1">
            <span>Personal XIRR (Annualized)</span>
            <InfoTooltip
              align="left"
              title="Personal XIRR"
              text="Extended Internal Rate of Return (money-weighted). Factors in the exact date and dollar amount of every purchase to show the true annualized return your actual invested dollars earned."
            />
          </div>
          <div
            className={`text-2xl font-extrabold mt-1 ${
              (series.xirr ?? 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            {series.xirr !== null
              ? `${series.xirr >= 0 ? '+' : ''}${(series.xirr * 100).toFixed(1)}%`
              : 'N/A'}
          </div>
          <div className="text-xs text-slate-400 mt-1">Money-weighted return</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500 flex items-center justify-between gap-1">
            <span>Time-Weighted ({rangeKey})</span>
            <InfoTooltip
              title="Time-Weighted Return (TWR)"
              text="Measures the compound growth of your holdings over the selected window while stripping out the distorting effect of when you added cash—making it directly comparable to SPY or VT."
            />
          </div>
          <div
            className={`text-2xl font-extrabold mt-1 ${
              series.totalTWR >= 0 ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            {series.totalTWR >= 0 ? '+' : ''}
            {series.totalTWR.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {alphaVsBenchmark !== null
              ? `${alphaVsBenchmark >= 0 ? '+' : ''}${alphaVsBenchmark.toFixed(1)}% vs ${benchmarkKey}`
              : 'Deposit-adjusted'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500 flex items-center justify-between gap-1">
            <span>Max Drawdown ({rangeKey})</span>
            <InfoTooltip
              title="Maximum Drawdown"
              text="The largest peak-to-trough percentage drop in your deposit-adjusted portfolio value during the selected window. Shows the worst historical dip you would have experienced."
            />
          </div>
          <div className="text-2xl font-extrabold text-rose-600 mt-1">
            {series.maxDrawdown.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {series.maxDrawdownDate || 'Peak-to-trough'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500 flex items-center justify-between gap-1">
            <span>Sharpe / Sortino</span>
            <InfoTooltip
              title="Sharpe & Sortino Ratios"
              text="Risk-adjusted return above a 4% risk-free rate. Sharpe penalizes all volatility (up & down); Sortino penalizes only downside drops. Above 1.0 is strong; above 2.0 is excellent."
            />
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">
            {series.sharpeRatio.toFixed(2)}{' '}
            <span className="text-sm font-semibold text-slate-400">
              / {series.sortinoRatio.toFixed(2)}
            </span>
          </div>
          <div className="text-xs text-slate-400 mt-1">
            Vol: {(series.annualizedVolatility * 100).toFixed(1)}% • Win: {series.positiveMonthsPct}%
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500 flex items-center justify-between gap-1">
            <span>Net Liquidation Today</span>
            <InfoTooltip
              align="right"
              title="Net Liquidation Value"
              text="Estimated cash you would keep if you sold every holding today after Israeli taxes: 35% flat on Pension/Gemel, 47% on Hishtalmut under 6 years (0% at 6+ years), and 25% on capital gains in taxable accounts."
            />
          </div>
          <div className="text-xl font-extrabold text-blue-600 mt-1">
            {formatCurrency(taxBreakdown.totalNet)}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            Eff. tax: {taxBreakdown.effectiveTaxRate.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* LENS 1: Performance & Returns */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex items-center gap-1.5 mb-1">
            <h3 className="text-base font-bold text-slate-800">
              Invested Capital vs. Market Value
            </h3>
            <InfoTooltip
              align="left"
              title="Invested Capital vs. Market Value"
              text="The dashed line tracks cumulative cash you contributed (cost basis); the solid blue line is your actual market value. The vertical gap between them is your total unrealized profit or loss."
            />
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Separates your net contributions from market-driven gains over time.
          </p>
          <ReactECharts option={investedVsValueOption} style={{ height: '300px' }} />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex items-center gap-1.5 mb-1">
            <h3 className="text-base font-bold text-slate-800">
              Portfolio TWR vs. Benchmark
            </h3>
            <InfoTooltip
              align="right"
              title="TWR vs. Benchmark"
              text="Plots the cumulative percentage growth of $1 invested at the start of the window for your portfolio (solid green) vs. the selected benchmark (dashed amber), ignoring deposit timing."
            />
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Apples-to-apples return comparison independent of deposit timing.
          </p>
          <ReactECharts option={twrVsBenchmarkOption} style={{ height: '300px' }} />
        </div>
      </div>

      {/* Monthly Returns Heatmap Table */}
      {monthlyGrid.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex items-center gap-1.5 mb-1">
            <h3 className="text-base font-bold text-slate-800">Monthly Returns Heatmap</h3>
            <InfoTooltip
              align="left"
              title="Monthly Returns Heatmap"
              text="Shows each calendar month's time-weighted % return (deposit-adjusted) and the compounded full-year YTD total. Darker green/red indicates moves of ±4% or more."
            />
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Time-weighted monthly % performance across calendar years.
          </p>
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs border-collapse">
              <thead>
                <tr className="text-slate-500 border-b border-slate-200">
                  <th className="py-2 px-2 text-left font-semibold">Year</th>
                  {MONTH_LABELS.map((m) => (
                    <th key={m} className="py-2 px-1.5 text-center font-semibold">
                      {m}
                    </th>
                  ))}
                  <th className="py-2 px-2 text-right font-bold text-slate-700">YTD</th>
                </tr>
              </thead>
              <tbody>
                {monthlyGrid.map((row) => (
                  <tr key={row.year} className="border-b border-slate-100">
                    <td className="py-2 px-2 font-bold text-slate-800">{row.year}</td>
                    {row.months.map((val, idx) => {
                      if (val === null) {
                        return (
                          <td key={idx} className="py-2 px-1 text-center text-slate-300">
                            —
                          </td>
                        );
                      }
                      const bg =
                        val >= 4
                          ? 'bg-emerald-500 text-white'
                          : val > 0
                          ? 'bg-emerald-100 text-emerald-800'
                          : val <= -4
                          ? 'bg-rose-500 text-white'
                          : 'bg-rose-100 text-rose-800';
                      return (
                        <td key={idx} className="p-1 text-center">
                          <span
                            className={`inline-block w-full py-1 rounded font-mono font-medium ${bg}`}
                          >
                            {val >= 0 ? '+' : ''}
                            {val.toFixed(1)}%
                          </span>
                        </td>
                      );
                    })}
                    <td
                      className={`py-2 px-2 text-right font-mono font-bold ${
                        row.ytd >= 0 ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {row.ytd >= 0 ? '+' : ''}
                      {row.ytd.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* LENS 2: Risk & Diversification */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex items-center gap-1.5 mb-1">
            <h3 className="text-base font-bold text-slate-800">
              Underwater Drawdown Curve
            </h3>
            <InfoTooltip
              align="left"
              title="Underwater Drawdown Curve"
              text="Shows how far below its prior peak your portfolio stood on every trading day (0% = at an all-time high). Helps you visualize both the depth and recovery time of market pullbacks."
            />
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Percentage decline from previous all-time high (deposit-adjusted).
          </p>
          <ReactECharts option={drawdownOption} style={{ height: '300px' }} />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex items-center gap-1.5 mb-1">
            <h3 className="text-base font-bold text-slate-800">
              Asset Correlation Matrix
            </h3>
            <InfoTooltip
              align="right"
              title="Asset Correlation Matrix"
              text="Measures how closely each pair of holdings moves day-to-day on a -1.0 to +1.0 scale. Values above 0.85 (red) indicate heavy overlap; lower or negative values (blue) provide true diversification."
            />
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Pairwise daily return correlation (1.00 = moves identically; red = high overlap).
          </p>
          {correlation.symbols.length >= 2 ? (
            <ReactECharts option={correlationOption} style={{ height: '300px' }} />
          ) : (
            <div className="h-[300px] flex items-center justify-center text-sm text-slate-400">
              Need at least 2 assets with price history to compute correlations.
            </div>
          )}
        </div>
      </div>

      {/* LENS 3: Israeli Tax & Exposure */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-5">
          <div>
            <div className="flex items-center gap-1.5 mb-1">
              <h3 className="text-base font-bold text-slate-800">
                Israeli Tax Wrapper Breakdown (Today)
              </h3>
              <InfoTooltip
                align="left"
                title="Israeli Tax Wrappers"
                text="Groups each purchase lot by account type from your Google Sheet: Pension/Gemel (35% flat withdrawal tax), Keren Hishtalmut (47% before 6 years, 0% after), and Taxable/Joint/RSU (25% on capital gains only)."
              />
            </div>
            <p className="text-xs text-slate-500">
              Estimated liquidation value after account-specific taxes.
            </p>
          </div>

          <div className="space-y-3">
            {taxBreakdown.buckets
              .filter((b) => b.gross > 0)
              .map((b) => (
                <div
                  key={b.key}
                  className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-4"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-800">{b.label}</div>
                    <div className="text-xs text-slate-500">
                      Gross: {formatCurrency(b.gross)} • Est. Tax:{' '}
                      <span className="text-rose-600 font-medium">-{formatCurrency(b.tax)}</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-bold text-emerald-700">
                      {formatCurrency(b.net)}
                    </div>
                    <div className="text-xs text-slate-400">Net today</div>
                  </div>
                </div>
              ))}
          </div>

          {taxBreakdown.hishtalmutTrackers.length > 0 && (
            <div className="pt-2 border-t border-slate-200 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1">
                <span>Hishtalmut 6-Year Tax-Free Countdown</span>
                <InfoTooltip
                  align="left"
                  title="Hishtalmut 6-Year Rule"
                  text="In Israel, Keren Hishtalmut withdrawals become completely tax-free 6 years (72 months) after the first deposit date. Progress is calculated from the earliest purchase date in each Hishtalmut account."
                />
              </div>
              {taxBreakdown.hishtalmutTrackers.map((h) => (
                <div key={h.account} className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-slate-800">{h.account}</span>
                    <span className={h.isTaxFree ? 'text-emerald-600 font-bold' : 'text-slate-600'}>
                      {h.isTaxFree
                        ? 'Tax-Free Unlocked'
                        : `${h.monthsRemaining} mo left (${h.taxFreeDate})`}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        h.isTaxFree ? 'bg-emerald-500' : 'bg-blue-600'
                      }`}
                      style={{ width: `${h.pctComplete}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-5">
          <div>
            <div className="flex items-center gap-1.5 mb-1">
              <h3 className="text-base font-bold text-slate-800">
                Currency &amp; Concentration Exposure
              </h3>
              <InfoTooltip
                align="right"
                title="Currency & Concentration Exposure"
                text="Highlights how concentrated your portfolio is in its largest positions and how sensitive your Shekel (₪) net worth is to USD/ILS exchange rate swings."
              />
            </div>
            <p className="text-xs text-slate-500">
              FX sensitivity and single-asset concentration risk.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-500 flex items-center justify-between gap-1">
                <span>Top-3 Holdings Weight</span>
                <InfoTooltip
                  align="left"
                  title="Concentration & HHI"
                  text="Combined weight of your 3 largest holdings. HHI (Herfindahl-Hirschman Index, 0–10,000) measures overall concentration: below 1,500 is diversified, 1,500–2,500 moderate, above 2,500 concentrated."
                />
              </div>
              <div className="text-xl font-bold text-slate-900 mt-0.5">
                {exposure.top3ConcentrationPct}%
              </div>
              <div className="text-xs text-slate-400">
                HHI: {exposure.hhi}{' '}
                ({exposure.hhi < 1500 ? 'Diversified' : exposure.hhi < 2500 ? 'Moderate' : 'Concentrated'})
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-500 flex items-center justify-between gap-1">
                <span>USD/ILS FX Sensitivity</span>
                <InfoTooltip
                  align="right"
                  title="USD/ILS FX Sensitivity"
                  text="Shows how much your total portfolio value in Shekels (₪) changes for every ±₪0.10 move in the USD/ILS exchange rate across all non-ILS holdings."
                />
              </div>
              <div className="text-xl font-bold text-blue-600 mt-0.5">
                ±₪{exposure.ilsSensitivityPer10Agorot.toLocaleString('en-US')}
              </div>
              <div className="text-xs text-slate-400">Per ±₪0.10 move in USD/ILS</div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1">
              <span>Native Currency Split</span>
              <InfoTooltip
                align="left"
                title="Native Currency Split"
                text="Breakdown of your holdings by their listing currency in your Google Sheet (USD, GBP, ILS), all normalized to USD for comparison."
              />
            </div>
            {exposure.currencies.map((c) => (
              <div key={c.currency} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-slate-700">{c.currency}</span>
                  <span className="text-slate-600">
                    {formatCurrency(c.valueUSD)} ({c.pct}%)
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 rounded-full"
                    style={{ width: `${c.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* LENS 4: Wealth & Future Income (FIRE / SWR + Growth Attribution) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5">
              <h3 className="text-base font-bold text-slate-800">
                Safe Monthly Income &amp; Growth Attribution
              </h3>
              <InfoTooltip
                align="left"
                title="Safe Monthly Income (SWR)"
                text="Translates your post-tax net worth today and projected 5Y / 10Y / 15Y Monte Carlo outcomes into sustainable monthly income using (Post-Tax Value × SWR) ÷ 12."
              />
            </div>
            <p className="text-xs text-slate-500">
              Post-tax monthly withdrawal milestones and 15-year compounding vs. deposits breakdown.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <InfoTooltip
              align="right"
              title="Safe Withdrawal Rate (4.0% vs 3.5%)"
              text="The 4.0% Rule is the classic benchmark for a 30-year retirement; the 3.5% Rule adds extra safety margin for earlier retirement (40–50+ year horizons)."
            />
            <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
              {[
                { rate: 0.04, label: '4.0% Rule' },
                { rate: 0.035, label: '3.5% Rule' },
              ].map((opt) => (
                <button
                  key={opt.rate}
                  type="button"
                  onClick={() => setSwrRate(opt.rate)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                    swrRate === opt.rate
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {wealth.milestones.map((m) => (
            <div key={m.label} className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {m.label}
              </div>
              <div className="mt-2">
                <div className="text-xs text-slate-500">Median Safe Monthly</div>
                <div className="text-lg font-extrabold text-emerald-700">
                  {formatCurrency(m.medianMonthly)}/mo
                </div>
                <div className="text-xs font-medium text-slate-600">
                  ₪{Math.round(m.medianMonthly * effectiveIlsRate).toLocaleString('en-US')}/mo
                </div>
              </div>
              {m.years > 0 && (
                <div className="mt-2 pt-2 border-t border-slate-200 text-xs text-slate-500">
                  Conservative (10th):{' '}
                  <span className="font-semibold text-slate-700">
                    {formatCurrency(m.p10Monthly)}/mo
                  </span>
                </div>
              )}
              <div className="mt-1 text-xs text-slate-400">
                Net: {formatCurrencyBoth(m.medianPostTax)}
              </div>
            </div>
          ))}
        </div>

        {wealth.attribution.length > 0 && (
          <div>
            <div className="flex items-center gap-1.5 mb-2">
              <h4 className="text-sm font-semibold text-slate-700">
                15-Year Projected Wealth Attribution (Median Pre-Tax)
              </h4>
              <InfoTooltip
                align="left"
                title="Wealth Attribution"
                text="Splits your projected median wealth each year into three sources: your current portfolio balance (gray), your planned future deposits (blue), and market compounding returns (green)."
              />
            </div>
            <ReactECharts option={attributionOption} style={{ height: '300px' }} />
          </div>
        )}
      </div>
    </div>
  );
}
