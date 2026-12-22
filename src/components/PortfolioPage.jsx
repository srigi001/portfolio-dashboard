import React, { useState, useRef, useEffect } from 'react';
import AllocationsSection from './AllocationsSection';
import OneTimeDepositsSection from './OneTimeDepositsSection';
import MonthlyDepositsSection from './MonthlyDepositsSection';
import SimulationSection from './SimulationSection';
import { fetchAssetData } from '../utils/calcMetrics';
import { BACKEND_API_BASE } from '../utils/config';

export default function PortfolioPage({ portfolio, updatePortfolio }) {
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationError, setSimulationError] = useState('');

  // Keep a ref to the latest portfolio so async simulation completion never overwrites concurrent edits
  const latestPortfolioRef = useRef(portfolio);
  useEffect(() => {
    latestPortfolioRef.current = portfolio;
  }, [portfolio]);

  // Reset transient error/loading when switching portfolios
  useEffect(() => {
    setSimulationError('');
    setIsSimulating(false);
  }, [portfolio.id]);

  const update = (patch) => updatePortfolio({ ...latestPortfolioRef.current, ...patch });

  const handleAllocationsUpdate = (allocations) => {
    update({ allocations, simulationResult: null });
  };
  const handleOneTimeDepositsUpdate = (oneTimeDeposits) => {
    update({ oneTimeDeposits, simulationResult: null });
  };
  const handleMonthlyChangesUpdate = (monthlyChanges) => {
    update({ monthlyChanges, simulationResult: null });
  };
  const handlePensionToggle = () => {
    update({ isPension: !latestPortfolioRef.current.isPension });
  };

  const runSimulation = async () => {
    const current = latestPortfolioRef.current;
    if (!current.allocations || current.allocations.length === 0) {
      setSimulationError('Please add at least one asset allocation before running a simulation.');
      return;
    }

    const requestPortfolioId = current.id;
    setIsSimulating(true);
    setSimulationError('');

    try {
      const payload = {
        allocations: current.allocations.map((a) => ({
          allocation: a.allocation,
          cagr:
            a.cagrType === '10Y'
              ? a.cagr10Y
              : a.cagrType === 'Blended'
              ? a.cagrBlended
              : a.cagr5Y,
          volatility:
            a.cagrType === '10Y'
              ? a.volatility10Y
              : a.cagrType === 'Blended'
              ? a.volatilityBlended
              : a.volatility5Y,
        })),
        oneTimeDeposits: current.oneTimeDeposits || [],
        monthlyChanges: current.monthlyChanges || [],
      };

      const res = await fetch(`${BACKEND_API_BASE}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        let message = `Simulation failed (HTTP ${res.status})`;
        try {
          const err = await res.json();
          if (err?.error) message = err.error;
        } catch {
          // Ignore non-JSON error body
        }
        throw new Error(message);
      }

      const result = await res.json();

      // Only apply result if user is still viewing the same portfolio
      if (latestPortfolioRef.current.id === requestPortfolioId) {
        update({ simulationResult: result });
      }
    } catch (e) {
      console.error('Simulation error:', e);
      setSimulationError(e instanceof Error ? e.message : 'Simulation failed. Please try again.');
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div>
      {/* Header with title and pension toggle */}
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-bold">{portfolio.name}</h1>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!!portfolio.isPension}
            onChange={handlePensionToggle}
            className="h-5 w-5 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
          />
          <span className="text-sm font-medium text-gray-700">Is Pension</span>
        </label>
      </div>

      <AllocationsSection
        allocations={portfolio.allocations}
        setAllocations={handleAllocationsUpdate}
        fetchAssetData={fetchAssetData}
      />

      <OneTimeDepositsSection
        deposits={portfolio.oneTimeDeposits}
        setDeposits={handleOneTimeDepositsUpdate}
      />

      <MonthlyDepositsSection
        changes={portfolio.monthlyChanges}
        setChanges={handleMonthlyChangesUpdate}
      />

      <SimulationSection
        existingResult={portfolio.simulationResult}
        isPension={portfolio.isPension}
        loading={isSimulating}
        error={simulationError}
        onRun={runSimulation}
      />
    </div>
  );
}
