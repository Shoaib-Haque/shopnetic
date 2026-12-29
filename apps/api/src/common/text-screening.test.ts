import { describe, expect, it } from 'vitest';
import { screenUserText, type TextScreeningReason } from './text-screening.js';

describe('screenUserText (plan/48 MS-P8)', () => {
  const mustBlock: Array<[string, string, TextScreeningReason]> = [
    // Emails (real & obfuscated)
    ['standard email', 'Reach me at buyer@example.com for details', 'email'],
    ['uppercase email', 'Send to Seller.Support@Shop-Domain.co.uk', 'email'],
    ['at gmail dot com', 'message me at gmail dot com please', 'email'],
    ['(at) and (dot)', 'write to john (at) yahoo (dot) com', 'email'],
    ['[at] and [dot]', 'contact alice [at] outlook [dot] com', 'email'],
    ['spaced at/dot', 'my mail is bob at proton dot me', 'email'],
    // Phone numbers (formatted, spaced, dotted, spelled-out)
    ['standard phone', 'Call me on +1-555-234-5678 anytime', 'phone'],
    ['local phone', 'My number is 0300 1234567', 'phone'],
    ['spaced digits', 'Call 03 00 12 34 56 7 now', 'phone'],
    ['dotted digits', 'Phone 0300.123.4567', 'phone'],
    ['parenthesized phone', 'Ring (021) 3456-7890', 'phone'],
    ['spelled-out 8 digits', 'one two three four five six seven eight', 'phone'],
    ['spelled-out 11 digits', 'zero three zero zero one two three four five six seven', 'phone'],
    ['spelled-out with oh', 'oh three zero zero nine eight seven six five four three', 'phone'],
    ['mixed words and digits', 'zero three 00 123 four five six seven', 'phone'],
    // URLs
    ['https url', 'Check https://cheaper-store.example/item', 'url'],
    ['http url', 'Visit http://myshop.net/deal', 'url'],
    ['www url', 'Go to www.example.org for more', 'url'],
    ['bare domain', 'Order direct at mybrand.com', 'url'],
    ['wa.me link', 'Chat at wa.me/923001234567', 'url'],
    ['t.me link', 'Join t.me/mychannel', 'url'],
    ['instagram.com link', 'See instagram.com/myshop', 'url'],
    // Handles
    ['whatsapp me', 'Please whatsapp me for price', 'handle'],
    ['insta handle', 'Follow insta @myshop_official', 'handle'],
    ['telegram handle', 'Ping telegram @seller_help', 'handle'],
    ['ig colon handle', 'Message ig: coolstore99', 'handle'],
    ['bare @ handle', 'DM me @shopnetic_deals', 'handle'],
    // Prohibited words
    ['prohibited whatsapp', 'Reach out on whatsapp for discount', 'prohibited_word'],
    ['prohibited telegram', 'Find us on telegram', 'prohibited_word'],
    ['prohibited profanity', 'This is total shit quality', 'prohibited_word'],
    ['phone in rising pairs after a prefix', 'call 0300 12 34 56 78', 'phone'],
    ['phone in pairs that do not rise', '03 00 12 34 56', 'phone'],
    ['lower case shop.in', 'see myshop.in for more', 'url'],
    // RV-128 bypasses
    ['spaced email letters', 's w e e p @ g m a i l . c o m', 'email'],
    ['spaced obfuscated email', 'reach me at g m a i l dot c o m', 'email'],
    ['letter O for zero in phone', '512 555 O147', 'phone'],
    ['lowercase o for zero in phone', '512 555 o147', 'phone'],
    ['full-width digits phone', '５１２５５５０１４７', 'phone'],
    ['full-width email', 'ｓｗｅｅｐ＠ｇｍａｉｌ．ｃｏｍ', 'email'],
  ];

  const mustPass: Array<[string, string]> = [
    ['size 10', 'Does the size 10 fit true to size?'],
    ['size 10 on sale', 'Is the size 10 on sale today?'],
    ['order number with on', 'Order 12345 on 12/15 is delayed.'],
    ['oxygen sensors', 'Do these fit 200 O2 sensors?'],
    ['2 pack', 'Is this sold as a 2 pack or single unit?'],
    ['40 inch chest', 'Does the M fit a 40 inch chest?'],
    ['price USD', 'I paid $49.99 for this jacket yesterday.'],
    ['price range', 'Usually costs $120.00 to $150.00 in stores.'],
    ['order number', 'Checking on my order SN-261215-ABC123 please.'],
    ['return number', 'I opened return RT-261215-XYZ789 for the damaged item.'],
    ['ISO date', 'It was delivered on 2026-12-15 in good condition.'],
    ['slash date', 'Purchased on 12/15/2026 and works great.'],
    ['short word digits', 'I bought two shirts and three pairs of socks.'],
    ['7 digits only', 'Model number 1234567 is what I need.'],
    ['normal review 1', 'Great fabric, stitching is solid and arrived on time.'],
    ['normal review 2', 'Color matches the photos. Would buy again!'],
    ['normal qa 1', 'Is the battery replaceable or sealed inside?'],
    ['normal qa 2', 'Does this come with a 1 year manufacturer warranty?'],
    ['size list', 'Do you have sizes 28 30 32 34?'],
    ['size list with commas', 'Available in 36, 38, 40, 42 and 44?'],
    ['missing space after a full stop', 'Is it available.In blue too?'],
    ['normal message', 'Black M is out of stock, is Navy M okay to send instead?'],
  ];

  it.each(mustBlock)('blocks %s', (_label, text, expectedReason) => {
    const res = screenUserText(text, { context: 'message' });
    expect(res).toEqual({ flagged: true, reason: expectedReason });
  });

  it.each(mustPass)('allows %s', (_label, text) => {
    const res = screenUserText(text, { context: 'message' });
    expect(res).toEqual({ flagged: false, reason: null });
  });

  it.each([
    'Bought this @ Target. It works great',
    'I got it @ home. The box was open',
    'Meet @ noon. ok',
    'Found it @ Target. In the box was a cable',
  ])('leaves a normal sentence with "@" alone: %s', (text) => {
    expect(screenUserText(text, { context: 'qa' }).reason).toBeNull();
  });

  it.each(['s w e e p @ g m a i l . c o m', 'sweep @ gmail . com', 'sweep @ gmail. com'])(
    'still finds an email written with spaces: %s',
    (text) => {
      expect(screenUserText(text, { context: 'qa' }).reason).toBe('email');
    },
  );
});
