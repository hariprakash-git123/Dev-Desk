import {
  Activity,
  FolderGit2,
  FolderKanban,
  GitPullRequest,
  LayoutDashboard,
  ListChecks,
  Menu,
  Radio,
  Settings,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { USING_SAMPLE_DATA } from '../lib/api';
import { useSession } from '../lib/session';
import { cx } from './ui';

const navigation: Array<{ to: string; label: string; icon: LucideIcon; end?: boolean }> = [
  { to: '/', label: 'Today', icon: LayoutDashboard, end: true },
  { to: '/repositories', label: 'Repositories', icon: FolderGit2 },
  { to: '/issues', label: 'Issues and pull requests', icon: GitPullRequest },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/tasks', label: 'Tasks', icon: ListChecks },
  { to: '/monitoring', label: 'Monitoring', icon: Radio },
  { to: '/briefing', label: 'Briefing', icon: Sparkles },
  { to: '/activity', label: 'Activity', icon: Activity },
  { to: '/settings', label: 'Settings', icon: Settings },
];

/** Pages that read from the real API. Every other page still shows sample data. */
const LIVE_PATHS = ['/repositories', '/issues', '/settings'];
const isLivePage = (pathname: string) =>
  LIVE_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="flex h-8 w-8 items-end justify-center gap-[3px] rounded-lg bg-accent pb-2"
      >
        <span className="h-3 w-[3px] rounded-sm bg-accent-ink" />
        <span className="h-4 w-[3px] rounded-sm bg-accent-ink" />
        <span className="h-2 w-[3px] rounded-sm bg-accent-ink opacity-60" />
        <span className="h-[18px] w-[3px] rounded-sm bg-accent-ink" />
      </span>
      <span className="font-display text-xl font-semibold tracking-tight">DevDesk</span>
    </div>
  );
}

function NavItems() {
  return (
    <ul className="space-y-0.5">
      {navigation.map(({ to, label, icon: Icon, end }) => (
        <li key={to}>
          <NavLink
            to={to}
            end={end}
            className={({ isActive }) =>
              cx(
                'flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-accent-soft text-accent'
                  : 'text-muted hover:bg-sunken hover:text-ink',
              )
            }
          >
            <Icon size={18} aria-hidden="true" />
            {label}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

export function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const { session } = useSession();

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[16rem_1fr]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line bg-surface px-3 py-5 lg:flex">
        <div className="px-3 pb-6">
          <Brand />
        </div>
        <nav aria-label="Main">
          <NavItems />
        </nav>
        <p className="mt-auto truncate px-3 text-xs text-muted">
          {session.status === 'ready' && session.user
            ? `Signed in as ${session.user.name}`
            : 'Not signed in'}
        </p>
      </aside>

      {/* Mobile top bar */}
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-surface px-4 py-3 lg:hidden">
        <Brand />
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-expanded={menuOpen}
          aria-controls="mobile-nav"
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-line"
        >
          {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          <span className="sr-only">{menuOpen ? 'Close menu' : 'Open menu'}</span>
        </button>
      </div>
      {menuOpen && (
        <nav
          id="mobile-nav"
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 top-[65px] z-20 overflow-y-auto bg-surface px-3 py-4 lg:hidden"
        >
          <NavItems />
        </nav>
      )}

      <div className="min-w-0">
        {USING_SAMPLE_DATA && !isLivePage(location.pathname) && (
          <p className="border-b border-line bg-warn-soft px-4 py-2 text-sm text-ink sm:px-8">
            <strong className="font-semibold text-warn">Sample data.</strong> This page is not
            connected to your account yet, and changes are lost when you reload. Repositories and
            Issues and pull requests show your real GitHub data.
          </p>
        )}
        <main id="main" className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
