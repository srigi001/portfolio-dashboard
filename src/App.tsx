import { TrendingUp, LogOut } from 'lucide-react';
import RealPortfolioPage from './components/RealPortfolioPage';
import AccessDeniedPage from './components/AccessDeniedPage';
import { Button } from './components/ui/Button';
import { useSupabaseUser } from './hooks/useSupabaseUser';
import { supabase } from './utils/supabaseClient';
import { USE_GOOGLE_AUTH, API_BASE_URL, OWNER_EMAIL } from './utils/config';

export default function App() {
  const { user: rawUser, loading: userLoading } = useSupabaseUser();
  const user = rawUser as { id?: string; email?: string } | null;

  const handleLogout = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        console.error('Logout error:', error);
        alert('Failed to log out: ' + error.message);
      } else {
        window.location.href = '/';
      }
    } catch (err) {
      console.error('Logout exception:', err);
      const errorMessage =
        err instanceof Error ? err.message : 'Unknown error occurred';
      alert('Failed to log out: ' + errorMessage);
    }
  };

  if (USE_GOOGLE_AUTH && userLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600">
        Loading...
      </div>
    );
  }

  if (USE_GOOGLE_AUTH && !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl shadow-sm p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-4">
            <TrendingUp className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 mb-1">
            Portfolio Dashboard
          </h1>
          <p className="text-sm text-slate-500 mb-6">
            Sign in with your Google account to view and simulate your portfolio.
          </p>
          <Button
            onClick={() =>
              supabase.auth.signInWithOAuth({
                provider: 'google',
                options: {
                  redirectTo: API_BASE_URL,
                  queryParams: {
                    redirect_to: API_BASE_URL,
                  },
                },
              })
            }
            variant="primary"
            className="w-full"
          >
            Sign In with Google
          </Button>
        </div>
      </div>
    );
  }

  const isOwner =
    !USE_GOOGLE_AUTH ||
    (Boolean(user?.email) &&
      user?.email?.toLowerCase() === OWNER_EMAIL.toLowerCase());

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <header className="sticky top-0 z-20 bg-white/90 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-sm">
              <TrendingUp className="w-5 h-5" />
            </div>
            <span className="text-lg font-bold text-slate-900 tracking-tight">
              Portfolio Dashboard
            </span>
          </div>

          {USE_GOOGLE_AUTH && user && (
            <div className="flex items-center gap-3">
              {user.email && (
                <span className="hidden sm:inline-block text-xs font-medium text-slate-600 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-full">
                  {user.email}
                </span>
              )}
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>Log Out</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {isOwner ? (
          <RealPortfolioPage user={user} />
        ) : (
          <AccessDeniedPage userEmail={user?.email} onLogout={handleLogout} />
        )}
      </main>
    </div>
  );
}