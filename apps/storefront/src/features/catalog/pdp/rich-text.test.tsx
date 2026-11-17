import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProductDescriptionDoc } from '@shopnetic/contracts';
import { RichText, docToSummary } from './rich-text';

const html = (doc: ProductDescriptionDoc) => renderToStaticMarkup(<RichText doc={doc} />);

describe('RichText', () => {
  it('renders headings (demoted below the section h2), lists and marks', () => {
    const out = html({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Highlights' }] },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Soft', marks: [{ type: 'bold' }] }],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(out).toContain('<h3');
    expect(out).toContain('<ul');
    expect(out).toContain('<strong>Soft</strong>');
  });

  it('escapes text instead of interpreting it as HTML', () => {
    const out = html({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '<img src=x onerror=alert(1)>' }] },
      ],
    });
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });

  it('links external hrefs with nofollow ugc, and drops unsafe ones to plain text', () => {
    const link = (href: string): ProductDescriptionDoc => ({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href } }] }],
        },
      ],
    });
    expect(html(link('https://example.com'))).toContain('rel="nofollow ugc noopener noreferrer"');
    expect(html(link('/en/c/fashion'))).not.toContain('target=');
    const unsafe = html(link('javascript:alert(1)'));
    expect(unsafe).not.toContain('<a');
    expect(unsafe).toContain('site');
  });
});

describe('docToSummary', () => {
  it('joins blocks (incl. list items) as sentences', () => {
    const p = (text: string) => ({
      type: 'paragraph' as const,
      content: [{ type: 'text' as const, text }],
    });
    expect(
      docToSummary({
        type: 'doc',
        content: [
          p('Soft tee.'),
          {
            type: 'bulletList',
            content: [
              { type: 'listItem', content: [p('100% cotton')] },
              { type: 'listItem', content: [p('Regular fit')] },
            ],
          },
        ],
      }),
    ).toBe('Soft tee. 100% cotton. Regular fit.');
  });
});
