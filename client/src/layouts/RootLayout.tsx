import { Outlet, useLocation } from 'react-router-dom';
import { Header } from '../components/layout/Header';

export function RootLayout() {
  const location = useLocation();
  const isAuthPage = location.pathname === '/login' || location.pathname === '/signup';

  return (
    <div className="flex min-h-screen flex-col bg-navy-950 text-slate-50">
      <Header />
      <main
        className={`mx-auto flex w-full max-w-6xl flex-1 flex-col px-3 sm:px-6 ${
          isAuthPage ? 'justify-center py-8 sm:py-12' : 'py-5 sm:py-7'
        }`}
      >
        <Outlet />
      </main>
      <footer className="border-t border-border-subtle/80 bg-navy-950">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-4 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>Krikbuzz Live — Live Cricket Match Centre</span>
          <span>Simulated T20 demo fixture with fictional teams and players</span>
        </div>
      </footer>
    </div>
  );
}
