import { describe, it, expect } from 'vitest';
import {
  parseYearMonth,
  getMonthDiff,
  validateSimulationInput,
  runMonteCarloSimulation,
  MAX_CYCLES,
  MAX_YEARS,
} from '../backend/simulationEngine.js';

describe('simulationEngine', () => {
  it('parses YYYY-MM-DD without local timezone shift', () => {
    expect(parseYearMonth('2025-01-01')).toEqual({ year: 2025, month: 1 });
    expect(parseYearMonth('2026-12-31')).toEqual({ year: 2026, month: 12 });
    expect(getMonthDiff({ year: 2025, month: 1 }, { year: 2026, month: 1 })).toBe(12);
  });

  it('rejects invalid or unbounded inputs to prevent DoS', () => {
    expect(() => validateSimulationInput(null)).toThrow();
    expect(() => validateSimulationInput({ allocations: [] })).toThrow('No allocations provided');
    expect(() =>
      validateSimulationInput({
        allocations: [{ allocation: 100, cagr: 0.08, volatility: 0.15 }],
        cycles: MAX_CYCLES + 1,
      })
    ).toThrow();
    expect(() =>
      validateSimulationInput({
        allocations: [{ allocation: 100, cagr: 0.08, volatility: 0.15 }],
        years: MAX_YEARS + 1,
      })
    ).toThrow();
  });

  it('applies growth accurately with zero volatility and proper deposit timing', () => {
    // 12% continuously compounded annual return, 0 volatility, $1000 at month 0, 1 year
    const result = runMonteCarloSimulation({
      allocations: [{ allocation: 100, cagr: 0.12, volatility: 0 }],
      oneTimeDeposits: [{ date: '2026-01-01', amount: 1000 }],
      monthlyChanges: [],
      years: 1,
      cycles: 10,
    });

    expect(result.simulationStartDate).toBe('2026-01-01');
    expect(result.months.length).toBe(13);
    // Month 0: $1000 with no growth yet
    expect(result.median[0]).toBe(1000);
    expect(result.invested[0]).toBe(1000);
    // Month 12: 1000 * exp(0.12) ~= 1127.5 -> 1127 or 1128
    expect(result.median[12]).toBe(Math.round(1000 * Math.exp(0.12)));
  });

  it('produces identical results when splitting an asset 50/50 across two identical allocations', () => {
    // Deterministic constant RNG
    const constRng = () => 0.5;
    const single = runMonteCarloSimulation(
      {
        allocations: [{ allocation: 100, cagr: 0.1, volatility: 0.2 }],
        oneTimeDeposits: [{ date: '2026-01-01', amount: 10000 }],
        monthlyChanges: [{ date: '2026-02-01', endDate: '2026-06-01', amount: 500 }],
        years: 2,
        cycles: 50,
      },
      constRng
    );

    const split = runMonteCarloSimulation(
      {
        allocations: [
          { allocation: 50, cagr: 0.1, volatility: 0.2 },
          { allocation: 50, cagr: 0.1, volatility: 0.2 },
        ],
        oneTimeDeposits: [{ date: '2026-01-01', amount: 10000 }],
        monthlyChanges: [{ date: '2026-02-01', endDate: '2026-06-01', amount: 500 }],
        years: 2,
        cycles: 50,
      },
      constRng
    );

    expect(split.median).toEqual(single.median);
    expect(split.invested[24]).toBe(10000 + 5 * 500);
  });

  it('orders percentiles monotonically (p10 <= p30 <= median <= p70 <= p90)', () => {
    const result = runMonteCarloSimulation({
      allocations: [{ allocation: 100, cagr: 0.08, volatility: 0.18 }],
      oneTimeDeposits: [{ date: '2026-01-01', amount: 5000 }],
      monthlyChanges: [{ date: '2026-01-01', amount: 200 }],
      years: 5,
      cycles: 500,
    });

    const last = result.months.length - 1;
    expect(result.percentile10[last]).toBeLessThanOrEqual(result.percentile30[last]);
    expect(result.percentile30[last]).toBeLessThanOrEqual(result.median[last]);
    expect(result.median[last]).toBeLessThanOrEqual(result.percentile70[last]);
    expect(result.percentile70[last]).toBeLessThanOrEqual(result.percentile90[last]);
  });
});
