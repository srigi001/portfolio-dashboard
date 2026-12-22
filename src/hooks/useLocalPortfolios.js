import { useState, useCallback } from 'react';

export function useLocalPortfolios() {
  const [portfolios, setPortfolios] = useState(() => {
    try {
      const stored = localStorage.getItem('portfolios');
      if (stored) {
        const parsed = JSON.parse(stored);
        return [...parsed].sort((a, b) => (a.order || 0) - (b.order || 0));
      }
    } catch (e) {
      console.error('Failed to parse portfolios from localStorage', e);
    }
    return [];
  });
  const loading = false;

  const savePortfolio = useCallback(async (portfolio) => {
    setPortfolios((prev) => {
      const exists = prev.some((p) => p.id === portfolio.id);
      const updated = exists
        ? prev.map((p) => (p.id === portfolio.id ? portfolio : p))
        : [...prev, portfolio];
      const sorted = [...updated].sort((a, b) => (a.order || 0) - (b.order || 0));
      try {
        localStorage.setItem('portfolios', JSON.stringify(sorted));
      } catch (e) {
        console.error('Failed to save portfolios to localStorage', e);
      }
      return sorted;
    });
  }, []);

  const deletePortfolio = useCallback(async (id) => {
    setPortfolios((prev) => {
      const reindexed = prev
        .filter((p) => p.id !== id)
        .map((p, idx) => ({ ...p, order: idx }));
      try {
        localStorage.setItem('portfolios', JSON.stringify(reindexed));
      } catch (e) {
        console.error('Failed to delete portfolio from localStorage', e);
      }
      return reindexed;
    });
  }, []);

  const reorderPortfolios = useCallback(async (newOrder) => {
    setPortfolios(newOrder);
    try {
      localStorage.setItem('portfolios', JSON.stringify(newOrder));
    } catch (e) {
      console.error('Failed to reorder portfolios in localStorage', e);
    }
  }, []);

  return {
    portfolios,
    savePortfolio,
    deletePortfolio,
    reorderPortfolios,
    loading,
  };
}