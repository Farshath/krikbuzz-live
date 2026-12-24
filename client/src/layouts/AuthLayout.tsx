import { Lock, ShieldCheck, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CricketIcon } from '../components/common/CricketIcon';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  footerText: string;
  footerLinkLabel: string;
  footerLinkTo: string;
  children: ReactNode;
}

const HIGHLIGHTS = [
  {
    Icon: ShieldCheck,
    title: 'Server-Verified Roles',
    description: 'Fan and administrator permissions are strictly enforced on the backend.',
  },
  {
    Icon: Lock,
    title: 'Protected Credentials',
    description: 'Passwords use Argon2id hashing and short-lived HS256 bearer tokens.',
  },
  {
    Icon: Users,
    title: 'In-Memory Sessions',
    description:
      'Tokens are held only in memory for this phase; refreshing the page requires signing in again.',
  },
] as const;

export function AuthLayout({
  title,
  subtitle,
  footerText,
  footerLinkLabel,
  footerLinkTo,
  children,
}: AuthLayoutProps) {
  return (
    <div className="mx-auto grid w-full max-w-5xl grid-cols-1 overflow-hidden rounded-2xl border border-slate-800 bg-navy-900 shadow-xl lg:grid-cols-12">
      {/* Cricket-inspired informational panel */}
      <aside className="relative flex flex-col justify-between overflow-hidden border-b border-slate-800 bg-navy-950 p-6 sm:p-8 lg:col-span-5 lg:border-r lg:border-b-0 lg:p-10">
        {/* Subtle geometric stadium boundary & pitch motif */}
        <svg
          aria-hidden="true"
          viewBox="0 0 360 360"
          fill="none"
          className="pointer-events-none absolute -right-24 -bottom-24 h-80 w-80 text-emerald-500/10"
        >
          <circle cx="180" cy="180" r="165" stroke="currentColor" strokeWidth="1.5" />
          <circle
            cx="180"
            cy="180"
            r="112"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeDasharray="6 6"
          />
          <rect
            x="160"
            y="128"
            width="40"
            height="104"
            rx="4"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <line x1="156" y1="142" x2="204" y2="142" stroke="currentColor" strokeWidth="1.25" />
          <line x1="156" y1="218" x2="204" y2="218" stroke="currentColor" strokeWidth="1.25" />
        </svg>

        <div className="relative z-10">
          <div className="inline-flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <CricketIcon className="h-5 w-5" />
            </span>
            <span className="text-lg font-semibold tracking-tight text-white">
              Krikbuzz <span className="text-emerald-400">Live</span>
            </span>
          </div>

          <h2 className="mt-6 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Real-time match access, built on verified identity.
          </h2>
          <p className="mt-2.5 text-sm leading-6 text-slate-400">
            Sign in or create a fan account to prepare for live commentary, match Q&amp;A, and
            fan chat in upcoming phases.
          </p>

          <ul className="mt-8 space-y-4">
            {HIGHLIGHTS.map(({ Icon, title: itemTitle, description }) => (
              <li key={itemTitle} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-navy-900 text-emerald-400">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-medium text-slate-100">{itemTitle}</p>
                  <p className="mt-0.5 text-xs leading-5 text-slate-400">{description}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative z-10 mt-8 text-xs text-slate-500">
          Public registration creates <span className="font-medium text-slate-300">fan</span>{' '}
          accounts only.
        </p>
      </aside>

      {/* Focused form panel */}
      <section aria-labelledby="auth-heading" className="p-6 sm:p-8 lg:col-span-7 lg:p-10">
        <div className="mx-auto flex w-full max-w-md flex-col">
          <div>
            <h1 id="auth-heading" className="text-2xl font-semibold tracking-tight text-white">
              {title}
            </h1>
            <p className="mt-1.5 text-sm text-slate-400">{subtitle}</p>
          </div>

          <div className="mt-6">{children}</div>

          <p className="mt-6 border-t border-slate-800 pt-5 text-center text-sm text-slate-400">
            {footerText}{' '}
            <Link
              to={footerLinkTo}
              className="font-medium text-emerald-400 transition-colors hover:text-emerald-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              {footerLinkLabel}
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}
