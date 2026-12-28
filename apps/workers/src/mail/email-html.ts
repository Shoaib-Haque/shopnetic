import type { EmailBlock } from './email-blocks.js';
import { textToBlocks } from './email-blocks.js';
import { emailLook, linkLabel, type EmailTone } from './email-look.js';

/** Details of a bought item, to add a picture and price to its line. */
export interface EmailItem {
  title: string;
  qty: number;
  imageUrl: string | null;
  price: string;
}

export interface EmailSite {
  appWebUrl: string;
  sellerWebUrl: string;
  adminWebUrl: string;
  legalName: string;
  legalAddress: string;
}

export interface EmailInput {
  subject: string;
  text: string;
  /** Event key, e.g. `buyer.parcel_delivered`: picks the colour, heading and footer. */
  key?: string | undefined;
  vars?: Record<string, unknown>;
  items?: readonly EmailItem[];
}

const PANEL: Record<EmailTone, string> = {
  good: '#8fd6b3',
  move: '#9bd0f4',
  task: '#ffcf3f',
  alert: '#ff9166',
  neutral: '#d3dee3',
};
const INK = '#0d1f2b';
const SOFT = '#4b606c';
const LINE = '#d3dee3';
const MIST = '#edf3f5';
const LINK = '#17617f';
const FONT = "font-family:Archivo,'Helvetica Neue',Helvetica,Arial,sans-serif;";
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const STEPS = ['Placed', 'Packed', 'On its way', 'Delivered'];
/** Mail programs with dark mode read this; the others keep the light colours of the inline styles. */
const STYLE = `@media (prefers-color-scheme:dark){body,.bg{background:#0b1821!important}.card{background:#132733!important}.ink{color:#eef5f8!important}.soft{color:#a3b7c1!important}.line{border-color:#274050!important}.btn{background:#eef5f8!important}.btn a{color:#0d1f2b!important}.box{background:#0b1821!important}.link{color:#8fcbe6!important}.step{background:#7fd3a4!important}}@media (max-width:480px){.pad{padding-left:22px!important;padding-right:22px!important}.head{font-size:32px!important;line-height:35px!important}.out{padding:0!important}.card,.top{border-radius:0!important}}`;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inlineLinks(text: string): string {
  return text
    .split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/)
    .map((part, i) =>
      i % 2 === 1
        ? `<a href="${escapeHtml(part)}" class="link" style="color:${LINK};word-break:break-all;">${escapeHtml(part)}</a>`
        : escapeHtml(part).replace(/\n/g, '<br>'),
    )
    .join('');
}

/** `html` is ready markup: escape text before it comes here. */
function para(
  html: string,
  o: { size?: number; soft?: boolean; bold?: boolean; top?: number } = {},
) {
  const size = o.size ?? 16;
  return `<p class="${o.soft ? 'soft' : 'ink'}" style="${FONT}margin:${o.top ?? 0}px 0 0;font-size:${size}px;line-height:${Math.round(size * 1.5)}px;font-weight:${o.bold ? 700 : 400};color:${o.soft ? SOFT : INK};">${html}</p>`;
}

/** Order and return numbers stay on one line. */
function unbrokenNumbers(html: string): string {
  return html.replace(/\b[A-Z]{2,4}-\d{6}-\w+/g, '<span style="white-space:nowrap;">$&</span>');
}

function heading(text: string): string {
  return `<h2 class="ink" style="${FONT}margin:0;font-size:19px;line-height:26px;font-weight:800;color:${INK};">${escapeHtml(text)}</h2>`;
}

function button(url: string, label: string): string {
  return `<table ${TABLE}><tr><td class="btn" bgcolor="${INK}" style="border-radius:999px;"><a href="${escapeHtml(url)}" style="${FONT}display:inline-block;padding:15px 30px;font-size:16px;font-weight:700;line-height:20px;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a></td></tr></table>`;
}

function itemRow(b: Extract<EmailBlock, { type: 'item' }>, first: boolean, found?: EmailItem) {
  const cell = `class="line" valign="middle" style="${first ? '' : `border-top:1px solid ${LINE};`}padding:14px 0`;
  const picture = found?.imageUrl
    ? `<td ${cell} 14px 0;" width="82"><img src="${escapeHtml(found.imageUrl)}" width="80" height="80" alt="" class="line" style="display:block;border:1px solid ${LINE};border-radius:14px;background:#ffffff;object-fit:contain;"></td>`
    : '';
  const meta = [`Qty ${b.qty}`, ...(b.meta ? [b.meta] : [])].join(' · ');
  const price = b.price ?? found?.price;
  return `<tr>${picture}<td ${cell} 14px ${picture ? 14 : 0}px;">${para(escapeHtml(b.title), { size: 15, bold: true })}${para(escapeHtml(meta), { size: 13, soft: true, top: 2 })}</td>${price ? `<td ${cell} 14px 14px;" align="right">${para(escapeHtml(price), { size: 15, bold: true })}</td>` : ''}</tr>`;
}

function moneyRow(b: Extract<EmailBlock, { type: 'money' }>): string {
  const style = b.strong ? `border-top:1px solid ${LINE};padding:12px 0;` : 'padding:3px 0;';
  const opts = b.strong ? { size: 18, bold: true } : { size: 15, soft: true };
  const amount = b.label === 'Shipping' && b.amount === '$0.00' ? 'Free' : b.amount;
  return `<tr><td class="line" style="${style}">${para(escapeHtml(b.label), opts)}</td><td class="line" align="right" style="${style}">${para(escapeHtml(amount), opts)}</td></tr>`;
}

function bulletRow(text: string): string {
  return `<tr><td width="20" valign="top" style="padding:3px 0;">${para('&bull;')}</td><td style="padding:3px 0;">${para(inlineLinks(text))}</td></tr>`;
}

function progress(done: number): string {
  const cells = STEPS.map((name, i) => {
    const on = i < done;
    return `<td width="25%" valign="top" style="padding-right:${i === 3 ? 0 : 6}px;"><div class="${on ? 'step' : ''}" style="height:8px;border-radius:4px;background:${on ? '#17683f' : '#c3d0d6'};font-size:0;line-height:0;">&nbsp;</div>${para(`${name}${on ? ' &#10003;' : ''}`, { size: 13, soft: !on, bold: on, top: 6 })}</td>`;
  });
  return `<table ${TABLE} width="100%"><tr>${cells.join('')}</tr></table>`;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Runs of rows share one table; everything else stands alone. */
function renderBlocks(blocks: EmailBlock[], items: readonly EmailItem[], own: Set<string | null>) {
  const out: string[] = [];
  let hasButton = false;
  let rows: string[] = [];
  let rowType = '';
  const flush = (): void => {
    if (rows.length > 0) out.push(`<table ${TABLE} width="100%">${rows.join('')}</table>`);
    rows = [];
    rowType = '';
  };
  for (const b of blocks) {
    if (b.type === 'item' || b.type === 'money' || b.type === 'bullet') {
      if (rowType !== b.type) flush();
      rowType = b.type;
      rows.push(
        b.type === 'bullet'
          ? bulletRow(b.text)
          : b.type === 'money'
            ? moneyRow(b)
            : itemRow(
                b,
                rows.length === 0,
                items.find((i) => i.title === b.title && i.qty === b.qty) ??
                  items.find((i) => i.title === b.title),
              ),
      );
      continue;
    }
    flush();
    if (b.type === 'heading') out.push(heading(b.text));
    else if (b.type === 'text') out.push(para(inlineLinks(b.text)));
    else if (b.type === 'box') {
      out.push(
        `<table ${TABLE} width="100%"><tr><td class="box" bgcolor="${MIST}" style="border-radius:14px;padding:18px 20px;">${heading(b.title)}${para(b.lines.map(escapeHtml).join('<br>'), { size: 15, top: 4 })}</td></tr></table>`,
      );
    } else if (!own.has(originOf(b.url))) {
      // Not one of our sites (a template can hold any address): show where it goes.
      out.push(para(`${b.label ? `${escapeHtml(b.label)}: ` : ''}${inlineLinks(b.url)}`));
    } else if (hasButton) {
      out.push(
        `<p style="${FONT}margin:0;font-size:16px;line-height:24px;font-weight:700;"><a href="${escapeHtml(b.url)}" class="link" style="color:${LINK};">${escapeHtml(linkLabel(b.url, b.label))}</a></p>`,
      );
    } else {
      hasButton = true;
      out.push(button(b.url, linkLabel(b.url, b.label)));
      // Links with a secret in them are used once, often from another program: also give the address.
      if (/[?&](token|code)=|verify|invite|reset/.test(b.url)) {
        out.push(
          para(
            `Button not working? Copy this address into your browser:<br>${inlineLinks(b.url)}`,
            {
              size: 14,
              soft: true,
            },
          ),
        );
      }
    }
  }
  flush();
  return out;
}

function footer(key: string | undefined, site: EmailSite): string {
  const settings = (url: string): string =>
    ` <a href="${escapeHtml(url)}" class="link" style="color:${LINK};">Notification settings</a>`;
  const why = key?.startsWith('buyer.')
    ? `You get this email because you have a Shopnetic account.${settings(`${site.appWebUrl}/en/account/notifications`)}`
    : key?.startsWith('seller.')
      ? `You get this email because you sell on Shopnetic.${settings(`${site.sellerWebUrl}/en/settings/notifications`)}`
      : key?.startsWith('staff.')
        ? 'You get this email because you work for Shopnetic.'
        : 'You get this email because this address was used on Shopnetic.';
  return `${para(why, { size: 13, soft: true })}${para(`${escapeHtml(site.legalName)}, ${escapeHtml(site.legalAddress)}`, { size: 13, soft: true, top: 8 })}`;
}

/** The HTML part of an email. The text part is sent with it, unchanged. */
export function renderEmailHtml(input: EmailInput, site: EmailSite): string {
  const { subject, text, key, vars = {}, items = [] } = input;
  const look = emailLook(key, vars, text);
  let blocks = textToBlocks(text);
  // The heading and the line under it already say these two.
  if (key === 'buyer.order_placed') {
    blocks = blocks.filter(
      (b) => !(b.type === 'text' && /^(Thank you for your order!|Order Number: \S+)$/.test(b.text)),
    );
  }
  const head = look.heading ?? subject;
  const order = typeof vars['orderNumber'] === 'string' ? vars['orderNumber'] : null;
  const seller =
    key?.startsWith('buyer.') && typeof vars['sellerName'] === 'string' ? vars['sellerName'] : null;
  const under = look.heading && order ? `Order ${order}${seller ? ` from ${seller}` : ''}` : null;
  const size = head.length > 36 ? 32 : 44;
  const lead = blocks.find((b) => b.type === 'text');
  const own = new Set([site.appWebUrl, site.sellerWebUrl, site.adminWebUrl].map(originOf));
  const parts = [
    ...(look.steps > 0 ? [progress(look.steps)] : []),
    ...renderBlocks(blocks, items, own),
  ];
  const body = parts
    .map((part, i) => {
      const top = parts[i - 1]?.startsWith('<h2') ? 6 : 24;
      return `<tr><td class="pad" style="padding:${top}px 36px 0;">${part}</td></tr>`;
    })
    .join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(subject)}</title><style>${STYLE}</style></head><body class="bg" style="margin:0;padding:0;background:${MIST};"><div style="display:none;max-height:0;overflow:hidden;">${lead?.type === 'text' ? escapeHtml(lead.text.slice(0, 140)) : ''}</div><table ${TABLE} class="bg" width="100%" bgcolor="${MIST}"><tr><td class="out" align="center" style="padding:28px 12px;"><table ${TABLE} width="100%" style="max-width:600px;"><tr><td class="pad" style="padding:14px 4px 18px;"><table ${TABLE}><tr><td><img src="${escapeHtml(site.appWebUrl)}/email/logo.png" width="36" height="36" alt="" style="display:block;"></td><td class="ink" style="${FONT}padding-left:10px;font-size:21px;font-weight:800;color:${INK};">Shopnetic</td></tr></table></td></tr><tr><td class="top pad" bgcolor="${PANEL[look.tone]}" style="border-radius:18px 18px 0 0;padding:40px 36px;"><h1 class="head" style="${FONT}margin:0;font-size:${size}px;line-height:${size + 3}px;font-weight:800;letter-spacing:-1px;color:${INK};">${unbrokenNumbers(escapeHtml(head))}</h1>${under ? `<p style="${FONT}margin:14px 0 0;font-size:16px;line-height:24px;color:${INK};">${escapeHtml(under)}</p>` : ''}</td></tr><tr><td class="card" bgcolor="#ffffff" style="border-radius:0 0 18px 18px;"><table ${TABLE} width="100%">${body}<tr><td height="36" style="font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr><tr><td class="pad" style="padding:24px 4px 12px;">${footer(key, site)}</td></tr></table></td></tr></table></body></html>`;
}
