import { describe, it, expect } from 'vitest';
import { toSearchIndexJob } from './outbox-relay.js';

const ts = '2026-11-30T06:00:00.000Z';
const row = (aggregate_type: string, aggregate_id: string, event_type: string) => ({
  aggregate_type,
  aggregate_id,
  event_type,
});

// Event names below are the ones the API writes today (writeInventoryOutbox / writeCatalogOutbox).
describe('toSearchIndexJob', () => {
  it('maps offer.created to an upsert of the offer variant', () => {
    expect(
      toSearchIndexJob(row('offer', 'off-1', 'offer.created'), { variantId: 'var-1' }, ts),
    ).toEqual({
      action: 'upsert',
      productId: undefined,
      variantId: 'var-1',
      sourceEvent: 'offer.created',
      timestamp: ts,
    });
  });

  it('maps offer.deleted to an upsert (rebuild), never a delete of the shared variant document', () => {
    const job = toSearchIndexJob(
      row('offer', 'off-1', 'offer.deleted'),
      { variantId: 'var-1' },
      ts,
    );
    expect(job?.action).toBe('upsert');
    expect(job?.variantId).toBe('var-1');
  });

  it('maps a renamed or merged brand to its products, other brand changes to nothing (RV-20)', () => {
    const job = (event: string, payload: Record<string, unknown>) =>
      toSearchIndexJob(row('brand', 'b-1', event), payload, ts);
    expect(job('brand.updated', { fields: ['name', 'logoKey'] })).toMatchObject({
      action: 'reindex_brand',
      brandId: 'b-1',
    });
    expect(job('brand.merged', { intoBrandId: 'b-2' })).toMatchObject({
      action: 'reindex_brand',
      brandId: 'b-2',
    });
    expect(job('brand.updated', { fields: ['logoKey'] })).toBeNull();
    expect(job('brand.updated', { aliasAdded: 'x' })).toBeNull();
    expect(job('brand.created', { id: 'b-1' })).toBeNull();
  });

  it('maps stock.updated to an upsert by offerId', () => {
    const job = toSearchIndexJob(
      row('stock', 'stk-1', 'stock.updated'),
      { stockId: 'stk-1', offerId: 'off-9', warehouseId: 'wh-1', onHand: 3 },
      ts,
    );
    expect(job).toMatchObject({ action: 'upsert', offerId: 'off-9', sourceEvent: 'stock.updated' });
    expect(job?.variantId).toBeUndefined();
  });

  it('maps product.* and variant.* by aggregate id', () => {
    expect(toSearchIndexJob(row('product', 'p-1', 'product.updated'), {}, ts)?.productId).toBe(
      'p-1',
    );
    expect(toSearchIndexJob(row('product', 'p-1', 'product.deleted'), {}, ts)?.action).toBe(
      'upsert',
    );
    expect(toSearchIndexJob(row('variant', 'v-1', 'variant.created'), {}, ts)?.variantId).toBe(
      'v-1',
    );
  });

  it('maps media events by owner', () => {
    expect(
      toSearchIndexJob(
        row('media_asset', 'm-1', 'media.created'),
        { ownerType: 'product', ownerId: 'p-2' },
        ts,
      )?.productId,
    ).toBe('p-2');
  });

  it('keeps catalog.draft_approved (written with that name) by its productId', () => {
    expect(
      toSearchIndexJob(
        row('product_shadow_draft', 'd-1', 'catalog.draft_approved'),
        { productId: 'p-3' },
        ts,
      )?.productId,
    ).toBe('p-3');
  });

  it('rewrites a whole department when its name, address, colour or place changes', () => {
    const job = (event: string, payload: Record<string, unknown>) =>
      toSearchIndexJob(row('category', 'c-1', event), payload, ts);
    expect(job('category.updated', { id: 'c-1', fields: ['position', 'colorToken'] })).toEqual({
      action: 'reindex_category',
      categoryId: 'c-1',
      sourceEvent: 'category.updated',
      timestamp: ts,
    });
    expect(job('category.moved', { id: 'c-1' })?.action).toBe('reindex_category');
    expect(job('category.updated', { id: 'c-1', fields: ['position', 'taxCode'] })).toBeNull();
    expect(job('category.reordered', {})).toBeNull();
    expect(job('category.created', { id: 'c-1' })).toBeNull();
  });

  it('ignores events that do not touch a search document', () => {
    expect(toSearchIndexJob(row('warehouse', 'w-1', 'warehouse.updated'), {}, ts)).toBeNull();
    expect(toSearchIndexJob(row('brand', 'b-1', 'brand.updated'), {}, ts)).toBeNull();
    expect(
      toSearchIndexJob(row('media_asset', 'm-1', 'media.updated'), { id: 'm-1' }, ts),
    ).toBeNull();
  });
});
