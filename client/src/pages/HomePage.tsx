import { CheckCircle2, Loader2, Radio, RefreshCw, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CricketIcon } from '../components/common/CricketIcon';
import { useHealthStatus } from '../hooks/useHealthStatus';
import { API_BASE_URL } from '../services/api';

const STATUS_META = {
  checking: {
    label: 'Checking Connection',
    description: 'Verifying reachability with the Krikbuzz Live backend health endpoint.',
    badgeClass: 'border-slate-700 bg-slate-800/70 text-slate-200',
    dotClass: 'bg-slate-400',
    Icon: Loader2,
    iconClass: 'animate-spin text-slate-300',
  },
  connected: {
    label: 'Backend Connected',
    description: 'The backend responded with HTTP 200 and a valid health payload.',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    dotClass: 'bg-emerald-400',
    Icon: CheckCircle2,
    iconClass: 'text-emerald-400',
  },
  unavailable: {
    label: 'Backend Unavailable',
    description: 'Could not verify the backend health endpoint. Ensure the server is running.',
    badgeClass: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
    dotClass: 'bg-rose-400',
    Icon: XCircle,
    iconClass: 'text-rose-400',
  },
} as const;

export function HomePage() {
  const { state, lastChecked, errorMessage, refresh } = useHealthStatus();
  const meta = STATUS_META[state];
  const StatusIcon = meta.Icon;

  return (
    <section
      aria-labelledby="page-heading"
      className="mx-auto w-full max-w-2xl rounded-2xl border border-slate-800 bg-navy-900 p-6 sm:p-8"
    >
      <div className="flex flex-col gap-6">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <CricketIcon className="h-7 w-7" />
          </div>
          <div className="min-w-0">
            <h1
              id="page-heading"
              className="text-2xl font-semibold tracking-tight text-white sm:text-3xl"
            >
              Krikbuzz <span className="text-emerald-400">Live</span>
            </h1>
            <p className="mt-1.5 text-sm leading-6 text-slate-300">
              AI-powered real-time cricket match centre. This initialization view verifies live
              connectivity between the React frontend and Express backend before match features are
              added in upcoming phases.
            </p>
          </div>
        </div>

        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-slate-800 bg-navy-850 p-5"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <StatusIcon className={`h-5 w-5 shrink-0 ${meta.iconClass}`} aria-hidden="true" />
              <div>
                <p className="text-xs font-medium tracking-wider text-slate-400 uppercase">
                  Application Connection Status
                </p>
                <p className="mt-0.5 text-base font-semibold text-white">{meta.label}</p>
              </div>
            </div>

            <span
              className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${meta.badgeClass}`}
            >
              <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} aria-hidden="true" />
              {state === 'checking' ? 'Pending' : state === 'connected' ? 'Healthy' : 'Offline'}
            </span>
          </div>

          <p className="mt-3 text-sm text-slate-300">{meta.description}</p>

          {state === 'unavailable' && errorMessage ? (
            <p className="mt-2 rounded-lg border border-rose-500/20 bg-rose-950/30 px-3 py-2 font-mono text-xs text-rose-200">
              {errorMessage}
            </p>
          ) : null}
        </div>

        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-navy-950/60 p-4">
            <dt className="text-xs font-medium text-slate-400">Backend Health Endpoint</dt>
            <dd className="mt-1 break-all font-mono text-xs text-slate-200">
              GET {API_BASE_URL}/health
            </dd>
          </div>

          <div className="rounded-xl border border-slate-800 bg-navy-950/60 p-4">
            <dt className="text-xs font-medium text-slate-400">Last Checked</dt>
            <dd className="mt-1 font-mono text-xs text-slate-200">
              {lastChecked ? lastChecked.toLocaleTimeString() : 'Waiting for response...'}
            </dd>
          </div>
        </dl>

        <div className="flex flex-col gap-3 border-t border-slate-800 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <Link
            to="/live-test"
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <Radio className="h-4 w-4" aria-hidden="true" />
            Open live stream check
          </Link>

          <button
            type="button"
            onClick={() => void refresh()}
            disabled={state === 'checking'}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-medium text-navy-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 ${state === 'checking' ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {state === 'checking' ? 'Checking...' : 'Refresh connection'}
          </button>
        </div>
      </div>
    </section>
  );
}
