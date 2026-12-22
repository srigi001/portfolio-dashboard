// src/hooks/useSupabasePortfolios.js

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../utils/supabaseClient';
import { USE_GOOGLE_AUTH } from '../utils/config';

const sortByOrder = (list) =>
  [...list].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

const isLocalUser = (user) =>
  !user || user.id === 'local-user' || user.id === 'mock-user';

export function useSupabasePortfolios(user) {
  const [portfolios, setPortfolios] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);

  const fetchSupabasePortfolios = useCallback(async () => {
    if (!user || isLocalUser(user)) return;
    try {
      setIsFetching(true);
      const { data, error } = await supabase
        .from('portfolios')
        .select('*')
        .eq('user_id', user.id)
        .order('order', { ascending: true });

      if (error) {
        console.error('Error fetching portfolios:', error);
        setPortfolios([]);
      } else {
        setPortfolios(sortByOrder(data || []));
      }
    } catch (error) {
      console.error('Error in fetchSupabasePortfolios:', error);
      setPortfolios([]);
    } finally {
      setIsFetching(false);
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }

    if (isLocalUser(user)) {
      try {
        const stored = localStorage.getItem('portfolios');
        if (stored) {
          setPortfolios(sortByOrder(JSON.parse(stored)));
        }
      } catch (error) {
        console.error('Error loading local portfolios:', error);
      }
      setLoading(false);
    } else {
      fetchSupabasePortfolios();
    }
  }, [user, fetchSupabasePortfolios]);

  const savePortfolio = useCallback(
    async (portfolio) => {
      const upsertInList = (prev) => {
        const exists = prev.some((p) => p.id === portfolio.id);
        const next = exists
          ? prev.map((p) => (p.id === portfolio.id ? portfolio : p))
          : [...prev, portfolio];
        return sortByOrder(next);
      };

      if (isLocalUser(user)) {
        try {
          setPortfolios((prev) => {
            const updated = upsertInList(prev);
            localStorage.setItem('portfolios', JSON.stringify(updated));
            return updated;
          });
        } catch (error) {
          console.error('Error saving local portfolio:', error);
        }
        return;
      }

      // Strip any transient UI-only flags before persisting
      const { isSimulating: _isSimulating, ...persistable } = portfolio;

      setPortfolios((prev) => upsertInList(prev));

      try {
        const { error } = await supabase
          .from('portfolios')
          .upsert({ ...persistable, user_id: user.id });

        if (error) {
          console.error('Error saving portfolio:', error);
          await fetchSupabasePortfolios();
        }
      } catch (error) {
        console.error('Error in savePortfolio:', error);
        await fetchSupabasePortfolios();
      }
    },
    [user, fetchSupabasePortfolios]
  );

  const deletePortfolio = useCallback(
    async (id) => {
      if (isLocalUser(user)) {
        try {
          setPortfolios((prev) => {
            const updated = prev.filter((p) => p.id !== id);
            localStorage.setItem('portfolios', JSON.stringify(updated));
            return updated;
          });
        } catch (error) {
          console.error('Error deleting local portfolio:', error);
        }
        return;
      }

      setPortfolios((prev) => prev.filter((p) => p.id !== id));

      try {
        const { error } = await supabase
          .from('portfolios')
          .delete()
          .eq('id', id)
          .eq('user_id', user.id);

        if (error) {
          console.error('Error deleting portfolio:', error);
          await fetchSupabasePortfolios();
        }
      } catch (error) {
        console.error('Error in deletePortfolio:', error);
        await fetchSupabasePortfolios();
      }
    },
    [user, fetchSupabasePortfolios]
  );

  const reorderPortfolios = useCallback(
    async (newList) => {
      if (!user) return;
      const ordered = newList.map((p, idx) => ({ ...p, order: idx }));

      if (!USE_GOOGLE_AUTH || isLocalUser(user)) {
        setPortfolios(ordered);
        try {
          localStorage.setItem('portfolios', JSON.stringify(ordered));
        } catch (error) {
          console.error('Error saving reordered portfolios:', error);
        }
        return;
      }

      setPortfolios(ordered);

      try {
        const toUpsert = ordered.map(({ isSimulating: _isSimulating, ...p }) => ({
          ...p,
          user_id: user.id,
        }));

        const { error } = await supabase.from('portfolios').upsert(toUpsert);

        if (error) {
          console.error('Error reordering portfolios:', error);
          await fetchSupabasePortfolios();
        }
      } catch (error) {
        console.error('Error in reorderPortfolios:', error);
        await fetchSupabasePortfolios();
      }
    },
    [user, fetchSupabasePortfolios]
  );

  return {
    portfolios,
    savePortfolio,
    deletePortfolio,
    reorderPortfolios,
    loading,
    isFetching,
  };
}