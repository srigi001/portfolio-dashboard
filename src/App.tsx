import { useState, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import SummaryPage from './components/SummaryPage';
import PortfolioPage from './components/PortfolioPage';
import RealPortfolioPage from './components/RealPortfolioPage';
import AccessDeniedPage from './components/AccessDeniedPage';
import { Button } from './components/ui/Button';
import { useLocalPortfolios } from './hooks/useLocalPortfolios';
import { useSupabaseUser } from './hooks/useSupabaseUser';
import { useSupabasePortfolios } from './hooks/useSupabasePortfolios';
import { supabase } from './utils/supabaseClient';
import { USE_GOOGLE_AUTH, API_BASE_URL, OWNER_EMAIL } from './utils/config';

interface Portfolio {
  id: string;
  name: string;
  allocations: unknown[];
  oneTimeDeposits: unknown[];
  monthlyChanges: unknown[];
  simulationResult: unknown;
  order: number;
  isPension: boolean;
}

export default function App() {
  const localHook = useLocalPortfolios();
  const { user: rawUser, loading: userLoading } = useSupabaseUser();
  const user = rawUser as { id?: string; email?: string } | null;
  const sbHook = useSupabasePortfolios(user);

  const hook = USE_GOOGLE_AUTH ? sbHook : localHook;
  const { portfolios: rawPortfolios, savePortfolio, deletePortfolio, reorderPortfolios, loading } = hook;
  const portfolios = rawPortfolios as Portfolio[];

  const [selectedId, setSelectedId] = useState<string>(() => {
    try {
      return localStorage.getItem('selectedPortfolioId') || 'summary';
    } catch {
      return 'summary';
    }
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('selectedPortfolioId', selectedId);
    } catch {
      // Ignore storage errors
    }
  }, [selectedId]);

  const handleAddPortfolio = () => {
    const id = 'portfolio-' + Date.now();
    const newP: Portfolio = {
      id,
      name: 'New Portfolio',
      allocations: [],
      oneTimeDeposits: [],
      monthlyChanges: [],
      simulationResult: null,
      order: portfolios.length,
      isPension: false,
    };
    savePortfolio(newP);
    setSelectedId(id);
  };

  const handleDeletePortfolio = (id: string) => {
    deletePortfolio(id);
    if (selectedId === id) setSelectedId('summary');
  };

  const handleDuplicatePortfolio = (id: string) => {
    const orig = portfolios.find((p) => p.id === id);
    if (!orig) return;
    const cloned = structuredClone(orig);
    const copy: Portfolio = {
      ...cloned,
      id: 'portfolio-' + Date.now(),
      name: `Copy of ${orig.name}`,
      order: portfolios.length,
    };
    savePortfolio(copy);
    setSelectedId(copy.id);
  };

  const handleRenamePortfolio = (id: string, name: string) => {
    const p = portfolios.find((item) => item.id === id);
    if (!p) return;
    savePortfolio({ ...p, name });
  };

  const handleReorder = (newList: Portfolio[]) => {
    const ordered = newList.map((p, idx) => ({ ...p, order: idx }));
    reorderPortfolios(ordered);
  };

  if (loading || (USE_GOOGLE_AUTH && userLoading)) {
    return (
      <div className="flex h-screen items-center justify-center">
        Loading portfolios...
      </div>
    );
  }

  if (USE_GOOGLE_AUTH && !user) {
    return (
      <div className="flex h-screen items-center justify-center">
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
        >
          Sign In with Google
        </Button>
      </div>
    );
  }

  const active = portfolios.find((p) => p.id === selectedId);
  const isOwner =
    Boolean(user?.email) &&
    user?.email?.toLowerCase() === OWNER_EMAIL.toLowerCase();

  return (
    <div className="flex flex-col h-screen md:flex-row">
      {/* Mobile hamburger button */}
      <div className="md:hidden flex items-center p-2 bg-gray-800 text-white">
        <button
          className="mr-2 p-2 focus:outline-none"
          onClick={() => setSidebarOpen((open) => !open)}
          aria-label="Toggle sidebar"
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <span className="font-bold">Portfolio Dashboard</span>
      </div>

      {/* Sidebar */}
      <div
        className={`z-20 md:static fixed inset-y-0 left-0 transition-transform duration-200 md:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } md:block w-64 bg-gray-800`}
      >
        <Sidebar
          portfolios={portfolios}
          activeId={selectedId}
          onSelect={(id: string) => {
            setSelectedId(id);
            setSidebarOpen(false);
          }}
          onRenamePortfolio={handleRenamePortfolio}
          onAddPortfolio={handleAddPortfolio}
          onDeletePortfolio={handleDeletePortfolio}
          onDuplicatePortfolio={handleDuplicatePortfolio}
          onReorder={handleReorder}
          onLogout={async () => {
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
              const errorMessage = err instanceof Error ? err.message : 'Unknown error occurred';
              alert('Failed to log out: ' + errorMessage);
            }
          }}
          showLogout={Boolean(USE_GOOGLE_AUTH && user)}
          isOwner={isOwner}
        />
      </div>

      {/* Overlay for mobile sidebar */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-40 z-10 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <main className="flex-1 overflow-auto p-2 md:p-6 bg-gray-100">
        {selectedId === 'real-portfolio' ? (
          isOwner ? (
            <RealPortfolioPage user={user} />
          ) : (
            <AccessDeniedPage onRedirect={() => setSelectedId('summary')} />
          )
        ) : selectedId === 'summary' || !active ? (
          <SummaryPage portfolios={portfolios} />
        ) : (
          <PortfolioPage
            portfolio={active}
            updatePortfolio={(updated: Portfolio) =>
              savePortfolio({
                ...updated,
                order: active.order,
                isPension: updated.isPension,
              })
            }
          />
        )}
      </main>
    </div>
  );
}