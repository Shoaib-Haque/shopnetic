import type { Meilisearch } from 'meilisearch';
import type { PrismaClient } from '@shopnetic/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSearchDocumentForVariant } from './document-builder.js';
import { createVariantWriter } from './variant-writer.js';
import type { WriteOrder } from './write-order.js';

vi.mock('./document-builder.js', () => ({ buildSearchDocumentForVariant: vi.fn() }));

/** The numbers of `createWriteOrder`, in memory. */
function memoryOrder(): WriteOrder {
  const numbers = new Map<string, number>();
  return {
    begin: async (ids) =>
      new Map(
        ids.map((id) => {
          numbers.set(id, (numbers.get(id) ?? 0) + 1);
          return [id, String(numbers.get(id))];
        }),
      ),
    overtaken: async (taken) =>
      [...taken].filter(([id, n]) => String(numbers.get(id)) !== n).map(([id]) => id),
  };
}

describe('order of writes per variant (RV-21)', () => {
  let price: number;
  let inIndex: number | undefined;
  let firstRead: () => void;

  beforeEach(() => {
    price = 100;
    inIndex = undefined;
    const slow = new Promise<void>((resolve) => (firstRead = resolve));
    let reads = 0;
    vi.mocked(buildSearchDocumentForVariant).mockImplementation(async () => {
      const read = price;
      if (++reads === 1) await slow;
      return { id: 'v', buyBoxPriceMinor: read } as Awaited<
        ReturnType<typeof buildSearchDocumentForVariant>
      >;
    });
  });

  it('a slow writer with the old price does not win over a quick one with the new price', async () => {
    const index = {
      addDocuments: ([doc]: { buyBoxPriceMinor: number }[]) => {
        inIndex = doc?.buyBoxPriceMinor;
        return { waitTask: async () => ({ status: 'succeeded', error: null }) };
      },
    };
    const writer = createVariantWriter(
      {
        prisma: {} as PrismaClient,
        meilisearch: { index: () => index } as object as Meilisearch,
        env: { MEILISEARCH_INDEX_PRODUCTS: 'x', STORAGE_PUBLIC_BASE_URL: 'http://x.test' },
      },
      memoryOrder(),
    );
    const slow = writer.write(['v']);
    await vi.waitFor(() => expect(buildSearchDocumentForVariant).toHaveBeenCalledTimes(1));
    price = 200;
    await writer.write(['v']);
    expect(inIndex).toBe(200);
    firstRead();
    await slow;
    expect(inIndex).toBe(200);
  });
});
