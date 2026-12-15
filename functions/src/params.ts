import { defineSecret, defineString } from 'firebase-functions/params';

export const ADMIN_EMAILS = defineString('ADMIN_EMAILS', { default: '' });
export const SUPPORT_EMAIL = defineString('SUPPORT_EMAIL', { default: '' });
export const APP_URL = defineString('APP_URL', { default: '' });
export const AI_MODEL = defineString('AI_MODEL', { default: 'anthropic/claude-sonnet-4.5' });
export const AI_REVIEW_MODEL = defineString('AI_REVIEW_MODEL', { default: 'anthropic/claude-sonnet-4.5' });
export const AI_MONTHLY_BUDGET_USD = defineString('AI_MONTHLY_BUDGET_USD', { default: '25' });
export const RUNTIME_SA_EMAIL = defineString('RUNTIME_SA_EMAIL', { default: '' });

export const OPENROUTER_API_KEY = defineSecret('OPENROUTER_API_KEY');
export const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
export const API_BIBLE_KEY = defineSecret('API_BIBLE_KEY');

/** In the emulator and in tests, secrets are plain environment variables and may be missing. */
export function secretValue(s: { value(): string }, envName: string): string {
  try {
    return s.value() || process.env[envName] || '';
  } catch {
    return process.env[envName] || '';
  }
}

export const isEmulator = () => process.env.FUNCTIONS_EMULATOR === 'true';
