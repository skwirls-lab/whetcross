/** Who is signed in, their profile, settings, and memberships — kept live in one store. */
import { onIdTokenChanged, type User } from 'firebase/auth';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { create } from 'zustand';
import { withSettingsDefaults, type MemberIndex, type RemoteTranslationConfig, type UserProfile, type UserSettings } from '@app/shared';
import { registerRemoteTranslations } from './bible';
import { auth, call, db } from './firebase';
import { SETTINGS_KEY } from './localData';

export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const LOCAL_KEY = SETTINGS_KEY;
function readLocal(): Partial<UserSettings> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
  } catch {
    return {};
  }
}

interface SessionState {
  /** undefined = still finding out; null = signed out */
  user: User | null | undefined;
  profile: UserProfile | null | undefined;
  settings: UserSettings;
  memberIndex: MemberIndex;
  admin: boolean;
  /** Set while this account is being deleted: its profile goes first, which would otherwise look like a new account. */
  deleting: boolean;
}

const emptyIndex: MemberIndex = { groupIds: [], churchIds: [], friendCount: 0 };

export const useSession = create<SessionState>(() => ({
  user: undefined,
  profile: undefined,
  settings: withSettingsDefaults(readLocal(), deviceTimeZone()),
  memberIndex: emptyIndex,
  admin: false,
  deleting: false,
}));

let unsub: (() => void)[] = [];
const syncing = new Set<string>();

export function startSession() {
  onIdTokenChanged(auth, async (user) => {
    unsub.forEach((u) => u());
    unsub = [];
    if (!user) {
      useSession.setState({ user: null, profile: null, memberIndex: emptyIndex, admin: false, settings: withSettingsDefaults(readLocal(), deviceTimeZone()) });
      // Licensed translations are for signed-in accounts.
      registerRemoteTranslations([]);
      return;
    }
    // A different account: its profile is unknown until the first snapshot arrives.
    if (useSession.getState().user?.uid !== user.uid) useSession.setState({ profile: undefined });
    const token = await user.getIdTokenResult().catch(() => null);
    useSession.setState({ user, admin: token?.claims.admin === true });
    const priv = (name: string) => doc(db, 'users', user.uid, 'private', name);
    void sendPending(user.uid).catch(() => {});
    unsub.push(
      onSnapshot(doc(db, 'users', user.uid), (s) => useSession.setState({ profile: s.exists() ? (s.data() as UserProfile) : null }), () => useSession.setState({ profile: null })),
      onSnapshot(priv('settings'), (s) => {
        if (s.exists()) {
          // A change made just before the page closed may not have reached the account; it still wins here.
          const settings = withSettingsDefaults(mergeSettings(s.data() as UserSettings, readPending(user.uid)), deviceTimeZone());
          localStorage.setItem(LOCAL_KEY, JSON.stringify(settings));
          useSession.setState({ settings });
        }
      }, () => {}),
      onSnapshot(priv('memberIndex'), (s) => useSession.setState({ memberIndex: { ...emptyIndex, ...(s.data() as MemberIndex | undefined) } }), () => {}),
      // Licensed translations an admin has added. Only what is needed to list them; the text comes a chapter at a time.
      onSnapshot(doc(db, 'config', 'translations'), (s) => {
        // An answer from the offline copy alone is not taken as "there are none".
        if (!s.exists() && s.metadata.fromCache) return;
        const remote = ((s.data()?.remote as RemoteTranslationConfig[] | undefined) ?? []).filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string');
        registerRemoteTranslations(remote.map((t) => ({ id: t.id, name: t.name, copyright: t.copyright ?? '', offlineAllowed: t.offlineAllowed === true, kind: 'remote' as const })));
      }, () => {}),
    );
    // Keep this device's push token fresh if notifications were turned on here.
    void import('./push').then((m) => m.refreshPush(user.uid)).catch(() => {});
    // Picks up the admin claim for configured admin emails; harmless for everyone else. Remembered per account
    // and only once it has finished, so a reload mid-way or a second account in the same tab still gets checked.
    const syncKey = `claimsSynced:${user.uid}`;
    if (token && token.claims.admin !== true && !sessionStorage.getItem(syncKey) && !syncing.has(user.uid)) {
      syncing.add(user.uid);
      call<void, { changed: boolean }>('syncClaims')
        .then(async (r) => {
          if (r.changed) await user.getIdToken(true);
          sessionStorage.setItem(syncKey, '1');
        })
        .catch(() => {})
        .finally(() => syncing.delete(user.uid));
    }
  });
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object | null ? DeepPartial<T[K]> : T[K] };

const mergeSettings = <T extends DeepPartial<UserSettings>>(base: T, patch: DeepPartial<UserSettings> | null): T =>
  patch ? ({ ...base, ...patch, notifications: { ...base.notifications, ...patch.notifications }, reader: { ...base.reader, ...patch.reader } } as T) : base;

/**
 * Changes not yet confirmed by the account, kept beside the settings themselves. Closing or reloading the page
 * straight after a change can drop the write before it is stored; this is what lets the change survive that.
 */
const PENDING_KEY = `${LOCAL_KEY}.pending`;
function readPending(forUid: string): DeepPartial<UserSettings> | null {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null') as { uid: string; patch: DeepPartial<UserSettings> } | null;
    return p && p.uid === forUid ? p.patch : null;
  } catch {
    return null;
  }
}
async function sendPending(forUid: string) {
  const patch = readPending(forUid);
  if (!patch) return;
  const sent = JSON.stringify(patch);
  await setDoc(doc(db, 'users', forUid, 'private', 'settings'), patch, { merge: true });
  // Clear only what was confirmed; a newer change made meanwhile stays pending.
  if (JSON.stringify(readPending(forUid)) === sent) localStorage.removeItem(PENDING_KEY);
}

/** Saves settings locally at once and, when signed in and onboarded, to the account. */
export async function updateSettings(patch: DeepPartial<UserSettings>) {
  const cur = useSession.getState().settings;
  const next = withSettingsDefaults({ ...cur, ...patch, notifications: { ...cur.notifications, ...patch.notifications }, reader: { ...cur.reader, ...patch.reader } } as UserSettings, deviceTimeZone());
  useSession.setState({ settings: next });
  localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
  const { user, profile } = useSession.getState();
  if (user && profile) {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ uid: user.uid, patch: mergeSettings(readPending(user.uid) ?? {}, patch) }));
    await sendPending(user.uid);
  }
}

export const uid = () => useSession.getState().user?.uid ?? null;
