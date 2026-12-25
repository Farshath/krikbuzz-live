import { BarChart3, Info, ListOrdered, Radio } from 'lucide-react';
import type { KeyboardEvent } from 'react';

export type MatchTabId = 'live' | 'scorecard' | 'stats' | 'info';

interface MatchTabsProps {
  activeTab: MatchTabId;
  onChange: (tab: MatchTabId) => void;
}

const TABS: Array<{ id: MatchTabId; label: string; Icon: typeof Radio }> = [
  { id: 'live', label: 'Live', Icon: Radio },
  { id: 'scorecard', label: 'Scorecard', Icon: ListOrdered },
  { id: 'stats', label: 'Stats', Icon: BarChart3 },
  { id: 'info', label: 'Match Info', Icon: Info },
];

export function MatchTabs({ activeTab, onChange }: MatchTabsProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number): void {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      onChange(TABS[(currentIndex + 1) % TABS.length].id);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onChange(TABS[(currentIndex - 1 + TABS.length) % TABS.length].id);
    }
  }

  return (
    <div
      role="tablist"
      aria-label="Match views"
      className="flex items-center gap-1 overflow-x-auto rounded-xl border border-border-subtle bg-navy-900 p-1"
    >
      {TABS.map(({ id, label, Icon }, index) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-controls={`panel-${id}`}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={`inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-400 sm:flex-none sm:px-4 sm:text-sm ${
              isActive
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'text-slate-400 hover:bg-navy-850 hover:text-slate-200'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
