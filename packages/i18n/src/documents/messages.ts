import type { Locale } from '../config.js';

/**
 * Wording of invoices, credit notes and packing slips (plan/46), one source for the PDFs (built
 * by the workers and the API) and the apps that list them. `{name}` placeholders, no plurals.
 */
export const documentMessagesEn = {
  invoice: {
    title: 'Invoice',
    number: 'Invoice number',
    date: 'Invoice date',
    eventDate: 'Paid on',
  },
  creditNote: {
    title: 'Credit note',
    number: 'Credit note number',
    date: 'Credit note date',
    eventDate: 'Refunded on',
    forInvoice: 'Corrects invoice',
    reason: 'Reason',
    reasons: {
      full_refund: 'Full refund',
      refused_at_door: 'Refused at delivery (shipping not refunded)',
      refund: 'Refund',
      return: 'Returned items',
      box_not_delivered: 'Items not delivered',
      digital_refund: 'Refund of digital items',
    },
  },
  order: 'Order',
  currency: 'All amounts are in US dollars (USD). Dates are in UTC.',
  seller: {
    title: 'Sold by (seller of record)',
    shop: 'Shop: {name}',
    addressMissing: 'Business address not provided',
  },
  buyer: { title: 'Bill and ship to', titleNoShipping: 'Bill to' },
  lines: {
    item: 'Item',
    qty: 'Qty',
    unit: 'Unit price',
    discount: 'Discount',
    campaign: 'Campaign: {name}',
    net: 'Amount',
    taxCode: 'Tax code',
    tax: 'Tax',
    shipping: 'Shipping',
  },
  totals: {
    items: 'Items',
    shipping: 'Shipping',
    tax: 'Sales tax',
    total: 'Total',
    totalCredit: 'Total credited',
  },
  payment: {
    title: 'Payment',
    card: 'Card {brand} ending {last4}',
    cardUnknown: 'Card',
    cod: 'Cash on delivery',
    /** plan/47 RT4. */
    walletPaid: 'Paid with Shopnetic wallet {amount}',
    walletRefunded: 'Refunded to Shopnetic wallet {amount}',
    /** plan/47 RT4: the card or cash part when the wallet paid the rest. */
    partAmount: '{method} {amount}',
  },
  tax: {
    facilitator: 'Sales tax was collected and remitted by {platform} as marketplace facilitator.',
    exempt: 'Tax exempt: the buyer held a tax exemption when the order was placed.',
  },
  footer: '{platform} · {address}',
  page: 'Page {page} of {pages}',
  slip: {
    title: 'Packing slip',
    parcelCode: 'Parcel code',
    placed: 'Order placed',
    shipTo: 'Ship to',
    from: 'From: {shop}',
    item: 'Item',
    qty: 'Qty',
    note: 'Thank you for your order. This slip lists the items in this parcel; it is not an invoice.',
  },
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type DocumentMessages = Widen<typeof documentMessagesEn>;

export const documentMessages: Record<Locale, DocumentMessages> = {
  en: documentMessagesEn,
};
