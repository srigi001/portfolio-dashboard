import { describe, it, expect } from 'vitest';
import { calculateCAGR, calculateVolatility } from '../src/utils/calcMetrics';
import { parsePortfolioData, parseNumericCell } from '../src/utils/googleSheets';
import {
  calculateAssetPostTaxValue,
  getEffectiveDepositsForAsset,
  buildAssetSimulationPayload,
  calculateHistoricalPortfolioValue,
} from '../src/utils/realPortfolioUtils';

describe('calcMetrics', () => {
  it('handles edge cases without NaN', () => {
    expect(calculateCAGR([])).toBe(0);
    expect(calculateCAGR([100])).toBe(0);
    expect(calculateVolatility([])).toBe(0);
    expect(calculateVolatility([100, 110])).toBe(0); // Previously divided by zero -> NaN
    expect(calculateVolatility([100, 0, -5, 110, 120])).toBeGreaterThanOrEqual(0);
  });

  it('computes exact 1-year CAGR over 253 price points (252 intervals)', () => {
    const prices = Array.from({ length: 253 }, (_, i) => 100 * Math.pow(1.1, i / 252));
    expect(calculateCAGR(prices)).toBeCloseTo(0.1, 6);
  });
});

describe('googleSheets parsing', () => {
  it('parses formatted currency and comma-separated numbers', () => {
    expect(parseNumericCell('$1,234.56')).toBeCloseTo(1234.56);
    expect(parseNumericCell('₪500')).toBe(500);
    expect(parseNumericCell('1,000')).toBe(1000);
  });

  it('computes averageCostBasis and preserves portfolio per purchase', () => {
    const rows = [
      ['Portfolio', 'Asset', 'Purchase Date', '# of Shares', 'Purchase Price Raw', 'Currency'],
      ['Pension', 'SPY', '2024-01-15', '10', '$400.00', 'USD'],
      ['Joint', 'SPY', '2024-06-15', '10', '$500.00', 'USD'],
    ];

    const assets = parsePortfolioData(rows);
    expect(assets).toHaveLength(1);
    expect(assets[0].totalShares).toBe(20);
    expect(assets[0].totalInvested).toBe(9000);
    expect(assets[0].averageCostBasis).toBe(450);
    expect(assets[0].purchases.map((p) => p.portfolio)).toEqual(['Pension', 'Joint']);
  });
});

describe('realPortfolioUtils', () => {
  it('applies per-purchase Pension, Hishtalmut, and Investment tax rules', () => {
    const pensionAsset = {
      symbol: 'SPY',
      totalInvested: 10000,
      purchases: [{ portfolio: 'Pension Fund', shares: 10, totalUSD: 10000, date: '2022-01-01' }],
    };
    expect(calculateAssetPostTaxValue(pensionAsset, 20000, null, 12)).toBeCloseTo(13000); // 35% flat tax

    const hishtalmutAsset = {
      symbol: 'QQQ',
      totalInvested: 10000,
      purchases: [{ portfolio: 'Hishtalmut', shares: 10, totalUSD: 10000, date: '2024-01-01' }],
    };
    const sim = { simulationStartDate: '2026-01-01', invested: Array(120).fill(10000) };
    // At month 12 (2027-01-01, 3 years old < 6 years) -> 47% tax
    expect(calculateAssetPostTaxValue(hishtalmutAsset, 20000, sim, 12)).toBeCloseTo(10600);
    // At month 48 (2030-01-01, 6 years old >= 6 years) -> 0% tax
    expect(calculateAssetPostTaxValue(hishtalmutAsset, 20000, sim, 48)).toBeCloseTo(20000);

    const investmentAsset = {
      symbol: 'AAPL',
      totalInvested: 10000,
      purchases: [{ portfolio: 'Joint', shares: 10, totalUSD: 10000, date: '2024-01-01' }],
    };
    // 25% capital gains on $10,000 gain = $2,500 tax -> $17,500 net
    expect(calculateAssetPostTaxValue(investmentAsset, 20000, sim, 12)).toBeCloseTo(17500);
  });

  it('clamps past monthly deposits to currentMonthStart and preserves 0% CAGR', () => {
    const payload = buildAssetSimulationPayload({
      asset: { symbol: 'CASH', currentValue: 5000, cagr5Y: 0, volatility5Y: 0 },
      cagrType: '5Y',
      monthlyDepositsList: [
        { id: '1', date: '2020-01-15', endDate: '2022-01-01', amount: 100 }, // expired -> dropped
        { id: '2', date: '2024-05-10', endDate: null, amount: 300 }, // clamped to currentMonthStart
      ],
      oneTimeDeposit: { date: '2027-03-20', amount: 1000 },
      currentMonthStart: '2026-12-01',
    });

    expect(payload.allocations[0].cagr).toBe(0);
    expect(payload.allocations[0].volatility).toBe(0);
    expect(payload.monthlyChanges).toEqual([
      { date: '2026-12-01', endDate: null, amount: 300 },
    ]);
    expect(payload.oneTimeDeposits).toEqual([
      { date: '2026-12-01', amount: 5000 },
      { date: '2027-03-01', amount: 1000 },
    ]);
  });

  it('computes historical portfolio value accurately in O(D * A)', () => {
    const assets = [
      {
        symbol: 'SPY',
        currency: 'USD',
        purchases: [
          { date: '2025-01-01', shares: 2 },
          { date: '2025-01-03', shares: 3 },
        ],
      },
    ];
    const priceHistory = {
      SPY: [
        { date: '2025-01-01', price: 100 },
        { date: '2025-01-02', price: 110 },
        { date: '2025-01-03', price: 120 },
      ],
    };

    const res = calculateHistoricalPortfolioValue(assets, priceHistory, ['SPY'], () => 1);
    expect(res.values).toEqual([
      { date: '2025-01-01', value: 200 },
      { date: '2025-01-02', value: 220 },
      { date: '2025-01-03', value: 600 },
    ]);
    expect(res.mostRecentPurchaseDate).toBe('2025-01-03');
  });

  it('distributes portfolio-level deposits proportionally across assets in that portfolio', () => {
    const portfoliosData = [
      {
        name: 'Joint',
        currentValue: 10000,
        assetsMap: {
          QQQ: { symbol: 'QQQ', currentValue: 6000 },
          QTUM: { symbol: 'QTUM', currentValue: 4000 },
        },
      },
      {
        name: 'Pension',
        currentValue: 5000,
        assetsMap: {
          QQQ: { symbol: 'QQQ', currentValue: 5000 },
        },
      },
    ];

    const monthlyDepositsMap = {
      Joint: [{ id: '1', date: '2027-01-01', endDate: null, amount: 1000 }],
      Pension: [{ id: '2', date: '2027-01-01', endDate: null, amount: 500 }],
    };
    const oneTimeDepositsMap = {
      Joint: { date: '2027-06-01', amount: 2000 },
    };

    const qqq = getEffectiveDepositsForAsset({
      symbol: 'QQQ',
      portfoliosData,
      monthlyDepositsMap,
      oneTimeDepositsMap,
    });
    expect(qqq.monthlyDepositsList.map((d) => d.amount)).toEqual([600, 500]);
    expect(qqq.oneTimeDepositsList).toEqual([{ date: '2027-06-01', amount: 1200 }]);

    const qtum = getEffectiveDepositsForAsset({
      symbol: 'QTUM',
      portfoliosData,
      monthlyDepositsMap,
      oneTimeDepositsMap,
    });
    expect(qtum.monthlyDepositsList.map((d) => d.amount)).toEqual([400]);
    expect(qtum.oneTimeDepositsList).toEqual([{ date: '2027-06-01', amount: 800 }]);
  });
});
