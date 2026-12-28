/**
 * plan/54 SR-P14: turns the plain text of an email into blocks for the HTML version. The text stays
 * the source: templates (also the ones staff edit) need no HTML, and the text part is what they wrote.
 */
export type EmailBlock =
  | { type: 'text'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'item'; qty: number; title: string; meta?: string; price?: string }
  | { type: 'bullet'; text: string }
  | { type: 'money'; label: string; amount: string; strong: boolean }
  | { type: 'box'; title: string; lines: string[] }
  | { type: 'link'; url: string; label: string | null };

const URL_ONLY = /^(?:(.{2,60}?):\s+)?(https?:\/\/\S+)$/;
const ITEM = /^- (\d+)x (.+)$/;
/** The order confirmation writes "Title (Seller) — $29.95 ea". */
const ITEM_TAIL = /^(.*) \(([^()]+)\) — (-?\$[\d,]+\.\d{2}) ea$/;
/** "Shipping: $5.00", also a plain count like "Orders: 12". */
const MONEY = /^(?:- )?(.{2,90}?): (-?\$[\d,]+\.\d{2}|\d[\d,]*%?)( \([^)]*\))?$/;
const STRONG_MONEY = /^(order total|total|you earn)$/i;
/** A short first line above more lines, e.g. "To do" or "Shipping Address:". */
const HEADING = /^[A-Z][^.!?$]{1,45}$/;
/** Templates written by hand are wrapped near 80 characters. */
const WRAPPED_AT = 60;

/** Joins lines that were only wrapped for width. */
function unwrap(lines: string[]): string[] {
  const out: string[] = [];
  let open = false;
  for (const line of lines) {
    const last = out.length - 1;
    const starts = line.startsWith('- ') || URL_ONLY.test(line);
    if (open && !starts) out[last] = `${out[last] ?? ''} ${line}`;
    else out.push(line);
    open = !starts && line.length > WRAPPED_AT && !/[.!?:]$/.test(line);
  }
  return out;
}

function lineBlock(line: string): EmailBlock | null {
  const link = URL_ONLY.exec(line);
  if (link?.[2]) return { type: 'link', url: link[2], label: link[1] ?? null };
  const item = ITEM.exec(line);
  if (item?.[1] && item[2]) {
    const tail = ITEM_TAIL.exec(item[2]);
    return tail?.[1] && tail[2] && tail[3]
      ? { type: 'item', qty: Number(item[1]), title: tail[1], meta: tail[2], price: tail[3] }
      : { type: 'item', qty: Number(item[1]), title: item[2] };
  }
  const money = MONEY.exec(line);
  if (money?.[1] && money[2]) {
    return {
      type: 'money',
      label: `${money[1]}${money[3] ?? ''}`,
      amount: money[2],
      strong: STRONG_MONEY.test(money[1]),
    };
  }
  return line.startsWith('- ') ? { type: 'bullet', text: line.slice(2) } : null;
}

export function textToBlocks(text: string): EmailBlock[] {
  const blocks: EmailBlock[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    let lines = unwrap(
      paragraph
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l !== ''),
    );
    const [first, second] = lines;
    if (first && second && HEADING.test(first) && !lineBlock(first) && !URL_ONLY.test(second)) {
      const title = first.replace(/:$/, '');
      lines = lines.slice(1);
      if (/address$/i.test(title)) {
        blocks.push({ type: 'box', title, lines });
        continue;
      }
      blocks.push({ type: 'heading', text: title });
    }
    let run: string[] = [];
    const flush = (): void => {
      if (run.length > 0) blocks.push({ type: 'text', text: run.join('\n') });
      run = [];
    };
    for (const line of lines) {
      const block = lineBlock(line);
      if (block) {
        flush();
        blocks.push(block);
      } else run.push(line);
    }
    flush();
  }
  return blocks;
}
