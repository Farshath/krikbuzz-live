interface TeamCrestProps {
  shortName: string;
  teamName: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'h-7 w-7',
  md: 'h-10 w-10',
  lg: 'h-12 w-12 sm:h-14 sm:w-14',
} as const;

/**
 * Original geometric SVG team crests (no real IPL logos or external graphics).
 * - CSKX (Chennai Strikers): Gold & deep navy lightning shield
 * - MTX (Mumbai Titans): Electric blue & cyan wave crest
 */
export function TeamCrest({ shortName, teamName, size = 'md' }: TeamCrestProps) {
  const code = shortName.toUpperCase();
  const sizeClass = SIZE_CLASSES[size];

  if (code === 'CSKX') {
    return (
      <svg
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label={`${teamName} crest`}
        className={`${sizeClass} shrink-0`}
      >
        <path
          d="M24 3L41 9.5V23.5C41 34.1 33.4 41.6 24 45C14.6 41.6 7 34.1 7 23.5V9.5L24 3Z"
          fill="#0F1F3A"
          stroke="#F5C542"
          strokeWidth="2.5"
        />
        <path
          d="M27.2 10L16.5 25.5H23.2L20.8 36.5L32.5 20.5H25.2L27.2 10Z"
          fill="#F5C542"
        />
        <path
          d="M12.5 13L24 8.5L35.5 13"
          stroke="#F5C542"
          strokeOpacity="0.45"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (code === 'MTX') {
    return (
      <svg
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label={`${teamName} crest`}
        className={`${sizeClass} shrink-0`}
      >
        <path
          d="M24 3L42 12V27C42 35.8 34.2 42.1 24 45C13.8 42.1 6 35.8 6 27V12L24 3Z"
          fill="#0B2244"
          stroke="#22D3EE"
          strokeWidth="2.5"
        />
        <path
          d="M13 24.5C16.2 19.5 19.8 19.5 23.2 24.5C26.5 29.5 30.2 29.5 35 23"
          stroke="#22D3EE"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M14.5 17.5C17.2 13.8 20.5 13.8 23.8 17.5C26.8 21 30 21 33.5 16.5"
          stroke="#38BDF8"
          strokeWidth="2"
          strokeLinecap="round"
          strokeOpacity="0.8"
        />
        <circle cx="24" cy="34.5" r="2.5" fill="#2563EB" stroke="#22D3EE" strokeWidth="1.25" />
      </svg>
    );
  }

  return (
    <span
      role="img"
      aria-label={`${teamName} crest`}
      className={`${sizeClass} inline-flex shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-navy-800 text-xs font-bold text-slate-200`}
    >
      {code.slice(0, 3)}
    </span>
  );
}
