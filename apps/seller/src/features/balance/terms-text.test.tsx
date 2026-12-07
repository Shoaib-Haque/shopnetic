import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TermsText, parseTerms } from './terms-text';

afterEach(() => cleanup());

const BODY = `# Shopnetic payout terms (version 1, draft)

**Draft — replace before live.**

1. Paid 7 days after delivery.
2. Payouts once a week,
   when at least $10.00.

- Stripe terms also apply.
Last line of text.`;

describe('TermsText (plan/45 PO-T29)', () => {
  it('shows headings, bold and lists without the Markdown marks', () => {
    const { container } = render(<TermsText body={BODY} />);
    expect(
      screen.getByRole('heading', { name: 'Shopnetic payout terms (version 1, draft)' }),
    ).toBeTruthy();
    expect(screen.getByText('Draft — replace before live.').tagName).toBe('STRONG');
    const lists = screen.getAllByRole('list');
    expect(lists[0]?.tagName).toBe('OL');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Paid 7 days after delivery.',
      'Payouts once a week,',
      'Stripe terms also apply.',
    ]);
    expect(container.textContent).not.toMatch(/[#*]{1,2}\s?S|\*\*/);
  });

  it('a wrapped line joins its paragraph; HTML in the text stays text', () => {
    expect(parseTerms('one\ntwo\n\nthree')).toEqual([
      { kind: 'p', lines: ['one', 'two'] },
      { kind: 'p', lines: ['three'] },
    ]);
    const { container } = render(<TermsText body={'<img src=x onerror=alert(1)> and **bold'} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('<img src=x onerror=alert(1)> and **bold');
  });
});
