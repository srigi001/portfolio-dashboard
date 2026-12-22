import React, { useState, useEffect, useRef } from 'react';
import { Card } from './ui/Card';
import { Button } from './ui/Button';
import Tooltip from './ui/Tooltip';

export default function AllocationsSection({
  allocations,
  setAllocations,
  fetchAssetData,
}) {
  const [symbolInput, setSymbolInput] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState('');
  const [localAllocations, setLocalAllocations] = useState(allocations);

  const pendingTimerRef = useRef(null);
  const latestLocalRef = useRef(localAllocations);
  const latestPropRef = useRef(allocations);
  const setAllocationsRef = useRef(setAllocations);

  useEffect(() => {
    latestLocalRef.current = localAllocations;
  }, [localAllocations]);

  useEffect(() => {
    latestPropRef.current = allocations;
    setLocalAllocations(allocations);
  }, [allocations]);

  useEffect(() => {
    setAllocationsRef.current = setAllocations;
  }, [setAllocations]);

  // Debounced sync to parent with flush on unmount so quick edits aren't lost
  useEffect(() => {
    if (JSON.stringify(localAllocations) === JSON.stringify(latestPropRef.current)) {
      return;
    }

    pendingTimerRef.current = setTimeout(() => {
      pendingTimerRef.current = null;
      if (JSON.stringify(latestLocalRef.current) !== JSON.stringify(latestPropRef.current)) {
        setAllocationsRef.current(latestLocalRef.current);
      }
    }, 400);

    return () => {
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };
  }, [localAllocations]);

  // Flush any pending unsaved edit on unmount
  useEffect(() => {
    return () => {
      if (JSON.stringify(latestLocalRef.current) !== JSON.stringify(latestPropRef.current)) {
        setAllocationsRef.current(latestLocalRef.current);
      }
    };
  }, []);

  const handleAddAsset = async () => {
    const trimmed = symbolInput.trim();
    if (!trimmed || isAdding) return;

    setIsAdding(true);
    setError('');
    try {
      const data = await fetchAssetData(trimmed);
      const newAsset = {
        id: Date.now().toString(),
        symbol: trimmed.toUpperCase(),
        description: data.description,
        cagr1Y: data.cagr1Y,
        cagr5Y: data.cagr5Y,
        cagr10Y: data.cagr10Y,
        cagrBlended: data.cagrBlended,
        volatility1Y: data.volatility1Y,
        volatility5Y: data.volatility5Y,
        volatility10Y: data.volatility10Y,
        volatilityBlended: data.volatilityBlended,
        cagrType: '5Y',
        allocation: 0,
      };
      setLocalAllocations((prev) => [...prev, newAsset]);
      setSymbolInput('');
    } catch {
      setError(`Failed to fetch data for ${trimmed}`);
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemoveAsset = (id) => {
    setLocalAllocations((prev) => prev.filter((a) => a.id !== id));
  };

  const handleAllocationChange = (id, value) => {
    const numValue = parseFloat(value);
    if (Number.isNaN(numValue)) return;

    setLocalAllocations((prev) =>
      prev.map((a) =>
        a.id === id ? { ...a, allocation: numValue >= 0 ? numValue : 0 } : a
      )
    );
  };

  // Rebalance everything to sum to exactly 100.00%
  const handleRebalance = () => {
    const total = localAllocations.reduce((sum, a) => sum + a.allocation, 0);
    if (total === 0) return;

    const raw = localAllocations.map((a) => ({
      ...a,
      allocation: parseFloat(((a.allocation / total) * 100).toFixed(2)),
    }));

    // Adjust rounding drift on the largest allocation so total is exactly 100.00
    const roundedSum = raw.reduce((sum, a) => sum + a.allocation, 0);
    const diff = parseFloat((100 - roundedSum).toFixed(2));
    if (diff !== 0 && raw.length > 0) {
      let maxIdx = 0;
      for (let i = 1; i < raw.length; i++) {
        if (raw[i].allocation > raw[maxIdx].allocation) maxIdx = i;
      }
      raw[maxIdx].allocation = parseFloat((raw[maxIdx].allocation + diff).toFixed(2));
    }

    setLocalAllocations(raw);
  };

  const getDisplayCagr = (a) => {
    switch (a.cagrType) {
      case '10Y':
        return a.cagr10Y;
      case 'Blended':
        return a.cagrBlended;
      case '5Y':
      default:
        return a.cagr5Y;
    }
  };
  const getDisplayVol = (a) => {
    switch (a.cagrType) {
      case '10Y':
        return a.volatility10Y;
      case 'Blended':
        return a.volatilityBlended;
      case '5Y':
      default:
        return a.volatility5Y;
    }
  };

  const handleTypeChange = (id, type) => {
    setLocalAllocations((prev) =>
      prev.map((a) => (a.id === id ? { ...a, cagrType: type } : a))
    );
  };

  return (
    <Card className="mb-4">
      <h2 className="text-lg font-semibold mb-2">Allocations</h2>

      <div className="flex mb-4 gap-2">
        <input
          type="text"
          placeholder="Enter Symbol (e.g., AAPL)"
          value={symbolInput}
          onChange={(e) => setSymbolInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleAddAsset()}
          className="border border-gray-300 rounded p-2 flex-grow focus:outline-none focus:ring focus:border-blue-400 bg-white text-gray-900"
        />
        <Button onClick={handleAddAsset} disabled={isAdding || !symbolInput.trim()}>
          {isAdding ? 'Adding...' : 'Add'}
        </Button>
      </div>

      {error && <div className="text-red-500 mb-4">{error}</div>}

      <table className="w-full text-sm text-gray-700 border rounded overflow-hidden">
        <thead className="bg-gray-100">
          <tr>
            <th className="p-2 text-left">Symbol</th>
            <th className="p-2 text-left">Description</th>
            <th className="p-2 text-right">
              CAGR % <Tooltip content="Select 5Y, 10Y, or Blended">ℹ️</Tooltip>
            </th>
            <th className="p-2 text-center">Type</th>
            <th className="p-2 text-right">
              Vol % <Tooltip content="Annualized vol over selected window">ℹ️</Tooltip>
            </th>
            <th className="p-2 text-right">Allocation %</th>
            <th className="p-2"></th>
          </tr>
        </thead>
        <tbody>
          {localAllocations.map((a, i) => (
            <tr key={a.id} className={i % 2 ? 'bg-white' : 'bg-gray-50'}>
              <td className="p-2 font-bold">{a.symbol}</td>
              <td className="p-2">{a.description || '-'}</td>
              <td className="p-2 text-right">
                {((getDisplayCagr(a) ?? 0) * 100).toFixed(2)}
              </td>
              <td className="p-2 text-center">
                <select
                  value={a.cagrType}
                  onChange={(e) => handleTypeChange(a.id, e.target.value)}
                  className="border rounded p-1"
                >
                  <option value="5Y">5Y</option>
                  <option value="10Y">10Y</option>
                  <option value="Blended">Blended</option>
                </select>
              </td>
              <td className="p-2 text-right">
                {((getDisplayVol(a) ?? 0) * 100).toFixed(2)}
              </td>
              <td className="p-2 text-right">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className="border border-gray-300 rounded p-1 w-20 text-right focus:outline-none focus:ring focus:border-blue-400 bg-white text-gray-900"
                  value={a.allocation}
                  onChange={(e) => handleAllocationChange(a.id, e.target.value)}
                />
              </td>
              <td className="p-2">
                <Button
                  onClick={() => handleRemoveAsset(a.id)}
                  variant="danger"
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {localAllocations.length > 0 && (
        <Button onClick={handleRebalance} variant="green" className="mt-4">
          Rebalance to 100%
        </Button>
      )}
    </Card>
  );
}