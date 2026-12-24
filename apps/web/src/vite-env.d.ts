/// <reference types="vite/client" />
declare const __BIBLE_VERSION__: string;
declare const __APP_VERSION__: string;
interface ImportMetaEnv {
  readonly VITE_USE_EMULATORS?: string;
  readonly VITE_FIREBASE_CONFIG?: string;
  readonly VITE_FCM_VAPID_KEY?: string;
  readonly VITE_PUSH?: string;
  readonly VITE_SUPPORT_EMAIL?: string;
  /** reCAPTCHA Enterprise site key. When set, App Check is turned on. */
  readonly VITE_APPCHECK_SITE_KEY?: string;
  /** Optional fixed App Check debug token for local development. */
  readonly VITE_APPCHECK_DEBUG_TOKEN?: string;
}
