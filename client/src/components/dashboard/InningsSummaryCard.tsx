import { ChevronDown, ChevronUp, Sparkles, Target, Trophy, Zap } from 'lucide-react';
import { useState } from 'react';
import type { InningsSummaryItem } from '../../types/match';

interface InningsSummaryCardProps {
  summary: InningsSummaryItem;
  defaultExpanded?: boolean;
  isPreviousCycle?: boolean;
}

const HIGHLIGHT_ICONS = [Trophy, Target, Zap] as const;

export function InningsSummaryCard({
  summary,
  defaultExpanded = true,
  isPreviousCycle = false,
}: InningsSummaryCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <section
      aria-label={`${summary.battingTeamName} innings ${summary.inningsNumber} summary`}
      className="overflow-hidden rounded-2xl border border-emerald-500/25 bg-navy-900"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 bg-navy-850 px-4 py-3 text-left transition-colors hover:bg-navy-800 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-400 sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white">
              {summary.battingTeamName} · Innings {summary.inningsNumber} Summary
            </h2>
            <p className="text-xs text-slate-400 tabular-nums">
              {summary.totalRuns}/{summary.wickets} ({summary.overs} ov)
              {isPreviousCycle ? ` · Previous cycle #${summary.cycleNumber}` : ''}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              summary.isAiGenerated
                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-500/35 bg-slate-500/15 text-slate-300'
            }`}
          >
            {summary.isAiGenerated ? 'AI Summary' : 'Factual Summary'}
          </span>
          {expanded ? (
            <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
          )}
        </div>
      </button>

      {expanded ? (
        <div className="space-y-3 p-4 sm:p-5">
          <p className="text-xs leading-relaxed text-slate-200 sm:text-sm">{summary.summary}</p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {summary.highlights.slice(0, 3).map((highlight, idx) => {
              const Icon = HIGHLIGHT_ICONS[idx] ?? Sparkles;
              return (
                <div
                  key={`${summary.id}-h-${idx}`}
                  className="flex items-start gap-2 rounded-xl border border-border-subtle/70 bg-navy-950/60 px-3 py-2.5"
                >
                  <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                  <p className="min-w-0 text-xs leading-snug text-slate-200">{highlight}</p>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
