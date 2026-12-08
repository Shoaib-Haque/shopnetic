import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import { TaxCodeLine } from './tax-code-line';

const VARIANT = '22222222-2222-4222-8222-222222222222';
const fetchMock = vi.fn<typeof fetch>();

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('TaxCodeLine (plan/33 TX-T5)', () => {
  it('shows the effective code name for the variant, read only', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            code: 'txcd_30011000',
            source: 'category',
            categoryId: '11111111-1111-4111-8111-111111111111',
            name: 'Clothing & Footwear',
          },
        }),
        { status: 200 },
      ),
    );
    renderSeller(<TaxCodeLine variantId={VARIANT} />);
    expect(screen.getByTestId('tax-code-line')).toHaveTextContent('Loading…');
    expect(await screen.findByText(/Clothing & Footwear \(set by Shopnetic\)/)).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`/api/seller/variants/${VARIANT}/tax-code`);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a failed or malformed answer is one quiet line', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: { code: 'x' } })));
    renderSeller(<TaxCodeLine variantId={VARIANT} />);
    expect(await screen.findByText('Could not load it right now.')).toBeInTheDocument();
  });

  it('no variant yet: nothing', () => {
    renderSeller(<TaxCodeLine variantId={null} />);
    expect(screen.queryByTestId('tax-code-line')).toBeNull();
  });
});
