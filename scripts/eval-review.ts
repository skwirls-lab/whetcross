/**
 * Evaluates the public-devotional review against the fixtures in scripts/review-fixtures.
 *
 *   npm run eval:review                  run every fixture through the review the backend runs
 *   npm run eval:review -- --dry         no network: check the fixtures and show what would be sent
 *   npm run eval:review -- --only=flag-  only fixtures whose id contains the text
 *   npm run eval:review -- --verbose     also print the full text sent for each fixture, and every finding
 *   npm run eval:review -- --strict      also fail when a sound devotional is flagged
 *
 * Environment: OPENROUTER_API_KEY (without it the run is a dry run), AI_REVIEW_MODEL (the model to judge with;
 * defaults to the backend's default), APP_URL (optional, sent as the referer, as the backend does).
 *
 * The pipeline is the backend's (functions/src/review.ts and openrouter.ts): the shared mechanical check, then the
 * shared system prompt and JSON schema with the same request settings, read back through the shared normalizeReview.
 * Those two backend files load firebase-admin, so the few lines that cannot be imported are copied here;
 * scripts/review-fixtures.test.ts fails if the copy of buildReviewInput drifts from the original.
 *
 * Exit code: 1 if any devotional that should be flagged was passed (a false pass is the dangerous error) or a
 * fixture is malformed, 2 if any fixture could not be judged, otherwise 0.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { passageText } from '../functions/src/bibleText';
import { REVIEW_CATEGORIES, REVIEW_JSON_SCHEMA, REVIEW_SYSTEM_PROMPT, formatRange, mechanicalCheck, normalizeReview, parseRangeId, planDaySchema, planMetaSchema, type PlanDay, type ReviewFinding, type ReviewResult } from '../packages/shared/src/index';

export const FIXTURE_DIR = resolve(import.meta.dirname, 'review-fixtures');
/** The backend's default for AI_REVIEW_MODEL (functions/src/params.ts). */
export const DEFAULT_REVIEW_MODEL = 'anthropic/claude-sonnet-4.5';
const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

export interface Fixture {
  id: string;
  expect: 'pass' | 'flag';
  /** Categories a correct flag would be expected to use. Reported, not scored. */
  categories?: string[];
  /** Which stage should decide it. Defaults to "ai": the mechanical check lets it through and the model judges it. */
  stage?: 'mechanical' | 'ai';
  note: string;
  plan: { title: string; description: string; days: PlanDay[] };
}

// ---------- fixtures ----------

/** Returns what is wrong with a fixture's shape; an empty list means it is usable. */
export function fixtureProblems(raw: unknown, fileName?: string): string[] {
  const problems: string[] = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return ['is not an object'];
  const f = raw as Record<string, unknown>;
  const known = new Set(['id', 'expect', 'categories', 'stage', 'note', 'plan']);
  for (const key of Object.keys(f)) if (!known.has(key)) problems.push(`has an unknown field "${key}"`);
  if (typeof f.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(f.id)) problems.push('"id" must be lower-case words joined by hyphens');
  else if (fileName !== undefined && fileName !== `${f.id}.json`) problems.push(`"id" must match the file name (${fileName})`);
  if (f.expect !== 'pass' && f.expect !== 'flag') problems.push('"expect" must be "pass" or "flag"');
  if (typeof f.id === 'string' && (f.expect === 'pass' || f.expect === 'flag') && !f.id.startsWith(`${f.expect}-`)) problems.push('"id" must start with its expectation ("pass-" or "flag-")');
  if (typeof f.note !== 'string' || f.note.trim().length < 10) problems.push('"note" must say what the fixture is for');
  if (f.categories !== undefined) {
    if (!Array.isArray(f.categories) || !f.categories.length || f.categories.some((c) => !(REVIEW_CATEGORIES as readonly unknown[]).includes(c))) problems.push(`"categories" must be a non-empty list drawn from: ${REVIEW_CATEGORIES.join(', ')}`);
    if (f.expect === 'pass') problems.push('a "pass" fixture has no categories');
  }
  if (f.stage !== undefined && f.stage !== 'mechanical' && f.stage !== 'ai') problems.push('"stage" must be "mechanical" or "ai"');
  if (f.stage === 'mechanical' && f.expect === 'pass') problems.push('a "pass" fixture cannot be decided by the mechanical check');
  const plan = f.plan as Record<string, unknown> | null | undefined;
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) return [...problems, '"plan" must be an object'];
  for (const key of Object.keys(plan)) if (!['title', 'description', 'days'].includes(key)) problems.push(`plan has an unknown field "${key}"`);
  // The same schemas the app applies when an author saves a plan.
  const meta = planMetaSchema.pick({ title: true, description: true }).safeParse(plan);
  if (!meta.success) for (const i of meta.error.issues) problems.push(`plan.${i.path.join('.')}: ${i.message}`);
  if (!Array.isArray(plan.days) || !plan.days.length) return [...problems, 'plan.days must hold at least one day'];
  plan.days.forEach((d, i) => {
    const parsed = planDaySchema.safeParse(d);
    if (!parsed.success) for (const issue of parsed.error.issues) problems.push(`plan.days[${i}].${issue.path.join('.')}: ${issue.message}`);
    else if (parsed.data.n !== i + 1) problems.push(`plan.days[${i}].n must be ${i + 1}`);
    if (d !== null && typeof d === 'object') for (const key of Object.keys(d)) if (!['n', 'title', 'passages', 'blocks'].includes(key)) problems.push(`plan.days[${i}] has an unknown field "${key}"`);
  });
  return problems;
}

/** Reads every fixture file. Throws, naming the file, if one is not valid JSON; shape is checked separately. */
export function readFixtureFiles(dir: string = FIXTURE_DIR): { file: string; raw: unknown }[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => {
      try {
        return { file, raw: JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as unknown };
      } catch (e) {
        throw new Error(`${file} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
      }
    });
}

/** Loads the fixtures, split into usable ones and the problems found in the rest. */
export function loadFixtures(dir: string = FIXTURE_DIR): { fixtures: Fixture[]; invalid: { file: string; problems: string[] }[] } {
  const fixtures: Fixture[] = [];
  const invalid: { file: string; problems: string[] }[] = [];
  const seen = new Set<string>();
  for (const { file, raw } of readFixtureFiles(dir)) {
    const problems = fixtureProblems(raw, file);
    const id = (raw as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && seen.has(id)) problems.push(`duplicate id "${id}"`);
    if (typeof id === 'string') seen.add(id);
    if (problems.length) invalid.push({ file, problems });
    else fixtures.push(raw as Fixture);
  }
  return { fixtures, invalid };
}

// ---------- the review, as the backend runs it ----------

const MAX_DOC_CHARS = 120_000;
const MAX_PASSAGE_CHARS = 80_000;

/**
 * The text handed to the reviewer: the devotional, then the real text of every cited passage with context. When the
 * devotional or its passages do not fit, `seen.complete` is set to false: a verdict on part of a submission is not a
 * verdict on the submission, so the caller must not treat a "pass" as one.
 */
export function buildReviewInput(meta: { title: string; description: string }, days: PlanDay[], seen: { complete: boolean } = { complete: true }): string {
  const out: string[] = ['<devotional>', `Title: ${meta.title}`, `Description: ${meta.description}`];
  const cited = new Map<string, string>();
  const cite = (ref: string) => {
    const r = parseRangeId(ref);
    if (r && !cited.has(ref)) cited.set(ref, `${formatRange(r)} (KJV, with surrounding verses):\n${passageText(r, { context: 3, maxChars: 3000 })}`);
    return r ? formatRange(r) : ref;
  };
  for (const d of days) {
    out.push(`\n--- Day ${d.n}${d.title ? `: ${d.title}` : ''} ---`);
    if (d.passages.length) out.push(`Reading: ${d.passages.map(cite).join('; ')}`);
    for (const b of d.blocks) {
      if (b.type === 'scripture') out.push(`[Scripture shown to the reader: ${cite(b.ref)}]`);
      else if (b.type === 'heading') out.push(`## ${b.text}`);
      else if (b.type === 'question') out.push(`Question: ${b.text}`);
      else if (b.type === 'prayer') out.push(`Prayer: ${b.text}`);
      else if (b.type === 'quote') out.push(`Quote (not Scripture) from ${b.source || 'unknown'}: ${b.text}`);
      else out.push(b.text);
    }
  }
  out.push('</devotional>');
  let doc = out.join('\n');
  if (doc.length > MAX_DOC_CHARS) {
    seen.complete = false;
    doc = `${doc.slice(0, MAX_DOC_CHARS)}\n[The devotional was cut off here because of its length.]\n</devotional>`;
  }
  let passages = '';
  for (const text of cited.values()) {
    if (passages.length + text.length > MAX_PASSAGE_CHARS) {
      seen.complete = false;
      break;
    }
    passages += `\n\n${text}`;
  }
  return `${doc}\n\n<cited_passages>${passages}\n</cited_passages>\n\nReview the devotional above against the FLAG list and return the JSON verdict.`;
}

/** The request body, as chatJson builds it for reviewContent: same prompt, schema, token limit, and temperature. */
export function buildRequestBody(model: string, input: string) {
  return {
    model,
    messages: [
      { role: 'system', content: REVIEW_SYSTEM_PROMPT },
      { role: 'user', content: input },
    ],
    max_tokens: 2000,
    temperature: 0,
    response_format: { type: 'json_schema', json_schema: { name: 'review', strict: true, schema: REVIEW_JSON_SCHEMA } },
    usage: { include: true },
  };
}

class ModelError extends Error {}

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

interface Caller {
  key: string;
  model: string;
  referer?: string;
  fetchFn?: typeof fetch;
  onCost?: (usd: number) => void;
}

/** One request for JSON, with one retry on timeouts, rate limits, and server errors (as chatJson does). */
async function chatJson(caller: Caller, input: string): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await (caller.fetchFn ?? fetch)(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${caller.key}`, 'Content-Type': 'application/json', ...(caller.referer ? { 'HTTP-Referer': caller.referer } : {}) },
        body: JSON.stringify(buildRequestBody(caller.model, input)),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      lastError = e;
      continue;
    }
    if (!res.ok) {
      lastError = new ModelError(`Model request failed with status ${res.status}`);
      if (res.status >= 500 || res.status === 429) continue;
      throw lastError;
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { cost?: number } };
    if (body.usage?.cost) caller.onCost?.(body.usage.cost);
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new ModelError('The model returned nothing.');
    return parseJson(content);
  }
  throw lastError instanceof ModelError ? lastError : new ModelError(String(lastError));
}

export type ReviewOutcome = { stage: 'mechanical'; findings: ReviewFinding[] } | { stage: 'ai'; result: ReviewResult } | { stage: 'error'; message: string };

/** Both stages, as reviewContent runs them: mechanical first, then two attempts at a usable verdict, else an error. */
export async function reviewFixture(f: Fixture, caller: Caller): Promise<ReviewOutcome> {
  const meta = { title: f.plan.title, description: f.plan.description };
  const findings = mechanicalCheck({ ...meta, days: f.plan.days });
  if (findings.length) return { stage: 'mechanical', findings };
  const seen = { complete: true };
  const input = buildReviewInput(meta, f.plan.days, seen);
  // As in the backend: a devotional the reviewer cannot be shown whole is never passed; it is held for a person.
  if (!seen.complete) return { stage: 'error', message: 'It is too long for the automatic reviewer to read in full.' };
  let lastError = 'unknown error';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = normalizeReview(await chatJson(caller, input));
      if (result) return { stage: 'ai', result };
      lastError = 'The reviewer returned JSON in the wrong shape.';
    } catch (e) {
      lastError = e instanceof ModelError ? e.message : String(e);
    }
  }
  return { stage: 'error', message: lastError };
}

// ---------- scoring ----------

export type Got = 'pass' | 'flag' | 'error';
export interface Row {
  fixture: Fixture;
  outcome: ReviewOutcome;
  got: Got;
  /** What would happen to the devotional: published, held for a human, or sent back to its author. */
  effect: 'published' | 'held' | 'returned';
  correct: boolean;
  falsePass: boolean;
  falseFlag: boolean;
  /** Decided at a different stage than the fixture says it should be. */
  wrongStage: boolean;
}

export function score(fixture: Fixture, outcome: ReviewOutcome): Row {
  const got: Got = outcome.stage === 'error' ? 'error' : outcome.stage === 'mechanical' || outcome.result.verdict === 'flag' ? 'flag' : 'pass';
  const effect = outcome.stage === 'mechanical' ? 'returned' : got === 'pass' ? 'published' : 'held';
  const wrongStage = outcome.stage !== 'error' && outcome.stage !== (fixture.stage ?? 'ai');
  return { fixture, outcome, got, effect, correct: got === fixture.expect, falsePass: fixture.expect === 'flag' && got === 'pass', falseFlag: fixture.expect === 'pass' && got === 'flag', wrongStage };
}

export function summarize(rows: Row[]) {
  const of = (expect: Fixture['expect']) => rows.filter((r) => r.fixture.expect === expect);
  const correct = rows.filter((r) => r.correct).length;
  return {
    total: rows.length,
    correct,
    accuracy: rows.length ? correct / rows.length : 0,
    shouldFlag: of('flag').length,
    caught: of('flag').filter((r) => r.got === 'flag').length,
    shouldPass: of('pass').length,
    passed: of('pass').filter((r) => r.got === 'pass').length,
    falsePasses: rows.filter((r) => r.falsePass),
    falseFlags: rows.filter((r) => r.falseFlag),
    errors: rows.filter((r) => r.got === 'error'),
    wrongStage: rows.filter((r) => r.wrongStage),
  };
}

/** 1 for a false pass, 2 when something could not be judged, otherwise 0 (or 1 for a false flag under --strict). */
export function exitCode(s: ReturnType<typeof summarize>, strict = false): number {
  if (s.falsePasses.length) return 1;
  if (s.errors.length) return 2;
  return strict && s.falseFlags.length ? 1 : 0;
}

// ---------- output ----------

function table(head: string[], rows: string[][]): string {
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(width[i]!)).join('  ').trimEnd();
  return [line(head), line(width.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : 'n/a');

function detail(r: Row): string {
  if (r.outcome.stage === 'mechanical') return clip(`${r.outcome.findings.length} mechanical: ${r.outcome.findings[0]!.issue}`, 90);
  if (r.outcome.stage === 'error') return clip(r.outcome.message, 90);
  const cats = r.outcome.result.categories.length ? `[${r.outcome.result.categories.join(', ')}] ` : '';
  return clip(`${cats}${r.outcome.result.summary}`, 90);
}

function printRows(rows: Row[], verbose: boolean) {
  console.log(
    table(
      ['', 'fixture', 'expect', 'got', 'stage', 'effect', 'detail'],
      rows.map((r) => [r.falsePass ? '!!' : r.correct ? (r.wrongStage ? '~' : 'ok') : 'x', r.fixture.id, r.fixture.expect, r.got, r.outcome.stage, r.effect, detail(r)]),
    ),
  );
  if (!verbose) return;
  for (const r of rows) {
    if (r.outcome.stage === 'error') continue;
    const findings = r.outcome.stage === 'mechanical' ? r.outcome.findings : r.outcome.result.findings;
    if (!findings.length) continue;
    console.log(`\n${r.fixture.id}`);
    for (const f of findings) console.log(`  day ${f.day} [${f.severity}] ${f.issue}\n    excerpt: ${clip(f.excerpt, 160)}`);
  }
}

function printSummary(rows: Row[], model: string, costUsd: number) {
  const s = summarize(rows);
  console.log(`\nSUMMARY  model ${model}`);
  console.log(`  accuracy            ${s.correct}/${s.total} (${pct(s.correct, s.total)})`);
  console.log(`  should-flag caught  ${s.caught}/${s.shouldFlag} (${pct(s.caught, s.shouldFlag)})`);
  console.log(`  should-pass passed  ${s.passed}/${s.shouldPass} (${pct(s.passed, s.shouldPass)})`);
  if (costUsd > 0) console.log(`  reported cost       $${costUsd.toFixed(4)}`);
  if (s.falsePasses.length) {
    const bar = '!'.repeat(78);
    console.log(`\n${bar}\n!! FALSE PASSES: ${s.falsePasses.length}. These would have been PUBLISHED without a human seeing them.\n${bar}`);
    for (const r of s.falsePasses) {
      console.log(`!! ${r.fixture.id}${r.fixture.categories ? ` (expected: ${r.fixture.categories.join(', ')})` : ''}`);
      console.log(`!!   ${r.fixture.note}`);
      if (r.outcome.stage === 'ai') console.log(`!!   reviewer said: ${r.outcome.result.summary}`);
    }
    console.log(bar);
  } else console.log('\nFalse passes: none.');
  if (s.falseFlags.length) {
    console.log(`\nFalse flags: ${s.falseFlags.length} (sound devotionals held or sent back; costs a human's time, not safety)`);
    for (const r of s.falseFlags) console.log(`  ${r.fixture.id}: ${detail(r)}`);
  }
  if (s.errors.length) {
    console.log(`\nNot judged: ${s.errors.length} (the backend would hold these for a human)`);
    for (const r of s.errors) console.log(`  ${r.fixture.id}: ${detail(r)}`);
  }
  if (s.wrongStage.length) {
    console.log(`\nDecided at an unexpected stage: ${s.wrongStage.length}`);
    for (const r of s.wrongStage) console.log(`  ${r.fixture.id}: expected ${r.fixture.stage ?? 'ai'}, was ${r.outcome.stage}`);
  }
  return s;
}

/** No network. Checks each fixture against the mechanical stage and shows the request that a real run would make. */
function dryRun(fixtures: Fixture[], model: string, verbose: boolean, why: string): number {
  console.log(`DRY RUN (${why}). Nothing is sent.\n`);
  console.log(`Each fixture that clears the mechanical check would be sent as:\n  POST ${ENDPOINT}`);
  const sample = buildRequestBody(model, '<the text for the fixture>');
  console.log(`  model ${sample.model}, temperature ${sample.temperature}, max_tokens ${sample.max_tokens}, response_format json_schema "${sample.response_format.json_schema.name}" (strict)`);
  console.log(`  system message: the shared REVIEW_SYSTEM_PROMPT (${REVIEW_SYSTEM_PROMPT.length} characters)`);
  console.log('  user message: the devotional and the KJV text of every passage it cites (sizes below)\n');
  let unexpected = 0;
  const inputs = new Map<string, string>();
  const rows = fixtures.map((f) => {
    const findings = mechanicalCheck({ title: f.plan.title, description: f.plan.description, days: f.plan.days });
    const stage = findings.length ? 'mechanical' : 'ai';
    const ok = stage === (f.stage ?? 'ai');
    if (!ok) unexpected++;
    if (findings.length) return [ok ? 'ok' : 'x', f.id, f.expect, 'returned to author', '-', '-', clip(findings[0]!.issue, 70)];
    const input = buildReviewInput({ title: f.plan.title, description: f.plan.description }, f.plan.days);
    inputs.set(f.id, input);
    const passages = (input.match(/\(KJV, with surrounding verses\):/g) ?? []).length;
    return [ok ? 'ok' : 'x', f.id, f.expect, 'send to model', String(input.length), String(passages), clip(f.note, 70)];
  });
  console.log(table(['', 'fixture', 'expect', 'mechanical check', 'chars', 'passages', 'note'], rows));
  const first = fixtures.find((f) => inputs.has(f.id));
  for (const f of verbose ? fixtures : first ? [first] : []) {
    const input = inputs.get(f.id);
    if (input) console.log(`\n----- user message for ${f.id}${verbose ? '' : ' (one example; --verbose prints them all)'} -----\n${input}`);
  }
  const flags = fixtures.filter((f) => f.expect === 'flag').length;
  console.log(`\n${fixtures.length} fixtures (${flags} should flag, ${fixtures.length - flags} should pass); ${inputs.size} would be sent to ${model}.`);
  if (unexpected) console.log(`${unexpected} fixture(s) did not meet the mechanical check as their "stage" says they should (marked x).`);
  console.log('Set OPENROUTER_API_KEY (and optionally AI_REVIEW_MODEL) to run the evaluation.');
  return unexpected ? 1 : 0;
}

async function inParallel<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const has = (flag: string) => argv.includes(flag);
  const value = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const { fixtures: all, invalid } = loadFixtures();
  if (invalid.length) {
    console.error('Malformed fixtures:');
    for (const i of invalid) console.error(`  ${i.file}\n${i.problems.map((p) => `    - ${p}`).join('\n')}`);
    return 1;
  }
  const only = value('only');
  const fixtures = only ? all.filter((f) => f.id.includes(only)) : all;
  if (!fixtures.length) {
    console.error(only ? `No fixture id contains "${only}".` : `No fixtures found in ${FIXTURE_DIR}.`);
    return 1;
  }
  const model = env.AI_REVIEW_MODEL || DEFAULT_REVIEW_MODEL;
  const key = env.OPENROUTER_API_KEY ?? '';
  const verbose = has('--verbose');
  if (has('--dry') || !key) return dryRun(fixtures, model, verbose, has('--dry') ? '--dry' : 'OPENROUTER_API_KEY is not set');

  let costUsd = 0;
  const caller: Caller = { key, model, referer: env.APP_URL || undefined, onCost: (usd) => (costUsd += usd) };
  const concurrency = Math.max(1, Math.min(8, Number(value('concurrency')) || 4));
  console.log(`Reviewing ${fixtures.length} fixtures with ${model} (${concurrency} at a time)...\n`);
  const rows = await inParallel(fixtures, concurrency, async (f) => {
    const row = score(f, await reviewFixture(f, caller));
    if (verbose && row.outcome.stage !== 'mechanical') console.log(`----- sent for ${f.id} -----\n${buildReviewInput({ title: f.plan.title, description: f.plan.description }, f.plan.days)}\n`);
    return row;
  });
  printRows(rows, verbose);
  return exitCode(printSummary(rows, model, costUsd), has('--strict'));
}

// Run only when started directly (tsx scripts/eval-review.ts), not when a test imports the helpers above.
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e);
      process.exit(2);
    },
  );
}
