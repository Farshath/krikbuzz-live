import { BarChart3, Info, ListOrdered, Radio, Trophy } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';

export type MatchTabId = 'live' | 'scorecard' | 'stats' | 'leaderboard' | 'info';

interface MatchTabsProps {
  activeTab: MatchTabId;
  onChange: (tab: MatchTabId) => void;
}

const TABS: Array<{ id: MatchTabId; label: string; shortLabel?: string; Icon: typeof Radio }> = [
  { id: 'live', label: 'Live', Icon: Radio },
  { id: 'scorecard', label: 'Scorecard', shortLabel: 'Card', Icon: ListOrdered },
  { id: 'stats', label: 'Stats', Icon: BarChart3 },
  { id: 'leaderboard', label: 'Leaderboard', shortLabel: 'Ranks', Icon: Trophy },
  { id: 'info', label: 'Match Info', shortLabel: 'Info', Icon: Info },
];

export function MatchTabs({ activeTab, onChange }: MatchTabsProps) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number): void {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      const nextIndex = (currentIndex + 1) % TABS.length;
      onChange(TABS[nextIndex].id);
      tabRefs.current[nextIndex]?.focus();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
      onChange(TABS[nextIndex].id);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <div
      role="tablist"
      aria-label="Match views"
      className="sticky top-[57px] z-20 flex items-center gap-1 overflow-x-auto rounded-xl border border-border-subtle bg-navy-900/95 p-1 backdrop-blur-sm sm:top-[61px]"
    >
      {TABS.map(({ id, label, shortLabel, Icon }, index) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-controls={`panel-${id}`}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={`inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-400 min-[360px]:gap-1.5 min-[360px]:px-2 min-[360px]:text-xs sm:flex-none sm:px-4 sm:text-sm ${
              isActive
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'text-slate-400 hover:bg-navy-850 hover:text-slate-200'
            }`}
          >
            <Icon className="hidden h-3.5 w-3.5 shrink-0 min-[360px]:inline sm:h-4 sm:w-4" aria-hidden="true" />
            {shortLabel ? (
              <>
                <span className="min-[440px]:hidden">{shortLabel}</span>
                <span className="hidden min-[440px]:inline">{label}</span>
              </>
            ) : (
              <span>{label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
