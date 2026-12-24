import { Outlet } from 'react-router-dom';
import { Header } from '../components/layout/Header';

export function RootLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-navy-950 text-slate-50">
      <Header />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-8 sm:px-6 sm:py-12">
        <Outlet />
      </main>
      <footer className="border-t border-slate-800/80">
        <div className="mx-auto flex max-w-5xl flex-col gap-1 px-4 py-4 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>Krikbuzz Live — AccioJob India AI Open Round 2</span>
          <span>Phase 3 — Authentication &amp; Roles</span>
        </div>
      </footer>
    </div>
  );
}
