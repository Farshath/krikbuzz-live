interface CricketIconProps {
  className?: string;
}

export function CricketIcon({ className = 'h-6 w-6' }: CricketIconProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="2" />
      <path
        d="M9.5 6.5C13.5 11.5 13.5 20.5 9.5 25.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray="2.5 2.5"
      />
      <path
        d="M22.5 6.5C18.5 11.5 18.5 20.5 22.5 25.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray="2.5 2.5"
      />
      <path
        d="M16 3V29"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeOpacity="0.45"
        strokeLinecap="round"
      />
    </svg>
  );
}
