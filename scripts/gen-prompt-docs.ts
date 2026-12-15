/** Writes docs/AI_PROMPTS.md from the prompts in code, so the document cannot drift. Run: npm run docs:prompts */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AI_MODES, AI_QUOTE_CORRECTION, AI_SYSTEM_PROMPT, REVIEW_SYSTEM_PROMPT, aiModeInstruction } from '../packages/shared/src/index';

const fence = (s: string) => '```text\n' + s.trim() + '\n```';
const out = `# AI prompts

Generated from \`packages/shared/src/ai.ts\` and \`packages/shared/src/review.ts\` by \`npm run docs:prompts\`.
Edit the prompts in code, then regenerate this file. Do not edit it by hand.

The rule behind both prompts: **the model never supplies Scripture text.** It gives references; the app shows
the text from its own Bible data. Everything a model returns is validated before anyone sees it
(\`validateAnswer\` for the assistant, \`normalizeReview\` for reviews), and a review that cannot be validated
holds the devotional for a person.

## Assistant: system prompt

${fence(AI_SYSTEM_PROMPT)}

## Assistant: per-mode instructions

${AI_MODES.map((m) => `### ${m}\n\n${fence(aiModeInstruction(m))}`).join('\n\n')}

## Assistant: correction sent when an answer quotes Scripture

${fence(AI_QUOTE_CORRECTION)}

## Reviewer: system prompt

The doctrinal baseline inside this prompt is the same text as in \`docs/MODERATION.md\`.

${fence(REVIEW_SYSTEM_PROMPT)}
`;
writeFileSync(resolve(import.meta.dirname, '../docs/AI_PROMPTS.md'), out);
console.log('Wrote docs/AI_PROMPTS.md');
