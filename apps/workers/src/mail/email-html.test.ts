import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFICATION_TEMPLATES } from '@shopnetic/contracts';
import { textToBlocks } from './email-blocks.js';
import { renderEmailHtml } from './email-html.js';
import { emailLook } from './email-look.js';
import { createEmailRenderer } from './email-renderer.js';

const SITE = {
  appWebUrl: 'https://shop.test',
  sellerWebUrl: 'https://seller.test',
  adminWebUrl: 'https://admin.test',
  legalName: 'Shopnetic Marketplace Inc.',
  legalAddress: '1200 Market St',
};
const plain = (html: string): string =>
  html
    .replace(/<style>.*?<\/style>/g, '')
    .replace(/<br>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const words = (s: string): string[] => s.match(/[A-Za-z0-9$.@]+/g) ?? [];

describe('textToBlocks', () => {
  it('reads items, money, headings, address and links', () => {
    expect(
      textToBlocks(
        'Items:\n- 2x Pan (Apex) — $29.95 ea\n\nShipping Address:\nJane\n1 Main St\n\nShipping: $0.00\nOrder Total: $59.90\n\nOpen it: https://seller.test/en/orders/1',
      ),
    ).toEqual([
      { type: 'heading', text: 'Items' },
      { type: 'item', qty: 2, title: 'Pan', meta: 'Apex', price: '$29.95' },
      { type: 'box', title: 'Shipping Address', lines: ['Jane', '1 Main St'] },
      { type: 'money', label: 'Shipping', amount: '$0.00', strong: false },
      { type: 'money', label: 'Order Total', amount: '$59.90', strong: true },
      { type: 'link', url: 'https://seller.test/en/orders/1', label: 'Open it' },
    ]);
  });

  it('keeps an introduction above a link as text, and joins wrapped lines', () => {
    expect(
      textToBlocks(
        'Choose a new password here:\nhttps://admin.test/reset\n\nThis link expires in 1 hour. If you did not request this, ignore this email —\nyour password has not been changed.',
      ),
    ).toEqual([
      { type: 'text', text: 'Choose a new password here:' },
      { type: 'link', url: 'https://admin.test/reset', label: null },
      {
        type: 'text',
        text: 'This link expires in 1 hour. If you did not request this, ignore this email — your password has not been changed.',
      },
    ]);
  });
});

describe('renderEmailHtml', () => {
  const emails = DEFAULT_NOTIFICATION_TEMPLATES.filter((t) => t.channel === 'email');

  it.each(emails.map((t) => [t.eventKey, t] as const))('says all of %s', (_key, t) => {
    const fill = (s: string): string =>
      s
        .replace(/\{\{itemsText\}\}/g, '- 1x Pan')
        .replace(/\{\{\w*Link\}\}/g, 'https://shop.test/en/account')
        .replace(/\{\{(\w+)\}\}/g, 'X$1');
    const text = fill(t.bodyTemplate);
    const html = renderEmailHtml({ subject: fill(t.subject ?? ''), text, key: t.eventKey }, SITE);
    const said = new Set(words(plain(html)));
    const missing = words(text.replace(/(?:[^\n:]*: )?https?:\S+/g, '')).filter(
      (w) => !said.has(w) && w !== '1x',
    );
    expect(missing).toEqual([]);
    if (text.includes('https://')) expect(html).toContain('https://shop.test/en/account');
  });

  it('escapes everything a person typed', () => {
    const html = renderEmailHtml(
      { subject: '<b>x', text: '<script>a</script>\n\n- 1x "><img src=x onerror=1>' },
      SITE,
    );
    expect(html).not.toMatch(/<script|<b>|<img src=x/);
  });

  it('makes a button only for our own sites; another address is shown in full', () => {
    const html = renderEmailHtml(
      { subject: 's', text: 'Track: https://evil.test/a\n\nSee it: https://shop.test/en/x' },
      SITE,
    );
    expect(html).toContain('>https://evil.test/a</a>');
    expect(html).toMatch(/class="btn"[^>]*><a href="https:\/\/shop\.test\/en\/x"/);
    expect(html.match(/class="btn"/g)).toHaveLength(1);
  });

  it('adds picture and price of a known item', () => {
    const items = [{ title: 'Pan', qty: 1, imageUrl: 'https://cdn.test/p.webp', price: '$9.00' }];
    const html = renderEmailHtml({ subject: 's', text: '- 1x Pan\n- 1x Pot', items }, SITE);
    expect(html).toContain('src="https://cdn.test/p.webp"');
    expect(html.match(/\$9\.00/g)).toHaveLength(1);
  });
});

describe('emailLook', () => {
  it.each([
    ['buyer.order_placed', 'good'],
    ['seller.order_new.manual', 'move'],
    ['buyer.parcel_picked_up.card', 'move'],
    ['buyer.payment_refunded.wallet', 'good'],
    ['buyer.replacement_sent', 'good'],
    ['buyer.replacement_sent.failed', 'neutral'],
    ['buyer.order_cancelled.box_by_buyer', 'neutral'],
    ['buyer.payment_declined.retry', 'alert'],
    ['seller.health_warning', 'alert'],
    ['seller.health_offers_restored', 'good'],
    ['account.verify_email', 'task'],
    ['seller.ship_by_reminder.due', 'task'],
    ['seller.ship_by_reminder.overdue_no_date', 'alert'],
    ['account.password_reset', 'task'],
    ['account.password_changed', 'neutral'],
  ])('%s is %s', (key, tone) => expect(emailLook(key).tone).toBe(tone));

  it('shows no progress bar for one of several boxes', () => {
    expect(emailLook('buyer.parcel_picked_up.card').steps).toBe(3);
    expect(emailLook('buyer.parcel_picked_up.card', {}, 'Box 1 of 2:\n- 1x Pan').steps).toBe(0);
  });
});

describe('createEmailRenderer', () => {
  const env = {
    APP_WEB_URL: 'https://shop.test/',
    SELLER_WEB_URL: 'https://seller.test',
    ADMIN_WEB_URL: 'https://admin.test',
    PLATFORM_LEGAL_NAME: 'S',
    PLATFORM_LEGAL_ADDRESS: 'A',
    STORAGE_PUBLIC_BASE_URL: 'https://cdn.test',
  };

  it('still makes the email when the pictures cannot be read', async () => {
    const logger = { warn: vi.fn() };
    const findMany = vi.fn().mockRejectedValue(new Error('db down'));
    const prisma = { orderLine: { findMany } } as never;
    const html = await createEmailRenderer({ prisma, env, logger })({
      subject: 's',
      text: '- 1x Pan',
      subOrderId: 'p1',
    });
    expect(html).toContain('Pan');
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('uses the small JPEG copy of an uploaded photo', async () => {
    const line = {
      titleSnapshot: { en: 'Pan' },
      qty: 1,
      mediaKey: 'products/a.webp',
      unitPriceMinor: 900n,
      subOrder: { order: { currency: 'USD' } },
    };
    const file = (key: string, width: number, format: string) => ({ key, width, format });
    const asset = {
      fileKey: 'products/a.webp',
      variants: {
        '640': { jpeg: file('products/a-640.jpg', 640, 'jpeg') },
        '320': {
          webp: file('products/a-320.webp', 320, 'webp'),
          jpeg: file('products/a-320.jpg', 320, 'jpeg'),
        },
      },
    };
    const prisma = {
      orderLine: { findMany: vi.fn().mockResolvedValue([line]) },
      mediaAsset: { findMany: vi.fn().mockResolvedValue([asset]) },
    } as never;
    const html = await createEmailRenderer({ prisma, env, logger: { warn: vi.fn() } })({
      subject: 's',
      text: '- 1x Pan',
      subOrderId: 'p1',
    });
    expect(html).toContain('src="https://cdn.test/products/a-320.jpg"');
    expect(html).toContain('$9.00');
  });

  it('never asks for items without an order', async () => {
    const findMany = vi.fn();
    const prisma = { orderLine: { findMany } } as never;
    await createEmailRenderer({ prisma, env, logger: { warn: vi.fn() } })({
      subject: 's',
      text: '- 1x Pan',
    });
    expect(findMany).not.toHaveBeenCalled();
  });
});
