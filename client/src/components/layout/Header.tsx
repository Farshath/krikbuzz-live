import { Link } from 'react-router-dom';
import { CricketIcon } from '../common/CricketIcon';

export function Header() {
  return (
    <header className="border-b border-slate-800/80 bg-navy-900/80">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 sm:px-6">
        <Link
          to="/"
          className="inline-flex items-center gap-2.5 rounded-md text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <CricketIcon className="h-5 w-5" />
          </span>
          <span className="text-lg font-semibold tracking-tight">
            Krikbuzz <span className="text-emerald-400">Live</span>
          </span>
        </Link>

        <span className="rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-xs font-medium text-slate-300">
          Phase 1 Setup
        </span>
      </div>
    </header>
  );
}
