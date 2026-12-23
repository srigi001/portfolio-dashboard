import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import ReactECharts from 'echarts-for-react';
import { fetchPortfolioData } from '../utils/googleSheets';
import { fetchBatchAssetHistory, computeMetricsFromHistory } from '../utils/calcMetrics';
import { supabase } from '../utils/supabaseClient';
import { BACKEND_API_BASE, OWNER_EMAIL } from '../utils/config';
import {
  getCurrentMonthStart,
  safeJsonParse,
  safeStorageSet,
  calculateAssetPostTaxValue,
  getEffectiveDepositsForAsset,
  buildAssetSimulationPayload,
  calculateHistoricalPortfolioValue,
  buildCombinedSimulationOption,
  buildDistributionPieOption,
} from '../utils/realPortfolioUtils';
import {
  OneTimeDepositInput,
  MonthlyDepositInput,
} from './real-portfolio/DepositInputs';
import AnalyticsSection from './real-portfolio/AnalyticsSection';

const GOOGLE_SHEETS_RANGE = 'Universal!G:N';

const USER_CACHE_KEYS = [
  'realPortfolioData',
  'assetSimulations',
  'cagrTypes',
  'selectedAssets',
  'allAssetSimulations',
  'monthlyDeposits',
  'oneTimeDeposits',
  'googleSheetsId',
  'priceHistory',
  'ilsExchangeRate',
  'gbpExchangeRate',
  'viewMode',
  'portfolioViewMode',
];

const LOADING_CHART_OPTION = {
  title: {
    text: 'Simulating Assets...',
    left: 'center',
    top: '45%',
    textStyle: { color: '#6b7280', fontSize: 16, fontWeight: 'normal' },
  },
  xAxis: { show: false, type: 'category', data: [] },
  yAxis: { show: false, type: 'value' },
  grid: { show: false },
  series: [],
};

function cleanMonthlyDepositsMap(raw) {
  const cleaned = {};
  if (!raw || typeof raw !== 'object') return cleaned;
  Object.keys(raw).forEach((symbol) => {
    if (Array.isArray(raw[symbol]) && raw[symbol].length > 0) {
      cleaned[symbol] = raw[symbol];
    }
  });
  return cleaned;
}

function cleanOneTimeDepositsMap(raw) {
  const cleaned = {};
  if (!raw || typeof raw !== 'object') return cleaned;
  Object.keys(raw).forEach((symbol) => {
    if (raw[symbol]?.date && raw[symbol]?.amount) {
      cleaned[symbol] = raw[symbol];
    }
  });
  return cleaned;
}

export default function RealPortfolioPage({ user }) {
  const getUserKey = useCallback(
    (key) => `realPortfolio_${user?.id || 'anonymous'}_${key}`,
    [user?.id]
  );

  const [isSyncing, setIsSyncing] = useState(false);
  const [isFetchingRates, setIsFetchingRates] = useState(false);
  const [syncStatus, setSyncStatus] = useState('');

  const [realPortfolioData, setRealPortfolioData] = useState(() =>
    safeJsonParse(localStorage.getItem(getUserKey('realPortfolioData')), null)
  );
  const [reSimulatingAssets, setReSimulatingAssets] = useState(new Set());
  const [cagrTypes, setCagrTypes] = useState(() =>
    safeJsonParse(localStorage.getItem(getUserKey('cagrTypes')), {})
  );
  const [monthlyDeposits, setMonthlyDeposits] = useState(() =>
    cleanMonthlyDepositsMap(
      safeJsonParse(localStorage.getItem(getUserKey('monthlyDeposits')), {})
    )
  );
  const [oneTimeDeposits, setOneTimeDeposits] = useState(() =>
    cleanOneTimeDepositsMap(
      safeJsonParse(localStorage.getItem(getUserKey('oneTimeDeposits')), {})
    )
  );
  const [selectedAssets, setSelectedAssets] = useState(() =>
    safeJsonParse(localStorage.getItem(getUserKey('selectedAssets')), {})
  );
  const [combinedSimulation, setCombinedSimulation] = useState(null);
  const [allAssetSimulations, setAllAssetSimulations] = useState(() =>
    safeJsonParse(localStorage.getItem(getUserKey('allAssetSimulations')), {})
  );
  const [isSimulatingAll, setIsSimulatingAll] = useState(false);
  const [priceHistory, setPriceHistory] = useState(() =>
    safeJsonParse(localStorage.getItem(getUserKey('priceHistory')), {})
  );
  const [ilsExchangeRate, setIlsExchangeRate] = useState(() => {
    const cached = localStorage.getItem(getUserKey('ilsExchangeRate'));
    const parsed = cached ? parseFloat(cached) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  });
  const [gbpExchangeRate, setGbpExchangeRate] = useState(() => {
    const cached = localStorage.getItem(getUserKey('gbpExchangeRate'));
    const parsed = cached ? parseFloat(cached) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  });
  const [viewMode, setViewMode] = useState('analytics');
  const [portfolioViewMode, setPortfolioViewMode] = useState(
    () => localStorage.getItem(getUserKey('portfolioViewMode')) || 'flat'
  );
  const [googleSheetsId, setGoogleSheetsId] = useState(
    () => localStorage.getItem(getUserKey('googleSheetsId')) || ''
  );

  // Guard against repeated auto-resimulation loops
  const autoReSimAttemptedRef = useRef(false);

  const saveToLocalStorage = useCallback(
    (key, data) => {
      safeStorageSet(getUserKey(key), data);
    },
    [getUserKey]
  );

  const updateViewMode = (mode) => {
    setViewMode(mode);
    saveToLocalStorage('viewMode', mode);
  };

  const updatePortfolioViewMode = (mode) => {
    setPortfolioViewMode(mode);
    saveToLocalStorage('portfolioViewMode', mode);
  };

  const updateRealPortfolioData = (data) => {
    setRealPortfolioData(data);
    saveToLocalStorage('realPortfolioData', data);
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

  const saveGoogleSheetsId = (id) => {
    setGoogleSheetsId(id);
    safeStorageSet(getUserKey('googleSheetsId'), id);
  };

  const isRealSupabaseUser = Boolean(
    user?.id && user.id !== 'mock-user' && user.id !== 'local-user' && user.id !== 'anonymous'
  );

  const loadDepositsFromSupabase = useCallback(async () => {
    if (!isRealSupabaseUser) {
      return { monthlyDeposits: {}, oneTimeDeposits: {} };
    }
    try {
      const {
        data: { user: currentUser },
      } = await supabase.auth.getUser();
      if (currentUser?.user_metadata) {
        return {
          monthlyDeposits: cleanMonthlyDepositsMap(
            currentUser.user_metadata.monthlyDeposits
          ),
          oneTimeDeposits: cleanOneTimeDepositsMap(
            currentUser.user_metadata.oneTimeDeposits
          ),
        };
      }
    } catch (err) {
      console.error('Failed to load deposits from Supabase:', err);
    }
    return { monthlyDeposits: {}, oneTimeDeposits: {} };
  }, [isRealSupabaseUser]);

  const saveDepositsToSupabase = useCallback(
    async (nextMonthly, nextOneTime) => {
      if (!isRealSupabaseUser) return;
      try {
        const { error } = await supabase.auth.updateUser({
          data: {
            monthlyDeposits: nextMonthly,
            oneTimeDeposits: nextOneTime,
          },
        });
        if (error) {
          console.error('Failed to save deposits to Supabase:', error);
        }
      } catch (err) {
        console.error('Exception saving deposits to Supabase:', err);
      }
    },
    [isRealSupabaseUser]
  );

  // Load user-specific data when user changes
  useEffect(() => {
    if (!user) return;
    let active = true;

    const loadUserData = async () => {
      const supabaseDeposits = await loadDepositsFromSupabase();
      if (!active) return;

      const cachedData = safeJsonParse(localStorage.getItem(getUserKey('realPortfolioData')), null);
      const cachedCagrTypes = safeJsonParse(localStorage.getItem(getUserKey('cagrTypes')), null);
      const cachedSelected = safeJsonParse(localStorage.getItem(getUserKey('selectedAssets')), null);
      const cachedAllSims = safeJsonParse(localStorage.getItem(getUserKey('allAssetSimulations')), null);
      const cachedMonthly = cleanMonthlyDepositsMap(
        safeJsonParse(localStorage.getItem(getUserKey('monthlyDeposits')), {})
      );
      const cachedOneTime = cleanOneTimeDepositsMap(
        safeJsonParse(localStorage.getItem(getUserKey('oneTimeDeposits')), {})
      );
      const cachedSheetsId = localStorage.getItem(getUserKey('googleSheetsId'));

      if (cachedData) setRealPortfolioData(cachedData);
      if (cachedCagrTypes) setCagrTypes(cachedCagrTypes);
      if (cachedSelected) setSelectedAssets(cachedSelected);
      if (cachedAllSims) setAllAssetSimulations(cachedAllSims);
      if (cachedSheetsId) setGoogleSheetsId(cachedSheetsId);

      const finalMonthly =
        Object.keys(supabaseDeposits.monthlyDeposits).length > 0
          ? supabaseDeposits.monthlyDeposits
          : cachedMonthly;
      const finalOneTime =
        Object.keys(supabaseDeposits.oneTimeDeposits).length > 0
          ? supabaseDeposits.oneTimeDeposits
          : cachedOneTime;

      setMonthlyDeposits(finalMonthly);
      saveToLocalStorage('monthlyDeposits', finalMonthly);
      setOneTimeDeposits(finalOneTime);
      saveToLocalStorage('oneTimeDeposits', finalOneTime);
    };

    loadUserData();
    return () => {
      active = false;
    };
  }, [user, getUserKey, loadDepositsFromSupabase, saveToLocalStorage]);

  const updateMonthlyDeposits = async (deposits) => {
    const cleaned = cleanMonthlyDepositsMap(deposits);
    setMonthlyDeposits(cleaned);
    saveToLocalStorage('monthlyDeposits', cleaned);
    await saveDepositsToSupabase(cleaned, oneTimeDeposits);
  };

  const updateOneTimeDeposits = async (deposits) => {
    const cleaned = cleanOneTimeDepositsMap(deposits);
    setOneTimeDeposits(cleaned);
    saveToLocalStorage('oneTimeDeposits', cleaned);
    await saveDepositsToSupabase(monthlyDeposits, cleaned);
  };

  const handleIlsExchangeRateChange = (value) => {
    const rate = parseFloat(value) || 0;
    setIlsExchangeRate(rate);
    safeStorageSet(getUserKey('ilsExchangeRate'), rate.toString());
  };

  const handleGbpExchangeRateChange = (value) => {
    const rate = parseFloat(value) || 0;
    setGbpExchangeRate(rate);
    safeStorageSet(getUserKey('gbpExchangeRate'), rate.toString());
  };

  // Returns freshly fetched rates so syncGoogleSheets doesn't read stale closure state
  const handleFetchRates = async () => {
    setIsFetchingRates(true);
    try {
      const res = await fetch('https://api.exchangerate-api.com/v4/latest/USD');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      let fetchedIls = ilsExchangeRate;
      let fetchedGbp = gbpExchangeRate;

      if (data?.rates?.ILS) {
        fetchedIls = parseFloat(data.rates.ILS.toFixed(4));
        handleIlsExchangeRateChange(fetchedIls);
      }
      if (data?.rates?.GBP) {
        fetchedGbp = parseFloat((1 / data.rates.GBP).toFixed(4));
        handleGbpExchangeRateChange(fetchedGbp);
      }
      return { ilsRate: fetchedIls, gbpRate: fetchedGbp };
    } catch (error) {
      console.error('Failed to fetch live exchange rates:', error);
      return { ilsRate: ilsExchangeRate, gbpRate: gbpExchangeRate };
    } finally {
      setIsFetchingRates(false);
    }
  };

  const getUsdRate = useCallback(
    (currency, overrides = null) => {
      const ils = overrides ? overrides.ilsRate : ilsExchangeRate;
      const gbp = overrides ? overrides.gbpRate : gbpExchangeRate;
      if (currency === 'ILS') return ils > 0 ? 1 / ils : 0.2933;
      if (currency === 'GBP') return gbp > 0 ? gbp : 1.27;
      return 1.0;
    },
    [ilsExchangeRate, gbpExchangeRate]
  );

  const computePortfoliosFromAssets = useCallback(
    (assetsList) => {
      if (!assetsList?.length) return [];
      const portMap = {};

      assetsList.forEach((asset) => {
        (asset.purchases || []).forEach((purchase) => {
          const portName = purchase.portfolio || 'Default';
          if (!portMap[portName]) {
            portMap[portName] = {
              name: portName,
              totalInvested: 0,
              currentValue: 0,
              assetsMap: {},
              allPurchases: [],
            };
          }

          if (!portMap[portName].assetsMap[asset.symbol]) {
            portMap[portName].assetsMap[asset.symbol] = {
              symbol: asset.symbol,
              currency: asset.currency,
              shares: 0,
              invested: 0,
              currentValue: 0,
              purchases: [],
            };
          }

          const currentPriceNative = asset.currentPrice || 0;
          const currentPriceUSD =
            asset.currentPriceUSD !== undefined
              ? asset.currentPriceUSD
              : currentPriceNative * getUsdRate(asset.currency);

          const effectivePriceUSD = currentPriceUSD || purchase.priceUSD;
          const purchaseCurrentValue = effectivePriceUSD * purchase.shares;

          const purchaseWithAsset = {
            ...purchase,
            assetSymbol: asset.symbol,
            currentValue: purchaseCurrentValue,
            effectivePriceUSD,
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

      Object.values(portMap).forEach((port) => {
        port.allPurchases.sort((a, b) => new Date(a.date) - new Date(b.date));
      });

      return Object.values(portMap).sort((a, b) => b.currentValue - a.currentValue);
    },
    [getUsdRate]
  );

  const portfoliosData = useMemo(
    () => computePortfoliosFromAssets(realPortfolioData?.assets),
    [realPortfolioData, computePortfoliosFromAssets]
  );

  const simulateAllAssets = useCallback(
    async (assets) => {
      setIsSimulatingAll(true);
      let allSimulations = {};
      const ports = computePortfoliosFromAssets(assets);

      const items = assets.map((asset) => {
        const { monthlyDepositsList, oneTimeDepositsList } =
          getEffectiveDepositsForAsset({
            symbol: asset.symbol,
            portfoliosData: ports,
            monthlyDepositsMap: monthlyDeposits,
            oneTimeDepositsMap: oneTimeDeposits,
          });
        return {
          key: asset.symbol,
          payload: buildAssetSimulationPayload({
            asset,
            cagrType: cagrTypes[asset.symbol] || '5Y',
            monthlyDepositsList,
            oneTimeDepositsList,
          }),
        };
      });

      let batchSucceeded = false;
      try {
        const res = await fetch(`${BACKEND_API_BASE}/api/simulate/batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        });
        if (res.ok) {
          const data = await res.json();
          allSimulations = data.results || {};
          batchSucceeded = true;
        }
      } catch (err) {
        console.warn('Batch simulation unavailable, falling back to single requests:', err);
      }

      if (!batchSucceeded) {
        for (const item of items) {
          try {
            const response = await fetch(`${BACKEND_API_BASE}/api/simulate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(item.payload),
            });
            if (!response.ok) {
              throw new Error(`HTTP ${response.status} ${response.statusText}`);
            }
            allSimulations[item.key] = await response.json();
          } catch (error) {
            console.warn(`Simulation error for ${item.key}:`, error);
          }
        }
      }

      updateAllAssetSimulations(allSimulations);
      setIsSimulatingAll(false);

      const autoSelected = {};
      assets.forEach((asset) => {
        autoSelected[asset.symbol] = true;
      });
      updateSelectedAssets(autoSelected);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cagrTypes, monthlyDeposits, oneTimeDeposits, computePortfoliosFromAssets]
  );

  const reSimulateAsset = async (
    asset,
    newCagrType = null,
    overrideMonthlyMap = null,
    overrideOneTimeMap = null
  ) => {
    if (reSimulatingAssets.has(asset.symbol)) return;
    setReSimulatingAssets((prev) => new Set(prev).add(asset.symbol));

    try {
      const { monthlyDepositsList, oneTimeDepositsList } =
        getEffectiveDepositsForAsset({
          symbol: asset.symbol,
          portfoliosData,
          monthlyDepositsMap: overrideMonthlyMap ?? monthlyDeposits,
          oneTimeDepositsMap: overrideOneTimeMap ?? oneTimeDeposits,
        });

      const payload = buildAssetSimulationPayload({
        asset,
        cagrType: newCagrType || cagrTypes[asset.symbol] || '5Y',
        monthlyDepositsList,
        oneTimeDepositsList,
      });

      const response = await fetch(`${BACKEND_API_BASE}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      const result = await response.json();

      setAllAssetSimulations((prev) => {
        const updated = { ...prev, [asset.symbol]: result };
        saveToLocalStorage('allAssetSimulations', updated);
        return updated;
      });
    } catch (error) {
      console.error(`Re-simulation error for ${asset.symbol}:`, error);
    } finally {
      setReSimulatingAssets((prev) => {
        const next = new Set(prev);
        next.delete(asset.symbol);
        return next;
      });
    }
  };

  const reSimulatePortfolioAssets = async (
    port,
    overrideMonthlyMap = null,
    overrideOneTimeMap = null
  ) => {
    const symbols = Object.keys(port.assetsMap || {});
    const affectedAssets = (realPortfolioData?.assets || []).filter((a) =>
      symbols.includes(a.symbol)
    );
    await Promise.all(
      affectedAssets.map((asset) =>
        reSimulateAsset(asset, null, overrideMonthlyMap, overrideOneTimeMap)
      )
    );
  };

  const syncGoogleSheets = async () => {
    if (!googleSheetsId) {
      setSyncStatus('❌ Please enter your Google Sheets ID first');
      return;
    }

    setIsSyncing(true);
    setSyncStatus('🔄 Fetching live exchange rates...');
    const liveRates = await handleFetchRates();

    setSyncStatus('🔄 Syncing with Google Sheets...');

    try {
      const customRates = {
        ilsRate: liveRates.ilsRate > 0 ? liveRates.ilsRate : undefined,
        gbpRate: liveRates.gbpRate > 0 ? liveRates.gbpRate : undefined,
      };
      const assets = await fetchPortfolioData(
        googleSheetsId,
        GOOGLE_SHEETS_RANGE,
        customRates
      );

      setSyncStatus(`🔄 Fetching market data for ${assets.length} assets...`);
      const { historyBySymbol, errorsBySymbol } = await fetchBatchAssetHistory(
        assets.map((a) => a.symbol)
      );

      const assetsWithData = assets.map((asset) => {
        const points = historyBySymbol[asset.symbol];
        if (points && points.length > 0) {
          try {
            const metrics = computeMetricsFromHistory(asset.symbol, points);
            return {
              ...asset,
              cagr5Y: metrics.cagr5Y,
              cagr10Y: metrics.cagr10Y,
              cagrBlended: metrics.cagrBlended,
              volatility5Y: metrics.volatility5Y,
              volatility10Y: metrics.volatility10Y,
              volatilityBlended: metrics.volatilityBlended,
              currentPrice: metrics.currentPrice,
            };
          } catch (err) {
            return {
              ...asset,
              priceError: err?.message || 'Invalid price data',
            };
          }
        }
        return {
          ...asset,
          priceError: errorsBySymbol[asset.symbol] || 'API Timeout or Invalid Ticker',
        };
      });

      setPriceHistory(historyBySymbol);
      saveToLocalStorage('priceHistory', historyBySymbol);

      const assetsWithValues = assetsWithData.map((asset) => {
        const totalInvested =
          Math.round(
            asset.purchases.reduce((sum, p) => sum + p.totalUSD, 0) * 100
          ) / 100;
        const rate = getUsdRate(asset.currency, liveRates);

        const isPriceMissing = !asset.currentPrice || asset.currentPrice <= 0;
        const currentPriceUSD = isPriceMissing
          ? asset.averageCostBasis || 0
          : asset.currentPrice * rate;

        const currentValue =
          Math.round(currentPriceUSD * asset.totalShares * 100) / 100;

        return {
          ...asset,
          totalInvested,
          currentValue,
          currentPriceUSD,
          isPriceMissing,
        };
      });

      const totalPortfolioValue =
        Math.round(
          assetsWithValues.reduce((sum, a) => sum + a.currentValue, 0) * 100
        ) / 100;

      updateRealPortfolioData({
        assets: assetsWithValues,
        totalValue: totalPortfolioValue,
        lastSync: new Date().toISOString(),
      });

      setCombinedSimulation(null);
      autoReSimAttemptedRef.current = false;
      await simulateAllAssets(assetsWithValues);

      setSyncStatus('✅ Sync completed successfully!');
    } catch (error) {
      console.error('Sync failed:', error);
      setSyncStatus(`❌ Sync failed: ${error.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Combine per-asset simulations whenever selection or simulation results change
  useEffect(() => {
    const selectedAssetSymbols = Object.keys(selectedAssets).filter(
      (symbol) => selectedAssets[symbol]
    );

    if (selectedAssetSymbols.length === 0) {
      setCombinedSimulation(null);
      return;
    }

    const activeSimRecords = selectedAssetSymbols
      .map((symbol) => ({ symbol, sim: allAssetSimulations[symbol] }))
      .filter((item) => item.sim && Array.isArray(item.sim.months));

    if (activeSimRecords.length === 0) {
      setCombinedSimulation(null);
      return;
    }

    const currentMonthStart = getCurrentMonthStart();
    const uniqueStartDates = [
      ...new Set(activeSimRecords.map((r) => r.sim.simulationStartDate)),
    ];

    if (
      uniqueStartDates.length > 1 ||
      (uniqueStartDates[0] && uniqueStartDates[0] !== currentMonthStart)
    ) {
      if (realPortfolioData?.assets && !isSimulatingAll && !autoReSimAttemptedRef.current) {
        autoReSimAttemptedRef.current = true;
        simulateAllAssets(realPortfolioData.assets);
      }
      return;
    }

    const assetBySymbol = new Map(
      (realPortfolioData?.assets || []).map((a) => [a.symbol, a])
    );
    const months = activeSimRecords[0].sim.months;

    const combinedResult = {
      simulationStartDate: currentMonthStart,
      months,
      mean: [],
      median: [],
      percentile10: [],
      percentile30: [],
      percentile70: [],
      percentile90: [],
      postTaxMean: [],
      postTaxMedian: [],
      postTaxP10: [],
      postTaxP30: [],
      postTaxP70: [],
      postTaxP90: [],
    };

    for (let i = 0; i < months.length; i++) {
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

      for (const { symbol, sim } of activeSimRecords) {
        const asset = assetBySymbol.get(symbol);

        const m = sim.mean?.[i] || 0;
        const med = sim.median?.[i] || 0;
        const p10 = sim.percentile10?.[i] || 0;
        const p30 = (sim.percentile30 ? sim.percentile30[i] : med) || 0;
        const p70 = (sim.percentile70 ? sim.percentile70[i] : med) || 0;
        const p90 = sim.percentile90?.[i] || 0;

        sumMean += m;
        sumMedian += med;
        sumP10 += p10;
        sumP30 += p30;
        sumP70 += p70;
        sumP90 += p90;

        postTaxMean += calculateAssetPostTaxValue(asset, m, sim, i);
        postTaxMedian += calculateAssetPostTaxValue(asset, med, sim, i);
        postTaxP10 += calculateAssetPostTaxValue(asset, p10, sim, i);
        postTaxP30 += calculateAssetPostTaxValue(asset, p30, sim, i);
        postTaxP70 += calculateAssetPostTaxValue(asset, p70, sim, i);
        postTaxP90 += calculateAssetPostTaxValue(asset, p90, sim, i);
      }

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

    setCombinedSimulation(combinedResult);
  }, [selectedAssets, allAssetSimulations, realPortfolioData, isSimulatingAll, simulateAllAssets]);

  const formatAssetCurrency = (value, assetCurrency) => {
    let symbol = '$';
    if (assetCurrency === 'GBP') symbol = '£';
    else if (assetCurrency === 'ILS') symbol = '₪';
    else if (assetCurrency === 'EUR') symbol = '€';
    return `${symbol}${Number(value || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const formatCurrency = useCallback(
    (value) =>
      `$${Number(value || 0).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
    []
  );

  const formatCurrencyBoth = (value) => {
    const usd = formatCurrency(value);
    const rate = ilsExchangeRate > 0 ? ilsExchangeRate : 3.4;
    const ils = `₪${Number((value || 0) * rate).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
    return `${usd} | ${ils}`;
  };

  // Memoized historical curve (O(D * A))
  const selectedSymbols = useMemo(
    () => Object.keys(selectedAssets).filter((s) => selectedAssets[s]),
    [selectedAssets]
  );

  const historicalResult = useMemo(
    () =>
      calculateHistoricalPortfolioValue(
        realPortfolioData?.assets || [],
        priceHistory,
        selectedSymbols,
        getUsdRate
      ),
    [realPortfolioData, priceHistory, selectedSymbols, getUsdRate]
  );

  // Memoized combined chart option
  const combinedChartOption = useMemo(
    () =>
      buildCombinedSimulationOption({
        combinedSimulation,
        historicalResult,
        ilsExchangeRate,
      }),
    [combinedSimulation, historicalResult, ilsExchangeRate]
  );

  const portfolioPieOption = useMemo(
    () =>
      buildDistributionPieOption({
        title: 'Portfolio Distribution',
        subtitle: 'Portfolio Breakdown',
        seriesName: 'Portfolio',
        items: portfoliosData.map((port) => ({
          name: port.name,
          value: port.currentValue,
        })),
        formatCurrency,
      }),
    [portfoliosData, formatCurrency]
  );

  const assetPieOption = useMemo(
    () =>
      buildDistributionPieOption({
        title: 'Asset Distribution',
        subtitle: 'Asset Breakdown',
        seriesName: 'Asset',
        items: (realPortfolioData?.assets || []).map((asset) => ({
          name: asset.symbol,
          value: asset.currentValue,
        })),
        formatCurrency,
      }),
    [realPortfolioData, formatCurrency]
  );

  const handleClearCache = async () => {
    USER_CACHE_KEYS.forEach((key) => {
      try {
        localStorage.removeItem(getUserKey(key));
      } catch {
        // Ignore storage errors
      }
    });

    setRealPortfolioData(null);
    setCagrTypes({});
    setSelectedAssets({});
    setAllAssetSimulations({});
    setMonthlyDeposits({});
    setOneTimeDeposits({});
    setPriceHistory({});
    setIlsExchangeRate(0);
    setGbpExchangeRate(0);
    setGoogleSheetsId('');
    setCombinedSimulation(null);
    autoReSimAttemptedRef.current = false;

    await saveDepositsToSupabase({}, {});
    setSyncStatus('✅ Cache cleared - All deposits and simulations removed');
  };

  // Defense-in-depth owner check (also enforced in App.tsx and backend)
  const isOwner =
    Boolean(user?.email) &&
    user.email.toLowerCase() === OWNER_EMAIL.toLowerCase();

  if (!isOwner) {
    return (
      <div className="p-6">
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <h3 className="text-sm font-medium text-red-800">Access Denied</h3>
          <p className="mt-2 text-sm text-red-700">
            This page is only accessible to the portfolio owner.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Google Sheets Sync Section */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-8 mb-8">
        <h2 className="text-lg font-semibold text-slate-800 mb-2">Google Sheets Sync</h2>
        <p className="text-sm text-slate-500 mb-6">
          All data is automatically saved to your profile and will persist across sessions.
        </p>

        <div className="space-y-6">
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
              onClick={handleClearCache}
              className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700"
            >
              🗑️ Clear Cache
            </button>
          </div>

          {syncStatus && (
            <div className="p-3 bg-gray-100 rounded text-sm">{syncStatus}</div>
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
                  <span>{isFetchingRates ? 'Fetching...' : 'Auto-Fetch Live'}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
            <div className="bg-white border text-center border-slate-200 p-6 rounded-xl shadow-sm relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-1 bg-blue-500" />
              <div className="text-sm font-medium text-slate-500 mb-2">Total Value (USD | ILS)</div>
              <div className="text-2xl font-extrabold text-slate-900 tracking-tight">
                {formatCurrencyBoth(realPortfolioData?.totalValue || 0)}
              </div>
            </div>
            <div className="bg-white border text-center border-slate-200 p-6 rounded-xl shadow-sm relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-1 bg-green-500" />
              <div className="text-sm font-medium text-slate-500 mb-2">Assets</div>
              <div className="text-3xl font-extrabold text-slate-900 tracking-tight">
                {realPortfolioData?.assets?.length || 0}
              </div>
            </div>
            <div className="bg-white border text-center border-slate-200 p-6 rounded-xl shadow-sm relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-1 bg-purple-500" />
              <div className="text-sm font-medium text-slate-500 mb-2">Last Sync</div>
              <div className="text-lg font-bold text-slate-700 mt-2">
                {realPortfolioData?.lastSync
                  ? new Date(realPortfolioData.lastSync).toLocaleString()
                  : 'N/A'}
              </div>
            </div>
          </div>

          {/* View Mode Toggles (underneath Portfolio Overview) */}
          <div className="mt-4 mb-6 border-b border-slate-200">
            <nav className="-mb-px flex space-x-8" aria-label="Tabs">
              <button
                onClick={() => updateViewMode('analytics')}
                className={`${
                  viewMode === 'analytics'
                    ? 'border-blue-500 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'
                } whitespace-nowrap py-4 px-1 border-b-2 font-medium text-sm transition-colors`}
              >
                Analytics
              </button>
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

          {viewMode === 'analytics' ? (
            <div className="space-y-8">
              {/* Combined Simulation Section */}
              <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-8">
                <h2 className="text-xl font-bold text-slate-800 mb-6">
                  Combined Portfolio Simulation
                </h2>

                <div className="mb-6 p-6 bg-slate-50 border border-slate-200 rounded-xl">
                  <h3 className="text-sm font-bold text-slate-700 mb-4 uppercase tracking-wider">
                    Select Assets for Simulation
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {realPortfolioData?.assets?.map((asset) => (
                      <label
                        key={asset.symbol}
                        className="flex items-center space-x-3 p-3 bg-white border border-slate-200 rounded-lg cursor-pointer hover:border-blue-400 hover:shadow-sm transition-all group"
                      >
                        <input
                          type="checkbox"
                          checked={selectedAssets[asset.symbol] || false}
                          onChange={(e) => {
                            updateSelectedAssets({
                              ...selectedAssets,
                              [asset.symbol]: e.target.checked,
                            });
                          }}
                          className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                        />
                        <div className="flex flex-col text-sm">
                          <span className="font-semibold text-slate-800 group-hover:text-blue-700 transition-colors">
                            {asset.symbol}
                          </span>
                          <span className="text-xs text-slate-500">
                            {formatCurrency(asset.currentValue)} • {cagrTypes[asset.symbol] || '5Y'}
                          </span>
                          {reSimulatingAssets.has(asset.symbol) && (
                            <span className="text-xs text-blue-600 mt-1 font-medium">
                              Simulating...
                            </span>
                          )}
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="mb-6 flex justify-end">
                  <div className="text-sm font-medium text-slate-700 bg-slate-100 px-4 py-2 rounded-lg inline-flex items-center space-x-2 border border-slate-200">
                    <span>Selected Value:</span>
                    <span className="text-blue-700 font-bold text-lg">
                      {formatCurrency(
                        selectedSymbols.reduce((sum, symbol) => {
                          const asset = realPortfolioData?.assets?.find(
                            (a) => a.symbol === symbol
                          );
                          return sum + (asset?.currentValue || 0);
                        }, 0)
                      )}
                    </span>
                  </div>
                </div>

                <div className="mt-6">
                  {isSimulatingAll ? (
                    <ReactECharts option={LOADING_CHART_OPTION} style={{ height: '400px' }} />
                  ) : combinedSimulation ? (
                    <ReactECharts option={combinedChartOption} style={{ height: '400px' }} />
                  ) : (
                    <div className="h-96 flex items-center justify-center bg-gray-50 rounded-lg border-2 border-dashed border-gray-300">
                      <div className="text-center">
                        <h3 className="mt-2 text-sm font-medium text-gray-900">
                          Select assets to view simulation
                        </h3>
                        <p className="mt-1 text-sm text-gray-500">
                          Choose one or more assets from the checkboxes above
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <AnalyticsSection
                assets={realPortfolioData?.assets || []}
                priceHistory={priceHistory}
                combinedSimulation={combinedSimulation}
                allAssetSimulations={allAssetSimulations}
                selectedSymbols={selectedSymbols}
                ilsExchangeRate={ilsExchangeRate}
                getUsdRate={getUsdRate}
                formatCurrency={formatCurrency}
                formatCurrencyBoth={formatCurrencyBoth}
              />
            </div>
          ) : viewMode === 'portfolio' ? (
            <div className="space-y-6">
              <div className="bg-white p-2 rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="h-[400px]">
                  <ReactECharts
                    option={portfolioPieOption}
                    style={{ height: '100%', width: '100%' }}
                  />
                </div>
              </div>

              <div className="flex justify-end mb-4">
                <span className="mr-3 text-sm text-slate-600 self-center">
                  Display Format:
                </span>
                <div className="bg-slate-100 p-1 rounded-md inline-flex">
                  <button
                    onClick={() => updatePortfolioViewMode('flat')}
                    className={`px-3 py-1 text-sm rounded ${
                      portfolioViewMode === 'flat'
                        ? 'bg-white shadow text-slate-900 font-medium'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    Flat List
                  </button>
                  <button
                    onClick={() => updatePortfolioViewMode('grouped')}
                    className={`px-3 py-1 text-sm rounded ${
                      portfolioViewMode === 'grouped'
                        ? 'bg-white shadow text-slate-900 font-medium'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    Grouped by Asset
                  </button>
                </div>
              </div>

              {portfoliosData.map((port) => (
                <div
                  key={port.name}
                  className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden"
                >
                  <div className="p-5 border-b border-slate-200 bg-slate-50">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="text-xl font-bold text-slate-800">{port.name}</div>
                      <div className="flex flex-wrap items-center gap-6">
                        <div className="flex flex-col">
                          <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
                            Total Invested
                          </span>
                          <span className="text-sm font-semibold text-slate-700">
                            {formatCurrency(port.totalInvested)}
                          </span>
                        </div>
                        <div className="flex flex-col">
                          <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
                            Current Value
                          </span>
                          <span className="text-sm font-bold text-blue-600">
                            {formatCurrency(port.currentValue)}
                          </span>
                        </div>
                        <div className="flex flex-col">
                          <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
                            Total Yield
                          </span>
                          <span
                            className={`text-sm font-bold ${
                              port.currentValue - port.totalInvested >= 0
                                ? 'text-emerald-600'
                                : 'text-rose-600'
                            }`}
                          >
                            {formatCurrency(port.currentValue - port.totalInvested)} (
                            {port.totalInvested > 0
                              ? (
                                  ((port.currentValue - port.totalInvested) /
                                    port.totalInvested) *
                                  100
                                ).toFixed(2)
                              : '0.00'}
                            %)
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Portfolio-level Future Deposits */}
                  <div className="border-b border-slate-200 bg-white">
                    {Object.keys(port.assetsMap || {}).length > 1 && (
                      <div className="px-4 pt-3 text-xs text-slate-500">
                        Deposits added here are distributed proportionally across this portfolio&apos;s{' '}
                        {Object.keys(port.assetsMap).length} assets when running simulations.
                      </div>
                    )}
                    <OneTimeDepositInput
                      key={`${port.name}-${oneTimeDeposits[port.name]?.date || 'none'}-${oneTimeDeposits[port.name]?.amount || 0}`}
                      oneTimeDeposit={oneTimeDeposits[port.name] || null}
                      formatCurrency={formatCurrency}
                      onSet={(deposit) => {
                        const nextOneTime = {
                          ...oneTimeDeposits,
                          [port.name]: deposit,
                        };
                        updateOneTimeDeposits(nextOneTime);
                        reSimulatePortfolioAssets(port, monthlyDeposits, nextOneTime);
                      }}
                      onRemove={() => {
                        const nextOneTime = { ...oneTimeDeposits };
                        delete nextOneTime[port.name];
                        updateOneTimeDeposits(nextOneTime);
                        reSimulatePortfolioAssets(port, monthlyDeposits, nextOneTime);
                      }}
                    />

                    <MonthlyDepositInput
                      monthlyDeposits={monthlyDeposits[port.name] || []}
                      formatCurrency={formatCurrency}
                      onAdd={(deposit) => {
                        const updatedDeposits = [
                          ...(monthlyDeposits[port.name] || []),
                          deposit,
                        ];
                        const nextMonthly = {
                          ...monthlyDeposits,
                          [port.name]: updatedDeposits,
                        };
                        updateMonthlyDeposits(nextMonthly);
                        reSimulatePortfolioAssets(port, nextMonthly, oneTimeDeposits);
                      }}
                      onRemove={(depositId) => {
                        const updatedDeposits = (monthlyDeposits[port.name] || []).filter(
                          (d) => d.id !== depositId
                        );
                        const nextMonthly = { ...monthlyDeposits };
                        if (updatedDeposits.length > 0) {
                          nextMonthly[port.name] = updatedDeposits;
                        } else {
                          delete nextMonthly[port.name];
                        }
                        updateMonthlyDeposits(nextMonthly);
                        reSimulatePortfolioAssets(port, nextMonthly, oneTimeDeposits);
                      }}
                    />
                  </div>

                  <div className="p-5">
                    {portfolioViewMode === 'flat' ? (
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="min-w-full divide-y divide-slate-200">
                          <thead className="bg-slate-50">
                            <tr>
                              <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Date</th>
                              <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Asset</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase">Shares</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase">Purchase Price $</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase">Purchase Value</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase">% Change</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase">$ Yield</th>
                              <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 uppercase">Current Value</th>
                            </tr>
                          </thead>
                          <tbody className="bg-white divide-y divide-slate-200">
                            {port.allPurchases.map((purchase, idx) => {
                              const priceChange =
                                purchase.priceUSD > 0
                                  ? ((purchase.effectivePriceUSD - purchase.priceUSD) /
                                      purchase.priceUSD) *
                                    100
                                  : 0;
                              const dollarYield =
                                (purchase.effectivePriceUSD - purchase.priceUSD) *
                                purchase.shares;
                              const isPositive = priceChange >= 0;

                              return (
                                <tr key={`${purchase.assetSymbol}-${purchase.date}-${idx}`} className="hover:bg-slate-50">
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
                        {Object.values(port.assetsMap)
                          .sort((a, b) => b.currentValue - a.currentValue)
                          .map((assetItem) => (
                            <div
                              key={assetItem.symbol}
                              className="border border-slate-200 rounded-lg overflow-hidden"
                            >
                              <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <span className="font-semibold text-slate-800 text-lg">{assetItem.symbol}</span>
                                <div className="flex flex-wrap items-center gap-4 text-sm">
                                  <span className="text-slate-600">
                                    Invested: <span className="font-medium text-slate-900">{formatCurrency(assetItem.invested)}</span>
                                  </span>
                                  <span className="text-slate-600">
                                    Value: <span className="font-medium text-blue-600">{formatCurrency(assetItem.currentValue)}</span>
                                  </span>
                                  <span className={`font-medium ${assetItem.currentValue - assetItem.invested >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                    Yield: {formatCurrency(assetItem.currentValue - assetItem.invested)}
                                  </span>
                                </div>
                              </div>
                              <div className="overflow-x-auto">
                                <table className="min-w-full divide-y divide-slate-100">
                                  <thead className="bg-white">
                                    <tr>
                                      <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase">Date</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase">Shares</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase">Purchase $</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase">Purchase Value</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase">% Change</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase">Current Value</th>
                                    </tr>
                                  </thead>
                                  <tbody className="bg-white divide-y divide-slate-50">
                                    {assetItem.purchases.map((purchase, idx) => {
                                      const priceChange =
                                        purchase.priceUSD > 0
                                          ? ((purchase.effectivePriceUSD - purchase.priceUSD) /
                                              purchase.priceUSD) *
                                            100
                                          : 0;
                                      return (
                                        <tr key={`${purchase.date}-${idx}`} className="hover:bg-slate-50">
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
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-6">
              {realPortfolioData?.assets?.length > 0 && (
                <div className="bg-white p-2 rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="h-[400px]">
                    <ReactECharts
                      option={assetPieOption}
                      style={{ height: '100%', width: '100%' }}
                    />
                  </div>
                </div>
              )}

              {realPortfolioData?.assets?.map((asset) => (
                <div
                  key={asset.symbol}
                  className="bg-white rounded-lg shadow-md overflow-hidden"
                >
                  <div className="p-4 border-b border-gray-200 bg-gray-50">
                    <div className="flex items-center justify-between flex-wrap gap-3">
                      <div className="flex items-center space-x-4 flex-wrap">
                        <div className="text-lg font-semibold text-gray-900">{asset.symbol}</div>
                        {asset.isPriceMissing || (!asset.currentPrice && !asset.currentPriceUSD) ? (
                          <span
                            className="px-2 py-1 rounded text-xs font-medium bg-amber-100 text-amber-800"
                            title={`Market price unavailable (${asset.priceError || '0 values returned'}). Falling back to average purchase price.`}
                          >
                            {formatCurrency(asset.averageCostBasis || 0)} (Fallback)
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
                        <div
                          className={`text-sm font-medium ${
                            asset.currentValue - asset.totalInvested >= 0
                              ? 'text-green-600'
                              : 'text-red-600'
                          }`}
                        >
                          Total Yield: {formatCurrency(asset.currentValue - asset.totalInvested)}
                        </div>
                      </div>
                      <div className="flex items-center space-x-4">
                        <div>
                          <div className="text-sm text-gray-500">
                            CAGR Type {reSimulatingAssets.has(asset.symbol) && '(Simulating...)'}
                          </div>
                          <select
                            value={cagrTypes[asset.symbol] || '5Y'}
                            onChange={(e) => {
                              const newCagrType = e.target.value;
                              updateCagrTypes({
                                ...cagrTypes,
                                [asset.symbol]: newCagrType,
                              });
                              reSimulateAsset(asset, newCagrType);
                            }}
                            disabled={reSimulatingAssets.has(asset.symbol)}
                            className="text-sm border border-gray-300 rounded px-2 py-1 disabled:opacity-50"
                          >
                            <option value="5Y">5Y ({((asset.cagr5Y ?? 0) * 100).toFixed(2)}%)</option>
                            <option value="10Y">10Y ({((asset.cagr10Y ?? 0) * 100).toFixed(2)}%)</option>
                            <option value="Blended">Blended ({((asset.cagrBlended ?? 0) * 100).toFixed(2)}%)</option>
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
                            const currentPriceNative = asset.currentPrice || 0;
                            const currentPriceUSD =
                              asset.currentPriceUSD !== undefined
                                ? asset.currentPriceUSD
                                : currentPriceNative * getUsdRate(asset.currency);

                            const priceChange =
                              purchase.priceUSD > 0
                                ? ((currentPriceUSD - purchase.priceUSD) / purchase.priceUSD) * 100
                                : 0;
                            const dollarYield =
                              (currentPriceUSD - purchase.priceUSD) * purchase.shares;
                            const isPositive = priceChange >= 0;

                            return (
                              <tr key={`${purchase.date}-${purchase.portfolio}-${pIndex}`}>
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

      {!realPortfolioData && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-6">
          <h3 className="text-lg font-semibold text-yellow-800 mb-2">Get Started</h3>
          <p className="text-yellow-700">
            Click &quot;Sync from Google Sheets&quot; to load your real portfolio data.
            This will fetch your actual holdings and current market data.
          </p>
        </div>
      )}
    </div>
  );
}