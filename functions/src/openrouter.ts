/** The one place that talks to the language model. Tracks estimated spend and enforces the monthly budget. */
import type { AiConfig } from '@app/shared';
import { FieldValue, db, fail, now } from './core';
import { AI_MONTHLY_BUDGET_USD, APP_URL, OPENROUTER_API_KEY, secretValue } from './params';
import { alertAdmins } from './admin';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  schemaName: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  temperature?: number;
  timeoutMs?: number;
}

export class ModelError extends Error {}

const month = () => new Date().toISOString().slice(0, 7);

export async function aiConfig(): Promise<AiConfig> {
  const d = (await db.doc('config/ai').get()).data() as Partial<AiConfig> | undefined;
  const cfg: AiConfig = { enabled: d?.enabled ?? true, monthlyBudgetUsd: d?.monthlyBudgetUsd ?? Number(AI_MONTHLY_BUDGET_USD.value() || 25), spentUsd: d?.spentUsd ?? 0, month: d?.month ?? month() };
  if (cfg.month !== month()) {
    cfg.month = month();
    cfg.spentUsd = 0;
    await db.doc('config/ai').set({ month: cfg.month, spentUsd: 0 }, { merge: true });
  }
  return cfg;
}

/** Throws a friendly error when AI is switched off or the month's budget is used up. */
export async function assertAiAvailable(): Promise<AiConfig> {
  const cfg = await aiConfig();
  if (!cfg.enabled) fail('failed-precondition', 'The Bible assistant is turned off right now. Please try again later.');
  if (cfg.spentUsd >= cfg.monthlyBudgetUsd) fail('resource-exhausted', 'The Bible assistant has reached its limit for this month. It will be back at the start of next month.');
  return cfg;
}

async function recordSpend(costUsd: number) {
  if (!(costUsd > 0)) return;
  const before = await aiConfig();
  await db.doc('config/ai').set({ spentUsd: FieldValue.increment(costUsd), month: month(), updatedAt: now() }, { merge: true });
  if (before.spentUsd < before.monthlyBudgetUsd && before.spentUsd + costUsd >= before.monthlyBudgetUsd) {
    await alertAdmins('AI budget reached', `Estimated AI spend passed $${before.monthlyBudgetUsd} for ${month()}. AI features are paused until next month or until the budget is raised.`, `ai_budget_${month()}`);
  }
}

// Only ever honoured inside the emulator, so a stray setting cannot switch real reviews to the stand-in.
export const usingFakeModel = () => process.env.AI_FAKE === '1' && process.env.FUNCTIONS_EMULATOR === 'true';

/** Asks the model for JSON matching a schema. One retry on timeouts, rate limits, and server errors. */
export async function chatJson(req: ChatRequest): Promise<unknown> {
  if (usingFakeModel()) return fakeModel(req);
  const key = secretValue(OPENROUTER_API_KEY, 'OPENROUTER_API_KEY');
  if (!key) throw new ModelError('The AI key is not configured.');
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(APP_URL.value() ? { 'HTTP-Referer': APP_URL.value() } : {}) },
        body: JSON.stringify({
          model: req.model,
          messages: req.messages,
          max_tokens: req.maxTokens,
          temperature: req.temperature ?? 0.3,
          response_format: { type: 'json_schema', json_schema: { name: req.schemaName, strict: true, schema: req.schema } },
          usage: { include: true },
        }),
        signal: AbortSignal.timeout(req.timeoutMs ?? 60_000),
      });
    } catch (e) {
      lastError = e; // network error or timeout: try once more
      continue;
    }
    if (!res.ok) {
      lastError = new ModelError(`Model request failed with status ${res.status}`);
      if (res.status >= 500 || res.status === 429) continue;
      throw lastError;
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number } };
    // Prefer the provider's reported cost; otherwise estimate generously from token counts.
    const cost = body.usage?.cost ?? ((body.usage?.prompt_tokens ?? 0) * 3 + (body.usage?.completion_tokens ?? 0) * 15) / 1_000_000;
    await recordSpend(cost).catch((e) => console.error('record spend', e));
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new ModelError('The model returned nothing.');
    return parseJson(content);
  }
  throw lastError instanceof ModelError ? lastError : new ModelError(String(lastError));
}

function parseJson(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new ModelError('The model did not return valid JSON.');
  }
}

/**
 * Stand-in used by the emulator, tests, and the demo seed (AI_FAKE=1). It never contacts a network. Marker words in
 * the input select the behaviour a test needs.
 */
function fakeModel(req: ChatRequest): unknown {
  const last = req.messages[req.messages.length - 1]?.content ?? '';
  if (last.includes('MODELERROR')) throw new ModelError('Simulated model failure.');
  if (req.schemaName === 'review') {
    if (last.includes('BADJSON')) return { nonsense: true };
    if (last.includes('FLAGME')) return { verdict: 'flag', categories: ['prosperity'], findings: [{ day: 1, excerpt: 'FLAGME', issue: 'Simulated finding for tests.', severity: 'high' }], summary: 'Simulated flag.' };
    return { verdict: 'pass', categories: [], findings: [], summary: 'No concerns found.' };
  }
  if (last.includes('FAKEREF')) return { blocks: [{ type: 'text', markdown: 'See {{HEZ.3.4}} and {{JHN.3.16}}.' }, { type: 'passage', ref: 'REV.23.1', why: 'Does not exist.' }], followups: [] };
  if (last.includes('QUOTEME')) return { blocks: [{ type: 'text', markdown: 'The verse says "For God so loved the world that he gave his only Son" {{JHN.3.16}}.' }], followups: [] };
  return {
    blocks: [
      { type: 'text', markdown: 'Here are passages that speak to this. God invites his people to bring their cares to him {{1PE.5.7}}.' },
      { type: 'passage', ref: 'PHP.4.6-PHP.4.7', why: 'Paul tells believers to pray about everything, with a promise of peace.' },
      { type: 'passage', ref: 'MAT.6.25-MAT.6.34', why: 'Jesus teaches about worry in the Sermon on the Mount.' },
    ],
    followups: ['What does it mean to cast my cares on God?', 'Show me a psalm for anxious days'],
  };
}
