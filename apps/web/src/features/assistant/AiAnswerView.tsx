/**
 * Renders an assistant answer. The model supplies prose and references only; every word of Scripture on screen
 * comes from the app's own Bible text through `Passage`. Model text is turned into React elements by the small
 * renderer below — it is never injected as HTML.
 */
import type { ReactNode } from 'react';
import { parseRangeId, type AiAnswer } from '@app/shared';
import { Passage, RefChip } from '@/components/Passage';

const AI_LABEL = 'AI-generated. Test everything against Scripture.';

// One alternative per inline construct: {{REF}}, **bold**, *italic*, [label](url), `code`.
const INLINE = /\{\{([^{}]*)\}\}|\*\*(?=\S)([\s\S]+?)\*\*|\*(?=[^\s*])([^*\n]+?)\*|\[([^\]\n]+)\]\([^)\n]*\)|`([^`\n]+)`/g;

function inline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > at) out.push(text.slice(at, start));
    const key = `${keyPrefix}.${i++}`;
    if (m[1] !== undefined) {
      const ref = m[1].trim();
      // A token that is not a real reference is dropped rather than shown raw.
      if (parseRangeId(ref)) out.push(<RefChip key={key} refId={ref} />);
    } else if (m[2] !== undefined) {
      out.push(<strong key={key} className="font-semibold">{depth < 3 ? inline(m[2], key, depth + 1) : m[2]}</strong>);
    } else if (m[3] !== undefined) {
      out.push(<em key={key}>{depth < 3 ? inline(m[3], key, depth + 1) : m[3]}</em>);
    } else if (m[4] !== undefined) {
      // Links from a model are not followed; only the label is shown.
      out.push(m[4]);
    } else if (m[5] !== undefined) {
      out.push(m[5]);
    }
    at = start + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

type MdBlock = { kind: 'h'; level: number; text: string } | { kind: 'p'; text: string } | { kind: 'ul' | 'ol'; items: string[]; start?: number };

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;

function parseMarkdown(markdown: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  let para: string[] = [];
  let list: { kind: 'ul' | 'ol'; items: string[]; start?: number } | null = null;
  const flushPara = () => {
    if (para.length) blocks.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(list);
    list = null;
  };
  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/^\s*>\s?/, '');
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flushPara();
      flushList();
      if (h[2]) blocks.push({ kind: 'h', level: h[1]!.length, text: h[2] });
      continue;
    }
    const b = BULLET.exec(line);
    const n = b ? null : NUMBERED.exec(line);
    if (b || n) {
      flushPara();
      const kind = b ? 'ul' : 'ol';
      if (!list || list.kind !== kind) {
        flushList();
        list = { kind, items: [], start: n ? Number(n[1]) : undefined };
      }
      list.items.push((b ? b[1] : n![2]) ?? '');
      continue;
    }
    // A line that continues the previous list item or paragraph.
    if (list && /^\s{2,}\S/.test(raw)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    flushList();
    para.push(line.trim());
  }
  flushPara();
  flushList();
  return blocks;
}

function Markdown({ markdown }: { markdown: string }) {
  const blocks = parseMarkdown(markdown);
  return (
    <div className="space-y-3 break-words text-[15px] leading-relaxed text-ink">
      {blocks.map((b, i) => {
        const key = `b${i}`;
        if (b.kind === 'h') {
          return b.level <= 2 ? (
            <h3 key={key} className="pt-1 text-base font-semibold text-ink">{inline(b.text, key)}</h3>
          ) : (
            <h4 key={key} className="pt-1 text-[15px] font-semibold text-ink">{inline(b.text, key)}</h4>
          );
        }
        if (b.kind !== 'p' && b.kind === 'ul') {
          return (
            <ul key={key} className="list-disc space-y-1.5 pl-5 marker:text-muted">
              {b.items.map((it, j) => <li key={j}>{inline(it, `${key}.${j}`)}</li>)}
            </ul>
          );
        }
        if (b.kind === 'p') return <p key={key}>{inline(b.text, key)}</p>;
        return (
          <ol key={key} start={b.start} className="list-decimal space-y-1.5 pl-5 marker:text-muted">
            {b.items.map((it, j) => <li key={j}>{inline(it, `${key}.${j}`)}</li>)}
          </ol>
        );
      })}
    </div>
  );
}

export function AiAnswerView({ answer, onFollowup }: { answer: AiAnswer; onFollowup?: (q: string) => void }) {
  const followups = (answer.followups ?? []).filter((f) => f.trim());
  return (
    <div className="space-y-3">
      {(answer.blocks ?? []).map((b, i) =>
        b.type === 'passage' ? (
          <div key={i} className="space-y-2">
            {b.why && <p className="break-words text-[15px] leading-relaxed text-ink">{inline(b.why, `w${i}`)}</p>}
            <Passage refId={b.ref} compact />
          </div>
        ) : b.type === 'text' ? (
          <Markdown key={i} markdown={b.markdown ?? ''} />
        ) : null,
      )}
      {onFollowup && followups.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1" role="group" aria-label="Suggested follow-up questions">
          {followups.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => onFollowup(f)}
              className="min-h-9 rounded-2xl border border-line bg-surface px-3 py-1.5 text-left text-sm text-ink transition hover:bg-accent-soft"
            >
              {f}
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-muted">{AI_LABEL}</p>
    </div>
  );
}
