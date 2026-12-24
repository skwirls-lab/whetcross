import { defineSecret, defineString } from 'firebase-functions/params';

export const ADMIN_EMAILS = defineString('ADMIN_EMAILS', { default: '' });
export const SUPPORT_EMAIL = defineString('SUPPORT_EMAIL', { default: '' });
export const APP_URL = defineString('APP_URL', { default: '' });
export const AI_MODEL = defineString('AI_MODEL', { default: 'openai/gpt-6-luna' });
export const AI_REVIEW_MODEL = defineString('AI_REVIEW_MODEL', { default: 'openai/gpt-6-luna' });
export const AI_MONTHLY_BUDGET_USD = defineString('AI_MONTHLY_BUDGET_USD', { default: '25' });
/** What the API.Bible plan allows in a month: 5,000 on the free Starter plan. */
export const API_BIBLE_MONTHLY_LIMIT = defineString('API_BIBLE_MONTHLY_LIMIT', { default: '5000' });
export const RUNTIME_SA_EMAIL = defineString('RUNTIME_SA_EMAIL', { default: '' });

export const OPENROUTER_API_KEY = defineSecret('OPENROUTER_API_KEY');
export const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
export const API_BIBLE_KEY = defineSecret('API_BIBLE_KEY');

/**
 * In the emulator and in tests, secrets are plain environment variables and may be missing. A secret must exist
 * to deploy, so an integration that is not in use is given the placeholder value "disabled": that reads as unset.
 */
export function secretValue(s: { value(): string }, envName: string): string {
  let raw: string;
  try {
    raw = s.value() || process.env[envName] || '';
  } catch {
    raw = process.env[envName] || '';
  }
  const v = raw.trim();
  return v.toLowerCase() === 'disabled' ? '' : v;
}

export const isEmulator = () => process.env.FUNCTIONS_EMULATOR === 'true';
