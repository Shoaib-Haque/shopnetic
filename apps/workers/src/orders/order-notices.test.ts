import { describe, expect, it, vi } from 'vitest';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import type { Job } from 'bullmq';
import { processDomainEventJob } from '../outbox/domain-event-processor.js';
import {
  isOrderNoticeEvent,
  noticeLinks,
  orderNotices,
  type NoticeParcel,
  type NoticeReader,
} from './order-notices.js';

const SUB = '0193a000-0000-7000-8000-000000000001';
const ORDER = '0193a000-0000-7000-8000-000000000002';

const parcel: NoticeParcel = {
  subOrderId: SUB,
  orderNumber: 'SN-1',
  isCard: true,
  totalMinor: 2704,
  currency: 'USD',
  sellerName: 'Acme',
  shipBy: new Date('2026-11-27T12:00:00Z'),
  autoAccepted: false,
  cancelledBy: null,
  cancelReason: null,
  items: [{ title: 'Tee', qty: 2 }],
  buyerEmail: 'b@x.test',
  sellerEmail: 's@x.test',
};

function reader(over: Partial<NoticeParcel> = {}): NoticeReader {
  const p = { ...parcel, ...over };
  return {
    parcel: async () => p,
    parcelsOfOrder: async () => [p, { ...p, subOrderId: ORDER, sellerEmail: 's2@x.test' }],
    orderAdmins: async () => [{ accountId: 'a1', email: 'admin@x.test' }],
  };
}

function job(eventType: string, payload: Record<string, unknown> = {}): DomainEventJob {
  return {
    id: 'evt',
    sourceSchema: 'orders',
    aggregateType: 'sub_order',
    aggregateId: SUB,
    eventType,
    payload: { orderId: ORDER, subOrderId: SUB, ...payload },
    createdAt: '2026-11-25T00:00:00Z',
  };
}

const links = noticeLinks({
  APP_WEB_URL: 'https://shop.test',
  SELLER_WEB_URL: 'https://seller.test',
  ADMIN_WEB_URL: 'https://admin.test',
  ADMIN_BASE_PATH: 'base',
});

const run = (type: string, payload?: Record<string, unknown>, over?: Partial<NoticeParcel>) =>
  orderNotices(job(type, payload), reader(over), links);

describe('orderNotices', () => {
  it.each([
    [DomainEvent.SUBORDER_CONFIRMED, {}, ['b@x.test']],
    [DomainEvent.SUBORDER_PACKED, {}, []],
    [DomainEvent.SUBORDER_PICKED_UP, {}, ['b@x.test']],
    [DomainEvent.SUBORDER_ATTEMPT_FAILED, { attemptNo: 1, reason: 'nobody_home' }, ['b@x.test']],
    [DomainEvent.SUBORDER_RETURNING, {}, ['s@x.test']],
    [DomainEvent.SUBORDER_RETURNING, { sentBackReason: 'damaged' }, ['s@x.test', 'b@x.test']],
    [DomainEvent.SUBORDER_RETURNED, {}, []],
    [DomainEvent.SUBORDER_DELIVERED, {}, ['b@x.test']],
    [DomainEvent.PAYMENT_CAPTURED, {}, []],
    [DomainEvent.PAYMENT_VOIDED, {}, []],
    [DomainEvent.PAYMENT_REFUNDED, { amountMinor: 2704 }, ['b@x.test']],
    [DomainEvent.PAYMENT_REFUND_FAILED, {}, []],
    [DomainEvent.ORDER_PLACED, {}, ['s@x.test', 's2@x.test']],
  ])('%s goes to %j', async (type, payload, to) => {
    expect((await run(type, payload)).map((n) => n.to)).toEqual(to);
  });

  it('a parcel sent back by an admin tells the buyer about the refund, never the note', async () => {
    const [seller, buyer] = await run(DomainEvent.SUBORDER_RETURNING, {
      sentBackReason: 'wrong_item',
    });
    expect(seller?.text).toContain('Our team stopped the delivery');
    expect(buyer?.subject).toContain('stopped');
    expect(buyer?.text).toContain('We refund the full amount.');
    const cod = await run(
      DomainEvent.SUBORDER_RETURNING,
      { sentBackReason: 'other' },
      {
        isCard: false,
      },
    );
    expect(cod[1]?.text).toContain('You have nothing to pay.');
  });

  it('a cancel says that nothing is charged, and the seller is told when it was not the seller', async () => {
    const mine = await run(DomainEvent.SUBORDER_CANCELLED, {}, { cancelledBy: 'seller' });
    expect(mine.map((n) => n.to)).toEqual(['b@x.test']);
    expect(mine[0]?.text).toContain('You are not charged for this parcel.');
    const buyer = await run(
      DomainEvent.SUBORDER_CANCELLED,
      {},
      { cancelledBy: 'buyer', cancelReason: 'late' },
    );
    expect(buyer.map((n) => n.to)).toEqual(['b@x.test', 's@x.test']);
    expect(buyer[0]?.text).toContain('You cancelled your parcel');
    expect(buyer[1]?.text).toContain('The order was late.');
    const byStaff = await run(
      DomainEvent.SUBORDER_CANCELLED,
      {},
      { cancelledBy: 'staff', cancelReason: 'buyer_request' },
    );
    expect(byStaff[1]?.text).toContain('The buyer asked to cancel it.');
    expect(byStaff[1]?.text).toContain('The items are back in your stock.');
    const gone = await run(
      DomainEvent.SUBORDER_CANCELLED,
      {},
      { cancelledBy: 'staff', cancelReason: 'out_of_stock' },
    );
    expect(gone[1]?.text).toContain('The item is out of stock.');
    expect(gone[1]?.text).not.toContain('back in your stock');
    const other = await run(
      DomainEvent.SUBORDER_CANCELLED,
      {},
      { cancelledBy: 'staff', cancelReason: 'other' },
    );
    expect(other[1]?.text).toContain('This order was cancelled. Please do not send it.');
    const cod = await run(DomainEvent.SUBORDER_CANCELLED, {}, { isCard: false });
    expect(cod[0]?.text).toContain('nothing to pay');
    expect(cod[0]?.text).not.toContain('card');
  });

  it('a cancel names the Shopnetic wallet part and only releases the card for the rest (RT4)', async () => {
    const split = await run(
      DomainEvent.SUBORDER_CANCELLED,
      {},
      { cancelledBy: 'buyer', totalMinor: 2670, walletPaidMinor: 1386 },
    );
    expect(split[0]?.text).toContain('reserved on your card is released');
    expect(split[0]?.text).toContain(
      'The $13.86 paid from your Shopnetic wallet is back in your wallet.',
    );
    const walletOnly = await run(
      DomainEvent.SUBORDER_CANCELLED,
      {},
      { cancelledBy: 'buyer', totalMinor: 2670, walletPaidMinor: 2670 },
    );
    expect(walletOnly[0]?.text).toContain('You are not charged for this parcel.');
    expect(walletOnly[0]?.text).not.toContain('card');
    expect(walletOnly[0]?.text).toContain('The $26.70 paid from your Shopnetic wallet');
  });

  it('pickup says where the code is, for card only', async () => {
    const [card] = await run(DomainEvent.SUBORDER_PICKED_UP);
    expect(card?.text).toContain('delivery code');
    expect(card?.text).toContain('https://shop.test/en/account/orders/SN-1');
    const [cod] = await run(DomainEvent.SUBORDER_PICKED_UP, {}, { isCard: false });
    expect(cod?.text).not.toContain('code');
  });

  it('a failed attempt says what happens next', async () => {
    const text = async (reason: string, attemptNo: number) =>
      (await run(DomainEvent.SUBORDER_ATTEMPT_FAILED, { reason, attemptNo }))[0]?.text;
    expect(await text('nobody_home', 1)).toContain('We will try again.');
    expect(await text('nobody_home', 3)).toContain('We refund the full amount.');
    expect(await text('refused', 1)).toContain('The shipping fee is not refunded.');
  });

  it('a declined card: first and last try to buyer, seller and admin, not in between', async () => {
    const to = async (tryNo: number) =>
      (await run(DomainEvent.PAYMENT_CAPTURE_FAILED, { tryNo })).map((n) => n.to);
    const all = ['b@x.test', 's@x.test', 'admin@x.test'];
    expect(await to(1)).toEqual(all);
    expect(await to(2)).toEqual([]);
    expect(await to(3)).toEqual(all);
  });

  it('no address, no email; no parcel, no email', async () => {
    const gone = { buyerEmail: null, sellerEmail: null };
    expect(
      await run(DomainEvent.SUBORDER_CANCELLED, {}, { ...gone, cancelledBy: 'buyer' }),
    ).toEqual([]);
    const none = { ...reader(), parcel: async () => null };
    expect(await orderNotices(job(DomainEvent.SUBORDER_DELIVERED), none, links)).toEqual([]);
  });

  it('every key is different and an unreadable payload throws', async () => {
    for (const list of [
      await run(DomainEvent.PAYMENT_CAPTURE_FAILED, { tryNo: 1 }),
      await run(DomainEvent.ORDER_PLACED),
    ]) {
      const keys = list.map((n) => n.key);
      expect(new Set(keys).size).toBe(keys.length);
      // BullMQ refuses ":" in a job id.
      expect(keys.join()).not.toContain(':');
    }
    await expect(run(DomainEvent.SUBORDER_DELIVERED, { subOrderId: 'x' })).rejects.toThrow();
  });

  it('ship-by reminders email the seller for tomorrow and today', async () => {
    const tomorrow = await run(DomainEvent.SUBORDER_SHIP_BY_REMINDER, { kind: 'tomorrow' });
    expect(tomorrow).toHaveLength(1);
    expect(tomorrow[0]?.to).toBe('s@x.test');
    expect(tomorrow[0]?.subject).toContain('tomorrow');

    const today = await run(DomainEvent.SUBORDER_SHIP_BY_REMINDER, { kind: 'today' });
    expect(today).toHaveLength(1);
    expect(today[0]?.to).toBe('s@x.test');
    expect(today[0]?.subject).toContain('today');
  });

  it('hold-expiring notice emails the seller if unpacked and admins if packed', async () => {
    const sellerNotices = await run(DomainEvent.PAYMENT_HOLD_EXPIRING, { target: 'seller' });
    expect(sellerNotices).toHaveLength(1);
    expect(sellerNotices[0]?.to).toBe('s@x.test');
    expect(sellerNotices[0]?.text).toContain('https://seller.test/en/orders/');

    const adminNotices = await run(DomainEvent.PAYMENT_HOLD_EXPIRING, { target: 'admin' });
    expect(adminNotices).toHaveLength(1);
    expect(adminNotices[0]?.to).toBe('admin@x.test');
    expect(adminNotices[0]?.text).toContain(
      'https://admin.test/en/base/deliveries?view=waiting_pickup&list=all',
    );
  });
});

describe('processDomainEventJob with notices', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const notices = {
    handles: isOrderNoticeEvent,
    of: (j: DomainEventJob) => orderNotices(j, reader(), links),
  };
  const jobOf = (data: DomainEventJob) => ({ id: 'j', data }) as Job<DomainEventJob>;

  it('uses the event id as job id and leaves other events alone', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const process = processDomainEventJob({}, log, { add }, notices);
    const twice = jobOf(job(DomainEvent.SUBORDER_DELIVERED));
    await process(twice);
    await process(twice);
    expect(add.mock.calls.map((c) => c[2].jobId)).toEqual(['order_evt_buyer', 'order_evt_buyer']);
    add.mockClear();
    await process(jobOf(job(DomainEvent.SUBORDER_PACKED)));
    expect(add).not.toHaveBeenCalled();
  });

  it('a queue that is down fails the job, so it is tried again', async () => {
    const add = vi.fn().mockRejectedValue(new Error('redis down'));
    const process = processDomainEventJob({}, log, { add }, notices);
    await expect(process(jobOf(job(DomainEvent.SUBORDER_DELIVERED)))).rejects.toThrow('redis down');
  });
});
