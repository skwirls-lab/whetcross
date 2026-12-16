/**
 * The one place the product name lives. A rename is this file plus the icon assets in apps/web/public.
 * (Build config reads the same values through apps/web/vite.config.ts.)
 */
export const BRAND = {
  name: 'WhetCross',
  shortName: 'WhetCross',
  tagline: 'Iron sharpens iron',
  taglineRef: 'Proverbs 27:17',
  description: 'Bible reading accountability for partners and small groups. Log your time in the Word, see that your people have been in it too, and grow together.',
  operator: 'Skwirls Ventures LLC',
  /** Overridden at build time by the SUPPORT_EMAIL variable when it is set. */
  supportEmail: 'support@example.com',
  themeColor: '#7a4b2a',
  backgroundColor: '#faf6ef',
  /** Printed as the last line of the final build message; see the build instructions §0A. */
  completionMarker: 'WHETCROSS_BUILD_COMPLETE',
} as const;
