import React, { useState, useEffect } from 'react';

import ReactECharts from 'echarts-for-react';
import dayjs from 'dayjs';
import { fetchPortfolioData } from '../utils/googleSheets';
import { fetchAssetData, fetch10YPriceHistoryWithDates } from '../utils/calcMetrics';
import { supabase } from '../utils/supabaseClient';
// Local simulation utility removed in favor of backend API

// Helper function to get current date normalized to first of month (YYYY-MM-01)
const getCurrentMonthStart = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
};

// Tax category constants and helper
const TAX_RULES = {
  PENSION: 'pension',
  HISHTALMUT: 'hishtalmut',
  INVESTMENT: 'investment' // Joint + RSU
};

const getTaxCategory = (portfolioName) => {
  const name = (portfolioName || '').toLowerCase();
  if (name.includes('pension') || name.includes('gemel')) return TAX_RULES.PENSION;
  if (name.includes('hishtalmut')) return TAX_RULES.HISHTALMUT;
  return TAX_RULES.INVESTMENT;
};

// Inline component for one-time deposit input per asset
function OneTimeDepositInput({ asset, oneTimeDeposit, onSet, onRemove, formatCurrency }) {
  // Initialize state from prop, converting number to string for input field
  const [amount, setAmount] = useState(() => {
    if (oneTimeDeposit?.amount) {
      return typeof oneTimeDeposit.amount === 'number' ? oneTimeDeposit.amount.toString() : oneTimeDeposit.amount;
    }
    return '';
  });
  const [date, setDate] = useState(oneTimeDeposit?.date || '');

  // Update local state when prop changes (e.g., when deposit is cleared or updated)
  useEffect(() => {
    if (!oneTimeDeposit) {
      setAmount('');
      setDate('');
    } else {
      // Convert number to string for input field
      const amountStr = typeof oneTimeDeposit.amount === 'number' 
        ? oneTimeDeposit.amount.toString() 
        : (oneTimeDeposit.amount || '');
      setAmount(amountStr);
      setDate(oneTimeDeposit.date || '');
    }
  }, [oneTimeDeposit]);

  const handleSet = () => {
    if (!amount || !date || parseFloat(amount) <= 0) {
      console.warn('One-time deposit validation failed:', { amount, date });
      return;
    }
    onSet({
      date: date,
      amount: parseFloat(amount)
    });
  };

  const handleRemove = () => {
    onRemove();
    setAmount('');
    setDate('');
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Enter') {
      handleSet();
    }
  };

  return (
    <div className="p-4 border-b border-gray-200">
      <h4 className="text-sm font-medium text-gray-700 mb-3">One-Time Deposit (Optional)</h4>
      
      {/* Add/Edit One-Time Deposit Form */}
      <div className="mb-4 flex items-end gap-3">
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Amount ($)</label>
          <input
            type="number"
            step="0.01"
            min="0"
            placeholder="Enter deposit amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onKeyPress={handleKeyPress}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Deposit Date</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            onKeyPress={handleKeyPress}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        {oneTimeDeposit ? (
          <>
            <button
              onClick={handleSet}
              className="px-4 py-2 bg-green-600 text-white text-sm rounded hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={!amount || !date || parseFloat(amount) <= 0}
              title={!amount || !date || parseFloat(amount) <= 0 ? `Cannot update: amount=${amount}, date=${date}` : 'Update deposit'}
            >
              Update
            </button>
            <button
              onClick={handleRemove}
              className="px-4 py-2 bg-red-600 text-white text-sm rounded hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500"
              title="Remove this deposit"
            >
              Remove
            </button>
          </>
        ) : (
          <button
            onClick={handleSet}
            className="px-4 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={!amount || !date || parseFloat(amount) <= 0}
          >
            Add
          </button>
        )}
      </div>

      {/* Display existing one-time deposit */}
      {oneTimeDeposit && (
        <div className="mt-2 p-3 bg-green-50 border border-green-200 rounded">
          <div className="text-xs text-green-700">
            <div className="font-medium">Current One-Time Deposit:</div>
            <div className="mt-1">
              {formatCurrency ? formatCurrency(oneTimeDeposit.amount) : `$${oneTimeDeposit.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} on {oneTimeDeposit.date}
            </div>
            <div className="mt-1 text-gray-600 italic">
              (Will be applied on the 1st of the deposit month)
            </div>
          </div>
        </div>
      )}
      
      {!oneTimeDeposit && (
        <p className="text-xs text-gray-500 italic">No one-time deposit configured. Add one above to include an additional lump sum deposit in the simulation. Note: Deposit dates are normalized to the 1st of the selected month.</p>
      )}
    </div>
  );
}

// Inline component for monthly deposit input per asset
function MonthlyDepositInput({ asset, monthlyDeposits, onAdd, onRemove, formatCurrency }) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const handleAdd = () => {
    if (!amount || !date || parseFloat(amount) <= 0) return;
    onAdd({
      id: Date.now().toString(),
      date: date,
      endDate: endDate || null,
      amount: parseFloat(amount)
    });
    setAmount('');
    setDate('');
    setEndDate('');
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Enter') {
      handleAdd();
    }
  };

  return (
    <div className="p-4 border-b border-gray-200">
      <h4 className="text-sm font-medium text-gray-700 mb-3">Monthly Deposits (Optional)</h4>
      
      {/* Add Monthly Deposit Form */}
      <div className="mb-4 flex items-end gap-3">
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Amount ($)</label>
          <input
            type="number"
            step="0.01"
            min="0"
            placeholder="Enter monthly amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onKeyPress={handleKeyPress}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Start Date</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            onKeyPress={handleKeyPress}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Stop Date (Opt)</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            onKeyPress={handleKeyPress}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <button
          onClick={handleAdd}
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
          disabled={!amount || !date || parseFloat(amount) <= 0}
        >
          Add
        </button>
      </div>

      {/* Existing Monthly Deposits List */}
      {monthlyDeposits && monthlyDeposits.length > 0 && (
        <div className="mt-4">
          <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Start Date</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Stop Date</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Monthly Amount ($)</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Action</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {monthlyDeposits.map((deposit) => (
                <tr key={deposit.id}>
                  <td className="px-3 py-2 text-sm text-gray-900">{deposit.date}</td>
                  <td className="px-3 py-2 text-sm text-gray-900">{deposit.endDate || 'Ongoing'}</td>
                  <td className="px-3 py-2 text-sm text-gray-900">
                    {formatCurrency(deposit.amount)}
                  </td>
                  <td className="px-3 py-2 text-sm">
                    <button
                      onClick={() => onRemove(deposit.id)}
                      className="text-red-600 hover:text-red-800 text-xs font-medium"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}
      
      {(!monthlyDeposits || monthlyDeposits.length === 0) && (
        <p className="text-xs text-gray-500 italic">No monthly deposits configured. Add one above to include recurring deposits in the simulation.</p>
      )}
    </div>
  );
}

export default function RealPortfolioPage({ portfolio, updatePortfolio, user }) {
  // Helper function to generate user-specific localStorage keys
  const getUserKey = (key) => {
    const userId = user?.id || 'anonymous';
    return `realPortfolio_${userId}_${key}`;
  };

  const [isSyncing, setIsSyncing] = useState(false);
  const [isFetchingRates, setIsFetchingRates] = useState(false);
  const [syncStatus, setSyncStatus] = useState('');
  const [realPortfolioData, setRealPortfolioData] = useState(() => {
    // Load cached data from user-specific localStorage
    const cached = localStorage.getItem(getUserKey('realPortfolioData'));
    return cached ? JSON.parse(cached) : null;
  });
  const [assetSimulations, setAssetSimulations] = useState(() => {
    // Load cached simulations from user-specific localStorage
    const cached = localStorage.getItem(getUserKey('assetSimulations'));
    return cached ? JSON.parse(cached) : {};
  });
  const [simulatingAssets, setSimulatingAssets] = useState(new Set());
  const [reSimulatingAssets, setReSimulatingAssets] = useState(new Set()); // Track assets being re-simulated after CAGR type change
  const [cagrTypes, setCagrTypes] = useState(() => {
    // Load cached CAGR types from user-specific localStorage
    const cached = localStorage.getItem(getUserKey('cagrTypes'));
    return cached ? JSON.parse(cached) : {};
  });
  const [monthlyDeposits, setMonthlyDeposits] = useState(() => {
    // Load cached monthly deposits from user-specific localStorage
    // Structure: { [symbol]: [{ id, date, amount }, ...] }
    const cached = localStorage.getItem(getUserKey('monthlyDeposits'));
    const parsed = cached ? JSON.parse(cached) : {};
    console.log('📥 Loading monthly deposits from localStorage:', parsed);
    // Filter out undefined/null values and ensure array format
    const cleaned = {};
    Object.keys(parsed).forEach(symbol => {
      if (parsed[symbol] && Array.isArray(parsed[symbol]) && parsed[symbol].length > 0) {
        cleaned[symbol] = parsed[symbol];
      }
    });
    console.log('📥 Cleaned monthly deposits:', cleaned);
    return cleaned;
  });
  const [oneTimeDeposits, setOneTimeDeposits] = useState(() => {
    // Load cached one-time deposits from user-specific localStorage
    // Structure: { [symbol]: { date, amount } } - single deposit per asset
    const cached = localStorage.getItem(getUserKey('oneTimeDeposits'));
    const parsed = cached ? JSON.parse(cached) : {};
    console.log('📥 Loading one-time deposits from localStorage:', parsed);
    // Filter out undefined/null values
    const cleaned = {};
    Object.keys(parsed).forEach(symbol => {
      if (parsed[symbol] && parsed[symbol].date && parsed[symbol].amount) {
        cleaned[symbol] = parsed[symbol];
      }
    });
    console.log('📥 Cleaned one-time deposits:', cleaned);
    return cleaned;
  });
  const [selectedAssets, setSelectedAssets] = useState(() => {
    // Load cached selected assets from user-specific localStorage
    const cached = localStorage.getItem(getUserKey('selectedAssets'));
    return cached ? JSON.parse(cached) : {};
  });
  const [combinedSimulation, setCombinedSimulation] = useState(null);
  const [isRunningCombinedSimulation, setIsRunningCombinedSimulation] = useState(false);
  const [allAssetSimulations, setAllAssetSimulations] = useState(() => {
    // Load cached all asset simulations from user-specific localStorage
    const cached = localStorage.getItem(getUserKey('allAssetSimulations'));
    return cached ? JSON.parse(cached) : {};
  });
  const [isSimulatingAll, setIsSimulatingAll] = useState(false);
  const [priceHistory, setPriceHistory] = useState(() => {
    // Load cached price history from user-specific localStorage
    const cached = localStorage.getItem(getUserKey('priceHistory'));
    return cached ? JSON.parse(cached) : {};
  });
  const [ilsExchangeRate, setIlsExchangeRate] = useState(() => {
    const cached = localStorage.getItem(getUserKey('ilsExchangeRate'));
    return cached ? parseFloat(cached) : 0;
  });
  const [gbpExchangeRate, setGbpExchangeRate] = useState(() => {
    const cached = localStorage.getItem(getUserKey('gbpExchangeRate'));
    return cached ? parseFloat(cached) : 0;
  });

  const [viewMode, setViewMode] = useState(() => {
    return localStorage.getItem(getUserKey('viewMode')) || 'asset';
  });

  const [portfolioViewMode, setPortfolioViewMode] = useState(() => {
    return localStorage.getItem(getUserKey('portfolioViewMode')) || 'flat';
  });

  const updateViewMode = (mode) => {
    setViewMode(mode);
    saveToLocalStorage('viewMode', mode);
  };

  const updatePortfolioViewMode = (mode) => {
    setPortfolioViewMode(mode);
    saveToLocalStorage('portfolioViewMode', mode);
  };

  // Google Sheets configuration - User-specific persistence
  const [googleSheetsId, setGoogleSheetsId] = useState(() => {
    // Load from user-specific localStorage (persists across sessions)
    return localStorage.getItem(getUserKey('googleSheetsId')) || '';
  });
  const GOOGLE_SHEETS_RANGE = 'Universal!G:N';

  // Load deposits from Supabase (defined early for use in useEffect)
  const loadDepositsFromSupabase = async () => {
    if (!user || !user.id || user.id === 'mock-user' || user.id === 'anonymous') {
      return { monthlyDeposits: {}, oneTimeDeposits: {} };
    }

    try {
      const { data: { user: currentUser } } = await supabase.auth.getUser();
      if (currentUser?.user_metadata) {
        const monthlyDeposits = currentUser.user_metadata.monthlyDeposits || {};
        const oneTimeDeposits = currentUser.user_metadata.oneTimeDeposits || {};
        console.log('📥 Loaded deposits from Supabase:', { monthlyDeposits, oneTimeDeposits });
        return { monthlyDeposits, oneTimeDeposits };
      }
    } catch (err) {
      console.error('❌ Exception loading deposits from Supabase:', err);
    }

    return { monthlyDeposits: {}, oneTimeDeposits: {} };
  };

  // Reload all user-specific data when user changes
  useEffect(() => {
    if (!user) return;

    const loadUserData = async () => {
      // Try to load deposits from Supabase first (for cross-domain sync), then fall back to localStorage
      const supabaseDeposits = await loadDepositsFromSupabase();
      
      // Reload all cached data for the current user
      const cachedData = localStorage.getItem(getUserKey('realPortfolioData'));
      const cachedSimulations = localStorage.getItem(getUserKey('assetSimulations'));
      const cachedCagrTypes = localStorage.getItem(getUserKey('cagrTypes'));
      const cachedSelectedAssets = localStorage.getItem(getUserKey('selectedAssets'));
      const cachedAllSimulations = localStorage.getItem(getUserKey('allAssetSimulations'));
      const cachedMonthlyDeposits = localStorage.getItem(getUserKey('monthlyDeposits'));
      const cachedOneTimeDeposits = localStorage.getItem(getUserKey('oneTimeDeposits'));
      const cachedSheetsId = localStorage.getItem(getUserKey('googleSheetsId'));

      if (cachedData) setRealPortfolioData(JSON.parse(cachedData));
      if (cachedSimulations) setAssetSimulations(JSON.parse(cachedSimulations));
      if (cachedCagrTypes) setCagrTypes(JSON.parse(cachedCagrTypes));
      if (cachedAllSimulations) setAllAssetSimulations(JSON.parse(cachedAllSimulations));
      
      // Load deposits: prefer Supabase, then localStorage, then merge
      let finalMonthlyDeposits = {};
      let finalOneTimeDeposits = {};
      
      // Start with Supabase data if available
      if (Object.keys(supabaseDeposits.monthlyDeposits).length > 0) {
        finalMonthlyDeposits = supabaseDeposits.monthlyDeposits;
        console.log('✅ Using monthly deposits from Supabase:', finalMonthlyDeposits);
      } else if (cachedMonthlyDeposits) {
        const parsed = JSON.parse(cachedMonthlyDeposits);
        Object.keys(parsed).forEach(symbol => {
          if (parsed[symbol] && Array.isArray(parsed[symbol]) && parsed[symbol].length > 0) {
            finalMonthlyDeposits[symbol] = parsed[symbol];
          }
        });
        console.log('✅ Using monthly deposits from localStorage:', finalMonthlyDeposits);
      }
      
      if (Object.keys(supabaseDeposits.oneTimeDeposits).length > 0) {
        finalOneTimeDeposits = supabaseDeposits.oneTimeDeposits;
        console.log('✅ Using one-time deposits from Supabase:', finalOneTimeDeposits);
      } else if (cachedOneTimeDeposits) {
        const parsed = JSON.parse(cachedOneTimeDeposits);
        Object.keys(parsed).forEach(symbol => {
          if (parsed[symbol] && parsed[symbol].date && parsed[symbol].amount) {
            finalOneTimeDeposits[symbol] = parsed[symbol];
          }
        });
        console.log('✅ Using one-time deposits from localStorage:', finalOneTimeDeposits);
      }
      
      // Update state and localStorage with loaded deposits
      if (Object.keys(finalMonthlyDeposits).length > 0 || Object.keys(supabaseDeposits.monthlyDeposits).length === 0) {
        setMonthlyDeposits(finalMonthlyDeposits);
        saveToLocalStorage('monthlyDeposits', finalMonthlyDeposits);
      }
      
      if (Object.keys(finalOneTimeDeposits).length > 0 || Object.keys(supabaseDeposits.oneTimeDeposits).length === 0) {
        setOneTimeDeposits(finalOneTimeDeposits);
        saveToLocalStorage('oneTimeDeposits', finalOneTimeDeposits);
      }
      
      if (cachedSelectedAssets) {
        const selected = JSON.parse(cachedSelectedAssets);
        setSelectedAssets(selected);
      }
      if (cachedAllSimulations) setAllAssetSimulations(JSON.parse(cachedAllSimulations));
      if (cachedSheetsId) setGoogleSheetsId(cachedSheetsId);

      console.log('✅ Loaded user-specific cache for:', user.email || user.id);
      // useEffect watching selectedAssets and allAssetSimulations will automatically rebuild combined simulation
    };

    loadUserData();
  }, [user?.id]);

  // Persistence functions - now user-specific
  const saveToLocalStorage = (key, data) => {
    try {
      localStorage.setItem(getUserKey(key), JSON.stringify(data));
    } catch (error) {
      console.warn('Failed to save to localStorage:', error);
    }
  };

  const updateRealPortfolioData = (data) => {
    setRealPortfolioData(data);
    saveToLocalStorage('realPortfolioData', data);
  };

  const updateAssetSimulations = (simulations) => {
    setAssetSimulations(simulations);
    saveToLocalStorage('assetSimulations', simulations);
  };

  const updateCagrTypes = (types) => {
    setCagrTypes(types);
    saveToLocalStorage('cagrTypes', types);
  };

  const updateSelectedAssets = (assets) => {
    setSelectedAssets(assets);
    saveToLocalStorage('selectedAssets', assets);
  };

  const updateAllAssetSimulations = (simulations) => {
    setAllAssetSimulations(simulations);
    saveToLocalStorage('allAssetSimulations', simulations);
  };

  // Save deposits to Supabase for cross-domain sync
  const saveDepositsToSupabase = async (monthlyDeposits, oneTimeDeposits) => {
    if (!user || !user.id || user.id === 'mock-user' || user.id === 'anonymous') {
      console.log('⚠️ Cannot save to Supabase: no valid user');
      return;
    }

    try {
      // Update user metadata with deposits
      const { error } = await supabase.auth.updateUser({
        data: {
          monthlyDeposits: monthlyDeposits,
          oneTimeDeposits: oneTimeDeposits
        }
      });

      if (error) {
        console.error('❌ Failed to save deposits to Supabase:', error);
      } else {
        console.log('✅ Saved deposits to Supabase');
      }
    } catch (err) {
      console.error('❌ Exception saving deposits to Supabase:', err);
    }
  };

  const updateMonthlyDeposits = async (deposits) => {
    // Clean the deposits object before saving (remove undefined/null entries)
    const cleaned = {};
    Object.keys(deposits).forEach(symbol => {
      if (deposits[symbol] && Array.isArray(deposits[symbol]) && deposits[symbol].length > 0) {
        cleaned[symbol] = deposits[symbol];
      }
    });
    console.log('💾 Saving monthly deposits:', cleaned);
    setMonthlyDeposits(cleaned);
    saveToLocalStorage('monthlyDeposits', cleaned);
    // Also save to Supabase for cross-domain sync
    await saveDepositsToSupabase(cleaned, oneTimeDeposits);
  };

  const updateOneTimeDeposits = async (deposits) => {
    // Clean the deposits object before saving (remove undefined/null entries)
    const cleaned = {};
    Object.keys(deposits).forEach(symbol => {
      if (deposits[symbol] && deposits[symbol].date && deposits[symbol].amount) {
        cleaned[symbol] = deposits[symbol];
      }
    });
    console.log('💾 Saving one-time deposits:', cleaned);
    setOneTimeDeposits(cleaned);
    saveToLocalStorage('oneTimeDeposits', cleaned);
    // Also save to Supabase for cross-domain sync
    await saveDepositsToSupabase(monthlyDeposits, cleaned);
  };

  const saveGoogleSheetsId = (id) => {
    setGoogleSheetsId(id);
    localStorage.setItem(getUserKey('googleSheetsId'), id);
  };

  const syncGoogleSheets = async () => {
    if (!googleSheetsId) {
      setSyncStatus('❌ Please enter your Google Sheets ID first');
      return;
    }

    setIsSyncing(true);
    setSyncStatus('🔄 Fetching live exchange rates...');
    await handleFetchRates(); // Force update rates dynamically before using them

    setSyncStatus('🔄 Syncing with Google Sheets...');
    
    try {
      console.log('🔍 Starting Google Sheets sync...');
      
      // Fetch portfolio data from Google Sheets
      const customRates = {
        ilsRate: ilsExchangeRate > 0 ? ilsExchangeRate : undefined,
        gbpRate: gbpExchangeRate > 0 ? gbpExchangeRate : undefined
      };
      const assets = await fetchPortfolioData(googleSheetsId, GOOGLE_SHEETS_RANGE, customRates);
      console.log('📊 Fetched assets with currency conversion:', assets.map(a => ({
        symbol: a.symbol,
        currency: a.currency,
        shares: a.currentShares,
        avgPriceUSD: a.averageCostBasis,
        totalUSD: a.totalInvested
      })));

      // Fetch current market data and price history for each asset
      const assetsWithData = [];
      const newPriceHistory = {};
      for (const asset of assets) {
        let assetData = null;
        let lastError = null;

        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            console.log(`🔍 Fetching data for ${asset.symbol} (Attempt ${attempt}/3)...`);
            assetData = await fetchAssetData(asset.symbol);
            
            // Fetch price history with dates for historical chart
            const priceHistoryData = await fetch10YPriceHistoryWithDates(asset.symbol);
            newPriceHistory[asset.symbol] = priceHistoryData;
            console.log(`📈 Fetched ${priceHistoryData.length} price points with dates for ${asset.symbol}`);
            
            // Asset data and history stored successfully, break retry loop!
            break;
          } catch (e) {
            console.warn(`⚠️ Attempt ${attempt} failed for ${asset.symbol}:`, e);
            lastError = e;
            assetData = null; // Ensure null if history fetch threw
            if (attempt < 3) {
              await new Promise(r => setTimeout(r, 1000)); // Wait 1 second before retrying
            }
          }
        }
        
        if (assetData) {
          const assetWithData = {
            ...asset,
            cagr5Y: assetData.cagr5Y,
            cagr10Y: assetData.cagr10Y,
            cagrBlended: assetData.cagrBlended,
            volatility5Y: assetData.volatility5Y,
            volatility10Y: assetData.volatility10Y,
            volatilityBlended: assetData.volatilityBlended,
            currentPrice: assetData.currentPrice, // Last price from 10Y data
          };
          assetsWithData.push(assetWithData);
        } else {
          console.error(`❌ Completely failed to fetch data for ${asset.symbol} after 3 attempts:`, lastError);
          assetsWithData.push({
            ...asset,
            priceError: lastError?.message || 'API Timeout or Invalid Ticker'
          });
        }
      }
      
      // Store price history
      setPriceHistory(newPriceHistory);
      localStorage.setItem(getUserKey('priceHistory'), JSON.stringify(newPriceHistory));

      // Portfolio value will be calculated after normalization

      const getUsdRateSync = (currency) => {
        if (currency === 'ILS') return ilsExchangeRate > 0 ? 1 / ilsExchangeRate : 0.2933;
        if (currency === 'GBP') return gbpExchangeRate > 0 ? gbpExchangeRate : 1.27;
        return 1.0;
      };

      const assetsWithValues = assetsWithData.map(asset => {
        const totalInvested = Math.round((asset.purchases.reduce((sum, p) => sum + p.totalUSD, 0)) * 100) / 100;
        const rate = getUsdRateSync(asset.currency);
        
        let currentPriceUSD = 0;
        let isPriceMissing = false;
        
        if (!asset.currentPrice || asset.currentPrice <= 0) {
          isPriceMissing = true;
          currentPriceUSD = asset.averageCostBasis || 0; // Use historical average cost basis natively in USD
        } else {
          currentPriceUSD = asset.currentPrice * rate;
        }
        
        const currentValue = Math.round((currentPriceUSD * asset.totalShares) * 100) / 100;
        
        console.log(`💰 ${asset.symbol} calculations:`, {
          currentPrice: asset.currentPrice,
          totalShares: asset.totalShares,
          totalInvested: totalInvested,
          currentValue: currentValue
        });
        
        return {
          ...asset,
          totalInvested: totalInvested,
          currentValue: currentValue,
          currentPriceUSD: currentPriceUSD,
          isPriceMissing: isPriceMissing
        };
      });

      // Calculate current portfolio value using current market prices (normalized to USD)
      const totalPortfolioValue = Math.round((assetsWithValues.reduce((sum, asset) => sum + asset.currentValue, 0)) * 100) / 100;

      console.log('📊 Portfolio summary:', {
        totalValue: totalPortfolioValue,
        assetCount: assetsWithValues.length,
        assets: assetsWithValues.map(a => ({
          symbol: a.symbol,
          shares: a.totalShares,
          totalInvested: a.totalInvested,
          currentValue: a.currentValue
        }))
      });

      updateRealPortfolioData({
        assets: assetsWithValues,
        totalValue: totalPortfolioValue,
        lastSync: new Date().toISOString()
      });

      // Clear combined simulation before re-simulating (in case old simulations exist)
      setCombinedSimulation(null);

      // Auto-simulate all assets (will use current oneTimeDeposits and monthlyDeposits state)
      // Note: If deposits were cleared, state should be empty and simulations will not include them
      console.log('📊 About to simulate assets. Current deposits state:', {
        oneTimeDeposits: oneTimeDeposits,
        monthlyDeposits: monthlyDeposits,
        hasOneTimeDeposits: Object.keys(oneTimeDeposits).length > 0,
        hasMonthlyDeposits: Object.keys(monthlyDeposits).length > 0
      });
      await simulateAllAssets(assetsWithValues);

      setSyncStatus('✅ Sync completed successfully!');
    } catch (error) {
      console.error('❌ Sync failed:', error);
      setSyncStatus('❌ Sync failed: ' + error.message);
    } finally {
      setIsSyncing(false);
    }
  };

  const simulateAllAssets = async (assets) => {
    console.log('🚀 Auto-simulating all assets...');
    console.log('🔍 Current deposits state:', {
      oneTimeDeposits: Object.keys(oneTimeDeposits).length > 0 ? oneTimeDeposits : 'empty',
      monthlyDeposits: Object.keys(monthlyDeposits).length > 0 ? monthlyDeposits : 'empty'
    });
    setIsSimulatingAll(true);
    
    const allSimulations = {};
    
    for (const asset of assets) {
      try {
        const cagrType = cagrTypes[asset.symbol] || '5Y';
        let cagr, volatility;
        
        switch (cagrType) {
          case '10Y':
            cagr = asset.cagr10Y || 0.08;
            volatility = asset.volatility10Y || 0.15;
            break;
          case 'Blended':
            cagr = asset.cagrBlended || 0.08;
            volatility = asset.volatilityBlended || 0.15;
            break;
          default: // '5Y'
            cagr = asset.cagr5Y || 0.08;
            volatility = asset.volatility5Y || 0.15;
        }
        
        // Get monthly deposits for this asset (convert from {id, date, amount} to {date, amount} for backend)
        // Normalize dates to first of month (backend only checks dates on month boundaries)
        const currentMonthStart = getCurrentMonthStart();
        const assetMonthlyDeposits = (monthlyDeposits[asset.symbol] || [])
          .map(d => {
            const dateParts = d.date.split('-');
            const normalizedDate = dateParts.length === 3 ? `${dateParts[0]}-${dateParts[1]}-01` : d.date;
            
            let normalizedEndDate = null;
            if (d.endDate) {
              const endParts = d.endDate.split('-');
              normalizedEndDate = endParts.length === 3 ? `${endParts[0]}-${endParts[1]}-01` : d.endDate;
            }

            return {
              date: normalizedDate,
              endDate: normalizedEndDate,
              amount: d.amount
            };
          })
          .filter(d => !d.endDate || d.endDate >= currentMonthStart)
          .map(d => ({
            ...d,
            date: d.date < currentMonthStart ? currentMonthStart : d.date
          }));
        
        if (assetMonthlyDeposits.length > 0) {
          console.log(`💰 Monthly deposits for ${asset.symbol}:`, assetMonthlyDeposits);
        }

        // Build one-time deposits array: always include initial deposit, plus optional user deposit
        const oneTimeDepositsArray = [{
          date: currentMonthStart,
          amount: asset.currentValue
        }];
        
        // Add optional user-defined one-time deposit if it exists
        // IMPORTANT: Only use deposits if they exist in current state (not from old cached simulations)
        const userOneTimeDeposit = oneTimeDeposits[asset.symbol];
        if (userOneTimeDeposit && userOneTimeDeposit.date && userOneTimeDeposit.amount > 0) {
          // Normalize date to first of month (backend only checks dates on month boundaries)
          // Parse YYYY-MM-DD and convert to YYYY-MM-01
          const dateParts = userOneTimeDeposit.date.split('-');
          if (dateParts.length === 3) {
            const normalizedDate = `${dateParts[0]}-${dateParts[1]}-01`;
            
            oneTimeDepositsArray.push({
              date: normalizedDate,
              amount: userOneTimeDeposit.amount
            });
            console.log(`💰 Adding user one-time deposit for ${asset.symbol}:`, {
              originalDate: userOneTimeDeposit.date,
              normalizedDate: normalizedDate,
              amount: userOneTimeDeposit.amount
            });
          } else {
            console.warn(`⚠️ Invalid date format for one-time deposit: ${userOneTimeDeposit.date}`);
          }
        } else {
          // Log when no user deposit is found (for debugging)
          if (Object.keys(oneTimeDeposits).length > 0) {
            console.log(`ℹ️ No user one-time deposit for ${asset.symbol} (deposits exist for other assets: ${Object.keys(oneTimeDeposits).join(', ')})`);
          }
        }

        const payload = {
          allocations: [{
            allocation: 100,
            cagr: cagr,
            volatility: volatility,
          }],
          oneTimeDeposits: oneTimeDepositsArray,
          monthlyChanges: assetMonthlyDeposits,
          years: 15,
          cycles: 15000 // Match requested 15k iterations
        };
        
        console.log(`📡 Calling backend simulation API for ${asset.symbol}:`, payload);
        
        const response = await fetch('https://investment-dashboard-backend-gm79.onrender.com/api/simulate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (!response.ok) {
          throw new Error(`Backend simulation failed: ${response.status} ${response.statusText}`);
        }

        const result = await response.json();
        allSimulations[asset.symbol] = result;
        console.log(`✅ Backend simulation completed for ${asset.symbol}`);
      } catch (error) {
        console.warn(`⚠️ Simulation error for ${asset.symbol}:`, error);
      }
    }
    
    updateAllAssetSimulations(allSimulations);
    setIsSimulatingAll(false);
    console.log('✅ All assets auto-simulated:', Object.keys(allSimulations));
    
    // Auto-select all assets when simulations complete
    const autoSelectedAssets = {};
    assets.forEach(asset => {
      autoSelectedAssets[asset.symbol] = true;
    });
    updateSelectedAssets(autoSelectedAssets);
    console.log('✅ Auto-selected all assets:', Object.keys(autoSelectedAssets));
    // useEffect will automatically update combined simulation when selectedAssets changes
  };

  // Effect to update combined simulation whenever selectedAssets or allAssetSimulations change
  useEffect(() => {
    const selectedAssetSymbols = Object.keys(selectedAssets).filter(symbol => selectedAssets[symbol]);
    
    console.log('🔍 useEffect triggered for combined simulation:', {
      selectedAssetSymbols,
      availableSimulations: Object.keys(allAssetSimulations),
      selectedAssetsCount: selectedAssetSymbols.length,
      simulationsCount: Object.keys(allAssetSimulations).length
    });
    
    if (selectedAssetSymbols.length === 0) {
      setCombinedSimulation(null);
      return;
    }
    
    // Get pre-calculated simulations for selected assets
    const selectedSimulations = selectedAssetSymbols
      .map(symbol => allAssetSimulations[symbol])
      .filter(sim => sim); // Filter out any missing simulations
    
    console.log('📊 Found simulations for selected assets:', {
      requested: selectedAssetSymbols,
      found: selectedSimulations.length,
      missing: selectedAssetSymbols.length - selectedSimulations.length
    });
    
    if (selectedSimulations.length === 0) {
      console.warn('⚠️ No simulations found for selected assets');
      setCombinedSimulation(null);
      return;
    }
    
    // Verify that all active simulations are aligned and not stale (start on the same current month date)
    const currentMonthStart = getCurrentMonthStart();
    const uniqueStartDates = [...new Set(selectedSimulations.map(sim => sim.simulationStartDate))];
    if (uniqueStartDates.length > 1 || (uniqueStartDates[0] && uniqueStartDates[0] !== currentMonthStart)) {
      console.warn('⚠️ Detected misaligned or stale simulation start dates in cache:', uniqueStartDates);
      if (realPortfolioData?.assets && !isSimulatingAll) {
        console.log('🔄 Auto-triggering re-simulation to align dates to current month:', currentMonthStart);
        simulateAllAssets(realPortfolioData.assets);
      }
      return;
    }
    
    // Combine the pre-calculated simulation results
    const combinedResult = {
      simulationStartDate: getCurrentMonthStart(),
      months: selectedSimulations[0].months, // All should have same months
      mean: [],
      median: [],
      percentile10: [],
      percentile30: [],
      percentile70: [],
      percentile90: [],
      // Post-tax values
      postTaxMean: [],
      postTaxMedian: [],
      postTaxP10: [],
      postTaxP30: [],
      postTaxP70: [],
      postTaxP90: []
    };
    
    // Sum up the results for each time point
    for (let i = 0; i < combinedResult.months.length; i++) {
      let sumMean = 0;
      let sumMedian = 0;
      let sumP10 = 0;
      let sumP30 = 0;
      let sumP70 = 0;
      let sumP90 = 0;
      
      let postTaxMean = 0;
      let postTaxMedian = 0;
      let postTaxP10 = 0;
      let postTaxP30 = 0;
      let postTaxP70 = 0;
      let postTaxP90 = 0;
      
      // Get active simulation records (mapped to symbols to avoid index mismatch after filtering)
      const activeSimRecords = selectedAssetSymbols
        .map(symbol => ({ symbol, sim: allAssetSimulations[symbol] }))
        .filter(item => item.sim);
      
      activeSimRecords.forEach(({ symbol, sim }) => {
        const asset = realPortfolioData?.assets?.find(a => a.symbol === symbol);
        const category = getTaxCategory(asset?.portfolio || '');
        
        const m = sim.mean[i] || 0;
        const med = sim.median[i] || 0;
        const p10 = sim.percentile10[i] || 0;
        const p30 = (sim.percentile30 ? sim.percentile30[i] : med) || 0;
        const p70 = (sim.percentile70 ? sim.percentile70[i] : med) || 0;
        const p90 = sim.percentile90[i] || 0;
        
        sumMean += m;
        sumMedian += med;
        sumP10 += p10;
        sumP30 += p30;
        sumP70 += p70;
        sumP90 += p90;
        
        // Helper for post-tax calculation per asset
        const getPostTax = (val) => {
          if (category === TAX_RULES.PENSION) {
            return val * 0.65; // 35% tax on total
          } else if (category === TAX_RULES.HISHTALMUT) {
            const isTaxFree = i >= 36; // 3 years old + 3 years simulation = 6 years
            return isTaxFree ? val : val * 0.53; // 47% tax if early
          } else { // INVESTMENT / RSU / Joint
            // Basis = InitialBasis + (TotalSimInvested - InitialSimBalance)
            const initialSimBalance = sim.invested ? sim.invested[0] : val;
            const currentSimInvested = sim.invested ? sim.invested[i] : val;
            const futureInvested = currentSimInvested - initialSimBalance;
            const totalBasis = (asset?.totalInvested || 0) + futureInvested;
            const gain = Math.max(0, val - totalBasis);
            return val - (gain * 0.25);
          }
        };
        
        postTaxMean += getPostTax(m);
        postTaxMedian += getPostTax(med);
        postTaxP10 += getPostTax(p10);
        postTaxP30 += getPostTax(p30);
        postTaxP70 += getPostTax(p70);
        postTaxP90 += getPostTax(p90);
      });
      
      combinedResult.mean.push(Math.round(sumMean));
      combinedResult.median.push(Math.round(sumMedian));
      combinedResult.percentile10.push(Math.round(sumP10));
      combinedResult.percentile30.push(Math.round(sumP30));
      combinedResult.percentile70.push(Math.round(sumP70));
      combinedResult.percentile90.push(Math.round(sumP90));
      
      combinedResult.postTaxMean.push(Math.round(postTaxMean));
      combinedResult.postTaxMedian.push(Math.round(postTaxMedian));
      combinedResult.postTaxP10.push(Math.round(postTaxP10));
      combinedResult.postTaxP30.push(Math.round(postTaxP30));
      combinedResult.postTaxP70.push(Math.round(postTaxP70));
      combinedResult.postTaxP90.push(Math.round(postTaxP90));
    }
    
    console.log(`✅ Updated combined simulation with selected assets:`, selectedAssetSymbols);
    setCombinedSimulation(combinedResult);
  }, [selectedAssets, allAssetSimulations]);

  const updateCombinedSimulation = () => {
    // This function is now a no-op - the useEffect handles updates
    // But we keep it for backward compatibility with setTimeout calls
    // The useEffect will automatically trigger when state changes
  };

  // Re-simulate a single asset when CAGR type, monthly deposits, or one-time deposit changes
  const reSimulateAsset = async (asset, newCagrType, currentMonthlyDeposits = null, currentOneTimeDeposit = null) => {
    if (reSimulatingAssets.has(asset.symbol)) return;
    
    setReSimulatingAssets(prev => new Set(prev).add(asset.symbol));
    
    try {
      console.log(`🔄 Re-simulating ${asset.symbol} with new CAGR type: ${newCagrType}...`);
      
      // Use the new CAGR type passed as parameter (state update is async)
      const cagrType = newCagrType || cagrTypes[asset.symbol] || '5Y';
      
      // Select CAGR and volatility based on type
      let cagr, volatility;
      switch (cagrType) {
        case '10Y':
          cagr = asset.cagr10Y || 0.08;
          volatility = asset.volatility10Y || 0.15;
          break;
        case 'Blended':
          cagr = asset.cagrBlended || 0.08;
          volatility = asset.volatilityBlended || 0.15;
          break;
        default: // '5Y'
          cagr = asset.cagr5Y || 0.08;
          volatility = asset.volatility5Y || 0.15;
      }
      
      // Get monthly deposits - use passed value if provided, otherwise use current state
      const depositsToUse = currentMonthlyDeposits !== null 
        ? currentMonthlyDeposits 
        : (monthlyDeposits[asset.symbol] || []);
      
      // Convert from {id, date, amount} to {date, amount} for backend
      // Normalize dates to first of month (backend only checks dates on month boundaries)
      const assetMonthlyDeposits = depositsToUse.map(d => {
        const dateParts = d.date.split('-');
        const normalizedDate = dateParts.length === 3 ? `${dateParts[0]}-${dateParts[1]}-01` : d.date;
        
        let normalizedEndDate = null;
        if (d.endDate) {
          const endParts = d.endDate.split('-');
          normalizedEndDate = endParts.length === 3 ? `${endParts[0]}-${endParts[1]}-01` : d.endDate;
        }

        return {
          date: normalizedDate,
          endDate: normalizedEndDate,
          amount: d.amount
        };
      });
      
      if (assetMonthlyDeposits.length > 0) {
        console.log(`💰 Monthly deposits for ${asset.symbol} (re-simulation):`, assetMonthlyDeposits);
      }

      // Get one-time deposit - use passed value if provided, otherwise use current state
      const oneTimeDepositToUse = currentOneTimeDeposit !== null
        ? currentOneTimeDeposit
        : (oneTimeDeposits[asset.symbol] || null);

      const currentMonthStart = getCurrentMonthStart();
      const oneTimeDepositsArray = [{
        date: currentMonthStart,
        amount: asset.currentValue
      }];
      
      // Add optional user-defined one-time deposit if it exists
      if (oneTimeDepositToUse && oneTimeDepositToUse.date && oneTimeDepositToUse.amount > 0) {
        const dateParts = oneTimeDepositToUse.date.split('-');
        if (dateParts.length === 3) {
          const normalizedDate = `${dateParts[0]}-${dateParts[1]}-01`;
          oneTimeDepositsArray.push({
            date: normalizedDate,
            amount: oneTimeDepositToUse.amount
          });
        }
      }

      const payload = {
        allocations: [{
          allocation: 100,
          cagr: cagr,
          volatility: volatility,
        }],
        oneTimeDeposits: oneTimeDepositsArray,
        monthlyChanges: assetMonthlyDeposits,
        years: 15,
        cycles: 15000 // Match requested 15k iterations
      };

      console.log(`📡 Calling backend re-simulation API for ${asset.symbol}:`, payload);
      
      const response = await fetch('https://investment-dashboard-backend-gm79.onrender.com/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        throw new Error(`Backend simulation failed: ${response.status} ${response.statusText}`);
      }

      const result = await response.json();
      
      // Update both cached simulations
      setAllAssetSimulations(prev => {
        const updated = { ...prev, [asset.symbol]: result };
        saveToLocalStorage('allAssetSimulations', updated);
        return updated;
      });
      
      setAssetSimulations(prev => {
        const updated = { ...prev, [asset.symbol]: result };
        saveToLocalStorage('assetSimulations', updated);
        return updated;
      });
      
      console.log(`✅ Local re-simulation completed for ${asset.symbol}`);
      
    } catch (error) {
      console.error(`❌ Re-simulation error for ${asset.symbol}:`, error);
    } finally {
      setReSimulatingAssets(prev => {
        const newSet = new Set(prev);
        newSet.delete(asset.symbol);
        return newSet;
      });
    }
  };

  const runAssetSimulation = async (asset) => {
    if (simulatingAssets.has(asset.symbol)) return;
    
    setSimulatingAssets(prev => new Set(prev).add(asset.symbol));
    
    try {
      console.log(`🚀 Starting simulation for ${asset.symbol}...`);
      
      // Get the selected CAGR type for this asset (default to '5Y')
      const cagrType = cagrTypes[asset.symbol] || '5Y';
      
      // Select CAGR and volatility based on type
      let cagr, volatility;
      switch (cagrType) {
        case '10Y':
          cagr = asset.cagr10Y || 0.08;
          volatility = asset.volatility10Y || 0.15;
          break;
        case 'Blended':
          cagr = asset.cagrBlended || 0.08;
          volatility = asset.volatilityBlended || 0.15;
          break;
        default: // '5Y'
          cagr = asset.cagr5Y || 0.08;
          volatility = asset.volatility5Y || 0.15;
      }
      
      // Get monthly deposits for this asset (convert from {id, date, amount} to {date, amount} for backend)
      // Normalize dates to first of month (backend only checks dates on month boundaries)
      const currentMonthStart = getCurrentMonthStart();
      const assetMonthlyDeposits = (monthlyDeposits[asset.symbol] || [])
        .map(d => {
          const dateParts = d.date.split('-');
          const normalizedDate = dateParts.length === 3 ? `${dateParts[0]}-${dateParts[1]}-01` : d.date;
          
          let normalizedEndDate = null;
          if (d.endDate) {
            const endParts = d.endDate.split('-');
            normalizedEndDate = endParts.length === 3 ? `${endParts[0]}-${endParts[1]}-01` : d.endDate;
          }

          return {
            date: normalizedDate,
            endDate: normalizedEndDate,
            amount: d.amount
          };
        })
        .filter(d => !d.endDate || d.endDate >= currentMonthStart)
        .map(d => ({
          ...d,
          date: d.date < currentMonthStart ? currentMonthStart : d.date
        }));
      
      if (assetMonthlyDeposits.length > 0) {
        console.log(`💰 Monthly deposits for ${asset.symbol} (runAssetSimulation):`, assetMonthlyDeposits);
      }

      // Build one-time deposits array: always include initial deposit, plus optional user deposit
      const oneTimeDepositsArray = [{
        date: currentMonthStart,
        amount: asset.currentValue // Use current value as initial deposit
      }];
      
      // Add optional user-defined one-time deposit if it exists
      const userOneTimeDeposit = oneTimeDeposits[asset.symbol];
      if (userOneTimeDeposit && userOneTimeDeposit.date && userOneTimeDeposit.amount > 0) {
        // Normalize date to first of month (backend only checks dates on month boundaries)
        // Parse YYYY-MM-DD and convert to YYYY-MM-01
        const dateParts = userOneTimeDeposit.date.split('-');
        if (dateParts.length === 3) {
          const normalizedDate = `${dateParts[0]}-${dateParts[1]}-01`;
          
          oneTimeDepositsArray.push({
            date: normalizedDate,
            amount: userOneTimeDeposit.amount
          });
        } else {
          console.warn(`⚠️ Invalid date format for one-time deposit: ${userOneTimeDeposit.date}`);
        }
      }

      const payload = {
        allocations: [{
          allocation: 100, // 100% allocation for single asset
          cagr: cagr,
          volatility: volatility,
        }],
        oneTimeDeposits: oneTimeDepositsArray,
        monthlyChanges: assetMonthlyDeposits,
        years: 10 // 10-year projection
      };

      console.log(`📊 Simulation payload for ${asset.symbol} (${cagrType}):`, payload);
      
      // Use backend API for 15,000 iterations
      const res = await fetch(
        'https://investment-dashboard-backend-gm79.onrender.com/api/simulate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            cycles: 15000,
            years: 15
          }),
        }
      );

      if (!res.ok) {
        throw new Error('Backend simulation failed');
      }

      const result = await res.json();
      console.log(`✅ Backend simulation result for ${asset.symbol}:`, result);
      
      updateAssetSimulations({
        ...assetSimulations,
        [asset.symbol]: result
      });
      
    } catch (error) {
      console.error(`❌ Simulation error for ${asset.symbol}:`, error);
    } finally {
      setSimulatingAssets(prev => {
        const newSet = new Set(prev);
        newSet.delete(asset.symbol);
        return newSet;
      });
    }
  };

  const getSimulationOption = (asset, simulationResult) => {
    if (!simulationResult) return {};

    const { months, median, percentile10, percentile90 } = simulationResult;
    const percentile30 = simulationResult.percentile30 || median;
    const percentile70 = simulationResult.percentile70 || median;
    const cagrType = cagrTypes[asset.symbol] || '5Y';
    
    // Calculate the minimum value across all data points to set Y-axis start
    const allValues = [...median, ...percentile10, ...percentile90];
    const minValue = Math.min(...allValues);
    const yAxisMin = Math.max(0, minValue * 0.95); // Start at 95% of minimum value

    // Unified blue color with varying alpha
    const baseColor = '59, 130, 246'; // #3b82f6 in RGB

    return {
      title: {
        text: `${asset.symbol} - 10 Year Projection (${cagrType})`,
        left: 'center',
        top: 10,
        textStyle: { color: '#1f2937', fontSize: 14 },
      },
      tooltip: {
        trigger: 'axis',
        formatter: (params) => {
          const idx = params[0]?.dataIndex || 0;
          const offset = months[idx];
          const yrs = Math.floor(offset / 12);
          const mos = offset % 12;
          const date = dayjs().add(offset, 'month');

          const titleParts = [];
          if (yrs > 0) {
            titleParts.push(`${yrs} Year${yrs !== 1 ? 's' : ''}`);
          }
          if (mos > 0) {
            titleParts.push(`${mos} Month${mos !== 1 ? 's' : ''}`);
          }

          const formatUSD = (v) => {
            if (v === undefined || v === null) return 'N/A';
            const usd = `$${Math.round(v).toLocaleString('en-US')}`;
            const rate = ilsExchangeRate > 0 ? ilsExchangeRate : 3.4;
            const ils = `₪${Math.round(v * rate).toLocaleString('en-US')}`;
            return `${usd} | ${ils}`;
          };

          return `
            <div style="font-weight: bold; margin-bottom: 8px;">
              ${titleParts.join(', ')} (${date.format('MMM YYYY')})
            </div>
            <div style="margin-bottom: 4px;">
              <span style="color: rgba(${baseColor}, 0.20);">●</span> 90th Percentile: ${formatUSD(percentile90[idx])}
            </div>
            <div style="margin-bottom: 4px;">
              <span style="color: rgba(${baseColor}, 0.40);">●</span> 70th Percentile: ${formatUSD(percentile70[idx])}
            </div>
            <div style="margin-bottom: 4px;">
              <span style="color: rgba(${baseColor}, 0.60);">●</span> Median: ${formatUSD(median[idx])}
            </div>
            <div style="margin-bottom: 4px;">
              <span style="color: rgba(${baseColor}, 0.80);">●</span> 30th Percentile: ${formatUSD(percentile30[idx])}
            </div>
            <div style="margin-bottom: 4px;">
              <span style="color: rgba(${baseColor}, 1);">●</span> 10th Percentile: ${formatUSD(percentile10[idx])}
            </div>
          `;
        },
      },
      grid: {
        left: '10%',
        right: '10%',
        top: '15%',
        bottom: '15%',
      },
      xAxis: {
        type: 'category',
        data: months.map((m, i) => dayjs().add(m, 'month').format('MMM YYYY')),
        axisLabel: { fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        min: yAxisMin, // Start at 95% of the minimum value to show proper starting point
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
          name: '90th Percentile',
          data: percentile90,
          type: 'line',
          showSymbol: false,
          lineStyle: { color: `rgba(${baseColor}, 0.20)`, width: 1 },
          areaStyle: { opacity: 0 }, // transparent — visual band is formed by stacking
        },
        {
          name: '70th Percentile',
          data: percentile70,
          type: 'line',
          showSymbol: false,
          lineStyle: { color: `rgba(${baseColor}, 0.40)`, width: 1 },
          areaStyle: { opacity: 0 },
        },
        {
          name: 'Median',
          data: median,
          type: 'line',
          showSymbol: false,
          lineStyle: { color: `rgba(${baseColor}, 0.60)`, width: 1 },
        },
        {
          name: '30th Percentile',
          data: percentile30,
          type: 'line',
          showSymbol: false,
          lineStyle: { color: `rgba(${baseColor}, 0.80)`, width: 1.5 },
          areaStyle: { opacity: 0 },
        },
        {
          name: '10th Percentile',
          data: percentile10,
          type: 'line',
          showSymbol: false,
          lineStyle: { color: `rgba(${baseColor}, 1)`, width: 2 },
        },
      ],
    };
  };

  // Helper function to format native asset currency
  const formatAssetCurrency = (value, assetCurrency) => {
    let symbol = '$';
    if (assetCurrency === 'GBP') symbol = '£';
    else if (assetCurrency === 'ILS') symbol = '₪';
    else if (assetCurrency === 'EUR') symbol = '€';
    return `${symbol}${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Helper function to get USD rate for a specific currency
  const getUsdRate = (currency) => {
    if (currency === 'ILS') return ilsExchangeRate > 0 ? 1 / ilsExchangeRate : 0.2933;
    if (currency === 'GBP') return gbpExchangeRate > 0 ? gbpExchangeRate : 1.27;
    return 1.0;
  };

  // Format currency value in USD
  const formatCurrency = (value) => {
    return `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Format currency value in BOTH USD and ILS for display
  const formatCurrencyBoth = (value) => {
    const usd = formatCurrency(value);
    const rate = ilsExchangeRate > 0 ? ilsExchangeRate : 3.4;
    const ilsValue = value * rate;
    const ils = `₪${Number(ilsValue).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return `${usd} | ${ils}`;
  };

  // Handle exchange rate changes
  const handleIlsExchangeRateChange = (value) => {
    const rate = parseFloat(value) || 0;
    setIlsExchangeRate(rate);
    localStorage.setItem(getUserKey('ilsExchangeRate'), rate.toString());
  };

  const handleGbpExchangeRateChange = (value) => {
    const rate = parseFloat(value) || 0;
    setGbpExchangeRate(rate);
    localStorage.setItem(getUserKey('gbpExchangeRate'), rate.toString());
  };

  const handleFetchRates = async () => {
    setIsFetchingRates(true);
    try {
      const res = await fetch('https://api.exchangerate-api.com/v4/latest/USD');
      const data = await res.json();
      if (data && data.rates) {
        if (data.rates.ILS) {
          handleIlsExchangeRateChange(data.rates.ILS.toFixed(4));
        }
        if (data.rates.GBP) {
          // The API base is USD (1 USD = X GBP). So 1 GBP = 1/X USD.
          const gbpToUsd = 1 / data.rates.GBP;
          handleGbpExchangeRateChange(gbpToUsd.toFixed(4));
        }
      }
    } catch (error) {
      console.error('Failed to fetch rates', error);
      alert('Failed to fetch live rates. Please try again later.');
    } finally {
      setIsFetchingRates(false);
    }
  };

  // Helper function to normalize date to YYYY-MM-DD format
  const normalizeDate = (dateStr) => {
    if (!dateStr) return null;
    
    // If already in YYYY-MM-DD format, return as is (after removing time if present)
    if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
      return dateStr.split('T')[0];
    }
    
    // Try to parse various date formats
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return null;
      
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    } catch (e) {
      console.warn('⚠️ Failed to parse date:', dateStr, e);
      return null;
    }
  };

  // Calculate historical portfolio value over time
  const calculateHistoricalPortfolioValue = (assets, priceHistoryData) => {
    if (!assets || assets.length === 0 || !priceHistoryData) return [];
    
    // Find earliest purchase date across all assets (for selected assets only)
    const selectedSymbols = Object.keys(selectedAssets).filter(s => selectedAssets[s]);
    if (selectedSymbols.length === 0) return [];
    
    const allPurchaseDates = [];
    selectedSymbols.forEach(symbol => {
      const asset = assets.find(a => a.symbol === symbol);
      if (asset && asset.purchases && asset.purchases.length > 0) {
        asset.purchases.forEach(p => {
          if (p.date) {
            const normalizedDate = normalizeDate(p.date);
            if (normalizedDate) {
              allPurchaseDates.push(normalizedDate);
            }
          }
        });
      }
    });
    
    if (allPurchaseDates.length === 0) return [];
    
    // Sort dates and get the earliest and most recent purchase dates
    const sortedPurchaseDates = allPurchaseDates.sort();
    const earliestDate = sortedPurchaseDates[0];
    const mostRecentPurchaseDate = sortedPurchaseDates[sortedPurchaseDates.length - 1];
    
    console.log('📅 Historical calculation:', {
      earliestPurchaseDate: earliestDate,
      mostRecentPurchaseDate: mostRecentPurchaseDate,
      selectedSymbols,
      allPurchaseDates: allPurchaseDates.slice(0, 5) // Show first 5 for debugging
    });
    
    // Get all unique dates from price history (daily resolution)
    // We need to merge dates from all selected assets to get a complete daily timeline
    // First, collect all dates from all selected assets' price history
    const allDatesSet = new Set();
    
    selectedSymbols.forEach(symbol => {
      if (priceHistoryData[symbol]) {
        priceHistoryData[symbol].forEach(({ date }) => {
          // Only include dates from the first purchase onwards to display the full history
          if (date >= earliestDate) {
            allDatesSet.add(date);
          }
        });
      }
    });
    
    // Sort all dates to get chronological order
    const sortedDates = Array.from(allDatesSet).sort();
    if (sortedDates.length === 0) return [];
    
    console.log('📊 Historical data points:', {
      totalDates: sortedDates.length,
      firstDate: sortedDates[0],
      lastDate: sortedDates[sortedDates.length - 1],
      dateRange: `${sortedDates[0]} to ${sortedDates[sortedDates.length - 1]}`
    });
    
    // Calculate portfolio value for each daily date
    const historicalValues = sortedDates.map(date => {
      let portfolioValue = 0;
      
      selectedSymbols.forEach(symbol => {
        const asset = assets.find(a => a.symbol === symbol);
        if (!asset || !asset.purchases) return;
        
        // Calculate cumulative shares owned up to this date
        const cumulativeShares = asset.purchases
          .filter(p => {
            const purchaseDate = normalizeDate(p.date);
            return purchaseDate && purchaseDate <= date;
          })
          .reduce((sum, p) => sum + (p.shares || 0), 0);
        
        // Find price for this date (or closest previous date)
        if (priceHistoryData[symbol]) {
          let price = null;
          for (let i = priceHistoryData[symbol].length - 1; i >= 0; i--) {
            if (priceHistoryData[symbol][i].date <= date) {
              price = priceHistoryData[symbol][i].price;
              break;
            }
          }
          
          if (price && cumulativeShares > 0) {
            const rate = getUsdRate(asset.currency);
            portfolioValue += price * rate * cumulativeShares;
          }
        }
      });
      
      return { date, value: portfolioValue };
    });
    
    return {
      values: historicalValues,
      mostRecentPurchaseDate: mostRecentPurchaseDate
    };
  };

  const getCombinedSimulationOption = () => {
    if (!combinedSimulation) return {};
    
    const months = combinedSimulation.months;
    const median = combinedSimulation.median;
    const percentile10 = combinedSimulation.percentile10;
    const percentile30 = combinedSimulation.percentile30 || median;
    const percentile70 = combinedSimulation.percentile70 || median;
    const percentile90 = combinedSimulation.percentile90;
    
    // Calculate historical portfolio value
    const historicalResult = calculateHistoricalPortfolioValue(realPortfolioData?.assets || [], priceHistory);
    const historicalData = historicalResult?.values || [];
    const mostRecentPurchaseDate = historicalResult?.mostRecentPurchaseDate;
    
    if (!historicalData || historicalData.length === 0) {
      // If no historical data, just show projections
      return {};
    }
    
    // Calculate projection start date: first of the month AFTER the most recent purchase date
    let projectionStartDate;
    let monthOffset = 0; // How many months to skip from the simulation data
    if (mostRecentPurchaseDate) {
      const purchaseDate = dayjs(mostRecentPurchaseDate);
      // Get the first of the next month after the purchase date
      projectionStartDate = purchaseDate.add(1, 'month').startOf('month').format('YYYY-MM-DD');
      
      // Calculate offset: if simulation started earlier than projection start, skip those months
      const simulationStartDate = combinedSimulation.simulationStartDate || getCurrentMonthStart();
      const simStart = dayjs(simulationStartDate);
      const projStart = dayjs(projectionStartDate);
      
      if (projStart.isAfter(simStart)) {
        // Calculate how many months to skip
        monthOffset = projStart.diff(simStart, 'month');
      }
    } else {
      // Fallback to simulation start date or current month start
      projectionStartDate = combinedSimulation.simulationStartDate || getCurrentMonthStart();
    }
    
    // Parse the start date to use as base for x-axis
    const startDate = dayjs(projectionStartDate);
    
    // Combine historical and projected dates
    const historicalDates = historicalData.map(d => d.date);
    const projectedDates = months.map((_, index) => {
      // Skip months before the projection start date
      if (index < monthOffset) return null;
      const date = startDate.add(index - monthOffset, 'month');
      return date.format('YYYY-MM-01');
    }).filter(d => d !== null); // Remove null entries
    
    // Combine all dates, removing duplicates and sorting
    const allDates = [...new Set([...historicalDates, ...projectedDates])].sort();
    
    // Find the index where historical ends and projection begins
    // Historical data ends at the latest available price date
    const lastHistoricalIndex = historicalDates.length > 0 
      ? allDates.findIndex(d => d === historicalDates[historicalDates.length - 1])
      : -1;
    
    // Find the first projection date index
    // Projections are monthly and start from the first of the month AFTER the most recent purchase
    let finalProjectionStartIndex = allDates.findIndex(d => {
      // Find the first date that is a projection date and is >= projection start date
      return projectedDates.includes(d) && d >= projectionStartDate;
    });
    
    // Safety check: if no projection found, use the first projection date
    if (finalProjectionStartIndex < 0) {
      finalProjectionStartIndex = allDates.findIndex(d => projectedDates.includes(d));
    }
    
    // Ensure historical data doesn't extend beyond the most recent purchase date
    // This ensures a clear visual separation between actual historical data and projections
    
    // Build data arrays: historical values + projected values
    // Historical data should only show up to the most recent purchase date
    const historicalValuesArray = allDates.map((date, idx) => {
      // Only show historical data up to the most recent purchase date
      if (idx > lastHistoricalIndex) return null;
      const histPoint = historicalData.find(d => d.date === date);
      return histPoint ? histPoint.value : null;
    });
    
    const medianArray = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null; // Historical period
      const projIdx = projectedDates.indexOf(date);
      // Add monthOffset to get the correct index in the simulation data arrays
      return projIdx >= 0 && (projIdx + monthOffset) < median.length ? median[projIdx + monthOffset] : null;
    });
    
    const percentile10Array = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < percentile10.length ? percentile10[projIdx + monthOffset] : null;
    });

    const percentile30Array = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < percentile30.length ? percentile30[projIdx + monthOffset] : null;
    });

    const percentile70Array = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < percentile70.length ? percentile70[projIdx + monthOffset] : null;
    });
    
    const percentile90Array = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < percentile90.length ? percentile90[projIdx + monthOffset] : null;
    });
    
    const postTaxP10Array = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < combinedSimulation.postTaxP10.length ? combinedSimulation.postTaxP10[projIdx + monthOffset] : null;
    });

    const postTaxP30Array = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < combinedSimulation.postTaxP30.length ? combinedSimulation.postTaxP30[projIdx + monthOffset] : null;
    });

    const postTaxMedianArray = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < combinedSimulation.postTaxMedian.length ? combinedSimulation.postTaxMedian[projIdx + monthOffset] : null;
    });

    const postTaxP70Array = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < combinedSimulation.postTaxP70.length ? combinedSimulation.postTaxP70[projIdx + monthOffset] : null;
    });

    const postTaxP90Array = allDates.map((date, idx) => {
      if (idx < finalProjectionStartIndex) return null;
      const projIdx = projectedDates.indexOf(date);
      return projIdx >= 0 && (projIdx + monthOffset) < combinedSimulation.postTaxP90.length ? combinedSimulation.postTaxP90[projIdx + monthOffset] : null;
    });
    
    // Calculate Y-axis minimum (95% of minimum value) including historical data
    const historicalValues = historicalData.map(d => d.value);
    const allProjValues = [
      ...median.filter(v => v > 0), 
      ...percentile10.filter(v => v > 0), 
      ...percentile90.filter(v => v > 0),
      ...(combinedSimulation.postTaxP10 || []).filter(v => v > 0)
    ];
    const allValues = [...historicalValues.filter(v => v > 0), ...allProjValues];
    const minValue = Math.min(...allValues);
    const yAxisMin = Math.max(0, minValue * 0.95);

    // Unified blue color with varying alpha
    const baseColor = '59, 130, 246'; // #3b82f6 in RGB
    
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
          const dateStr = allDates[idx];
          const date = dayjs(dateStr);
          
          const formatUSDOnly = (v) => {
            if (v === undefined || v === null) return 'N/A';
            return `$${Math.round(v).toLocaleString('en-US')}`;
          };

          const formatBoth = (v) => {
            if (v === undefined || v === null) return 'N/A';
            const usd = `$${Math.round(v).toLocaleString('en-US')}`;
            if (ilsExchangeRate > 0) {
              const ils = `₪${Math.round(v * ilsExchangeRate).toLocaleString('en-US')}`;
              return `${usd} | ${ils}`;
            }
            return usd;
          };

          // Format date: show day for historical data, month/year for projected
          const isHistoricalData = historicalValuesArray[idx] !== null;
          const dateFormat = isHistoricalData
            ? date.format('MMM DD, YYYY')  // Daily format: "Nov 16, 2025"
            : date.format('MMM YYYY');      // Monthly format: "Nov 2025"

          let tooltipContent = `
            <div style="font-weight: bold; margin-bottom: 8px; font-size: 14px; border-bottom: 1px solid #eee; padding-bottom: 4px;">
              ${dateFormat}
            </div>
          `;
          
          // Add historical value if available
          if (historicalValuesArray[idx] !== null) {
            tooltipContent += `
              <div style="margin-bottom: 4px;">
                <span style="color: #6366f1;">●</span> Historical: ${formatBoth(historicalValuesArray[idx])}
              </div>
            `;
          }
          
          // Add projected values table if available
          if (medianArray[idx] !== null) {
            const formatRow = (label, color, pre, post) => {
              return `
                <tr>
                  <td style="padding: 3px 10px 3px 0; color: #374151;">
                    <span style="display:inline-block;margin-right:6px;border-radius:10px;width:10px;height:10px;background-color:${color};"></span>
                    ${label}
                  </td>
                  <td style="padding: 3px 10px; text-align: right; color: #4b5563;">${formatBoth(pre)}</td>
                  <td style="padding: 3px 0; text-align: right; color: #111827; font-weight: bold;">${formatBoth(post)}</td>
                </tr>
              `;
            };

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
        data: ['Historical Portfolio Value', '10th Percentile', '30th Percentile', 'Median', '70th Percentile', '90th Percentile'],
        top: 30,
      },
      grid: {
        left: '3%',
        right: '4%',
        bottom: '15%', // Increased bottom margin for zoom slider
        top: '15%',
        containLabel: true,
      },
      dataZoom: [
        {
          type: 'slider',
          show: true,
          xAxisIndex: [0],
          start: 0, // Start showing from beginning
          end: 100, // Show all data initially
          bottom: 10,
          height: 20,
          handleIcon: 'M10.7,11.9v-1.3H9.3v1.3c-4.9,0.3-8.8,4.4-8.8,9.4c0,5,3.9,9.1,8.8,9.4v1.3h1.3v-1.3c4.9-0.3,8.8-4.4,8.8-9.4C19.5,16.3,15.6,12.2,10.7,11.9z M13.3,24.4H6.7V23.1h6.6V24.4z M13.3,19.6H6.7v-1.4h6.6V19.6z',
          handleSize: '80%',
          handleStyle: {
            color: '#3b82f6',
            shadowBlur: 3,
            shadowColor: 'rgba(0, 0, 0, 0.6)',
            shadowOffsetX: 2,
            shadowOffsetY: 2
          },
          textStyle: {
            color: '#6b7280',
            fontSize: 10
          },
          borderColor: '#e5e7eb',
          fillerColor: 'rgba(59, 130, 246, 0.2)',
          dataBackground: {
            lineStyle: {
              color: '#9ca3af',
              width: 1
            },
            areaStyle: {
              color: '#f3f4f6'
            }
          },
          selectedDataBackground: {
            lineStyle: {
              color: '#3b82f6',
              width: 2
            },
            areaStyle: {
              color: 'rgba(59, 130, 246, 0.3)'
            }
          },
          moveHandleStyle: {
            color: '#3b82f6'
          }
        },
        {
          type: 'inside',
          xAxisIndex: [0],
          start: 0,
          end: 100,
          zoomOnMouseWheel: true, // Enable mouse wheel zoom
          moveOnMouseMove: true, // Enable pan with mouse drag
          moveOnMouseWheel: false // Disable move on wheel (use zoom instead)
        }
      ],
      xAxis: {
        type: 'category',
        data: allDates.map((date, idx) => {
          const dateObj = dayjs(date);
          // For historical data (daily), show daily labels
          // For projected data (monthly), show monthly labels
          // Check if this is actually historical data (has historical value)
          const isHistoricalData = historicalValuesArray[idx] !== null;
          if (isHistoricalData) {
            // Daily labels for historical - show date
            return dateObj.format('MMM DD');
          } else {
            // Monthly labels for projected
            return dateObj.format('MMM YYYY');
          }
        }),
        axisLabel: { 
          fontSize: 10, 
          rotate: 45,
          interval: (index, value) => {
            // Auto-hide labels to prevent crowding
            // For daily historical data, show labels based on data density
            const isHistoricalData = historicalValuesArray[index] !== null;
            if (isHistoricalData) {
              // Count total historical data points
              const totalHistorical = historicalValuesArray.filter(v => v !== null).length;
              if (totalHistorical > 365) {
                // More than a year: show weekly labels (every ~7 days)
                return index % 7 === 0;
              } else if (totalHistorical > 90) {
                // More than 3 months: show every 3 days
                return index % 3 === 0;
              } else {
                // Less than 3 months: show every day
                return true;
              }
            }
            // For projected monthly data, show all labels
            return true;
          }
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
          areaStyle: { opacity: 0 },
        },
        {
          name: '70th Percentile',
          data: percentile70Array,
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { color: `rgba(${baseColor}, 0.40)`, width: 1 },
          itemStyle: { color: `rgba(${baseColor}, 0.40)` },
          areaStyle: { opacity: 0 },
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
          areaStyle: { opacity: 0 },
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
  };

  const getPortfolioPieOption = () => {
    if (!portfoliosData || portfoliosData.length === 0) return {};

    const data = portfoliosData.map(port => ({
      name: port.name,
      value: port.currentValue
    }));

    return {
      title: {
        text: 'Portfolio Distribution',
        left: 'center',
        top: 20,
        textStyle: {
          color: '#1e293b',
          fontSize: 18,
          fontWeight: 'bold'
        }
      },
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(255, 255, 255, 0.95)',
        borderWidth: 0,
        padding: [10, 15],
        textStyle: {
          color: '#1e293b'
        },
        shadowBlur: 10,
        shadowColor: 'rgba(0, 0, 0, 0.1)',
        formatter: (params) => {
          return `<div style="font-family: inherit;">
            <div style="font-size: 12px; color: #64748b; margin-bottom: 4px;">Portfolio Breakdown</div>
            <div style="font-weight: bold; font-size: 14px; margin-bottom: 4px;">${params.name}</div>
            <div style="font-size: 16px; color: #3b82f6; font-weight: 600;">
              ${formatCurrency(params.value)} <span style="font-size: 12px; font-weight: normal; color: #64748b; margin-left: 4px;">(${params.percent}%)</span>
            </div>
          </div>`;
        }
      },
      legend: {
        bottom: '5%',
        left: 'center',
        icon: 'circle',
        itemGap: 20,
        textStyle: {
          color: '#64748b',
          fontSize: 12
        }
      },
      series: [
        {
          name: 'Portfolio',
          type: 'pie',
          radius: ['45%', '70%'],
          center: ['50%', '45%'],
          avoidLabelOverlap: false,
          itemStyle: {
            borderRadius: 12,
            borderColor: '#fff',
            borderWidth: 3
          },
          label: {
            show: false,
            position: 'center'
          },
          emphasis: {
            label: {
              show: true,
              fontSize: '18',
              fontWeight: 'bold',
              formatter: '{b}'
            },
            itemStyle: {
              shadowBlur: 20,
              shadowOffsetX: 0,
              shadowColor: 'rgba(0, 0, 0, 0.15)'
            }
          },
          labelLine: {
            show: false
          },
          data: data,
          color: [
            '#3b82f6', // blue-500
            '#10b981', // emerald-500
            '#f59e0b', // amber-500
            '#6366f1', // indigo-500
            '#8b5cf6', // violet-500
            '#ec4899', // pink-500
            '#06b6d4', // cyan-500
            '#f97316'  // orange-500
          ]
        }
      ]
    };
  };

  const getAssetPieOption = () => {
    if (!realPortfolioData || !realPortfolioData.assets || realPortfolioData.assets.length === 0) return {};

    const data = realPortfolioData.assets.map(asset => ({
      name: asset.symbol,
      value: asset.currentValue
    }));

    return {
      title: {
        text: 'Asset Distribution',
        left: 'center',
        top: 20,
        textStyle: {
          color: '#1e293b',
          fontSize: 18,
          fontWeight: 'bold'
        }
      },
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(255, 255, 255, 0.95)',
        borderWidth: 0,
        padding: [10, 15],
        textStyle: {
          color: '#1e293b'
        },
        shadowBlur: 10,
        shadowColor: 'rgba(0, 0, 0, 0.1)',
        formatter: (params) => {
          return `<div style="font-family: inherit;">
            <div style="font-size: 12px; color: #64748b; margin-bottom: 4px;">Asset Breakdown</div>
            <div style="font-weight: bold; font-size: 14px; margin-bottom: 4px;">${params.name}</div>
            <div style="font-size: 16px; color: #3b82f6; font-weight: 600;">
              ${formatCurrency(params.value)} <span style="font-size: 12px; font-weight: normal; color: #64748b; margin-left: 4px;">(${params.percent}%)</span>
            </div>
          </div>`;
        }
      },
      legend: {
        bottom: '5%',
        left: 'center',
        icon: 'circle',
        itemGap: 20,
        textStyle: {
          color: '#64748b',
          fontSize: 12
        }
      },
      series: [
        {
          name: 'Asset',
          type: 'pie',
          radius: ['45%', '70%'],
          center: ['50%', '45%'],
          avoidLabelOverlap: false,
          itemStyle: {
            borderRadius: 12,
            borderColor: '#fff',
            borderWidth: 3
          },
          label: {
            show: false,
            position: 'center'
          },
          emphasis: {
            label: {
              show: true,
              fontSize: '18',
              fontWeight: 'bold',
              formatter: '{b}'
            },
            itemStyle: {
              shadowBlur: 20,
              shadowOffsetX: 0,
              shadowColor: 'rgba(0, 0, 0, 0.15)'
            }
          },
          labelLine: {
            show: false
          },
          data: data,
          color: [
            '#3b82f6', // blue-500
            '#10b981', // emerald-500
            '#f59e0b', // amber-500
            '#6366f1', // indigo-500
            '#8b5cf6', // violet-500
            '#ec4899', // pink-500
            '#06b6d4', // cyan-500
            '#f97316'  // orange-500
          ]
        }
      ]
    };
  };

  const getLoadingChartOption = () => {
    return {
      title: {
        text: 'Simulating Assets...',
        left: 'center',
        top: '45%',
        textStyle: { 
          color: '#6b7280', 
          fontSize: 16,
          fontWeight: 'normal'
        },
      },
      tooltip: {
        trigger: 'axis',
        formatter: () => {
          return 'Simulations in progress...<br/>Please wait while we calculate projections for all assets.';
        },
      },
      graphic: {
        elements: [{
          type: 'group',
          left: 'center',
          top: 'center',
          children: [{
            type: 'rect',
            shape: { width: 4, height: 20 },
            style: { fill: '#3b82f6' },
            keyframeAnimation: {
              duration: 1000,
              loop: true,
              keyframes: [
                { percent: 0, scaleY: 0.3, style: { fill: '#3b82f6' } },
                { percent: 0.5, scaleY: 1, style: { fill: '#10b981' } },
                { percent: 1, scaleY: 0.3, style: { fill: '#ef4444' } }
              ]
            },
            x: -10
          }, {
            type: 'rect',
            shape: { width: 4, height: 20 },
            style: { fill: '#3b82f6' },
            keyframeAnimation: {
              duration: 1000,
              loop: true,
              keyframes: [
                { percent: 0, scaleY: 0.3, style: { fill: '#ef4444' } },
                { percent: 0.5, scaleY: 0.3, style: { fill: '#3b82f6' } },
                { percent: 1, scaleY: 1, style: { fill: '#10b981' } }
              ]
            },
            x: -5
          }, {
            type: 'rect',
            shape: { width: 4, height: 20 },
            style: { fill: '#3b82f6' },
            keyframeAnimation: {
              duration: 1000,
              loop: true,
              keyframes: [
                { percent: 0, scaleY: 1, style: { fill: '#10b981' } },
                { percent: 0.5, scaleY: 0.3, style: { fill: '#ef4444' } },
                { percent: 1, scaleY: 0.3, style: { fill: '#3b82f6' } }
              ]
            },
            x: 0
          }, {
            type: 'rect',
            shape: { width: 4, height: 20 },
            style: { fill: '#3b82f6' },
            keyframeAnimation: {
              duration: 1000,
              loop: true,
              keyframes: [
                { percent: 0, scaleY: 0.3, style: { fill: '#ef4444' } },
                { percent: 0.5, scaleY: 1, style: { fill: '#10b981' } },
                { percent: 1, scaleY: 0.3, style: { fill: '#3b82f6' } }
              ]
            },
            x: 5
          }, {
            type: 'rect',
            shape: { width: 4, height: 20 },
            style: { fill: '#3b82f6' },
            keyframeAnimation: {
              duration: 1000,
              loop: true,
              keyframes: [
                { percent: 0, scaleY: 0.3, style: { fill: '#3b82f6' } },
                { percent: 0.5, scaleY: 0.3, style: { fill: '#ef4444' } },
                { percent: 1, scaleY: 1, style: { fill: '#10b981' } }
              ]
            },
            x: 10
          }]
        }]
      },
      xAxis: { 
        show: false,
        type: 'category',
        data: Array.from({length: 121}, (_, i) => `Month ${i}`)
      },
      yAxis: { 
        show: false,
        type: 'value'
      },
      grid: { show: false },
      series: [{
        name: 'Loading',
        data: Array.from({length: 121}, () => 0),
        type: 'line',
        lineStyle: { opacity: 0 },
        symbol: 'none',
        silent: true
      }]
    };
  };

  const portfoliosData = React.useMemo(() => {
    if (!realPortfolioData || !realPortfolioData.assets) return [];

    const portMap = {};
    
    realPortfolioData.assets.forEach(asset => {
      asset.purchases.forEach(purchase => {
        const portName = purchase.portfolio || 'Default';
        if (!portMap[portName]) {
          portMap[portName] = {
            name: portName,
            totalInvested: 0,
            currentValue: 0,
            assetsMap: {},
            allPurchases: []
          };
        }
        
        if (!portMap[portName].assetsMap[asset.symbol]) {
          portMap[portName].assetsMap[asset.symbol] = {
            symbol: asset.symbol,
            currency: asset.currency,
            shares: 0,
            invested: 0,
            currentValue: 0,
            purchases: []
          };
        }
        
        const currentPriceNative = asset.currentPrice || 0;
        const currentPriceUSD = asset.currentPriceUSD !== undefined 
          ? asset.currentPriceUSD 
          : (currentPriceNative * (asset.currency === 'ILS' ? (ilsExchangeRate > 0 ? 1/ilsExchangeRate : 0.2933) : 
                                asset.currency === 'GBP' ? (gbpExchangeRate > 0 ? gbpExchangeRate : 1.27) : 1.0));
        
        const effectivePriceUSD = currentPriceUSD || purchase.priceUSD;
        const purchaseCurrentValue = effectivePriceUSD * purchase.shares;
        
        const purchaseWithAsset = {
          ...purchase,
          assetSymbol: asset.symbol,
          currentValue: purchaseCurrentValue,
          effectivePriceUSD
        };
        
        portMap[portName].allPurchases.push(purchaseWithAsset);
        portMap[portName].assetsMap[asset.symbol].purchases.push(purchaseWithAsset);
        
        portMap[portName].assetsMap[asset.symbol].shares += purchase.shares;
        portMap[portName].assetsMap[asset.symbol].invested += purchase.totalUSD;
        portMap[portName].assetsMap[asset.symbol].currentValue += purchaseCurrentValue;
        
        portMap[portName].totalInvested += purchase.totalUSD;
        portMap[portName].currentValue += purchaseCurrentValue;
      });
    });
    
    // Sort purchases by date within flat list
    Object.values(portMap).forEach(port => {
      port.allPurchases.sort((a, b) => new Date(a.date) - new Date(b.date));
    });
    
    return Object.values(portMap).sort((a, b) => b.currentValue - a.currentValue);
  }, [realPortfolioData, ilsExchangeRate, gbpExchangeRate]);

  // Security check - only allow access to the owner
  if (!user || user.email !== 'srigi001@gmail.com') {
    return (
      <div className="p-6">
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <div className="flex">
            <div className="flex-shrink-0">
              <svg className="h-5 w-5 text-red-400" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
              </svg>
            </div>
            <div className="ml-3">
              <h3 className="text-sm font-medium text-red-800">
                Access Denied
              </h3>
              <div className="mt-2 text-sm text-red-700">
                <p>This page is only accessible to the portfolio owner.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6">

      <div className="mb-8">
        <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight mb-2">Real Portfolio</h1>
        <p className="text-slate-500 text-base">
          Sync your actual portfolio from Google Sheets and view real performance data.
        </p>
      </div>

      {/* Google Sheets Sync Section */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-8 mb-8">
        <h2 className="text-lg font-semibold text-slate-800 mb-2">Google Sheets Sync</h2>
        <p className="text-sm text-slate-500 mb-6">
          💾 All data is automatically saved to your profile and will persist across sessions. When you return, simply click "Sync from Google Sheets" to refresh with the latest data.
        </p>
        
        <div className="space-y-6">
          {/* Manual Google Sheets ID Input */}
          <div className="flex items-center space-x-4">
            <div className="flex-1">
              <label className="block text-sm font-medium text-slate-700 mb-2">
                Google Sheets ID
              </label>
              <input
                type="text"
                value={googleSheetsId}
                onChange={(e) => saveGoogleSheetsId(e.target.value)}
                placeholder="Enter your Google Sheets ID (e.g., 1ABC123DEF456...)"
                className="w-full px-4 py-3 border border-slate-300 bg-white text-slate-900 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
              />
              {googleSheetsId && (
                <p className="mt-2 text-xs font-medium text-emerald-600">
                  ✓ Saved to your profile
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center space-x-4 pt-2">
            <button
              onClick={syncGoogleSheets}
              disabled={isSyncing || !googleSheetsId}
              className="px-5 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-medium rounded-lg shadow hover:from-blue-700 hover:to-indigo-700 hover:shadow-md transition-all disabled:opacity-50 disabled:shadow-none"
            >
              {isSyncing ? '🔄 Syncing...' : '🔄 Sync from Google Sheets'}
            </button>

            <button
              onClick={() => {
                // Clear all localStorage items
                localStorage.removeItem(getUserKey('realPortfolioData'));
                localStorage.removeItem(getUserKey('assetSimulations'));
                localStorage.removeItem(getUserKey('cagrTypes'));
                localStorage.removeItem(getUserKey('selectedAssets'));
                localStorage.removeItem(getUserKey('allAssetSimulations'));
                localStorage.removeItem(getUserKey('monthlyDeposits'));
                localStorage.removeItem(getUserKey('oneTimeDeposits'));
                localStorage.removeItem(getUserKey('googleSheetsId'));
                
                // Clear all state
                setRealPortfolioData(null);
                setAssetSimulations({});
                setCagrTypes({});
                setSelectedAssets({});
                setAllAssetSimulations({});
                setMonthlyDeposits({});
                setOneTimeDeposits({});
                setGoogleSheetsId('');
                setCombinedSimulation(null);
                
                // Verify cleanup
                console.log('🗑️ Cache cleared. Verifying one-time deposits:', {
                  localStorage: localStorage.getItem(getUserKey('oneTimeDeposits')),
                  stateWillBe: {}
                });
                
                setSyncStatus('✅ Cache cleared - All deposits and simulations removed');
              }}
              className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700"
            >
              🗑️ Clear Cache
            </button>
          </div>

          {syncStatus && (
            <div className="p-3 bg-gray-100 rounded text-sm">
              {syncStatus}
            </div>
          )}
        </div>
      </div>

      {/* Real Portfolio Data Display */}
      {realPortfolioData && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-8 mb-8">
          <div className="flex items-center justify-between mb-8">
            <h2 className="text-xl font-bold text-slate-800">Portfolio Overview</h2>
            
            {/* Exchange Rates */}
            <div className="flex items-center space-x-6 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div className="flex items-center space-x-2">
                <label className="text-sm font-medium text-slate-600">USD/ILS Rate:</label>
                <input
                  type="number"
                  value={ilsExchangeRate || ''}
                  onChange={(e) => handleIlsExchangeRateChange(e.target.value)}
                  placeholder="e.g., 3.5"
                  step="0.01"
                  min="0"
                  className="w-20 px-2 py-1.5 border border-slate-300 bg-white text-slate-800 rounded font-mono text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="flex items-center space-x-2 border-l border-slate-300 pl-6">
                <label className="text-sm font-medium text-slate-600">GBP/USD Rate:</label>
                <input
                  type="number"
                  value={gbpExchangeRate || ''}
                  onChange={(e) => handleGbpExchangeRateChange(e.target.value)}
                  placeholder="e.g., 1.27"
                  step="0.01"
                  min="0"
                  className="w-20 px-2 py-1.5 border border-slate-300 bg-white text-slate-800 rounded font-mono text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="border-l border-slate-300 pl-4 flex items-center">
                <button
                  type="button"
                  onClick={handleFetchRates}
                  disabled={isFetchingRates}
                  className="px-3 py-1.5 bg-blue-100 text-blue-700 hover:bg-blue-200 text-sm font-medium rounded shadow-sm transition-colors disabled:opacity-50 flex items-center space-x-1"
                >
                  <svg className={`w-4 h-4 ${isFetchingRates ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
                  </svg>
                  <span>{isFetchingRates ? 'Fetching...' : 'Auto-Fetch Live'}</span>
                </button>
              </div>
            </div>
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-2">
            <div className="bg-white border text-center border-slate-200 p-6 rounded-xl shadow-sm hover:shadow-md transition-shadow relative overflow-hidden group">
              <div className="absolute top-0 left-0 w-full h-1 bg-blue-500"></div>
              <div className="text-sm font-medium text-slate-500 mb-2">Total Value (USD | ILS)</div>
              <div className="text-2xl font-extrabold text-slate-900 tracking-tight group-hover:text-blue-600 transition-colors">
                {formatCurrencyBoth(realPortfolioData?.totalValue || 0)}
              </div>
            </div>
            <div className="bg-white border text-center border-slate-200 p-6 rounded-xl shadow-sm hover:shadow-md transition-shadow relative overflow-hidden group">
              <div className="absolute top-0 left-0 w-full h-1 bg-green-500"></div>
              <div className="text-sm font-medium text-slate-500 mb-2">Assets</div>
              <div className="text-3xl font-extrabold text-slate-900 tracking-tight group-hover:text-green-600 transition-colors">
                {realPortfolioData?.assets?.length || 0}
              </div>
            </div>
            <div className="bg-white border text-center border-slate-200 p-6 rounded-xl shadow-sm hover:shadow-md transition-shadow relative overflow-hidden group">
              <div className="absolute top-0 left-0 w-full h-1 bg-purple-500"></div>
              <div className="text-sm font-medium text-slate-500 mb-2">Last Sync</div>
              <div className="text-lg font-bold text-slate-700 mt-2">
                {realPortfolioData?.lastSync ? new Date(realPortfolioData.lastSync).toLocaleString() : 'N/A'}
              </div>
            </div>
          </div>

        {/* Combined Simulation Section */}
        {realPortfolioData && (
          <div className="mb-8">
            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-8">
              <h2 className="text-xl font-bold text-slate-800 mb-6">Combined Portfolio Simulation</h2>
              
              {/* Asset Selection */}
              <div className="mb-6 p-6 bg-slate-50 border border-slate-200 rounded-xl">
                <h3 className="text-sm font-bold text-slate-700 mb-4 uppercase tracking-wider">Select Assets for Simulation</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {realPortfolioData?.assets?.map((asset, index) => (
                    <label key={index} className="flex items-center space-x-3 p-3 bg-white border border-slate-200 rounded-lg cursor-pointer hover:border-blue-400 hover:shadow-sm transition-all group">
                      <input
                        type="checkbox"
                        checked={selectedAssets[asset.symbol] || false}
                        onChange={(e) => {
                          const newSelected = { ...selectedAssets };
                          newSelected[asset.symbol] = e.target.checked;
                          updateSelectedAssets(newSelected);
                          // useEffect will automatically update combined simulation
                        }}
                        className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <div className="flex flex-col text-sm">
                        <span className="font-semibold text-slate-800 group-hover:text-blue-700 transition-colors">{asset.symbol}</span>
                        <span className="text-xs text-slate-500">{formatAssetCurrency(asset.currentValue, asset.currency)} • {cagrTypes[asset.symbol] || '5Y'}</span>
                        {reSimulatingAssets.has(asset.symbol) && (
                          <span className="text-xs text-blue-600 flex items-center mt-1 font-medium">
                            <svg className="animate-spin h-3 w-3 mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            Simulating
                          </span>
                        )}
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* Selected Value Display */}
              <div className="mb-6 flex justify-end">
                <div className="text-sm font-medium text-slate-700 bg-slate-100 px-4 py-2 rounded-lg inline-flex items-center space-x-2 border border-slate-200">
                  <span>Selected Value:</span>
                  <span className="text-blue-700 font-bold text-lg">
                    {formatCurrency(Object.keys(selectedAssets)
                    .filter(symbol => selectedAssets[symbol])
                    .reduce((sum, symbol) => {
                      const asset = realPortfolioData?.assets?.find(a => a.symbol === symbol);
                      return sum + (asset?.currentValue || 0);
                    }, 0))}
                  </span>
                </div>
              </div>

              {/* Combined Simulation Chart */}
              <div className="mt-6">
                {isSimulatingAll ? (
                  <div className="relative">
                    <ReactECharts
                      option={getLoadingChartOption()}
                      style={{ height: '400px' }}
                    />
                  </div>
                ) : combinedSimulation ? (
                  <ReactECharts
                    option={getCombinedSimulationOption()}
                    style={{ height: '400px' }}
                  />
                ) : (
                  <div className="h-96 flex items-center justify-center bg-gray-50 rounded-lg border-2 border-dashed border-gray-300">
                    <div className="text-center">
                      <svg className="mx-auto h-12 w-12 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                      </svg>
                      <h3 className="mt-2 text-sm font-medium text-gray-900">Select assets to view simulation</h3>
                      <p className="mt-1 text-sm text-gray-500">Choose one or more assets from the checkboxes above</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* View Mode Toggles */}
        <div className="mt-8 mb-6 border-b border-slate-200">
          <nav className="-mb-px flex space-x-8" aria-label="Tabs">
            <button
              onClick={() => updateViewMode('asset')}
              className={`${
                viewMode === 'asset'
                  ? 'border-blue-500 text-blue-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'
              } whitespace-nowrap py-4 px-1 border-b-2 font-medium text-sm transition-colors`}
            >
              View by Asset
            </button>
            <button
              onClick={() => updateViewMode('portfolio')}
              className={`${
                viewMode === 'portfolio'
                  ? 'border-blue-500 text-blue-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'
              } whitespace-nowrap py-4 px-1 border-b-2 font-medium text-sm transition-colors`}
            >
              View by Portfolio
            </button>
          </nav>
        </div>

        {viewMode === 'portfolio' ? (
          <div className="space-y-6">
            {/* Portfolio Distribution Pie Chart */}
            <div className="bg-white p-2 rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="h-[400px]">
                <ReactECharts 
                  option={getPortfolioPieOption()} 
                  style={{ height: '100%', width: '100%' }}
                />
              </div>
            </div>

            <div className="flex justify-end mb-4">
              <span className="mr-3 text-sm text-slate-600 self-center">Display Format:</span>
              <div className="bg-slate-100 p-1 rounded-md inline-flex">
                <button
                  onClick={() => updatePortfolioViewMode('flat')}
                  className={`px-3 py-1 text-sm rounded ${portfolioViewMode === 'flat' ? 'bg-white shadow text-slate-900 font-medium' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  Flat List
                </button>
                <button
                  onClick={() => updatePortfolioViewMode('grouped')}
                  className={`px-3 py-1 text-sm rounded ${portfolioViewMode === 'grouped' ? 'bg-white shadow text-slate-900 font-medium' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  Grouped by Asset
                </button>
              </div>
            </div>
            
            {portfoliosData.map((port, pIndex) => (
              <div key={pIndex} className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="p-5 border-b border-slate-200 bg-slate-50">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="text-xl font-bold text-slate-800">{port.name}</div>
                    <div className="flex flex-wrap items-center gap-6">
                      <div className="flex flex-col">
                        <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Total Invested</span>
                        <span className="text-sm font-semibold text-slate-700">{formatCurrency(port.totalInvested)}</span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Current Value</span>
                        <span className="text-sm font-bold text-blue-600">{formatCurrency(port.currentValue)}</span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Total Yield</span>
                        <span className={`text-sm font-bold ${(port.currentValue - port.totalInvested) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {formatCurrency(port.currentValue - port.totalInvested)} ({port.totalInvested > 0 ? (((port.currentValue - port.totalInvested) / port.totalInvested) * 100).toFixed(2) : '0.00'}%)
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="p-5">
                  {portfolioViewMode === 'flat' ? (
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="min-w-full divide-y divide-slate-200">
                        <thead className="bg-slate-50">
                          <tr>
                            <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Date</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Asset</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Shares</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Purchase Price $</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Purchase Value</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">% Change</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">$ Yield</th>
                            <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Current Value</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-slate-200">
                          {port.allPurchases.map((purchase, idx) => {
                            const priceChange = purchase.priceUSD > 0 ? ((purchase.effectivePriceUSD - purchase.priceUSD) / purchase.priceUSD) * 100 : 0;
                            const dollarYield = (purchase.effectivePriceUSD - purchase.priceUSD) * purchase.shares;
                            const isPositive = priceChange >= 0;
                            
                            return (
                              <tr key={idx} className="hover:bg-slate-50 transition-colors">
                                <td className="px-4 py-3 text-sm text-slate-900 whitespace-nowrap">{purchase.date}</td>
                                <td className="px-4 py-3 text-sm font-medium text-slate-900">{purchase.assetSymbol}</td>
                                <td className="px-4 py-3 text-sm text-slate-600 text-right">{purchase.shares.toLocaleString()}</td>
                                <td className="px-4 py-3 text-sm text-slate-600 text-right">{formatCurrency(purchase.priceUSD)}</td>
                                <td className="px-4 py-3 text-sm text-slate-600 text-right">{formatCurrency(purchase.shares * purchase.priceUSD)}</td>
                                <td className={`px-4 py-3 text-sm font-medium text-right ${isPositive ? 'text-emerald-600' : 'text-rose-600'}`}>
                                  {priceChange >= 0 ? '+' : ''}{priceChange.toFixed(2)}%
                                </td>
                                <td className={`px-4 py-3 text-sm font-medium text-right ${isPositive ? 'text-emerald-600' : 'text-rose-600'}`}>
                                  {dollarYield >= 0 ? '+' : ''}{formatCurrency(dollarYield)}
                                </td>
                                <td className="px-4 py-3 text-sm font-medium text-right text-slate-900">{formatCurrency(purchase.currentValue)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {Object.values(port.assetsMap).sort((a, b) => b.currentValue - a.currentValue).map((assetItem, aIndex) => (
                        <div key={aIndex} className="border border-slate-200 rounded-lg overflow-hidden">
                          <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800 text-lg">{assetItem.symbol}</span>
                            <div className="flex flex-wrap items-center gap-4 text-sm">
                              <span className="text-slate-600">Invested: <span className="font-medium text-slate-900">{formatCurrency(assetItem.invested)}</span></span>
                              <span className="text-slate-600">Value: <span className="font-medium text-blue-600">{formatCurrency(assetItem.currentValue)}</span></span>
                              <span className={`font-medium ${(assetItem.currentValue - assetItem.invested) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                Yield: {formatCurrency(assetItem.currentValue - assetItem.invested)}
                              </span>
                            </div>
                          </div>
                          <div className="p-0">
                            <div className="overflow-x-auto">
                              <table className="min-w-full divide-y divide-slate-100">
                                <thead className="bg-white">
                                  <tr>
                                    <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">Date</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">Shares</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">Purchase $</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">Purchase Value</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">% Change</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">Current Value</th>
                                  </tr>
                                </thead>
                                <tbody className="bg-white divide-y divide-slate-50">
                                  {assetItem.purchases.map((purchase, idx) => {
                                    const priceChange = purchase.priceUSD > 0 ? ((purchase.effectivePriceUSD - purchase.priceUSD) / purchase.priceUSD) * 100 : 0;
                                    return (
                                      <tr key={idx} className="hover:bg-slate-50">
                                        <td className="px-4 py-2 text-sm text-slate-700 whitespace-nowrap">{purchase.date}</td>
                                        <td className="px-4 py-2 text-sm text-slate-600 text-right">{purchase.shares.toLocaleString()}</td>
                                        <td className="px-4 py-2 text-sm text-slate-600 text-right">{formatCurrency(purchase.priceUSD)}</td>
                                        <td className="px-4 py-2 text-sm text-slate-600 text-right">{formatCurrency(purchase.shares * purchase.priceUSD)}</td>
                                        <td className={`px-4 py-2 text-sm font-medium text-right ${priceChange >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                          {priceChange >= 0 ? '+' : ''}{priceChange.toFixed(2)}%
                                        </td>
                                        <td className="px-4 py-2 text-sm font-medium text-right text-slate-900">{formatCurrency(purchase.currentValue)}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Asset Distribution Pie Chart */}
            {realPortfolioData && realPortfolioData.assets && realPortfolioData.assets.length > 0 && (
              <div className="bg-white p-2 rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="h-[400px]">
                  <ReactECharts 
                    option={getAssetPieOption()} 
                    style={{ height: '100%', width: '100%' }}
                  />
                </div>
              </div>
            )}

            {/* Assets Table */}
            {realPortfolioData?.assets?.map((asset, index) => (
              <div key={index} className="bg-white rounded-lg shadow-md overflow-hidden">
                {/* Asset Header */}
                <div className="p-4 border-b border-gray-200 bg-gray-50">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-4">
                      <div className="text-lg font-semibold text-gray-900">{asset.symbol}</div>
                      {asset.isPriceMissing || (!asset.currentPrice && !asset.currentPriceUSD) ? (
                        <span className="px-2 py-1 rounded text-xs font-medium bg-amber-100 text-amber-800 flex items-center space-x-1" title={`Market price unavailable (Error: ${asset.priceError || '0 values returned'}). Falling back to average historical purchase price.`}>
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                          <span>{formatCurrency(asset.averageCostBasis || 0)} (Fallback)</span>
                        </span>
                      ) : (
                        <span className="px-2 py-1 rounded text-xs font-medium bg-blue-100 text-blue-800">
                          {formatAssetCurrency(asset.currentPrice || 0, asset.currency)}
                        </span>
                      )}
                      <div className="text-sm text-gray-600">
                        Total Shares: {asset.totalShares.toLocaleString()}
                      </div>
                      <div className="text-sm text-gray-600">
                        Total Invested: {formatCurrency(asset.totalInvested)}
                      </div>
                      <div className={`text-sm font-medium ${(asset.currentValue - asset.totalInvested) >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                        Total Yield: {formatCurrency(asset.currentValue - asset.totalInvested)}
                      </div>
                    </div>
                    <div className="flex items-center space-x-4">
                      <div>
                        <div className="text-sm text-gray-500 flex items-center space-x-2">
                          <span>CAGR Type</span>
                          {reSimulatingAssets.has(asset.symbol) && (
                            <span className="text-xs text-blue-600 flex items-center">
                              <svg className="animate-spin h-3 w-3 mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                              </svg>
                              Simulating...
                            </span>
                          )}
                        </div>
                        <select
                          value={cagrTypes[asset.symbol] || '5Y'}
                          onChange={(e) => {
                            const newCagrType = e.target.value;
                            updateCagrTypes({
                              ...cagrTypes,
                              [asset.symbol]: newCagrType
                            });
                            // Trigger re-simulation with new CAGR type
                            const currentMonthlyDeposits = monthlyDeposits[asset.symbol] || [];
                            const currentOneTimeDeposit = oneTimeDeposits[asset.symbol] || null;
                            reSimulateAsset(asset, newCagrType, currentMonthlyDeposits, currentOneTimeDeposit);
                          }}
                          disabled={reSimulatingAssets.has(asset.symbol)}
                          className="text-sm border border-gray-300 rounded px-2 py-1 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <option value="5Y">5Y ({((asset.cagr5Y || 0) * 100).toFixed(2)}%)</option>
                          <option value="10Y">10Y ({((asset.cagr10Y || 0) * 100).toFixed(2)}%)</option>
                          <option value="Blended">Blended ({((asset.cagrBlended || 0) * 100).toFixed(2)}%)</option>
                        </select>
                      </div>
                      <div>
                        <div className="text-sm text-gray-500">Simulation Deposit</div>
                        <div className="text-sm font-medium text-green-600">
                          {formatCurrency(asset.currentValue)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* One-Time Deposit Section */}
                <OneTimeDepositInput
                  key={`one-time-${asset.symbol}-${oneTimeDeposits[asset.symbol]?.date || 'none'}`}
                  asset={asset}
                  oneTimeDeposit={oneTimeDeposits[asset.symbol] || null}
                  onSet={(deposit) => {
                    updateOneTimeDeposits({
                      ...oneTimeDeposits,
                      [asset.symbol]: deposit
                    });
                    // Trigger re-simulation with updated deposit
                    const currentCagrType = cagrTypes[asset.symbol] || '5Y';
                    const currentMonthlyDeposits = monthlyDeposits[asset.symbol] || [];
                    reSimulateAsset(asset, currentCagrType, currentMonthlyDeposits, deposit);
                  }}
                  onRemove={() => {
                    const updated = { ...oneTimeDeposits };
                    delete updated[asset.symbol];
                    updateOneTimeDeposits(updated);
                    // Trigger re-simulation without the deposit
                    const currentCagrType = cagrTypes[asset.symbol] || '5Y';
                    const currentMonthlyDeposits = monthlyDeposits[asset.symbol] || [];
                    reSimulateAsset(asset, currentCagrType, currentMonthlyDeposits, null);
                  }}
                />

                {/* Monthly Deposits Section */}
                <MonthlyDepositInput 
                  key={`monthly-${asset.symbol}-${(monthlyDeposits[asset.symbol] || []).length}`}
                  asset={asset}
                  monthlyDeposits={monthlyDeposits[asset.symbol] || []}
                  formatCurrency={formatCurrency}
                  onAdd={(deposit) => {
                    const currentDeposits = monthlyDeposits[asset.symbol] || [];
                    const updatedDeposits = [...currentDeposits, deposit];
                    updateMonthlyDeposits({
                      ...monthlyDeposits,
                      [asset.symbol]: updatedDeposits
                    });
                    // Trigger re-simulation with updated deposits
                    const currentCagrType = cagrTypes[asset.symbol] || '5Y';
                    const currentOneTimeDeposit = oneTimeDeposits[asset.symbol] || null;
                    reSimulateAsset(asset, currentCagrType, updatedDeposits, currentOneTimeDeposit);
                  }}
                  onRemove={(depositId) => {
                    const currentDeposits = monthlyDeposits[asset.symbol] || [];
                    const updatedDeposits = currentDeposits.filter(d => d.id !== depositId);
                    const updated = { ...monthlyDeposits };
                    if (updatedDeposits.length > 0) {
                      updated[asset.symbol] = updatedDeposits;
                    } else {
                      // Explicitly delete the key instead of setting to undefined
                      delete updated[asset.symbol];
                    }
                    updateMonthlyDeposits(updated);
                    // Trigger re-simulation with updated deposits
                    const currentCagrType = cagrTypes[asset.symbol] || '5Y';
                    const currentOneTimeDeposit = oneTimeDeposits[asset.symbol] || null;
                    reSimulateAsset(asset, currentCagrType, updatedDeposits.length > 0 ? updatedDeposits : [], currentOneTimeDeposit);
                  }}
                />

                {/* Purchase History Table */}
                <div className="p-4">
                  <h4 className="text-sm font-medium text-gray-700 mb-3">Purchase History</h4>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Date</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Portfolio</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Shares</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Purchase Price $</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">% Change</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">$ Yield</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-gray-200">
                        {asset.purchases.map((purchase, pIndex) => {
                          // Calculate percentage change and dollar yield using actual current price in USD
                          // Fallback dynamically from native price if currentPriceUSD doesn't exist on cached data
                          const currentPriceNative = asset.currentPrice || 0;
                          const currentPriceUSD = asset.currentPriceUSD !== undefined 
                            ? asset.currentPriceUSD 
                            : (currentPriceNative * getUsdRate(asset.currency));
                          // Calculate performance metrics
                          
                          const priceChange = purchase.priceUSD > 0 ? ((currentPriceUSD - purchase.priceUSD) / purchase.priceUSD) * 100 : 0;
                          const dollarYield = (currentPriceUSD - purchase.priceUSD) * purchase.shares;
                          const isPositive = priceChange >= 0;
                          
                          return (
                            <tr key={pIndex}>
                              <td className="px-3 py-2 text-sm text-gray-900">{purchase.date}</td>
                              <td className="px-3 py-2 text-sm text-gray-500 font-medium">{purchase.portfolio}</td>
                              <td className="px-3 py-2 text-sm text-gray-500">{purchase.shares.toLocaleString()}</td>
                              <td className="px-3 py-2 text-sm text-gray-500">{formatCurrency(purchase.priceUSD)}</td>
                              <td className={`px-3 py-2 text-sm font-medium ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                                {priceChange >= 0 ? '+' : ''}{priceChange.toFixed(2)}%
                              </td>
                              <td className={`px-3 py-2 text-sm font-medium ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                                {dollarYield >= 0 ? '+' : ''}{formatCurrency(dollarYield)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

              </div>
            ))}
          </div>
        )}
        </div>
      )}

      {/* Instructions */}
      {!realPortfolioData && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-6">
          <h3 className="text-lg font-semibold text-yellow-800 mb-2">
            Get Started
          </h3>
          <p className="text-yellow-700">
            Click "Sync from Google Sheets" to load your real portfolio data. 
            This will fetch your actual holdings and current market data.
          </p>
        </div>
      )}
    </div>
  );
} 