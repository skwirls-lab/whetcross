/**
 * Signing in with Google. The Auth SDK's usual setup loads a script and a hidden frame from Google on every start of
 * the app on a phone, and says who is signed in only once they have arrived: several seconds on a slow connection, for
 * everyone, for the sake of a button most starts never show. So the app starts without it (see `lib/firebase.ts`) and
 * the sign-in screen, the only place that needs it, gets it ready.
 *
 * It has to be ready before the button is tapped: phones only allow a window to be opened straight from a tap, not
 * after a wait. The SDK has no public way to ask for that, so this holds on to its helper and calls the same step the
 * SDK would have. `google.test.ts` fails if an update of the SDK renames it.
 */
import { GoogleAuthProvider, browserPopupRedirectResolver, signInWithPopup, type Auth, type PopupRedirectResolver } from 'firebase/auth';
import { auth } from '@/lib/firebase';

interface Helper {
  _initialize(auth: Auth): Promise<unknown>;
  /** True for phones and Safari, where the SDK gets ready ahead of time. */
  readonly _shouldInitProactively: boolean;
}
const SdkHelper = browserPopupRedirectResolver as unknown as new () => Helper;

const helper = new SdkHelper();
/** The SDK makes its own instance of whatever class it is given. This one gives it the instance that was made ready. */
function SharedHelper() {
  return helper;
}
SharedHelper.prototype = SdkHelper.prototype;

/** Call when the sign-in screen opens. A failure is not reported: the button tries again. */
export function prepareGoogle() {
  if (helper._shouldInitProactively) void helper._initialize(auth).catch(() => {});
}

export const signInWithGoogle = () => signInWithPopup(auth, new GoogleAuthProvider(), SharedHelper as unknown as PopupRedirectResolver);
