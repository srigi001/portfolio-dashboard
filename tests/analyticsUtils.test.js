import { describe, it, expect } from 'vitest';
import dayjs from 'dayjs';
import {
  calculateXIRR,
  calculatePortfolioAnalyticsSeries,
  calculateBenchmarkTWR,
  calculateCorrelationMatrix,
  calculateTaxBreakdownToday,
  calculateExposureMetrics,
  calculateWealthMetrics,
} from '../src/utils/analyticsUtils';

describe('analyticsUtils', () => {
  it('computes accurate XIRR for 1-year 10% return', () => {
    const rate = calculateXIRR([
      { date: '2025-01-01', amount: -10000 },
      { date: '2026-01-01', amount: 11000 },
    ]);
    expect(rate).not.toBeNull();
    expect(rate).toBeCloseTo(0.1, 2);
  });

  it('computes TWR independent of mid-period deposits and tracks max drawdown', () => {
    const assets = [
      {
        symbol: 'SPY',
        currency: 'USD',
        currentValue: 1800,
        purchases: [
          { date: '2025-01-01', shares: 10, totalUSD: 1000 },
          { date: '2025-01-03', shares: 10, totalUSD: 800 }, // buy at $80 dip
        ],
      },
    ];
    const priceHistory = {
      SPY: [
        { date: '2025-01-01', price: 100 },
        { date: '2025-01-02', price: 120 }, // +20%
        { date: '2025-01-03', price: 80 },  // -33.33% from peak, plus $800 deposit
        { date: '2025-01-04', price: 90 },  // +12.5%
      ],
    };

    const res = calculatePortfolioAnalyticsSeries(assets, priceHistory, () => 1, 'ALL');
    expect(res.dates).toHaveLength(4);
    expect(res.values[3]).toBe(1800);
    expect(res.invested[3]).toBe(1800);
    // Max drawdown from $120 peak to $80 trough should be -33.33% (not masked by the deposit!)
    expect(res.maxDrawdown).toBeCloseTo(-33.33, 1);
    expect(res.maxDrawdownDate).toBe('2025-01-03');
    // TWR from $100 to $90 should be negative (~ -10%)
    expect(res.totalTWR).toBeLessThan(0);
  });

  it('aligns benchmark TWR to portfolio dates', () => {
    const bench = [
      { date: '2025-01-01', price: 500 },
      { date: '2025-01-02', price: 550 },
      { date: '2025-01-03', price: 525 },
    ];
    const twr = calculateBenchmarkTWR(bench, ['2025-01-01', '2025-01-02', '2025-01-03']);
    expect(twr).toEqual([0, 10, 5]);
  });

  it('computes Pearson correlation matrix (+1 identical, -1 inverse)', () => {
    const dates = Array.from({ length: 15 }, (_, i) =>
      `2025-01-${String(i + 1).padStart(2, '0')}`
    );
    const pricesA = [100, 102, 101, 105, 104, 108, 107, 110, 109, 113, 112, 115, 114, 118, 120];
    const pricesB = pricesA.map((p) => p * 2); // perfectly correlated
    const pricesC = [100];
    for (let i = 1; i < pricesA.length; i++) {
      // Exact opposite log return
      const ratio = pricesA[i - 1] / pricesA[i];
      pricesC.push(pricesC[i - 1] * ratio);
    }

    const history = {
      A: dates.map((d, i) => ({ date: d, price: pricesA[i] })),
      B: dates.map((d, i) => ({ date: d, price: pricesB[i] })),
      C: dates.map((d, i) => ({ date: d, price: pricesC[i] })),
    };

    const { symbols, matrix } = calculateCorrelationMatrix(['A', 'B', 'C'], history);
    expect(symbols).toEqual(['A', 'B', 'C']);
    expect(matrix[0][0]).toBe(1);
    expect(matrix[0][1]).toBeCloseTo(1, 2);
    expect(matrix[0][2]).toBeCloseTo(-1, 2);
  });

  it('computes Israeli tax breakdown today and Hishtalmut 6-year tracker', () => {
    const assets = [
      {
        symbol: 'SPY',
        currency: 'USD',
        currentPriceUSD: 200,
        purchases: [
          { portfolio: 'Pension', shares: 50, priceUSD: 100, totalUSD: 5000, date: '2022-01-01' }, // gross 10k -> 35% tax = 3.5k
          { portfolio: 'Hishtalmut', shares: 50, priceUSD: 100, totalUSD: 5000, date: '2023-12-22' }, // gross 10k -> 3y old (<6y) -> 47% tax = 4.7k
          { portfolio: 'Joint', shares: 50, priceUSD: 100, totalUSD: 5000, date: '2024-01-01' }, // gross 10k, gain 5k -> 25% = 1.25k
        ],
      },
    ];

    const res = calculateTaxBreakdownToday(assets, () => 1, dayjs('2026-12-22'));
    expect(res.totalGross).toBe(30000);
    expect(res.totalTax).toBeCloseTo(3500 + 4700 + 1250, 1);
    expect(res.totalNet).toBeCloseTo(30000 - 9450, 1);
    expect(res.hishtalmutTrackers).toHaveLength(1);
    expect(res.hishtalmutTrackers[0].pctComplete).toBe(50);
    expect(res.hishtalmutTrackers[0].isTaxFree).toBe(false);
  });

  it('computes exposure metrics, FX sensitivity, and SWR wealth milestones', () => {
    const assets = [
      { symbol: 'A', currency: 'USD', currentValue: 60000 },
      { symbol: 'B', currency: 'GBP', currentValue: 40000 },
    ];
    const exp = calculateExposureMetrics(assets);
    expect(exp.totalValueUSD).toBe(100000);
    expect(exp.ilsSensitivityPer10Agorot).toBe(10000); // $100k * 0.10 = ₪10,000
    expect(exp.top3ConcentrationPct).toBe(100);
    expect(exp.hhi).toBe(5200); // 60^2 + 40^2

    const wealth = calculateWealthMetrics({
      combinedSimulation: {
        months: Array.from({ length: 181 }, (_, i) => i),
        median: Array.from({ length: 181 }, (_, i) => 100000 + i * 2000),
        postTaxMedian: Array.from({ length: 181 }, (_, i) => 80000 + i * 1500),
        postTaxP10: Array.from({ length: 181 }, (_, i) => 80000 + i * 800),
      },
      allAssetSimulations: {
        A: { invested: Array.from({ length: 181 }, (_, i) => 100000 + i * 500) },
      },
      selectedSymbols: ['A'],
      netValueTodayUSD: 80000,
      swrRate: 0.04,
    });

    expect(wealth.milestones).toHaveLength(4); // Today, Yr 5, Yr 10, Yr 15
    expect(wealth.milestones[0].medianMonthly).toBe(Math.round((80000 * 0.04) / 12));
    expect(wealth.attribution).toHaveLength(15);
    expect(wealth.attribution[0].startingBalance).toBe(100000);
    expect(wealth.attribution[0].futureDeposits).toBe(6000);
  });
});
