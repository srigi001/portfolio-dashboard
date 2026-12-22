// src/hooks/useSupabaseUser.js

import { useEffect, useState } from 'react';
import { supabase } from '../utils/supabaseClient';
import { USE_GOOGLE_AUTH } from '../utils/config';

export function useSupabaseUser() {
  const [user, setUser] = useState(() =>
    USE_GOOGLE_AUTH ? null : { id: 'local-user', email: 'local@example.com' }
  );
  const [loading, setLoading] = useState(USE_GOOGLE_AUTH);

  useEffect(() => {
    if (!USE_GOOGLE_AUTH) {
      return;
    }

    let isMounted = true;

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        if (isMounted) {
          setUser(session?.user ?? null);
        }
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
        }
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (isMounted) {
        setUser(session?.user ?? null);
        setLoading(false);
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  return { user, loading };
}
