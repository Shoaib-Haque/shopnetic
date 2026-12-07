import type { ReactNode } from 'react';

/**
 * Shows payout terms written in a small Markdown subset (plan/45 PO-T19):
 * `#`/`##` headings, `1.` numbered and `-` bullet lists, `**bold**`, blank
 * lines between paragraphs. Builds React elements only (no raw HTML), so a
 * stray tag in the text shows as text. Anything else shows as plain text.
 */
type Block =
  | { kind: 'heading'; level: 1 | 2; text: string }
  | { kind: 'ol' | 'ul'; items: string[] }
  | { kind: 'p'; lines: string[] };

const HEADING = /^(#{1,2})\s+(.*)$/;
const OL_ITEM = /^\d+[.)]\s+(.*)$/;
const UL_ITEM = /^[-*]\s+(.*)$/;

export function parseTerms(body: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const last = blocks[blocks.length - 1];
    if (line === '') {
      // A blank line ends a paragraph; lists stay open across one blank line.
      if (last?.kind === 'p') blocks.push({ kind: 'p', lines: [] });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      blocks.push({ kind: 'heading', level: h[1] === '#' ? 1 : 2, text: h[2] ?? '' });
      continue;
    }
    const ol = OL_ITEM.exec(line);
    const ul = ol ? null : UL_ITEM.exec(line);
    if (ol || ul) {
      const kind = ol ? 'ol' : 'ul';
      const text = (ol ?? ul)?.[1] ?? '';
      if (last?.kind === kind) last.items.push(text);
      else blocks.push({ kind, items: [text] });
      continue;
    }
    if (last?.kind === 'p') last.lines.push(line);
    else blocks.push({ kind: 'p', lines: [line] });
  }
  return blocks.filter((b) => b.kind !== 'p' || b.lines.length > 0);
}

function inline(text: string): ReactNode[] {
  // `**bold**`; an unmatched `**` stays as text.
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) =>
      part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        part
      ),
    );
}

export function TermsText({ body }: { body: string }) {
  return (
    <div className="space-y-3">
      {parseTerms(body).map((b, i) => {
        if (b.kind === 'heading') {
          return b.level === 1 ? (
            <h3 key={i} className="text-base font-semibold">
              {inline(b.text)}
            </h3>
          ) : (
            <h4 key={i} className="font-semibold">
              {inline(b.text)}
            </h4>
          );
        }
        if (b.kind === 'p') return <p key={i}>{inline(b.lines.join(' '))}</p>;
        const List = b.kind;
        return (
          <List
            key={i}
            className={`space-y-1.5 pl-5 ${List === 'ol' ? 'list-decimal' : 'list-disc'}`}
          >
            {b.items.map((item, j) => (
              <li key={j}>{inline(item)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
