import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { BRAND } from '@app/shared';
import { useSession } from '@/lib/session';
import { useOnline } from '@/lib/hooks';
import { ErrorBoundary } from './ErrorBoundary';
import { cx } from './ui';
import { openQuickLog } from '@/features/sessions/quickLogStore';
import { openFeedback } from '@/features/feedback/feedbackStore';
import { useUnreadCount } from '@/features/notifications/useUnread';

const Icon = ({ d, filled }: { d: string; filled?: boolean }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
const ICONS = {
  home: 'M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  read: 'M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5m0-13C14 5 17 4.5 20 5v13c-3-.5-6 0-8 1.5m0-13v13',
  groups: 'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-3 0-5 1.5-5 4v2h10v-2c0-2.500-2-4-5-4zm8 0c-.7 0-1.300.1-1.900.3 1.200.9 1.900 2.200 1.900 3.700v2h5v-2c0-2.500-2-4-5-4z',
  me: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9c0-4 3.500-6 8-6s8 2 8 6',
  bell: 'M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6zm4 9a2 2 0 0 0 4 0',
};

const NAV = [
  { to: '/', label: 'Home', icon: ICONS.home, end: true },
  { to: '/read', label: 'Read', icon: ICONS.read },
  { to: '/groups', label: 'Groups', icon: ICONS.groups },
  { to: '/me', label: 'Me', icon: ICONS.me },
];

export function Logo({ size = 28 }: { size?: number }) {
  return <img src="/icons/logo.svg" alt="" width={size} height={size} className="rounded-lg" />;
}

export function Layout() {
  const user = useSession((s) => s.user);
  const online = useOnline();
  const nav = useNavigate();
  const loc = useLocation();
  const unread = useUnreadCount();
  const inReader = loc.pathname.startsWith('/read');
  const log = () => (user ? openQuickLog() : nav('/signin'));

  const link = (n: (typeof NAV)[number], vertical: boolean) => (
    <NavLink
      key={n.to}
      to={n.to}
      end={n.end}
      className={({ isActive }) =>
        cx(
          vertical ? 'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px]' : 'flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[11px]',
          isActive ? 'font-semibold text-accent' : 'text-muted hover:text-ink',
          vertical && isActive && 'bg-accent-soft',
        )
      }
    >
      <Icon d={n.icon} />
      <span>{n.label}</span>
    </NavLink>
  );

  // Signed out, the front page is the public landing page: full width, without the app's navigation.
  if (user === null && loc.pathname === '/') {
    return (
      <main id="main">
        <ErrorBoundary resetKey={loc.key}>
          <Outlet />
        </ErrorBoundary>
      </main>
    );
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-6xl">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line px-3 py-5 md:flex">
        <NavLink to="/" className="mb-6 flex items-center gap-2 px-2">
          <Logo />
          <span className="text-lg font-semibold tracking-tight text-ink">{BRAND.name}</span>
        </NavLink>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {NAV.map((n) => link(n, true))}
          {user && (
            <NavLink to="/notifications" className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px]', isActive ? 'bg-accent-soft font-semibold text-accent' : 'text-muted hover:text-ink')}>
              <Icon d={ICONS.bell} />
              <span>Notifications</span>
              {unread > 0 && <span className="ml-auto rounded-full bg-accent px-2 text-xs text-accent-ink">{unread}</span>}
            </NavLink>
          )}
        </nav>
        <button onClick={log} className="mt-5 flex h-11 items-center justify-center gap-2 rounded-full bg-accent font-medium text-accent-ink hover:opacity-90">
          <span aria-hidden className="text-xl leading-none">+</span> Log time
        </button>
        {user && <button type="button" onClick={openFeedback} className="mt-auto self-start px-2 py-2 text-sm text-muted hover:text-ink">Send feedback</button>}
        <p className={cx('px-2 text-xs text-muted', !user && 'mt-auto')}>
          “{BRAND.tagline}.” <span className="whitespace-nowrap">— {BRAND.taglineRef}</span>
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {!online && (
          <div role="status" className="bg-raised px-4 py-1.5 text-center text-xs text-muted">
            You are offline. Reading and logging still work; everything syncs when you reconnect.
          </div>
        )}
        <main id="main" className={cx('min-w-0 flex-1', inReader ? 'pb-20 md:pb-0' : 'pb-24 md:pb-10')}>
          <ErrorBoundary resetKey={loc.key}>
          <Outlet />
        </ErrorBoundary>
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav aria-label="Main" className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-line bg-surface/95 backdrop-blur md:hidden">
        {link(NAV[0]!, false)}
        {link(NAV[1]!, false)}
        <div className="flex flex-1 items-center justify-center">
          <button onClick={log} aria-label="Log time" className="-mt-5 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-3xl leading-none text-accent-ink shadow-lg active:scale-95">
            +
          </button>
        </div>
        {link(NAV[2]!, false)}
        {link(NAV[3]!, false)}
      </nav>
    </div>
  );
}

export function PageHeader({ title, back, actions, subtitle }: { title: string; back?: string | true; actions?: React.ReactNode; subtitle?: string }) {
  const nav = useNavigate();
  return (
    <header className="safe-top sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-4">
        {back && (
          <button aria-label="Back" onClick={() => (back === true ? nav(-1) : nav(back))} className="-ml-2 flex h-9 w-9 items-center justify-center rounded-full text-ink hover:bg-raised">
            <Icon d="M15 5l-7 7 7 7" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold text-ink">{title}</h1>
          {subtitle && <p className="-mt-0.5 truncate text-xs text-muted">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-1">{actions}</div>
      </div>
    </header>
  );
}

export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx('mx-auto w-full max-w-3xl px-4 py-4', className)}>{children}</div>;
}

export { Icon, ICONS };
