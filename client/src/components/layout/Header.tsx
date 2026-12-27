import { LogOut, Radio } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { CricketIcon } from '../common/CricketIcon';

export function Header() {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const isLiveRoute = location.pathname === '/' || location.pathname.startsWith('/match/');

  function handleLogout(): void {
    logout();
    navigate('/');
  }

  return (
    <header className="sticky top-0 z-30 border-b border-border-subtle/90 bg-navy-900/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-1.5 px-2.5 py-2.5 sm:gap-2 sm:px-6 sm:py-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-5">
          <Link
            to="/"
            className="inline-flex min-w-0 items-center gap-1.5 rounded-md text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400 sm:shrink-0 sm:gap-2"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/12 text-emerald-400 sm:h-9 sm:w-9">
              <CricketIcon className="h-4 w-4 sm:h-5 sm:w-5" />
            </span>
            <span className="truncate text-sm font-semibold tracking-tight sm:text-lg">
              Krikbuzz <span className="text-emerald-400">Live</span>
            </span>
          </Link>

          <nav aria-label="Match navigation" className="hidden sm:flex sm:items-center sm:gap-1">
            <Link
              to="/"
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                isLiveRoute
                  ? 'bg-emerald-500/12 text-emerald-300'
                  : 'text-slate-300 hover:bg-navy-850 hover:text-white'
              }`}
            >
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              Live Match
            </Link>
          </nav>
        </div>

        <nav aria-label="Account navigation" className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {isAuthenticated && user ? (
            <>
              <div className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-navy-950/70 px-2.5 py-1.5 sm:gap-2 sm:px-3">
                <span className="max-w-[96px] truncate text-xs font-medium text-white sm:max-w-[180px] sm:text-sm">
                  {user.name}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${
                    user.role === 'admin'
                      ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border border-border-subtle bg-navy-850 text-slate-300'
                  }`}
                >
                  {user.role}
                </span>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Log out"
                className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-navy-850 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 sm:px-3 sm:text-sm"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Log out</span>
              </button>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="inline-flex min-h-[34px] items-center rounded-lg border border-border-subtle bg-transparent px-2 py-1.5 text-xs font-medium whitespace-nowrap text-slate-200 transition-colors hover:border-slate-500 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 min-[360px]:px-3 sm:px-3.5 sm:text-sm"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="inline-flex min-h-[34px] items-center rounded-lg bg-emerald-500 px-2 py-1.5 text-xs font-semibold whitespace-nowrap text-navy-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 min-[360px]:px-3 sm:px-3.5 sm:text-sm"
              >
                Sign up
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
