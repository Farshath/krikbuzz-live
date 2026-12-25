import type { ConnectionUiStatus } from '../../types/match';

interface ConnectionBadgeProps {
  status: ConnectionUiStatus;
  compact?: boolean;
}

const META: Record<
  ConnectionUiStatus,
  { label: string; shortLabel: string; dot: string; badge: string }
> = {
  LIVE: {
    label: 'Live',
    shortLabel: 'Live',
    dot: 'bg-emerald-400',
    badge: 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300',
  },
  CATCHING_UP: {
    label: 'Catching up',
    shortLabel: 'Syncing',
    dot: 'bg-sky-400',
    badge: 'border-sky-500/40 bg-sky-500/12 text-sky-200',
  },
  RECONNECTING: {
    label: 'Reconnecting',
    shortLabel: 'Reconnecting',
    dot: 'bg-amber-400',
    badge: 'border-amber-500/40 bg-amber-500/12 text-amber-200',
  },
  OFFLINE: {
    label: 'Offline - showing last available score',
    shortLabel: 'Offline',
    dot: 'bg-slate-400',
    badge: 'border-slate-600/80 bg-slate-800/80 text-slate-300',
  },
  ERROR: {
    label: 'Connection interrupted',
    shortLabel: 'Interrupted',
    dot: 'bg-rose-400',
    badge: 'border-rose-500/40 bg-rose-500/12 text-rose-200',
  },
};

export function ConnectionBadge({ status, compact = false }: ConnectionBadgeProps) {
  const meta = META[status];

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${meta.badge}`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} aria-hidden="true" />
      <span className="truncate">{compact ? meta.shortLabel : meta.label}</span>
    </span>
  );
}
