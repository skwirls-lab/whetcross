/// <reference types="vite/client" />
declare const __BIBLE_VERSION__: string;
interface ImportMetaEnv {
  readonly VITE_USE_EMULATORS?: string;
  readonly VITE_FIREBASE_CONFIG?: string;
  readonly VITE_FCM_VAPID_KEY?: string;
  readonly VITE_SUPPORT_EMAIL?: string;
}
