import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_TEMPLATES } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { renderTemplateString } from '../notifications/notification-dispatch-processor.js';
import { buildOrderDispatchJobs, isOrderDispatchEvent } from './order-dispatch.js';
import {
  noticeLinks,
  orderNotices,
  type NoticeParcel,
  type NoticeReader,
} from './order-notices.js';

const LINKS = noticeLinks({
  APP_WEB_URL: 'https://shopnetic.test',
  SELLER_WEB_URL: 'https://seller.shopnetic.test',
  ADMIN_WEB_URL: 'https://admin.shopnetic.test',
  ADMIN_BASE_PATH: 'x7f2k9t3m1qp',
});

const BUYER_ID = '0193a000-0000-7000-8000-000000000001';
const SELLER_ID = '0193a000-0000-7000-8000-000000000002';
const ORDER_ID = '0193a000-0000-7000-8000-000000000010';
const SUB_ID = '0193a000-0000-7000-8000-000000000020';

function makeParcel(over: Partial<NoticeParcel> = {}): NoticeParcel {
  return {
    subOrderId: SUB_ID,
    orderNumber: 'SN-2026-42',
    isCard: true,
    totalMinor: 2704,
    currency: 'USD',
    sellerName: 'Acme Goods',
    shipBy: new Date('2026-11-30T12:00:00Z'),
    autoAccepted: false,
    cancelledBy: null,
    cancelReason: null,
    items: [
      { title: 'Cotton Tee', qty: 2 },
      { title: 'Canvas Tote', qty: 1 },
    ],
    buyerEmail: 'buyer@shopnetic.test',
    sellerEmail: 'seller@shopnetic.test',
    buyerAccountId: BUYER_ID,
    sellerAccountId: SELLER_ID,
    ...over,
  };
}

function makeReader(parcel: NoticeParcel): NoticeReader {
  return {
    parcel: async () => parcel,
    parcelsOfOrder: async () => [parcel],
    orderAdmins: async () => [{ accountId: 'admin-1', email: 'admin@shopnetic.test' }],
  };
}

function makeJob(eventType: string, payload: Record<string, unknown>): DomainEventJob {
  return {
    id: 'evt-golden-1',
    sourceSchema: 'orders',
    aggregateType: 'sub_order',
    aggregateId: SUB_ID,
    eventType,
    payload,
    createdAt: '2026-11-27T00:00:00.000Z',
  };
}

describe('Order dispatch seeded templates golden parity (Batch 5)', () => {
  const cases: Array<{ name: string; job: DomainEventJob; parcel?: Partial<NoticeParcel> }> = [
    { name: 'ORDER_PLACED manual', job: makeJob(DomainEvent.ORDER_PLACED, { orderId: ORDER_ID }) },
    {
      name: 'ORDER_PLACED autoAccepted',
      job: makeJob(DomainEvent.ORDER_PLACED, { orderId: ORDER_ID }),
      parcel: { autoAccepted: true },
    },
    {
      name: 'SUBORDER_CONFIRMED card',
      job: makeJob(DomainEvent.SUBORDER_CONFIRMED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
    },
    {
      name: 'SUBORDER_CONFIRMED cod',
      job: makeJob(DomainEvent.SUBORDER_CONFIRMED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { isCard: false },
    },
    {
      name: 'SUBORDER_PICKED_UP card',
      job: makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID }),
    },
    {
      name: 'SUBORDER_PICKED_UP cod',
      job: makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { isCard: false },
    },
    {
      name: 'SUBORDER_CONFIRMED carrier (plan/50 SH4b)',
      job: makeJob(DomainEvent.SUBORDER_CONFIRMED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { byCarrier: true },
    },
    {
      name: 'SUBORDER_PICKED_UP carrier, one box',
      job: makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { byCarrier: true },
    },
    {
      name: 'SUBORDER_PICKED_UP carrier replacement',
      job: makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { byCarrier: true, isReplacement: true, totalMinor: 0 },
    },
    {
      name: 'SUBORDER_ATTEMPT_FAILED retry',
      job: makeJob(DomainEvent.SUBORDER_ATTEMPT_FAILED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        attemptNo: 1,
        reason: 'nobody_home',
      }),
    },
    {
      name: 'SUBORDER_ATTEMPT_FAILED goesBack refused card',
      job: makeJob(DomainEvent.SUBORDER_ATTEMPT_FAILED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        attemptNo: 1,
        reason: 'refused',
      }),
    },
    {
      name: 'SUBORDER_ATTEMPT_FAILED goesBack refused cod',
      job: makeJob(DomainEvent.SUBORDER_ATTEMPT_FAILED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        attemptNo: 1,
        reason: 'refused',
      }),
      parcel: { isCard: false },
    },
    {
      name: 'SUBORDER_ATTEMPT_FAILED goesBack damaged card',
      job: makeJob(DomainEvent.SUBORDER_ATTEMPT_FAILED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        attemptNo: 1,
        reason: 'damaged',
      }),
    },
    {
      name: 'SUBORDER_ATTEMPT_FAILED goesBack wrong_address cod',
      job: makeJob(DomainEvent.SUBORDER_ATTEMPT_FAILED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        attemptNo: 1,
        reason: 'wrong_address',
      }),
      parcel: { isCard: false },
    },
    {
      name: 'SUBORDER_RETURNING carrier',
      job: makeJob(DomainEvent.SUBORDER_RETURNING, { orderId: ORDER_ID, subOrderId: SUB_ID }),
    },
    {
      name: 'SUBORDER_RETURNING stopped by staff',
      job: makeJob(DomainEvent.SUBORDER_RETURNING, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        sentBackReason: 'SECRET_STAFF_NOTE',
      }),
    },
    {
      name: 'SUBORDER_DELIVERED',
      job: makeJob(DomainEvent.SUBORDER_DELIVERED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
    },
    {
      name: 'SUBORDER_CANCELLED by buyer card',
      job: makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { cancelledBy: 'buyer', cancelReason: 'changed_mind' },
    },
    {
      name: 'SUBORDER_CANCELLED by buyer cash',
      job: makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { cancelledBy: 'buyer', cancelReason: 'buyer_request', isCard: false },
    },
    {
      name: 'SUBORDER_CANCELLED by seller card',
      job: makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { cancelledBy: 'seller', cancelReason: 'out_of_stock' },
    },
    {
      name: 'SUBORDER_CANCELLED by support out_of_stock cash',
      job: makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { cancelledBy: 'staff', cancelReason: 'out_of_stock', isCard: false },
    },
    {
      name: 'SUBORDER_CANCELLED by buyer card + wallet (RT4)',
      job: makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { cancelledBy: 'buyer', cancelReason: 'changed_mind', walletPaidMinor: 1000 },
    },
    {
      name: 'SUBORDER_CANCELLED by seller wallet only (RT4)',
      job: makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { cancelledBy: 'seller', cancelReason: 'out_of_stock', walletPaidMinor: 2704 },
    },
    {
      name: 'SUBORDER_CANCELLED by support cash + wallet (RT4)',
      job: makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { cancelledBy: 'staff', cancelReason: null, isCard: false, walletPaidMinor: 500 },
    },
    {
      name: 'SUBORDER_CANCELLED by support no reason',
      job: makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      parcel: { cancelledBy: 'staff', cancelReason: null },
    },
    {
      name: 'PAYMENT_REFUNDED',
      job: makeJob(DomainEvent.PAYMENT_REFUNDED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        amountMinor: 2704,
      }),
    },
    {
      name: 'PAYMENT_CAPTURE_FAILED try 1',
      job: makeJob(DomainEvent.PAYMENT_CAPTURE_FAILED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        tryNo: 1,
      }),
    },
    {
      name: 'PAYMENT_CAPTURE_FAILED final try 3',
      job: makeJob(DomainEvent.PAYMENT_CAPTURE_FAILED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        tryNo: 3,
      }),
    },
    {
      name: 'SUBORDER_SHIP_BY_REMINDER tomorrow',
      job: makeJob(DomainEvent.SUBORDER_SHIP_BY_REMINDER, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        kind: 'tomorrow',
      }),
    },
    {
      name: 'SUBORDER_SHIP_BY_REMINDER today',
      job: makeJob(DomainEvent.SUBORDER_SHIP_BY_REMINDER, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        kind: 'today',
      }),
    },
    {
      name: 'PAYMENT_HOLD_EXPIRING seller',
      job: makeJob(DomainEvent.PAYMENT_HOLD_EXPIRING, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        target: 'seller',
      }),
    },
  ];

  it.each(cases)('$name renders exact order-notices subject and body', async ({ job, parcel }) => {
    const p = makeParcel(parcel);
    const reader = makeReader(p);
    const oldNotices = (await orderNotices(job, reader, LINKS)).filter(
      (n) => !n.key.includes('_admin_'),
    );
    const dispatchJobs = await buildOrderDispatchJobs(job, reader, LINKS);

    expect(dispatchJobs.length).toBe(oldNotices.length);

    for (let i = 0; i < dispatchJobs.length; i++) {
      const dJob = dispatchJobs[i]!;
      const oldNotice = oldNotices[i]!;
      const tpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
        (t) => t.eventKey === dJob.eventKey && t.channel === 'email' && t.locale === 'en',
      );
      expect(tpl, `missing seeded email template for ${dJob.eventKey}`).toBeDefined();

      const renderedSubject = renderTemplateString(tpl!.subject!, dJob.payload);
      const renderedBody = renderTemplateString(tpl!.bodyTemplate, dJob.payload);

      expect(renderedSubject).toBe(oldNotice.subject);
      expect(renderedBody).toBe(oldNotice.text);
      expect(JSON.stringify(dJob.payload)).not.toContain('SECRET_STAFF_NOTE');
      expect(dJob.payload).not.toHaveProperty('deliveryCode');
    }
  });

  it('builds seller.dispute_opened for DISPUTE_OPENED and renders seeded push/email templates', async () => {
    const p = makeParcel();
    const reader = makeReader(p);
    const job = makeJob(DomainEvent.DISPUTE_OPENED, {
      disputeId: '0193a000-0000-7000-8000-000000000099',
      caseNumber: 'DISP-2026-42',
      subOrderId: SUB_ID,
      orderId: ORDER_ID,
    });

    const dispatchJobs = await buildOrderDispatchJobs(job, reader, LINKS);
    expect(dispatchJobs).toHaveLength(1);
    const dJob = dispatchJobs[0]!;
    expect(dJob.eventKey).toBe('seller.dispute_opened');
    expect(dJob.accountIds).toEqual([SELLER_ID]);
    expect(dJob.payload['url']).toBe(`/en/orders/${SUB_ID}`);

    const pushTpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
      (t) => t.eventKey === 'seller.dispute_opened' && t.channel === 'push' && t.locale === 'en',
    );
    expect(pushTpl).toBeDefined();
    expect(renderTemplateString(pushTpl!.subject!, dJob.payload)).toBe(
      'Dispute DISP-2026-42 opened',
    );
    expect(renderTemplateString(pushTpl!.bodyTemplate, dJob.payload)).toBe(
      'A-to-Z dispute opened for order SN-2026-42.',
    );
  });

  it('a replacement parcel on a cash order is announced with the delivery code, no invoice (plan/47 RT5)', async () => {
    const jobs = await buildOrderDispatchJobs(
      makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      makeReader(makeParcel({ isCard: false, isReplacement: true })),
      LINKS,
    );
    expect(jobs.map((j) => j.eventKey)).toEqual(['buyer.parcel_picked_up.card']);
    expect(jobs[0]!.payload).not.toHaveProperty('_attachDocument');
  });

  it('one of two boxes: its number and items, one charge, the invoice once (plan/50 SH2)', async () => {
    const job = makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID });
    const items = [{ title: 'Canvas Tote', qty: 1 }];
    const first = await buildOrderDispatchJobs(
      job,
      makeReader(makeParcel({ items, box: { no: 1, count: 2, isCharged: true } })),
      LINKS,
    );
    expect(first[0]?.payload?.['itemsText']).toBe(
      'Box 1 of 2:\n- 1x Canvas Tote\n\nYou pay once for all 2 boxes, when the first one leaves. Each box has its own delivery code.',
    );
    expect(first[0]?.payload).toHaveProperty('_attachDocument');
    const second = await buildOrderDispatchJobs(
      job,
      makeReader(makeParcel({ items, box: { no: 2, count: 2, isCharged: false } })),
      LINKS,
    );
    expect(second[0]?.payload?.['itemsText']).toContain('Box 2 of 2:');
    expect(second[0]?.payload).not.toHaveProperty('_attachDocument');
  });

  const boxCancelled = makeJob(DomainEvent.SUBORDER_BOX_CANCELLED, {
    orderId: ORDER_ID,
    subOrderId: SUB_ID,
    reason: 'late',
  });
  const stopped = (reason: string) =>
    makeJob(DomainEvent.SUBORDER_ATTEMPT_FAILED, {
      orderId: ORDER_ID,
      subOrderId: SUB_ID,
      attemptNo: 3,
      reason,
    });
  it.each([
    [
      'buyer',
      boxCancelled,
      ['buyer.order_cancelled.box_by_buyer', 'seller.order_cancelled.box_by_buyer'],
    ],
    ['seller', boxCancelled, ['buyer.order_cancelled.box_by_seller']],
    [
      'system',
      boxCancelled,
      ['buyer.order_cancelled.box_by_support', 'seller.order_cancelled.box_by_system'],
    ],
    [
      'staff',
      boxCancelled,
      ['buyer.order_cancelled.box_by_support', 'seller.order_cancelled.box_by_support'],
    ],
    [
      null,
      makeJob(DomainEvent.SUBORDER_BOX_SPLIT, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      ['buyer.order_confirmed.box_later'],
    ],
    [null, stopped('nobody_home'), ['buyer.attempt_failed.nobody_home_box']],
    [null, stopped('refused'), ['buyer.attempt_failed.refused_box']],
    [
      null,
      makeJob(DomainEvent.SUBORDER_RETURNING, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        sentBackReason: 'other',
      }),
      ['seller.parcel_returning.stopped', 'buyer.parcel_stopped.box'],
    ],
  ] as const)(
    'one box, by %s: its own words, about its items only (plan/50 SH3)',
    async (cancelledBy, job, keys) => {
      const box = { no: 2, count: 2, isCharged: false, cancelledBy };
      const items = [{ title: 'Canvas Tote', qty: 1 }];
      const jobs = await buildOrderDispatchJobs(job, makeReader(makeParcel({ items, box })), LINKS);
      expect(jobs.map((j) => j.eventKey)).toEqual(keys);
      for (const { eventKey, payload } of jobs) {
        const tpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
          (t) => t.eventKey === eventKey && t.channel === 'email' && t.locale === 'en',
        );
        if (!tpl || !payload) throw new Error(`no template ${eventKey}`);
        const text = renderTemplateString(tpl.bodyTemplate, payload);
        expect(text.trim()).toBe(String(payload['_fallbackText']).trim());
        expect(renderTemplateString(tpl.subject ?? '', payload)).toBe(payload['_fallbackSubject']);
        expect(text).toContain('1x Canvas Tote');
        expect(text).not.toContain('full amount');
        expect(text).not.toContain('{{');
      }
    },
  );

  it('a cash parcel the wallet paid in full is announced with the delivery code (plan/47 RT4)', async () => {
    const jobs = await buildOrderDispatchJobs(
      makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      makeReader(makeParcel({ isCard: false, totalMinor: 2704, walletPaidMinor: 2704 })),
      LINKS,
    );
    expect(jobs.map((j) => j.eventKey)).toEqual(['buyer.parcel_picked_up.card']);
    expect(jobs[0]!.payload).not.toHaveProperty('_attachDocument');

    const partly = await buildOrderDispatchJobs(
      makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID }),
      makeReader(makeParcel({ isCard: false, totalMinor: 2704, walletPaidMinor: 1000 })),
      LINKS,
    );
    expect(partly.map((j) => j.eventKey)).toEqual(['buyer.parcel_picked_up.cod']);
  });

  it('a replacement that did not reach the buyer is told as a refund (plan/47 RT5)', async () => {
    const jobs = await buildOrderDispatchJobs(
      makeJob(DomainEvent.RETURN_REPLACEMENT_SENT, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        returnId: '0193a000-0000-7000-8000-0000000000aa',
        returnNumber: 'RT-261214-AAAAAA',
        failed: true,
      }),
      makeReader(makeParcel({})),
      LINKS,
    );
    expect(jobs.map((j) => j.eventKey)).toEqual(['buyer.replacement_sent.failed']);
    const tpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
      (t) => t.eventKey === 'buyer.replacement_sent.failed' && t.channel === 'email',
    );
    expect(renderTemplateString(tpl!.bodyTemplate, jobs[0]!.payload)).toContain(
      'could not be delivered, so we refund you instead',
    );
  });

  it('a replacement the seller or staff cancelled says cancelled, not undelivered (plan/47 RT5)', async () => {
    const jobs = await buildOrderDispatchJobs(
      makeJob(DomainEvent.RETURN_REPLACEMENT_SENT, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        returnId: '0193a000-0000-7000-8000-0000000000aa',
        returnNumber: 'RT-261214-AAAAAA',
        failed: true,
        failReason: 'cancelled',
      }),
      makeReader(makeParcel({})),
      LINKS,
    );
    expect(jobs.map((j) => j.eventKey)).toEqual(['buyer.replacement_sent.cancelled']);
    const tpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
      (t) => t.eventKey === 'buyer.replacement_sent.cancelled' && t.channel === 'email',
    );
    const text = renderTemplateString(tpl!.bodyTemplate, jobs[0]!.payload);
    expect(text).toContain('RT-261214-AAAAAA was cancelled, so we refund you instead');
    expect(text).not.toContain('could not be delivered');
  });

  it('one reminder for many parcels: a count, some numbers, the list (RV-138)', async () => {
    const [job, ...others] = await buildOrderDispatchJobs(
      makeJob(DomainEvent.SUBORDER_SHIP_BY_REMINDER, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
        kind: 'today',
        dueCount: 2825,
        orderNumbers: ['SN-1', 'SN-2'],
      }),
      makeReader(makeParcel()),
      LINKS,
    );
    expect(others).toEqual([]);
    expect(job?.eventKey).toBe('seller.ship_by_reminder.overdue_many');
    const tpl = (channel: string) =>
      DEFAULT_NOTIFICATION_TEMPLATES.find(
        (t) => t.eventKey === job?.eventKey && t.channel === channel,
      )!;
    const mail = renderTemplateString(tpl('email').bodyTemplate, job!.payload);
    expect(mail).toBe(job!.payload['_fallbackText']);
    expect(mail).toContain('- SN-1\n- SN-2\nand 2823 more');
    expect(mail).toContain('/en/orders?tab=to_pack');
    expect(renderTemplateString(tpl('email').subject!, job!.payload)).toBe(
      job!.payload['_fallbackSubject'],
    );
    expect(job!.payload['_inAppPayload']).toMatchObject({ kind: 'today', count: 2825 });
    expect(job!.payload['_inAppPayload']).not.toHaveProperty('subOrderId');
  });

  it('never seeds a template whose subject or body is only a single variable', () => {
    const singleVarRegex = /^\s*\{\{[^}]+\}\}\s*$/;
    for (const tpl of DEFAULT_NOTIFICATION_TEMPLATES) {
      if (tpl.subject !== null) {
        expect(
          singleVarRegex.test(tpl.subject),
          `${tpl.eventKey} (${tpl.channel}) subject is only a single variable: ${tpl.subject}`,
        ).toBe(false);
      }
      expect(
        singleVarRegex.test(tpl.bodyTemplate),
        `${tpl.eventKey} (${tpl.channel}) bodyTemplate is only a single variable: ${tpl.bodyTemplate}`,
      ).toBe(false);
    }
  });

  it('ORDER_PLACED seller email lists deals; a platform deal says Shopnetic pays (C4 BG13)', async () => {
    const parcel = makeParcel({
      discountMinor: 1799,
      deals: [
        {
          name: 'Apex 3 for 2',
          ownerType: 'seller',
          buyQty: 2,
          getQty: 1,
          rewardKind: 'free',
          percentBps: null,
          amountMinor: null,
          discountMinor: 1299,
        },
        {
          name: 'Tee + volume pack',
          ownerType: 'platform',
          buyQty: 1,
          getQty: 1,
          rewardKind: 'percent',
          percentBps: 5000,
          amountMinor: null,
          discountMinor: 500,
        },
      ],
      sellerEarnsMinor: 2005,
    });
    const jobs = await buildOrderDispatchJobs(
      makeJob(DomainEvent.ORDER_PLACED, { orderId: ORDER_ID }),
      makeReader(parcel),
      LINKS,
    );
    const job = jobs[0]!;
    const tpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
      (t) => t.eventKey === job.eventKey && t.channel === 'email',
    );
    const rendered = renderTemplateString(tpl!.bodyTemplate, job.payload);
    expect(rendered).toContain('Apex 3 for 2 (Buy 2, get 1 free): -$12.99');
    expect(rendered).not.toContain('Apex 3 for 2 (Buy 2, get 1 free): -$12.99 (paid by Shopnetic)');
    expect(rendered).toContain(
      'Tee + volume pack (Buy 1, get 1 at 50% off): -$5.00 (paid by Shopnetic)',
    );
  });

  it('ORDER_PLACED dispatch fallback text includes parcel discount and You earn (L1)', async () => {
    const parcel = makeParcel({
      discountMinor: 499,
      spendTiers: [{ name: 'Apex bundle', ownerType: 'seller', discountMinor: 600 }],
      sellerEarnsMinor: 2005,
    });
    const jobs = await buildOrderDispatchJobs(
      makeJob(DomainEvent.ORDER_PLACED, { orderId: ORDER_ID }),
      makeReader(parcel),
      LINKS,
    );
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    // What the seller really gets: the seeded email template rendered with the job payload.
    const tpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
      (t) => t.eventKey === job.eventKey && t.channel === 'email',
    );
    expect(tpl).toBeDefined();
    const rendered = renderTemplateString(tpl!.bodyTemplate, job.payload);
    expect(rendered).toContain('Apex bundle: -$6.00');
    expect(rendered).toContain('Discount applied: -$4.99');
    expect(rendered).toContain('You earn: $20.05');
    const fallback = String(job.payload['_fallbackText'] ?? '');
    expect(fallback).toContain('You earn: $20.05');
  });

  it('carrier mails never mention a driver, staff or a delivery code (plan/50 SH4b)', async () => {
    for (const eventType of [DomainEvent.SUBORDER_CONFIRMED, DomainEvent.SUBORDER_PICKED_UP]) {
      for (const over of [
        { byCarrier: true },
        { byCarrier: true, box: { no: 2, count: 2, isCharged: false } },
        { byCarrier: true, isReplacement: true, totalMinor: 0 },
      ]) {
        const reader = makeReader(makeParcel(over));
        const job = makeJob(eventType, { orderId: ORDER_ID, subOrderId: SUB_ID });
        const texts = [
          ...(await orderNotices(job, reader, LINKS)).map((n) => `${n.subject} ${n.text}`),
          ...(await buildOrderDispatchJobs(job, reader, LINKS)).map((j) =>
            JSON.stringify(j.payload),
          ),
        ];
        for (const text of texts) expect(text).not.toMatch(/driver|delivery staff|delivery code/i);
      }
    }
  });

  it('a staff box of a part keeps the delivery code text', async () => {
    const reader = makeReader(makeParcel({ box: { no: 1, count: 2, isCharged: true } }));
    const job = makeJob(DomainEvent.SUBORDER_PICKED_UP, { orderId: ORDER_ID, subOrderId: SUB_ID });
    const [dJob] = await buildOrderDispatchJobs(job, reader, LINKS);
    expect(dJob?.eventKey).toBe('buyer.parcel_picked_up.card');
    expect(JSON.stringify(dJob?.payload)).toContain('Each box has its own delivery code.');
  });

  it('carrier returning, no_scan and carrier_problem notices render templates and never mention a driver (plan/50 SH5b)', async () => {
    const reader = makeReader(makeParcel({ byCarrier: true }));
    const returningJob = makeJob(DomainEvent.SUBORDER_RETURNING, {
      orderId: ORDER_ID,
      subOrderId: SUB_ID,
      sentBackReason: 'carrier_returned',
    });
    const returningJobs = await buildOrderDispatchJobs(returningJob, reader, LINKS);
    expect(returningJobs.map((j) => j.eventKey)).toEqual([
      'seller.parcel_returning.stopped',
      'buyer.parcel_stopped.card',
    ]);
    for (const j of returningJobs) {
      expect(JSON.stringify(j.payload)).not.toMatch(/driver|delivery staff|delivery code/i);
    }

    const noScanJob = makeJob(DomainEvent.SUBORDER_CARRIER_NO_SCAN, {
      orderId: ORDER_ID,
      subOrderId: SUB_ID,
    });
    const [noScan] = await buildOrderDispatchJobs(noScanJob, reader, LINKS);
    expect(noScan?.eventKey).toBe('seller.carrier_no_scan');
    const noScanTpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
      (t) => t.eventKey === 'seller.carrier_no_scan' && t.channel === 'email' && t.locale === 'en',
    );
    expect(noScanTpl).toBeDefined();
    expect(renderTemplateString(noScanTpl!.bodyTemplate, noScan!.payload).trim()).toBe(
      String(noScan!.payload['_fallbackText']).trim(),
    );
    expect(renderTemplateString(noScanTpl!.subject ?? '', noScan!.payload)).toBe(
      noScan!.payload['_fallbackSubject'],
    );

    const problemJob = makeJob(DomainEvent.SUBORDER_CARRIER_PROBLEM, {
      orderId: ORDER_ID,
      subOrderId: SUB_ID,
    });
    const [problem] = await buildOrderDispatchJobs(problemJob, reader, LINKS);
    expect(problem?.eventKey).toBe('seller.carrier_problem');
    const problemTpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
      (t) => t.eventKey === 'seller.carrier_problem' && t.channel === 'in_app' && t.locale === 'en',
    );
    expect(problemTpl).toBeDefined();
  });

  const RETURN = {
    orderId: ORDER_ID,
    subOrderId: SUB_ID,
    returnId: '0193a000-0000-7000-8000-000000000030',
    returnNumber: 'RT-261221-AAAAAA',
  };
  it.each([
    [DomainEvent.RETURN_REQUESTED, { byCarrier: true }, 'buyer.return_approved.carrier'],
    [DomainEvent.RETURN_PICKED_UP, { byCarrier: true }, 'buyer.return_picked_up.carrier'],
    [
      DomainEvent.RETURN_SENDING_BACK,
      { byCarrier: true, cause: 'not_escalated' },
      'buyer.return_sending_back.carrier',
    ],
    [DomainEvent.RETURN_LABEL_READY, { kind: 'return' }, 'buyer.return_label_ready'],
    [
      DomainEvent.RETURN_LABEL_REMINDER,
      { lastDay: '2027-01-04T10:00:00.000Z' },
      'buyer.return_label_reminder',
    ],
    [DomainEvent.RETURN_CANCELLED, { reason: 'not_sent' }, 'buyer.return_not_sent'],
    [DomainEvent.RETURN_SEND_BACK_NO_SCAN, {}, 'seller.return_send_back_no_scan'],
  ])(
    'carrier return %s renders its seeded texts, no driver or code (plan/50 SH6a)',
    async (event, extra, key) => {
      const reader = makeReader(makeParcel({ byCarrier: true }));
      expect(isOrderDispatchEvent(event)).toBe(true);
      const jobs = await buildOrderDispatchJobs(
        makeJob(event, { ...RETURN, ...extra }),
        reader,
        LINKS,
      );
      const job = jobs[0]!;
      expect(job.eventKey).toBe(key);
      expect(job.accountIds).toEqual([key.startsWith('seller.') ? SELLER_ID : BUYER_ID]);
      const tpl = (channel: string) =>
        DEFAULT_NOTIFICATION_TEMPLATES.find((t) => t.eventKey === key && t.channel === channel)!;
      const email = tpl('email');
      expect(renderTemplateString(email.subject!, job.payload)).toBe(
        job.payload['_fallbackSubject'],
      );
      expect(renderTemplateString(email.bodyTemplate, job.payload)).toBe(
        job.payload['_fallbackText'],
      );
      const inApp = renderTemplateString(tpl('in_app').bodyTemplate, job.payload);
      expect(inApp).toContain(RETURN.returnNumber);
      expect(`${JSON.stringify(job.payload)} ${inApp}`).not.toMatch(
        /driver|delivery staff|6-digit|pickup code|\{\{/i,
      );
      if (key === 'buyer.return_label_reminder') expect(inApp).toContain('Jan 4, 2027');
    },
  );

  it('no notice for other cancels or for the send-back label; own staff keeps the code text', async () => {
    const reader = makeReader(makeParcel());
    const build = (event: string, extra: Record<string, unknown>) =>
      buildOrderDispatchJobs(makeJob(event, { ...RETURN, ...extra }), reader, LINKS);
    expect(await build(DomainEvent.RETURN_CANCELLED, { byStaff: true })).toEqual([]);
    expect(await build(DomainEvent.RETURN_LABEL_READY, { kind: 'send_back' })).toEqual([]);
    const [approved] = await build(DomainEvent.RETURN_REQUESTED, {});
    expect(approved?.eventKey).toBe('buyer.return_approved');
    expect(String(approved?.payload['_fallbackText'])).toContain('6-digit return code');
  });
});

describe('Return deadlines are readable (seeded templates and fallback texts)', () => {
  const RETURN = {
    returnId: '0193a000-0000-7000-8000-000000000030',
    returnNumber: 'RT-261221-AAAAAA',
    subOrderId: SUB_ID,
    orderId: ORDER_ID,
  };
  const ISO = '2026-12-23T05:38:51.123Z';
  const DATE = 'Dec 23, 2026, 5:38 AM UTC';

  it.each([
    [DomainEvent.RETURN_RECEIVED, { sellerDeadlineAt: ISO }, 'seller.return_arrived'],
    [
      DomainEvent.RETURN_INSPECT_REMINDER,
      { sellerDeadlineAt: ISO },
      'seller.return_inspect_reminder',
    ],
    [
      DomainEvent.RETURN_INSPECTED,
      { outcome: 'rejected', escalationDeadlineAt: ISO },
      'buyer.return_inspected.rejected',
    ],
    [
      DomainEvent.RETURN_INSPECTED,
      { outcome: 'partly_rejected', escalationDeadlineAt: ISO },
      'buyer.return_inspected.partly_rejected',
    ],
  ])('%s %o', async (event, extra, eventKey) => {
    const jobs = await buildOrderDispatchJobs(
      makeJob(event, { ...RETURN, ...extra }),
      makeReader(makeParcel()),
      LINKS,
    );
    const job = jobs.find((j) => j.eventKey === eventKey);
    const text = (channel: string) =>
      renderTemplateString(
        DEFAULT_NOTIFICATION_TEMPLATES.find(
          (t) => t.eventKey === eventKey && t.channel === channel,
        )!.bodyTemplate,
        job!.payload,
      );
    for (const mail of [text('email'), String(job!.payload['_fallbackText'])]) {
      expect(mail.split(DATE)).toHaveLength(2);
      expect(mail.match(/ask Shopnetic/g)?.length ?? 0).toBe(eventKey.startsWith('buyer') ? 1 : 0);
    }
    expect(`${text('email')} ${text('in_app')}`).not.toMatch(/\{\{|T\d\d:\d\d|within 7 days/);
    if (eventKey.startsWith('seller')) expect(text('in_app')).toContain(DATE);
  });
});

describe('Digital part notices (plan/51 DG-T21)', () => {
  const digital = (over: Partial<NoticeParcel> = {}) =>
    makeParcel({
      digital: true,
      shipBy: null,
      autoAccepted: true,
      sellerEarnsMinor: 1350,
      items: [{ title: 'Field Guide (PDF)', qty: 1 }],
      ...over,
    });
  const sub = { orderId: ORDER_ID, subOrderId: SUB_ID };
  const build = (eventType: string, parcel: NoticeParcel, extra: Record<string, unknown> = {}) =>
    buildOrderDispatchJobs(makeJob(eventType, { ...sub, ...extra }), makeReader(parcel), LINKS);
  const sameAsFallback = (job: { eventKey: string; payload: Record<string, unknown> }) => {
    const tpl = DEFAULT_NOTIFICATION_TEMPLATES.find(
      (t) => t.eventKey === job.eventKey && t.channel === 'email' && t.locale === 'en',
    );
    expect(tpl, `missing email template for ${job.eventKey}`).toBeDefined();
    expect(renderTemplateString(tpl!.subject!, job.payload)).toBe(job.payload['_fallbackSubject']);
    expect(renderTemplateString(tpl!.bodyTemplate, job.payload)).toBe(job.payload['_fallbackText']);
  };

  it('release: buyer "ready" and seller "sold", same text as the fallback, no key or link', async () => {
    expect(isOrderDispatchEvent(DomainEvent.DIGITAL_RELEASED)).toBe(true);
    const jobs = await build(DomainEvent.DIGITAL_RELEASED, digital());
    expect(jobs.map((j) => [j.eventKey, j.accountIds])).toEqual([
      ['buyer.digital_ready', [BUYER_ID]],
      ['seller.digital_sold', [SELLER_ID]],
    ]);
    for (const j of jobs) sameAsFallback(j);
    expect(String(jobs[1]!.payload['_fallbackText'])).toContain('You earn: $13.50');
    expect(JSON.stringify(jobs)).not.toMatch(/storage\/view|token=|licen[cs]e ?key:/i);
    // A physical part never sends these.
    expect(await build(DomainEvent.DIGITAL_RELEASED, makeParcel())).toEqual([]);
  });

  it('no "please confirm / pack" notice for a digital part on placement', async () => {
    expect(await build(DomainEvent.ORDER_PLACED, digital())).toEqual([]);
  });

  it('a declined charge is told once, by its cancel, and not to the seller', async () => {
    expect(await build(DomainEvent.PAYMENT_CAPTURE_FAILED, digital(), { tryNo: 1 })).toEqual([]);
    const jobs = await build(
      DomainEvent.SUBORDER_CANCELLED,
      digital({ cancelledBy: 'system', cancelReason: 'capture_failed' }),
    );
    expect(jobs.map((j) => j.eventKey)).toEqual(['buyer.order_cancelled.digital_payment']);
    sameAsFallback(jobs[0]!);
    expect(String(jobs[0]!.payload['_fallbackText'])).not.toMatch(/parcel/i);

    const staff = await build(
      DomainEvent.SUBORDER_CANCELLED,
      digital({ cancelledBy: 'staff', cancelReason: 'cannot_fulfil' }),
    );
    expect(staff.map((j) => j.eventKey)).toEqual(['buyer.order_cancelled.digital']);
    sameAsFallback(staff[0]!);
  });
});

describe('Payment check notices (plan/55 FR-P8, FR-T13)', () => {
  const read = (over: Partial<NoticeParcel>) => makeReader(makeParcel(over));
  const template = (key: string) =>
    DEFAULT_NOTIFICATION_TEMPLATES.find((t) => t.eventKey === key && t.channel === 'email');
  const same = (job: { eventKey: string; payload: Record<string, unknown> }) => {
    const tpl = template(job.eventKey);
    expect(tpl).toBeDefined();
    expect(renderTemplateString(tpl!.subject!, job.payload)).toBe(job.payload['_fallbackSubject']);
    expect(renderTemplateString(tpl!.bodyTemplate, job.payload)).toBe(job.payload['_fallbackText']);
  };

  it('a waiting order is not announced to the seller', async () => {
    const job = makeJob(DomainEvent.ORDER_PLACED, { orderId: ORDER_ID, onHold: true });
    expect(await buildOrderDispatchJobs(job, read({}), LINKS)).toEqual([]);
  });

  it('approved: one email to the buyer and the new order to the seller', async () => {
    const job = makeJob(DomainEvent.ORDER_HOLD_RELEASED, { orderId: ORDER_ID });
    expect(isOrderDispatchEvent(job.eventType)).toBe(true);
    const jobs = await buildOrderDispatchJobs(job, read({ autoAccepted: true }), LINKS);
    expect(jobs.map((j) => [j.eventKey, j.accountIds[0]])).toEqual([
      ['buyer.order_confirmed.check_done', BUYER_ID],
      ['seller.order_new.auto_accepted', SELLER_ID],
    ]);
    same(jobs[0]!);
  });

  it('approved after a bank warning: the seller had their notice before (FR-T30)', async () => {
    const job = makeJob(DomainEvent.ORDER_HOLD_RELEASED, { orderId: ORDER_ID, sellersKnow: true });
    const jobs = await buildOrderDispatchJobs(job, read({}), LINKS);
    expect(jobs.map((j) => j.eventKey)).toEqual(['buyer.order_confirmed.check_done']);
  });

  it('approved: a part cancelled meanwhile is not announced', async () => {
    const job = makeJob(DomainEvent.ORDER_HOLD_RELEASED, { orderId: ORDER_ID });
    const jobs = await buildOrderDispatchJobs(job, read({ cancelledBy: 'buyer' }), LINKS);
    expect(jobs.map((j) => j.eventKey)).toEqual(['buyer.order_confirmed.check_done']);
  });

  it.each([
    ['card', {}, 'The amount reserved on your card is released'],
    ['cash', { isCard: false }, 'You have nothing to pay'],
    ['wallet', { walletPaidMinor: 2704 }, 'is back in your wallet'],
    ['digital', { digital: true }, 'The amount reserved on your card is released'],
  ])(
    'not confirmed (%s): neutral, says where the money is, seller not told',
    async (_n, o, text) => {
      const job = makeJob(DomainEvent.SUBORDER_CANCELLED, {
        orderId: ORDER_ID,
        subOrderId: SUB_ID,
      });
      const reader = read({
        ...o,
        cancelledBy: 'staff',
        cancelReason: 'fraud_check',
        isHeld: true,
      });
      const jobs = await buildOrderDispatchJobs(job, reader, LINKS);
      expect(jobs.map((j) => j.eventKey)).toEqual(['buyer.order_cancelled.payment_check']);
      same(jobs[0]!);
      const body = String(jobs[0]!.payload['_fallbackText']);
      expect(body).toContain(text);
      expect(body).not.toMatch(/fraud|risk|suspicious/i);
    },
  );

  it('a buyer who cancels while it waits: the seller is not told', async () => {
    const job = makeJob(DomainEvent.SUBORDER_CANCELLED, { orderId: ORDER_ID, subOrderId: SUB_ID });
    const reader = read({ cancelledBy: 'buyer', cancelReason: 'changed_mind', isHeld: true });
    const jobs = await buildOrderDispatchJobs(job, reader, LINKS);
    expect(jobs.map((j) => j.accountIds[0])).toEqual([BUYER_ID]);
  });
});
