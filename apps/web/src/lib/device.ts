import { deviceOf } from '@app/shared';
import { isStandalone } from '@/features/pwa/install';

/** Which version of the app this is: the first characters of the commit it was built from. */
export const VERSION = __APP_VERSION__;
export const thisDevice = () => deviceOf(navigator.userAgent, isStandalone(), navigator.maxTouchPoints > 1);
