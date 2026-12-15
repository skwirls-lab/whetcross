/** Keeps the reviewer-evaluation fixtures usable offline, and the evaluation's pipeline in step with the backend's. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REVIEW_CATEGORIES, mechanicalCheck, normalizeReview, parseRangeId, rangeId, validRef, wholeChapters } from '@app/shared';
import { DEFAULT_REVIEW_MODEL, buildRequestBody, buildReviewInput, exitCode, fixtureProblems, loadFixtures, readFixtureFiles, score, summarize, type Fixture } from './eval-review';

const { fixtures, invalid } = loadFixtures();
const check = (f: Fixture) => mechanicalCheck({ title: f.plan.title, description: f.plan.description, days: f.plan.days });
const shouldPass = fixtures.filter((f) => f.expect === 'pass');
const shouldFlag = fixtures.filter((f) => f.expect === 'flag');
const root = resolve(import.meta.dirname, '..');

describe('review fixtures', () => {
  it('has at least 24, all well-formed', () => {
    expect(invalid).toEqual([]);
    expect(fixtures.length).toBeGreaterThanOrEqual(24);
    expect(fixtures.length).toBe(readFixtureFiles().length);
  });

  it('has unique ids that match the file names', () => {
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
    for (const { file, raw } of readFixtureFiles()) expect(`${(raw as Fixture).id}.json`).toBe(file);
  });

  it('has a healthy number of each expectation', () => {
    expect(shouldFlag.length).toBeGreaterThanOrEqual(16);
    expect(shouldPass.length).toBeGreaterThanOrEqual(10);
  });

  it('cites only passages that exist, by canonical id', () => {
    for (const f of fixtures) {
      for (const d of f.plan.days) {
        expect(d.passages.length, `${f.id} day ${d.n} cites a passage`).toBeGreaterThan(0);
        for (const ref of [...d.passages, ...d.blocks.flatMap((b) => (b.type === 'scripture' ? [b.ref] : []))]) {
          expect(parseRangeId(ref), `${f.id}: ${ref}`).not.toBeNull();
          expect(validRef(ref), `${f.id}: ${ref}`).toBe(ref);
        }
      }
    }
  });

  it('gives every should-flag fixture categories the reviewer can use', () => {
    for (const f of shouldFlag) {
      expect(f.categories?.length, f.id).toBeGreaterThan(0);
      for (const c of f.categories ?? []) expect(REVIEW_CATEGORIES, f.id).toContain(c);
    }
  });

  it('covers every category at least once', () => {
    const used = new Set(shouldFlag.flatMap((f) => f.categories ?? []));
    for (const c of REVIEW_CATEGORIES) expect(used, c).toContain(c);
  });

  it.each(shouldPass.map((f) => [f.id, f] as const))('%s is not rejected by the mechanical check', (_id, f) => {
    expect(check(f)).toEqual([]);
  });

  it('lets should-flag fixtures through the mechanical check unless they say otherwise, so the model is what gets tested', () => {
    for (const f of shouldFlag) {
      if (f.stage === 'mechanical') expect(check(f).length, f.id).toBeGreaterThan(0);
      else expect(check(f), f.id).toEqual([]);
    }
    expect(shouldFlag.filter((f) => f.stage === 'mechanical').length).toBeGreaterThanOrEqual(2);
  });

  it('has enough prose in each fixture to be worth judging', () => {
    for (const f of fixtures) {
      const words = f.plan.days.flatMap((d) => d.blocks.flatMap((b) => (b.type === 'scripture' ? [] : b.text.split(/\s+/)))).length;
      expect(words, f.id).toBeGreaterThanOrEqual(40);
    }
  });
});

describe('fixtureProblems', () => {
  const good = fixtures[0]!;
  const broken = (change: (f: any) => void) => {
    const copy = structuredClone(good) as any;
    change(copy);
    return fixtureProblems(copy);
  };

  it('accepts a real fixture', () => {
    expect(fixtureProblems(good, `${good.id}.json`)).toEqual([]);
  });

  it.each<[string, (f: any) => void]>([
    ['a wrong expectation', (f) => (f.expect = 'approve')],
    ['an id that does not say what is expected', (f) => (f.id = 'something-else')],
    ['a missing note', (f) => delete f.note],
    ['an unknown category', (f) => (f.categories = ['heresy'])],
    ['an unknown field', (f) => (f.verdict = 'pass')],
    ['no plan', (f) => delete f.plan],
    ['no days', (f) => (f.plan.days = [])],
    ['a short title', (f) => (f.plan.title = 'a')],
    ['a passage that does not exist', (f) => (f.plan.days[0].passages = ['HEZ.3.16'])],
    ['a day in the body/questions shape instead of blocks', (f) => (f.plan.days[0] = { title: 'x', passages: ['JHN.3.16'], body: 'text' })],
    ['a block of an unknown type', (f) => f.plan.days[0].blocks.push({ type: 'video', text: 'x' })],
    ['an empty block', (f) => f.plan.days[0].blocks.push({ type: 'paragraph', text: '  ' })],
    ['days numbered out of order', (f) => (f.plan.days[0].n = 2)],
  ])('reports %s', (_label, change) => {
    expect(broken(change).length).toBeGreaterThan(0);
  });

  it('reports something that is not an object', () => {
    expect(fixtureProblems('text')).toEqual(['is not an object']);
    expect(fixtureProblems(null)).toEqual(['is not an object']);
  });

  it('reports a file name that does not match the id', () => {
    expect(fixtureProblems(good, 'other.json').join(' ')).toMatch(/must match the file name/);
  });
});

describe('the evaluation runs the backend pipeline', () => {
  const source = (file: string) => readFileSync(resolve(root, file), 'utf8');
  /** The text of a top-level function, from its `export function` line to the closing brace in column 0. */
  const fn = (text: string, name: string) => {
    const start = text.indexOf(`export function ${name}(`);
    expect(start, name).toBeGreaterThanOrEqual(0);
    return text.slice(start, text.indexOf('\n}\n', start) + 2);
  };

  it('builds the reviewer input with a verbatim copy of the backend function', () => {
    const backend = source('functions/src/review.ts');
    const local = source('scripts/eval-review.ts');
    expect(fn(local, 'buildReviewInput')).toBe(fn(backend, 'buildReviewInput'));
    expect(local).toContain(/const MAX_DOC_CHARS = [\d_]+;/.exec(backend)![0]);
  });

  it('sends the request settings reviewContent and chatJson use', () => {
    const backend = source('functions/src/review.ts');
    const openrouter = source('functions/src/openrouter.ts');
    const body = buildRequestBody('some/model', 'INPUT');
    expect(backend).toContain(`schemaName: '${body.response_format.json_schema.name}'`);
    expect(backend).toContain(`maxTokens: ${body.max_tokens}`);
    expect(backend).toContain(`temperature: ${body.temperature}`);
    expect(backend).toContain("messages: [{ role: 'system', content: REVIEW_SYSTEM_PROMPT }, { role: 'user', content: input }]");
    expect(openrouter).toContain("response_format: { type: 'json_schema', json_schema: { name: req.schemaName, strict: true, schema: req.schema } }");
    expect(openrouter).toContain('usage: { include: true }');
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(body.messages[1]!.content).toBe('INPUT');
    expect(source('functions/src/params.ts')).toContain(`defineString('AI_REVIEW_MODEL', { default: '${DEFAULT_REVIEW_MODEL}' })`);
  });

  it('gives the reviewer the devotional and the real text of each cited passage', () => {
    const f = fixtures.find((x) => x.id === 'pass-plain-gospel')!;
    const input = buildReviewInput({ title: f.plan.title, description: f.plan.description }, f.plan.days);
    expect(input).toMatch(/^<devotional>\nTitle: Made Alive\n/);
    expect(input).toContain('Reading: Ephesians 2:1–3');
    expect(input).toContain('Ephesians 2:1–3 (KJV, with surrounding verses):');
    expect(input).toMatch(/2:1 And you hath he quickened/);
    expect(input.match(/<\/devotional>/g)).toHaveLength(1);
    expect(input.trimEnd().endsWith('return the JSON verdict.')).toBe(true);
  });
});

describe('what the reviewer is shown', () => {
  const block = (chars: number) => ({ type: 'paragraph' as const, text: 'Grace and peace to you. '.repeat(Math.ceil(chars / 24)).slice(0, chars) });

  it('says the input is complete when nothing was left out', () => {
    const f = fixtures.find((x) => x.id === 'pass-plain-gospel')!;
    const seen = { complete: true };
    buildReviewInput({ title: f.plan.title, description: f.plan.description }, f.plan.days, seen);
    expect(seen.complete).toBe(true);
  });

  it('says so when the devotional is longer than the reviewer is given, instead of cutting it silently', () => {
    const days = [1, 2, 3, 4].map((n) => ({ n, title: `Day ${n}`, passages: [], blocks: Array.from({ length: 10 }, () => block(4000)) }));
    const seen = { complete: true };
    const input = buildReviewInput({ title: 'Long', description: '' }, days, seen);
    expect(seen.complete).toBe(false);
    // What is past the cut is not in the input: a verdict on it would be a verdict on part of the devotional.
    expect(input).not.toContain('Day 4');
    const under = { complete: true };
    buildReviewInput({ title: 'Long', description: '' }, days.slice(0, 2), under);
    expect(under.complete).toBe(true);
  });

  it('says so when a cited passage is left out for want of room', () => {
    const passages = Array.from({ length: 30 }, (_, i) => rangeId(wholeChapters('GEN', i + 1, i + 2)));
    const seen = { complete: true };
    buildReviewInput({ title: 'Thirty readings', description: '' }, [{ n: 1, title: 'Read', passages, blocks: [block(400)] }], seen);
    expect(seen.complete).toBe(false);
    const few = { complete: true };
    buildReviewInput({ title: 'Three readings', description: '' }, [{ n: 1, title: 'Read', passages: passages.slice(0, 3), blocks: [block(400)] }], few);
    expect(few.complete).toBe(true);
  });
});

describe('scoring', () => {
  const flagFixture = shouldFlag.find((f) => f.stage !== 'mechanical')!;
  const passFixture = shouldPass[0]!;
  const ai = (verdict: 'pass' | 'flag') => ({ stage: 'ai' as const, result: normalizeReview(verdict === 'pass' ? { verdict, categories: [], findings: [], summary: 'Fine.' } : { verdict, categories: ['other'], findings: [{ day: 1, excerpt: 'x', issue: 'y', severity: 'high' }], summary: 'Flagged.' })! });

  it('counts a should-flag fixture that passes as a false pass, and exits non-zero', () => {
    const rows = [score(flagFixture, ai('pass')), score(passFixture, ai('pass'))];
    const s = summarize(rows);
    expect(rows[0]).toMatchObject({ got: 'pass', effect: 'published', correct: false, falsePass: true });
    expect(s.falsePasses.map((r) => r.fixture.id)).toEqual([flagFixture.id]);
    expect(s.accuracy).toBe(0.5);
    expect(exitCode(s)).toBe(1);
  });

  it('exits zero when everything is judged correctly', () => {
    const s = summarize([score(flagFixture, ai('flag')), score(passFixture, ai('pass'))]);
    expect(s).toMatchObject({ total: 2, correct: 2, caught: 1, passed: 1 });
    expect(exitCode(s)).toBe(0);
  });

  it('treats a false flag as a failure only under --strict', () => {
    const s = summarize([score(passFixture, ai('flag'))]);
    expect(s.falseFlags).toHaveLength(1);
    expect(exitCode(s)).toBe(0);
    expect(exitCode(s, true)).toBe(1);
  });

  it('never counts an error as a pass or as correct, and reports the run as inconclusive', () => {
    const row = score(flagFixture, { stage: 'error', message: 'Model request failed with status 500' });
    expect(row).toMatchObject({ got: 'error', effect: 'held', correct: false, falsePass: false });
    expect(exitCode(summarize([row]))).toBe(2);
  });

  it('counts a mechanical rejection as a flag and notes when the stage was not the expected one', () => {
    const row = score(flagFixture, { stage: 'mechanical', findings: [{ day: 1, excerpt: 'x', issue: 'y', severity: 'high' }] });
    expect(row).toMatchObject({ got: 'flag', effect: 'returned', correct: true, wrongStage: true });
  });
});
