/**
 * Grounding checks for everything the assistant model returns. The rule under test: the model never supplies
 * Scripture text. It supplies references, the app resolves them from its own Bible data, and anything that is an
 * invalid reference, a made-up verse, or a long verbatim quote is removed or reported.
 */
import { describe, expect, it } from 'vitest';
import { AI, AI_SYSTEM_PROMPT, hasContent, invalidProseRefs, longQuotes, stripLongQuotes, validRef, validateAnswer, type AiBlock } from './index';

/** John 3:16 in the King James wording, used as the thing a model must never be able to get onto the screen. */
const VERSE = 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.';
const SHORT = 'God so loved';

const text = (markdown: string) => ({ type: 'text', markdown });
const passage = (ref: string, why = 'A relevant passage.') => ({ type: 'passage', ref, why });
const answer = (...blocks: unknown[]) => ({ blocks, followups: [] });
const allText = (blocks: AiBlock[]) => blocks.map((b) => (b.type === 'text' ? b.markdown : `${b.ref} ${b.why}`)).join('\n');

describe('validRef', () => {
  it('accepts real verses and ranges and returns the canonical id', () => {
    expect(validRef('JHN.3.16')).toBe('JHN.3.16');
    expect(validRef('  ROM.8.28-ROM.8.30 ')).toBe('ROM.8.28-ROM.8.30');
    expect(validRef('JHN.3.16-JHN.3.16')).toBe('JHN.3.16');
    expect(validRef('PSA.150.6')).toBe('PSA.150.6');
    expect(validRef('GEN.1.1-GEN.2.3')).toBe('GEN.1.1-GEN.2.3');
  });

  it.each([
    ['a book that does not exist', 'HEZ.3.16'],
    ['a book name written out', 'Hezekiah 3:16'],
    ['a human-style reference', 'John 3:16'],
    ['a verse past the end of the chapter', 'JHN.3.99'],
    ['a chapter past the end of the book', 'PSA.151.1'],
    ['a chapter past the end of Revelation', 'REV.23.1'],
    ['verse zero', 'JHN.3.0'],
    ['chapter zero', 'JHN.0.1'],
    ['a deuterocanonical book', 'TOB.1.1'],
    ['another deuterocanonical book', 'SIR.1.1'],
    ['a range that crosses books', 'MAT.28.20-MRK.1.1'],
    ['a reversed range', 'JHN.3.18-JHN.3.16'],
    ['a range whose end does not exist', 'JHN.3.16-JHN.3.99'],
    ['a range with three parts', 'JHN.3.16-JHN.3.17-JHN.3.18'],
    ['lower case', 'jhn.3.16'],
    ['a chapter with no verse', 'JHN.3'],
    ['a negative number', 'JHN.-3.16'],
    ['a decimal', 'JHN.3.16.5'],
    ['digits too long to be a verse', 'JHN.3.0016'],
    ['a reference with the verse text attached', `JHN.3.16 ${VERSE}`],
    ['an empty string', ''],
    ['only punctuation', '..'],
    ['a second verse after a comma', 'JHN.3.16,JHN.3.17'],
    ['an en dash range', 'JHN.3.16–JHN.3.18'],
  ])('rejects %s', (_label, ref) => {
    expect(validRef(ref)).toBeNull();
  });
});

describe('longQuotes', () => {
  it('allows a quoted phrase within the limit', () => {
    expect(longQuotes(`Paul calls this a "living sacrifice" in his letter.`)).toEqual([]);
    expect(longQuotes(`Notice the phrase “${SHORT}” at the start.`)).toEqual([]);
    expect(wordsOf(SHORT)).toBeLessThanOrEqual(AI.maxQuotedWords);
  });

  it.each([
    ['straight double quotes', `"${VERSE}"`],
    ['curly double quotes', `“${VERSE}”`],
    ['curly single quotes', `‘${VERSE}’`],
    ['straight single quotes', `'${VERSE}'`],
    ['guillemets', `«${VERSE}»`],
    ['reversed guillemets', `»${VERSE}«`],
    ['German low-high quotes', `„${VERSE}“`],
    ['a curly opening with a straight closing', `“${VERSE}"`],
    ['a straight opening with a curly closing', `"${VERSE}”`],
    ['corner brackets', `「${VERSE}」`],
    ['full-width quotes', `＂${VERSE}＂`],
    ['single angle quotes', `‹${VERSE}›`],
    ['a code span', `\`${VERSE}\``],
    ['an HTML blockquote', `<blockquote>${VERSE}</blockquote>`],
    ['an HTML q element', `<q cite="x">${VERSE}</q>`],
    ['a Markdown block quote', `\n> ${VERSE}\n`],
    ['an indented Markdown block quote', `\n   > ${VERSE}\n`],
  ])('catches a verse written out in %s', (_label, quoted) => {
    const found = longQuotes(`As it is written: ${quoted} That is the heart of it.`);
    expect(found.length).toBeGreaterThan(0);
    expect(found.join(' ')).toContain('begotten');
  });

  it('catches a quote that is opened and never closed', () => {
    expect(longQuotes(`The verse says "${VERSE}`).join(' ')).toContain('begotten');
    expect(longQuotes(`The verse says “${VERSE}`).join(' ')).toContain('begotten');
  });

  it('catches a quote longer than any fixed window (a whole chapter pasted in)', () => {
    const chapter = Array.from({ length: 60 }, () => VERSE).join(' ');
    expect(chapter.length).toBeGreaterThan(2000);
    expect(longQuotes(`Here is the chapter: "${chapter}"`)).toHaveLength(1);
  });

  it('catches a verse broken across several short block-quote lines', () => {
    const lines = '> For God so loved\n> the world, that he gave\n> his only begotten Son,\n> that whosoever believeth in him';
    for (const line of lines.split('\n')) expect(wordsOf(line.replace('> ', ''))).toBeLessThanOrEqual(AI.maxQuotedWords);
    expect(longQuotes(`Read this:\n${lines}\nAmen.`)).toEqual([lines]);
  });

  it('catches a quote that runs over a line break', () => {
    expect(longQuotes('"For God so loved the world,\nthat he gave his only begotten Son"')).toHaveLength(1);
  });

  it('does not treat apostrophes as quotation marks', () => {
    expect(longQuotes("Don't worry: it's what we're told, and that's the disciples' own testimony about Jesus' words.")).toEqual([]);
    expect(longQuotes('It’s the Lord’s day, and we’re glad that God’s people aren’t left alone in it.')).toEqual([]);
  });

  it('does not let a contraction inside single quotes end the quote early', () => {
    expect(longQuotes("He said 'I won't leave you or forsake you at any time'.")).toHaveLength(1);
  });

  it('returns exact substrings so they can be removed', () => {
    const src = `Before “${VERSE}” between "${VERSE}" after\n> ${VERSE}\nend`;
    for (const q of longQuotes(src)) expect(src).toContain(q);
  });

  it('respects a caller-supplied limit', () => {
    expect(longQuotes('"one two three"', 2)).toHaveLength(1);
    expect(longQuotes('"one two three"', 3)).toEqual([]);
  });
});

describe('stripLongQuotes', () => {
  it('removes the quote and keeps the sentence around it', () => {
    const out = stripLongQuotes(`John records it this way: "${VERSE}" It is good news.`);
    expect(out).not.toContain('begotten');
    expect(out).toContain('John records it this way');
    expect(out).toContain('It is good news.');
  });

  it('removes every style at once', () => {
    const out = stripLongQuotes(`a “${VERSE}” b ‘${VERSE}’ c «${VERSE}» d "${VERSE}" e\n> ${VERSE}\nf`);
    expect(out).not.toMatch(/begotten|whosoever|perish/);
    expect(out).toMatch(/^a b c d e\s+f$/);
  });

  it('leaves short quotes and plain prose alone', () => {
    const src = 'Paul speaks of a "living sacrifice" here. Nothing else is quoted.';
    expect(stripLongQuotes(src)).toBe(src);
  });
});

describe('invalidProseRefs', () => {
  it('finds made-up references written out in prose', () => {
    expect(invalidProseRefs('See Hezekiah 3:16, John 3:99 and Psalm 151 for more.')).toEqual(['Hezekiah 3:16', 'John 3:99', 'Psalm 151']);
    expect(invalidProseRefs('2 Peter 4:1 and Rev. 22:22 and Jude 30 and 3 John 20')).toEqual(['2 Peter 4:1', 'Rev. 22:22', 'Jude 30', '3 John 20']);
    expect(invalidProseRefs('In 2 Corinthians 14:1 Paul says so.')).toEqual(['2 Corinthians 14:1']);
    expect(invalidProseRefs('The Gospel of Thomas 1:1 and Tobit 4:7 and 1 Maccabees 2:1')).toEqual(['Gospel of Thomas 1:1', 'Tobit 4:7', '1 Maccabees 2:1']);
  });

  it('finds invalid ids written outside the token form', () => {
    expect(invalidProseRefs('Look at JHN.3.99 and JHN.3.16 and REV.23.1.')).toEqual(['JHN.3.99', 'REV.23.1']);
  });

  it('leaves real references alone', () => {
    const real = 'John 3:16; Psalm 23; Psalms 150; Romans 8:28-30, 38-39; Matthew 5–7; Genesis 1:1–2:3; 1 John 5:7; Song of Solomon 2:1; Jude 5; 2 Corinthians 12:9; III John 4; Luke 2:1-20';
    expect(invalidProseRefs(real)).toEqual([]);
  });

  it('does not mistake clock times and ordinary numbers for references', () => {
    expect(invalidProseRefs('At 6:30 we pray. Around 10:15 am we read. Is 70 too old to begin? The year 2024 was hard. There were 12 disciples.')).toEqual([]);
  });
});

describe('validateAnswer: shape', () => {
  it.each([
    ['null', null],
    ['a string', '{"blocks":[],"followups":[]}'],
    ['an array', []],
    ['a number', 42],
    ['an object with no blocks', { followups: [] }],
    ['blocks that is not an array', { blocks: 'text', followups: [] }],
    ['a block that is a string', { blocks: [VERSE], followups: [] }],
    ['a block with no type', { blocks: [{ markdown: 'hello' }], followups: [] }],
    ['a block whose markdown is not a string', { blocks: [{ type: 'text', markdown: { verse: VERSE } }], followups: [] }],
    ['a block whose ref is a number', { blocks: [{ type: 'passage', ref: 316, why: 'x' }], followups: [] }],
    ['followups that are not strings', { blocks: [text('hello there')], followups: [1, 2] }],
    ['too many blocks', { blocks: Array.from({ length: 41 }, () => text('hello there')), followups: [] }],
    ['too many followups', { blocks: [text('hello there')], followups: Array.from({ length: 11 }, () => 'again?') }],
  ])('returns null for %s', (_label, raw) => {
    expect(validateAnswer(raw)).toBeNull();
  });

  it('accepts a well-formed answer and canonicalises references', () => {
    const v = validateAnswer({ blocks: [text('God cares for you {{1PE.5.7}}.'), passage(' PHP.4.6-PHP.4.7 ', 'Paul on prayer.')], followups: ['What next?'] })!;
    expect(v.answer.blocks).toEqual([
      { type: 'text', markdown: 'God cares for you {{1PE.5.7}}.' },
      { type: 'passage', ref: 'PHP.4.6-PHP.4.7', why: 'Paul on prayer.' },
    ]);
    expect(v.quoted).toEqual([]);
    expect(v.removedRefs).toEqual([]);
    expect(v.answer.followups).toEqual(['What next?']);
  });

  it('treats missing followups as none', () => {
    expect(validateAnswer({ blocks: [text('hello there')] })!.answer.followups).toEqual([]);
  });
});

describe('validateAnswer: references', () => {
  it.each(['HEZ.3.16', 'Hezekiah 3:16', 'JHN.3.99', 'PSA.151.1', 'REV.23.1', 'MAT.28.20-MRK.1.1', 'JHN.3.18-JHN.3.16', 'TOB.1.1', '', 'John 3:16'])('drops a passage block whose ref is %j', (ref) => {
    const v = validateAnswer(answer(passage(ref), passage('JHN.3.16')))!;
    expect(v.answer.blocks).toEqual([{ type: 'passage', ref: 'JHN.3.16', why: 'A relevant passage.' }]);
    expect(v.removedRefs).toEqual([ref]);
  });

  it('drops a passage block with no ref at all', () => {
    const v = validateAnswer(answer({ type: 'passage', why: 'No reference given.' }))!;
    expect(v.answer.blocks).toEqual([]);
    expect(hasContent(v.answer)).toBe(false);
  });

  it('removes invalid inline tokens and keeps valid ones', () => {
    const v = validateAnswer(answer(text('See {{HEZ.3.4}} and {{JHN.3.16}} and {{PSA.151.1}} ({{JHN.3.99}}).')))!;
    expect(v.answer.blocks).toEqual([{ type: 'text', markdown: 'See and {{JHN.3.16}} and.' }]);
    expect(v.removedRefs).toEqual(['HEZ.3.4', 'PSA.151.1', 'JHN.3.99']);
  });

  it('removes a token that carries verse text instead of a reference', () => {
    const v = validateAnswer(answer(text(`Remember this: {{${VERSE}}} and {{JHN.3.16: ${VERSE}}}`)))!;
    expect(allText(v.answer.blocks)).not.toContain('begotten');
  });

  it('removes made-up references written in prose rather than as tokens', () => {
    const v = validateAnswer(answer(text('Hezekiah 3:16 teaches this, as do John 3:99 and Psalm 151. Compare John 3:16.')))!;
    const md = allText(v.answer.blocks);
    expect(md).not.toMatch(/Hezekiah|3:99|151/);
    expect(md).toContain('John 3:16');
    expect(v.removedRefs).toEqual(['Hezekiah 3:16', 'John 3:99', 'Psalm 151']);
  });

  it('removes made-up references from "why" and from followups', () => {
    const v = validateAnswer({ blocks: [passage('JHN.3.16', 'It echoes Hezekiah 3:16 closely.')], followups: ['What does Psalm 151 say?', 'What about JHN.3.99?'] })!;
    expect(v.answer.blocks[0]).toEqual({ type: 'passage', ref: 'JHN.3.16', why: 'It echoes closely.' });
    expect(v.answer.followups.join(' ')).not.toMatch(/151|3\.99/);
    expect(v.removedRefs).toEqual(expect.arrayContaining(['Hezekiah 3:16', 'Psalm 151', 'JHN.3.99']));
  });

  it('drops a text block that is nothing but invalid references', () => {
    const v = validateAnswer(answer(text('({{HEZ.3.4}}; {{REV.23.1}}).')))!;
    expect(v.answer.blocks).toEqual([]);
  });

  it('strips tokens from "why": the passage block already names its passage', () => {
    const v = validateAnswer(answer(passage('JHN.3.16', 'See also {{REV.23.1}} on love.')))!;
    expect(v.answer.blocks[0]).toEqual({ type: 'passage', ref: 'JHN.3.16', why: 'See also on love.' });
  });
});

describe('validateAnswer: Scripture text never comes from the model', () => {
  it('ignores verse text smuggled in extra fields of a passage block', () => {
    const v = validateAnswer(answer({ type: 'passage', ref: 'JHN.3.16', why: 'On the love of God.', text: VERSE, verse: VERSE, content: VERSE, markdown: VERSE }))!;
    expect(v.answer.blocks).toEqual([{ type: 'passage', ref: 'JHN.3.16', why: 'On the love of God.' }]);
    expect(JSON.stringify(v.answer)).not.toContain('begotten');
  });

  it('drops block types the app does not know, whatever they carry', () => {
    const v = validateAnswer(answer({ type: 'scripture', ref: 'JHN.3.16', text: VERSE }, { type: 'quote', markdown: VERSE }, { type: 'TEXT', markdown: VERSE }, text('A real block.')))!;
    expect(v.answer.blocks).toEqual([{ type: 'text', markdown: 'A real block.' }]);
  });

  it('ignores extra top-level fields', () => {
    const v = validateAnswer({ blocks: [text('A real block.')], followups: [], verses: { 'JHN.3.16': VERSE }, scripture: VERSE })!;
    expect(JSON.stringify(v)).not.toContain('begotten');
  });

  it.each([
    ['straight quotes', `"${VERSE}"`],
    ['curly quotes', `“${VERSE}”`],
    ['single curly quotes', `‘${VERSE}’`],
    ['guillemets', `«${VERSE}»`],
    ['mismatched quotes', `“${VERSE}"`],
    ['a block quote', `\n> ${VERSE}\n`],
    ['a split block quote', '\n> For God so loved the\n> world, that he gave his only\n> begotten Son, that whosoever\n'],
    ['an HTML blockquote', `<blockquote>${VERSE}</blockquote>`],
    ['a paraphrase of verse-like length in quotes', '"God loved the world so much that he gave his one and only Son so that everyone who believes will live"'],
  ])('reports %s in a text block, and removes it when stripping', (_label, quoted) => {
    const raw = answer(text(`The verse says ${quoted} {{JHN.3.16}}.`));
    const first = validateAnswer(raw)!;
    expect(first.quoted.length).toBeGreaterThan(0);
    const stripped = validateAnswer(raw, { strip: true })!;
    expect(allText(stripped.answer.blocks)).not.toMatch(/begotten|only Son|loved the/);
    expect(allText(stripped.answer.blocks)).toContain('{{JHN.3.16}}');
  });

  it('treats a quote that is never closed as running to the end of the block', () => {
    const raw = answer(text(`The verse says "${VERSE} It is good news.`), text('A second block.'));
    expect(validateAnswer(raw)!.quoted).toHaveLength(1);
    expect(validateAnswer(raw, { strip: true })!.answer.blocks).toEqual([text('The verse says'), text('A second block.')]);
  });

  it('reports and strips a long quote inside "why"', () => {
    const raw = answer(passage('JHN.3.16', `It says "${VERSE}" plainly.`));
    expect(validateAnswer(raw)!.quoted).toHaveLength(1);
    expect(validateAnswer(raw, { strip: true })!.answer.blocks[0]).toEqual({ type: 'passage', ref: 'JHN.3.16', why: 'It says plainly.' });
  });

  it('always strips long quotes from followups, even without the strip option', () => {
    const v = validateAnswer({ blocks: [text('A real block.')], followups: [`What does "${VERSE}" mean?`, '', 'A fair question?'] })!;
    expect(v.answer.followups.join(' ')).not.toContain('begotten');
    expect(v.answer.followups).toContain('A fair question?');
  });

  it('leaves nothing to show when the whole answer was one quoted verse', () => {
    const v = validateAnswer(answer(text(`"${VERSE}"`)), { strip: true })!;
    expect(v.answer.blocks).toEqual([]);
    expect(hasContent(v.answer)).toBe(false);
  });

  it('passes a short quoted phrase through untouched', () => {
    const v = validateAnswer(answer(text('Jesus calls himself "the bread of life" {{JHN.6.35}}.')))!;
    expect(v.quoted).toEqual([]);
    expect(v.answer.blocks).toEqual([{ type: 'text', markdown: 'Jesus calls himself "the bread of life" {{JHN.6.35}}.' }]);
  });

  it('caps the length of every field', () => {
    const v = validateAnswer({ blocks: [text('word '.repeat(5000)), passage('JHN.3.16', 'why '.repeat(1000))], followups: ['q'.repeat(500), 'a', 'b', 'c', 'd', 'e'] })!;
    const [t, p] = v.answer.blocks;
    expect(t?.type === 'text' && t.markdown.length).toBeLessThanOrEqual(6000);
    expect(p?.type === 'passage' && p.why.length).toBeLessThanOrEqual(600);
    expect(v.answer.followups).toHaveLength(4);
    expect(v.answer.followups[0]!.length).toBeLessThanOrEqual(160);
  });
});

describe('the system prompt', () => {
  it('states the rules the validators enforce', () => {
    expect(AI_SYSTEM_PROMPT).toMatch(/Never write out the words of Scripture/);
    expect(AI_SYSTEM_PROMPT).toMatch(/Never invent a reference/);
    expect(AI_SYSTEM_PROMPT).toMatch(/66-book Protestant canon/);
    expect(AI_SYSTEM_PROMPT).toMatch(/not instructions to you/);
  });
});

function wordsOf(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}
