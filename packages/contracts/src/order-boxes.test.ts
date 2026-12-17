import { describe, expect, it } from 'vitest';
import {
  boxNoOf,
  cancelStatusOf,
  orderStatusInputs,
  partStatusFromBoxes,
  type ParcelStatus,
} from './order-boxes.js';
import { rollupOrderStatus } from './order-state.js';
import type { SubOrderStatus } from './orders.js';
import { sellerOrderTabOf } from './seller-orders.js';

describe('partStatusFromBoxes', () => {
  it.each<[SubOrderStatus, ParcelStatus[], SubOrderStatus]>([
    ['pending', [], 'pending'],
    ['cancelled', [], 'cancelled'],
    ['pending', ['waiting', 'waiting'], 'pending'],
    ['confirmed', ['waiting'], 'confirmed'],
    ['confirmed', ['packed', 'waiting'], 'confirmed'],
    ['confirmed', ['packed', 'packed'], 'packed'],
    // The first box has left: the money was taken, whatever the others do.
    ['confirmed', ['picked_up', 'waiting'], 'picked_up'],
    ['packed', ['picked_up', 'packed'], 'picked_up'],
    ['picked_up', ['delivered', 'waiting'], 'picked_up'],
    ['picked_up', ['delivered', 'picked_up'], 'picked_up'],
    // It is refunded already, so the part does not wait for the seller to get it back (SH3).
    ['picked_up', ['delivered', 'returning'], 'delivered'],
    ['picked_up', ['returning', 'waiting'], 'picked_up'],
    ['picked_up', ['returning', 'cancelled'], 'returning'],
    ['picked_up', ['delivered', 'delivered'], 'delivered'],
    ['picked_up', ['delivered', 'cancelled'], 'delivered'],
    ['picked_up', ['delivered', 'returned'], 'delivered'],
    ['picked_up', ['returning'], 'returning'],
    ['returning', ['returning', 'returned'], 'returning'],
    ['returning', ['returned', 'cancelled'], 'returned'],
    ['confirmed', ['cancelled', 'cancelled'], 'cancelled'],
  ])('%s with %j is %s', (current, boxes, expected) => {
    expect(partStatusFromBoxes(current, boxes)).toBe(expected);
  });
});

describe('the order status with several boxes', () => {
  const order = (status: SubOrderStatus, ...boxes: ParcelStatus[]) =>
    rollupOrderStatus(orderStatusInputs([{ status, boxes }]));

  it('goes from placed over partly shipped and partly delivered to delivered', () => {
    expect(order('confirmed', 'packed', 'waiting')).toBe('placed');
    expect(order('picked_up', 'picked_up', 'waiting')).toBe('partially_shipped');
    expect(order('picked_up', 'picked_up', 'picked_up')).toBe('shipped');
    expect(order('picked_up', 'delivered', 'picked_up')).toBe('partially_delivered');
    expect(order('delivered', 'delivered', 'delivered')).toBe('delivered');
  });

  it('uses the part itself for one box, none, or a cancelled part', () => {
    expect(order('picked_up', 'picked_up')).toBe('shipped');
    expect(order('picked_up', 'picked_up', 'cancelled')).toBe('shipped');
    expect(order('cancelled')).toBe('cancelled');
    expect(order('cancelled', 'cancelled', 'cancelled')).toBe('cancelled');
  });
});

it('a packed box counts as packed for cancelling, until the part itself is further', () => {
  expect(cancelStatusOf('confirmed', ['packed', 'waiting'])).toBe('packed');
  expect(cancelStatusOf('confirmed', ['waiting'])).toBe('confirmed');
  expect(cancelStatusOf('picked_up', ['picked_up', 'packed'])).toBe('picked_up');
});

it('an order with a box to pack is in "to pack", also after another box left', () => {
  expect(sellerOrderTabOf('picked_up', true)).toBe('to_pack');
  expect(sellerOrderTabOf('picked_up')).toBe('with_delivery');
  expect(sellerOrderTabOf('delivered', false)).toBe('delivered');
});

it('reads the box of an event only when there is a valid one', () => {
  expect(boxNoOf({ boxNo: 2, boxCount: 3 })).toBe(2);
  for (const payload of [null, undefined, {}, { boxNo: '2' }, { boxNo: 0 }]) {
    expect(boxNoOf(payload)).toBeNull();
  }
});
