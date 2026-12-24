import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ScrollMemory } from './components/ScrollMemory';
import { PageSpinner, Toaster } from './components/ui';
import { useSession } from './lib/session';
import { useTheme } from './lib/theme';
import { UpdateBanner } from './features/pwa/InstallGuide';
import { QuickLogSheet } from './features/sessions/QuickLogSheet';
import { openQuickLog } from './features/sessions/quickLogStore';
import { tracker } from './features/reader/trackerStore';
import { StopwatchChip } from './features/sessions/StopwatchChip';
import { ShareSheet } from './features/social/ShareSheet';
import { ReportSheet } from './features/social/reportStore';
import { FeedbackSheet } from './features/feedback/FeedbackSheet';
import { noteScreen } from './features/feedback/feedbackStore';
import { MilestoneCelebration } from './features/progress/MilestoneCelebration';
const PENDING_INVITE = 'app.pendingInvite';
import HomePage from './features/home/HomePage';
import ReaderPage from './features/reader/ReaderPage';

const SignInPage = lazy(() => import('./features/auth/SignInPage'));
const OnboardingPage = lazy(() => import('./features/auth/OnboardingPage'));
const SearchPage = lazy(() => import('./features/reader/SearchPage'));
const LibraryPage = lazy(() => import('./features/reader/LibraryPage'));
const MePage = lazy(() => import('./features/progress/MePage'));
const HistoryPage = lazy(() => import('./features/sessions/HistoryPage'));
const SettingsPage = lazy(() => import('./features/settings/SettingsPage'));
const NotificationsPage = lazy(() => import('./features/notifications/NotificationsPage'));
const FriendsPage = lazy(() => import('./features/friends/FriendsPage'));
const ProfilePage = lazy(() => import('./features/friends/ProfilePage'));
const PostPage = lazy(() => import('./features/social/PostPage'));
const GroupsPage = lazy(() => import('./features/groups/GroupsPage'));
const GroupPage = lazy(() => import('./features/groups/GroupPage'));
const JoinPage = lazy(() => import('./features/groups/JoinPage'));
const ChurchesPage = lazy(() => import('./features/churches/ChurchesPage'));
const ChurchPage = lazy(() => import('./features/churches/ChurchPage'));
const PrayerPage = lazy(() => import('./features/prayer/PrayerPage'));
const PrayerDetailPage = lazy(() => import('./features/prayer/PrayerDetailPage'));
const PlansPage = lazy(() => import('./features/plans/PlansPage'));
const PlanDetailPage = lazy(() => import('./features/plans/PlanDetailPage'));
const PlanEditorPage = lazy(() => import('./features/plans/PlanEditorPage'));
const PlanRunPage = lazy(() => import('./features/plans/PlanRunPage'));
const AssistantPage = lazy(() => import('./features/assistant/AssistantPage'));
const AdminPage = lazy(() => import('./features/admin/AdminPage'));
const Legal = {
  Terms: lazy(() => import('./features/legal/LegalPages').then((m) => ({ default: m.TermsPage }))),
  Privacy: lazy(() => import('./features/legal/LegalPages').then((m) => ({ default: m.PrivacyPage }))),
  Guidelines: lazy(() => import('./features/legal/LegalPages').then((m) => ({ default: m.GuidelinesPage }))),
  About: lazy(() => import('./features/legal/LegalPages').then((m) => ({ default: m.AboutPage }))),
};

/** Screens that need an account. Signed-out visitors go to sign-in; new accounts finish onboarding first. */
function Private({ children }: { children: React.ReactNode }) {
  const user = useSession((s) => s.user);
  const profile = useSession((s) => s.profile);
  const loc = useLocation();
  if (user === undefined || (user && profile === undefined)) return <PageSpinner />;
  if (!user) return <Navigate to="/signin" replace state={{ from: loc.pathname + loc.search }} />;
  if (!profile) return <Navigate to="/welcome" replace />;
  return <>{children}</>;
}

/** `/log` is the installed app's "Log reading" shortcut: it opens the quick log over the home screen. */
function LogShortcut() {
  useEffect(() => {
    openQuickLog();
  }, []);
  return <Navigate to="/" replace />;
}

export default function App() {
  useTheme();
  const user = useSession((s) => s.user);
  const profile = useSession((s) => s.profile);
  const deleting = useSession((s) => s.deleting);
  const loc = useLocation();
  const signedInNoProfile = Boolean(user) && profile === null;
  const open = ['/welcome', '/signin', '/terms', '/privacy', '/guidelines', '/about', '/read', '/search', '/join'].some((p) => loc.pathname.startsWith(p));
  useEffect(() => noteScreen(loc.pathname, loc.search), [loc.pathname, loc.search]);
  // Remember an invite link across sign-in and onboarding.
  useEffect(() => {
    const m = /^\/join\/([\w-]+)/.exec(loc.pathname);
    if (!m) return;
    if (profile) sessionStorage.removeItem(PENDING_INVITE);
    else sessionStorage.setItem(PENDING_INVITE, m[1]!);
  }, [loc.pathname, profile]);
  // A reading that was still being tracked when the app was last closed is offered for logging now.
  const ready = Boolean(user && profile);
  useEffect(() => {
    if (ready) tracker.resumeOnStart();
  }, [ready]);
  if (deleting) {
    return (
      <main id="main" role="status" className="flex min-h-dvh flex-col items-center justify-center gap-2 px-6 text-center">
        <PageSpinner />
        <p className="text-[15px] text-muted">Deleting your account. This can take a minute.</p>
      </main>
    );
  }
  if (signedInNoProfile && !open) return <Navigate to="/welcome" replace />;

  const p = (el: React.ReactNode) => <Private>{el}</Private>;
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:text-ink">
        Skip to content
      </a>
      <ScrollMemory />
      <UpdateBanner />
      <Suspense fallback={<PageSpinner />}>
        <Routes>
          <Route path="/signin" element={<SignInPage />} />
          <Route path="/welcome" element={<OnboardingPage />} />
          <Route element={<Layout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/read" element={<ReaderPage />} />
            <Route path="/read/:book/:chapter" element={<ReaderPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/terms" element={<Legal.Terms />} />
            <Route path="/privacy" element={<Legal.Privacy />} />
            <Route path="/guidelines" element={<Legal.Guidelines />} />
            <Route path="/about" element={<Legal.About />} />
            <Route path="/join/:code" element={<JoinPage />} />
            <Route path="/me" element={p(<MePage />)} />
            <Route path="/history" element={p(<HistoryPage />)} />
            <Route path="/log" element={p(<LogShortcut />)} />
            <Route path="/settings" element={p(<SettingsPage />)} />
            <Route path="/notifications" element={p(<NotificationsPage />)} />
            <Route path="/friends" element={p(<FriendsPage />)} />
            <Route path="/u/:uid" element={p(<ProfilePage />)} />
            <Route path="/post/:id" element={p(<PostPage />)} />
            <Route path="/groups" element={p(<GroupsPage />)} />
            <Route path="/groups/:id" element={p(<GroupPage />)} />
            <Route path="/churches" element={p(<ChurchesPage />)} />
            <Route path="/churches/:id" element={p(<ChurchPage />)} />
            <Route path="/prayer" element={p(<PrayerPage />)} />
            <Route path="/prayer/:id" element={p(<PrayerDetailPage />)} />
            <Route path="/plans" element={p(<PlansPage />)} />
            <Route path="/plans/new" element={p(<PlanEditorPage />)} />
            <Route path="/plans/run/:enrollmentId" element={p(<PlanRunPage />)} />
            <Route path="/plans/:id" element={p(<PlanDetailPage />)} />
            <Route path="/plans/:id/edit" element={p(<PlanEditorPage />)} />
            <Route path="/assistant" element={p(<AssistantPage />)} />
            <Route path="/admin" element={p(<AdminPage />)} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
      {user && profile && (
        <>
          <QuickLogSheet />
          <StopwatchChip />
          <ShareSheet />
          <ReportSheet />
          <FeedbackSheet />
          <MilestoneCelebration />
        </>
      )}
      <Toaster />
    </>
  );
}
