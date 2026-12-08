/**
 * Demo catalog — a believable, edge-case-free slice you can put in front of a
 * client. Deliberately tidy: short names, no archived / inactive rows, no
 * combinatorial blow-ups. The nasty cases live in `fixtures/`.
 */
import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';
import {
  putCategoryOption,
  upsertBrand,
  upsertCategory,
  upsertOptionType,
  upsertProduct,
  upsertValueSet,
} from '../factories.js';

export async function seedDemoCatalog(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  const cat = (
    parent: string | null,
    slug: string,
    name: string,
    brandRequirement: 'required' | 'optional' | 'none' = 'optional',
  ): Promise<unknown> => upsertCategory(prisma, ctx, { parent, slug, name, brandRequirement });

  // ── category tree (3 levels, ~16 nodes) ───────────────────────────────────
  await cat(null, 'electronics', 'Electronics', 'required');
  await cat('electronics', 'phones', 'Phones', 'required');
  await cat('electronics', 'laptops', 'Laptops', 'required');
  await cat('electronics', 'audio', 'Audio', 'required');
  await cat('audio', 'headphones', 'Headphones', 'required');
  await cat('audio', 'speakers', 'Speakers', 'required');

  // plan/33 TX-T3: clothing and shoes are taxed with Stripe's "Clothing & Footwear" code; the
  // children inherit it. Every other category uses general goods (no code).
  await upsertCategory(prisma, ctx, {
    parent: null,
    slug: 'fashion',
    name: 'Fashion',
    brandRequirement: 'optional',
    taxCode: 'txcd_30011000',
  });
  await cat('fashion', 'mens-clothing', "Men's Clothing", 'optional');
  await cat('mens-clothing', 't-shirts', 'T-Shirts', 'optional');
  await cat('mens-clothing', 'jeans', 'Jeans', 'optional');
  await cat('fashion', 'womens-clothing', "Women's Clothing", 'optional');
  await cat('womens-clothing', 'dresses', 'Dresses', 'optional');
  await cat('fashion', 'shoes', 'Shoes', 'optional');

  await cat(null, 'home-kitchen', 'Home & Kitchen', 'none');
  await cat('home-kitchen', 'cookware', 'Cookware', 'none');
  await cat('home-kitchen', 'small-appliances', 'Small Appliances', 'optional');

  await cat(null, 'sports-outdoors', 'Sports & Outdoors', 'optional');
  await cat('sports-outdoors', 'fitness', 'Fitness', 'optional');
  await cat('sports-outdoors', 'camping', 'Camping', 'optional');

  // ── brands ───────────────────────────────────────────────────────────────
  await upsertBrand(prisma, ctx, {
    slug: 'samsung',
    name: 'Samsung',
    aliases: ['samsung electronics'],
  });
  await upsertBrand(prisma, ctx, { slug: 'apple', name: 'Apple', aliases: ['apple inc'] });
  await upsertBrand(prisma, ctx, { slug: 'sony', name: 'Sony' });
  await upsertBrand(prisma, ctx, { slug: 'bose', name: 'Bose' });
  await upsertBrand(prisma, ctx, { slug: 'nike', name: 'Nike', aliases: ['nike inc'] });
  await upsertBrand(prisma, ctx, { slug: 'adidas', name: 'Adidas' });
  await upsertBrand(prisma, ctx, { slug: 'levis', name: "Levi's", aliases: ['levi strauss'] });
  await upsertBrand(prisma, ctx, { slug: 'kitchenaid', name: 'KitchenAid' });
  await upsertBrand(prisma, ctx, { slug: 'google', name: 'Google' });
  await upsertBrand(prisma, ctx, { slug: 'lenovo', name: 'Lenovo' });
  await upsertBrand(prisma, ctx, { slug: 'dell', name: 'Dell' });
  await upsertBrand(prisma, ctx, { slug: 'jbl', name: 'JBL' });
  await upsertBrand(prisma, ctx, { slug: 'sonos', name: 'Sonos' });
  await upsertBrand(prisma, ctx, { slug: 'lodge', name: 'Lodge' });
  await upsertBrand(prisma, ctx, { slug: 'coleman', name: 'Coleman' });

  // ── option types + values ────────────────────────────────────────────────
  await upsertOptionType(prisma, ctx, {
    code: 'color',
    name: 'Color',
    dataType: 'swatch',
    hasSwatch: true,
    values: [
      { code: 'black', label: 'Black', swatchHex: '#000000' },
      { code: 'white', label: 'White', swatchHex: '#ffffff' },
      { code: 'blue', label: 'Blue', swatchHex: '#1e3a8a' },
      { code: 'red', label: 'Red', swatchHex: '#dc2626' },
      { code: 'green', label: 'Green', swatchHex: '#16a34a' },
    ],
  });
  await upsertOptionType(prisma, ctx, {
    code: 'size',
    name: 'Size',
    values: [
      { code: 'xs', label: 'XS' },
      { code: 's', label: 'S' },
      { code: 'm', label: 'M' },
      { code: 'l', label: 'L' },
      { code: 'xl', label: 'XL' },
      { code: 'xxl', label: 'XXL' },
    ],
  });
  await upsertOptionType(prisma, ctx, {
    code: 'storage',
    name: 'Storage',
    values: [
      { code: '128gb', label: '128 GB' },
      { code: '256gb', label: '256 GB' },
      { code: '512gb', label: '512 GB' },
      { code: '1tb', label: '1 TB' },
    ],
  });
  await upsertOptionType(prisma, ctx, {
    code: 'ram',
    name: 'RAM',
    values: [
      { code: '8gb', label: '8 GB' },
      { code: '16gb', label: '16 GB' },
      { code: '32gb', label: '32 GB' },
    ],
  });

  // ── value sets ───────────────────────────────────────────────────────────
  await upsertValueSet(prisma, ctx, {
    name: 'Apparel sizes',
    values: (['s', 'm', 'l', 'xl'] as const).map((valueCode) => ({ typeCode: 'size', valueCode })),
  });
  await upsertValueSet(prisma, ctx, {
    name: 'Phone storage',
    values: (['128gb', '256gb', '512gb'] as const).map((valueCode) => ({
      typeCode: 'storage',
      valueCode,
    })),
  });

  // ── category → option config ─────────────────────────────────────────────
  await putCategoryOption(prisma, ctx, {
    categorySlug: 't-shirts',
    optionTypeCode: 'color',
    applicability: 'optional',
    isVariantAxis: true,
    valueSource: 'open',
    position: 0,
  });
  await putCategoryOption(prisma, ctx, {
    categorySlug: 't-shirts',
    optionTypeCode: 'size',
    applicability: 'required',
    isVariantAxis: true,
    valueSource: 'predefined',
    valueSetName: 'Apparel sizes',
    position: 1,
  });
  await putCategoryOption(prisma, ctx, {
    categorySlug: 'phones',
    optionTypeCode: 'storage',
    applicability: 'required',
    isVariantAxis: true,
    valueSource: 'predefined',
    valueSetName: 'Phone storage',
    priceImpact: true,
    position: 0,
  });
  await putCategoryOption(prisma, ctx, {
    categorySlug: 'phones',
    optionTypeCode: 'color',
    applicability: 'optional',
    isVariantAxis: true,
    valueSource: 'open',
    position: 1,
  });
  await putCategoryOption(prisma, ctx, {
    categorySlug: 'phones',
    optionTypeCode: 'ram',
    applicability: 'optional',
    isVariantAxis: false,
    valueSource: 'open',
    position: 2,
  });

  // ── products ─────────────────────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'classic-cotton-tee',
    categorySlug: 't-shirts',
    brandSlug: 'nike',
    title: 'Classic Cotton Tee',
    status: 'active',
    basePriceMinor: 1999,
    currency: 'USD',
    description: {
      paragraphs: [
        'An everyday crew-neck tee in soft, breathable cotton jersey. Pre-shrunk so it keeps its shape wash after wash.',
      ],
      bullets: ['100% combed cotton', 'Regular fit', 'Machine wash cold'],
    },
    options: [
      { typeCode: 'color', valueCodes: ['black', 'white', 'blue'] },
      { typeCode: 'size', valueCodes: ['s', 'm', 'l'] },
    ],
    variants: [
      {
        sku: 'TEE-BLK-S',
        select: [
          { typeCode: 'color', valueCode: 'black' },
          { typeCode: 'size', valueCode: 's' },
        ],
      },
      {
        sku: 'TEE-BLK-M',
        select: [
          { typeCode: 'color', valueCode: 'black' },
          { typeCode: 'size', valueCode: 'm' },
        ],
      },
      {
        sku: 'TEE-WHT-M',
        select: [
          { typeCode: 'color', valueCode: 'white' },
          { typeCode: 'size', valueCode: 'm' },
        ],
      },
      {
        sku: 'TEE-BLU-L',
        select: [
          { typeCode: 'color', valueCode: 'blue' },
          { typeCode: 'size', valueCode: 'l' },
        ],
      },
    ],
  });
  await upsertProduct(prisma, ctx, {
    slug: 'galaxy-s-flagship',
    categorySlug: 'phones',
    brandSlug: 'samsung',
    title: 'Galaxy S Flagship',
    status: 'active',
    basePriceMinor: 79999,
    currency: 'USD',
    description: {
      paragraphs: [
        'A 6.2-inch flagship phone with an all-day battery, a triple camera and a bright 120 Hz display.',
      ],
      bullets: ['6.2" 120 Hz display', 'Triple rear camera', '5G, Wi-Fi 6E'],
    },
    options: [
      { typeCode: 'storage', valueCodes: ['128gb', '256gb'] },
      { typeCode: 'color', valueCodes: ['black', 'white'] },
    ],
    variants: [
      {
        sku: 'GS-128-BLK',
        select: [
          { typeCode: 'storage', valueCode: '128gb' },
          { typeCode: 'color', valueCode: 'black' },
        ],
      },
      {
        sku: 'GS-256-BLK',
        select: [
          { typeCode: 'storage', valueCode: '256gb' },
          { typeCode: 'color', valueCode: 'black' },
        ],
      },
      {
        sku: 'GS-256-WHT',
        select: [
          { typeCode: 'storage', valueCode: '256gb' },
          { typeCode: 'color', valueCode: 'white' },
        ],
      },
    ],
  });
  await upsertProduct(prisma, ctx, {
    slug: 'quiet-comfort-headphones',
    categorySlug: 'headphones',
    brandSlug: 'bose',
    title: 'QuietComfort Wireless Headphones',
    status: 'active',
    basePriceMinor: 34999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Over-ear wireless headphones with active noise cancelling and up to 24 hours of battery life.',
      ],
    },
    options: [{ typeCode: 'color', valueCodes: ['black', 'white'] }],
    variants: [
      { sku: 'QC-BLK', select: [{ typeCode: 'color', valueCode: 'black' }] },
      { sku: 'QC-WHT', select: [{ typeCode: 'color', valueCode: 'white' }] },
    ],
  });
  await upsertProduct(prisma, ctx, {
    slug: 'slim-fit-jeans',
    categorySlug: 'jeans',
    brandSlug: 'levis',
    title: 'Slim Fit Jeans',
    status: 'active',
    basePriceMinor: 5999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Classic slim fit denim jeans with a modern cut, comfortable stretch, and durable stitching.',
      ],
    },
    variants: [{ sku: 'JEANS-SLIM-32', select: [] }],
  });

  // ── Phones (expanded) ─────────────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'iphone-15-pro',
    categorySlug: 'phones',
    brandSlug: 'apple',
    title: 'iPhone 15 Pro Titanium',
    status: 'active',
    basePriceMinor: 99999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Forged in aerospace-grade titanium with the groundbreaking A17 Pro chip and customizable Action button.',
      ],
      bullets: [
        '6.1" Super Retina XDR display',
        'Pro camera system with 48MP main lens',
        'USB-C connectivity',
      ],
    },
    options: [{ typeCode: 'storage', valueCodes: ['128gb', '256gb'] }],
    variants: [
      { sku: 'IP15P-128', select: [{ typeCode: 'storage', valueCode: '128gb' }] },
      { sku: 'IP15P-256', select: [{ typeCode: 'storage', valueCode: '256gb' }] },
    ],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'pixel-8-pro',
    categorySlug: 'phones',
    brandSlug: 'google',
    title: 'Pixel 8 Pro Smartphone',
    status: 'active',
    basePriceMinor: 89999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Engineered by Google with the Tensor G3 chip, next-level AI photography, and an immersive 6.7" Actua display.',
      ],
      bullets: [
        'Google Tensor G3 chip',
        'Triple rear camera system with 5x telephoto',
        'All-day adaptive battery',
      ],
    },
    options: [{ typeCode: 'storage', valueCodes: ['128gb', '256gb'] }],
    variants: [
      { sku: 'PIX8-128', select: [{ typeCode: 'storage', valueCode: '128gb' }] },
      { sku: 'PIX8-256', select: [{ typeCode: 'storage', valueCode: '256gb' }] },
    ],
  });

  // ── Laptops ───────────────────────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'macbook-air-m2',
    categorySlug: 'laptops',
    brandSlug: 'apple',
    title: 'MacBook Air 13-inch M2',
    status: 'active',
    basePriceMinor: 109900,
    currency: 'USD',
    description: {
      paragraphs: [
        'Strikingly thin design with up to 18 hours of battery life, powered by the incredible M2 chip.',
      ],
      bullets: [
        '13.6-inch Liquid Retina display',
        'M2 8-core CPU, up to 10-core GPU',
        'MagSafe 3 charging and two Thunderbolt ports',
      ],
    },
    options: [{ typeCode: 'storage', valueCodes: ['256gb', '512gb'] }],
    variants: [
      { sku: 'MBA-M2-256', select: [{ typeCode: 'storage', valueCode: '256gb' }] },
      { sku: 'MBA-M2-512', select: [{ typeCode: 'storage', valueCode: '512gb' }] },
    ],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'thinkpad-x1-carbon',
    categorySlug: 'laptops',
    brandSlug: 'lenovo',
    title: 'ThinkPad X1 Carbon Gen 10 Ultrabook',
    status: 'active',
    basePriceMinor: 129900,
    currency: 'USD',
    description: {
      paragraphs: [
        'Ultralight premium business laptop engineered on the Intel Evo platform with legendary reliability.',
      ],
      bullets: [
        '14.0" WUXGA anti-glare display',
        'Intel Core i7 12-core processor',
        'Spill-resistant backlit keyboard with TrackPoint',
      ],
    },
    variants: [{ sku: 'TP-X1-512', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'dell-xps-13',
    categorySlug: 'laptops',
    brandSlug: 'dell',
    title: 'Dell XPS 13 InfinityEdge Laptop',
    status: 'active',
    basePriceMinor: 119900,
    currency: 'USD',
    description: {
      paragraphs: [
        'Precision-crafted aluminum chassis with a 4-sided InfinityEdge display in an astonishingly compact footprint.',
      ],
      bullets: [
        '13.4" FHD+ InfinityEdge display',
        'Intel Core i7 processor',
        'Machined aluminum and carbon fiber palm rest',
      ],
    },
    variants: [{ sku: 'XPS13-512', select: [] }],
  });

  // ── Audio: Headphones (expanded) ──────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'airpods-max-silver',
    categorySlug: 'headphones',
    brandSlug: 'apple',
    title: 'AirPods Max Wireless Over-Ear Headphones',
    status: 'active',
    basePriceMinor: 54900,
    currency: 'USD',
    description: {
      paragraphs: [
        'High-fidelity audio with industry-leading Active Noise Cancellation and personalized spatial audio with dynamic head tracking.',
      ],
      bullets: [
        'Apple-designed dynamic driver',
        'Knit-mesh canopy and memory foam ear cushions',
        'Up to 20 hours of listening time',
      ],
    },
    variants: [{ sku: 'APM-SLV', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'sony-wh1000xm4',
    categorySlug: 'headphones',
    brandSlug: 'sony',
    title: 'Sony Professional Wireless Noise-Cancelling Headphones',
    status: 'active',
    basePriceMinor: 34800,
    currency: 'USD',
    description: {
      paragraphs: [
        'Industry-leading noise cancelling with Dual Noise Sensor technology and premium sound with Edge-AI processing.',
      ],
      bullets: [
        'Up to 30 hours of battery life with quick charge',
        'Touch sensor controls',
        'Multipoint Bluetooth pairing',
      ],
    },
    variants: [{ sku: 'SONY-XM4-BLK', select: [] }],
  });

  // ── Audio: Speakers ───────────────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'jbl-charge-5',
    categorySlug: 'speakers',
    brandSlug: 'jbl',
    title: 'JBL Charge 5 Portable Waterproof Bluetooth Speaker',
    status: 'active',
    basePriceMinor: 17995,
    currency: 'USD',
    description: {
      paragraphs: [
        'Bold JBL Original Pro Sound with an optimized long excursion driver, separate tweeter, and dual pumping radiators.',
      ],
      bullets: [
        'IP67 waterproof and dustproof',
        'Up to 20 hours of playtime',
        'Built-in powerbank to charge your devices',
      ],
    },
    variants: [{ sku: 'JBL-CHG5-BLK', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'bose-soundlink-flex',
    categorySlug: 'speakers',
    brandSlug: 'bose',
    title: 'Bose SoundLink Mini II Bluetooth Speaker',
    status: 'active',
    basePriceMinor: 19900,
    currency: 'USD',
    description: {
      paragraphs: [
        'Delivers full, natural sound with dramatically deeper low-end bass than you would expect from an ultra-compact speaker.',
      ],
      bullets: [
        'Sleek one-piece aluminum casing',
        'Voice prompts for easy Bluetooth pairing',
        'Built-in speakerphone',
      ],
    },
    variants: [{ sku: 'BOSE-SLF-BLK', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'sonos-smart-speaker',
    categorySlug: 'speakers',
    brandSlug: 'sonos',
    title: 'Sonos One Voice-Controlled Smart Speaker',
    status: 'active',
    basePriceMinor: 21900,
    currency: 'USD',
    description: {
      paragraphs: [
        'Room-filling, detailed sound with built-in voice control and multi-room audio capabilities over Wi-Fi.',
      ],
      bullets: [
        'Dual Class-D digital amplifiers',
        'Far-field microphone array',
        'Humidity resistant for bathroom or patio use',
      ],
    },
    variants: [{ sku: 'SONOS-ONE-WHT', select: [] }],
  });

  // ── Fashion: T-Shirts (expanded) ──────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'vintage-graphic-tee',
    categorySlug: 't-shirts',
    brandSlug: 'adidas',
    title: 'Story Spark Vintage Graphic Print T-Shirt',
    status: 'active',
    basePriceMinor: 2800,
    currency: 'USD',
    description: {
      paragraphs: [
        'Artistic graphic t-shirt crafted from soft ring-spun cotton jersey with a durable screen-printed design.',
      ],
      bullets: [
        '100% ring-spun organic cotton',
        'Screen-printed water-based ink graphic',
        'Pre-shrunk modern athletic fit',
      ],
    },
    options: [{ typeCode: 'size', valueCodes: ['m', 'l'] }],
    variants: [
      { sku: 'TEE-VNT-M', select: [{ typeCode: 'size', valueCode: 'm' }] },
      { sku: 'TEE-VNT-L', select: [{ typeCode: 'size', valueCode: 'l' }] },
    ],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'athletic-tech-tee',
    categorySlug: 't-shirts',
    brandSlug: 'nike',
    title: 'Dri-FIT Athletic Performance T-Shirt',
    status: 'active',
    basePriceMinor: 3200,
    currency: 'USD',
    description: {
      paragraphs: [
        'High-performance training t-shirt engineered with sweat-wicking fabric to help keep you dry and comfortable.',
      ],
      bullets: [
        'Moisture-wicking micro-mesh fabric',
        'Flatlock anti-chafing seams',
        'Reflective branding accents',
      ],
    },
    options: [{ typeCode: 'size', valueCodes: ['m', 'l'] }],
    variants: [
      { sku: 'TEE-ATH-M', select: [{ typeCode: 'size', valueCode: 'm' }] },
      { sku: 'TEE-ATH-L', select: [{ typeCode: 'size', valueCode: 'l' }] },
    ],
  });

  // ── Fashion: Jeans (expanded) ─────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'classic-straight-jeans',
    categorySlug: 'jeans',
    brandSlug: 'levis',
    title: '501 Original Straight Fit Denim Jeans',
    status: 'active',
    basePriceMinor: 6999,
    currency: 'USD',
    description: {
      paragraphs: [
        'The timeless straight leg jean that started it all, featuring the iconic button fly and authentic non-stretch denim.',
      ],
      bullets: [
        '100% heavyweight cotton denim',
        'Signature straight leg cut',
        'Classic 5-pocket styling',
      ],
    },
    variants: [{ sku: 'JEANS-STR-32', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'relaxed-taper-jeans',
    categorySlug: 'jeans',
    brandSlug: 'levis',
    title: 'Relaxed Tapered Fit Indigo Denim Jeans',
    status: 'active',
    basePriceMinor: 6499,
    currency: 'USD',
    description: {
      paragraphs: [
        'Generous room through the seat and thigh with a modern subtle taper down to the ankle.',
      ],
      bullets: [
        'Comfort-stretch denim blend',
        'Relaxed rise and roomy thigh',
        'Reinforced double-stitch construction',
      ],
    },
    variants: [{ sku: 'JEANS-RLX-32', select: [] }],
  });

  // ── Fashion: Dresses ──────────────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'summer-floral-dress',
    categorySlug: 'dresses',
    brandSlug: 'adidas',
    title: 'Summer Floral Print A-Line Midi Dress',
    status: 'active',
    basePriceMinor: 4999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Breezy summer midi dress featuring an allover botanical floral pattern with a flattering cinched waistline.',
      ],
      bullets: [
        'Breathable lightweight viscose chiffon',
        'Adjustable spaghetti shoulder straps',
        'Flared A-line silhouette with side slit',
      ],
    },
    options: [{ typeCode: 'size', valueCodes: ['s', 'm'] }],
    variants: [
      { sku: 'DRS-FLR-S', select: [{ typeCode: 'size', valueCode: 's' }] },
      { sku: 'DRS-FLR-M', select: [{ typeCode: 'size', valueCode: 'm' }] },
    ],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'sleeveless-linen-dress',
    categorySlug: 'dresses',
    brandSlug: 'adidas',
    title: 'Sleeveless Pure Linen Summer Dress',
    status: 'active',
    basePriceMinor: 5800,
    currency: 'USD',
    description: {
      paragraphs: [
        'Effortless warm-weather dress made from pure garment-washed linen for natural cooling comfort.',
      ],
      bullets: [
        '100% natural European flax linen',
        'Hidden side seam pockets',
        'Relaxed shift silhouette with boat neckline',
      ],
    },
    options: [{ typeCode: 'size', valueCodes: ['m', 'l'] }],
    variants: [
      { sku: 'DRS-LIN-M', select: [{ typeCode: 'size', valueCode: 'm' }] },
      { sku: 'DRS-LIN-L', select: [{ typeCode: 'size', valueCode: 'l' }] },
    ],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'evening-cocktail-dress',
    categorySlug: 'dresses',
    brandSlug: 'adidas',
    title: 'Elegant Silk Evening Cocktail Dress',
    status: 'active',
    basePriceMinor: 8900,
    currency: 'USD',
    description: {
      paragraphs: [
        'Sophisticated draped cocktail dress tailored in lustrous silk-blend crepe with subtle side ruching.',
      ],
      bullets: [
        'Silk-blend crepe fabric',
        'Concealed back zip closure',
        'Body-skimming tailored fit',
      ],
    },
    options: [{ typeCode: 'size', valueCodes: ['s', 'm'] }],
    variants: [
      { sku: 'DRS-EVN-S', select: [{ typeCode: 'size', valueCode: 's' }] },
      { sku: 'DRS-EVN-M', select: [{ typeCode: 'size', valueCode: 'm' }] },
    ],
  });

  // ── Fashion: Shoes ────────────────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'pro-runner-sneakers',
    categorySlug: 'shoes',
    brandSlug: 'nike',
    title: 'Air Zoom Lightweight Road Running Shoes',
    status: 'active',
    basePriceMinor: 12999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Responsive daily trainer engineered with pressurized Air Zoom units and breathable engineered mesh.',
      ],
      bullets: [
        'Zoom Air forefoot cushioning',
        'Engineered mesh upper for maximum airflow',
        'Durable waffle-lug rubber outsole',
      ],
    },
    variants: [{ sku: 'SHOE-RUN-9', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'classic-court-sneakers',
    categorySlug: 'shoes',
    brandSlug: 'adidas',
    title: 'Stan Smith Leather Low-Top Court Sneakers',
    status: 'active',
    basePriceMinor: 8500,
    currency: 'USD',
    description: {
      paragraphs: [
        'The minimalist icon since 1971, finished with clean white synthetic leather and signature perforated 3-Stripes.',
      ],
      bullets: [
        'Smooth leather upper with iconic green heel tab',
        'Perforated ventilation details',
        'Low-profile rubber cupsole',
      ],
    },
    variants: [{ sku: 'SHOE-CRT-9', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'leather-oxford-shoes',
    categorySlug: 'shoes',
    brandSlug: 'nike',
    title: 'Handcrafted Oxford Brogue Leather Dress Shoes',
    status: 'active',
    basePriceMinor: 15900,
    currency: 'USD',
    description: {
      paragraphs: [
        'Traditional cap-toe Oxford dress shoes constructed with Goodyear welt stitching and polished full-grain leather.',
      ],
      bullets: [
        'Full-grain calfskin leather upper',
        'Goodyear welted leather sole with rubber heel cap',
        'Intricate brogue perforations',
      ],
    },
    variants: [{ sku: 'SHOE-OXF-10', select: [] }],
  });

  // ── Home & Kitchen: Cookware ──────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'cast-iron-skillet-12in',
    categorySlug: 'cookware',
    brandSlug: 'lodge',
    title: 'Lodge Pre-Seasoned 12-Inch Cast Iron Skillet',
    status: 'active',
    basePriceMinor: 2995,
    currency: 'USD',
    description: {
      paragraphs: [
        'Legendary cast iron cookware pre-seasoned with 100% natural vegetable oil for superior heat retention and even searing.',
      ],
      bullets: [
        'Pre-seasoned with natural vegetable oil',
        'Oven, stovetop, grill, and campfire safe',
        'Made in the USA',
      ],
    },
    variants: [{ sku: 'LODGE-SKILLET-12', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'stainless-steel-stockpot',
    categorySlug: 'cookware',
    brandSlug: 'kitchenaid',
    title: 'KitchenAid 6-Quart Stainless Steel Stockpot',
    status: 'active',
    basePriceMinor: 5999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Heavy-gauge stainless steel stockpot with an aluminum core base for rapid, uniform heat distribution.',
      ],
      bullets: [
        'Tri-ply encapsulated aluminum base',
        'Tempered glass straining lid',
        'Etched interior measurement markings',
      ],
    },
    variants: [{ sku: 'KA-STOCKPOT-6QT', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'nonstick-ceramic-pan',
    categorySlug: 'cookware',
    brandSlug: 'kitchenaid',
    title: 'Ceramic Non-Stick 10-Inch Skillet',
    status: 'active',
    basePriceMinor: 3999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Toxin-free mineral ceramic coating ensures effortless food release and quick cleanup with minimal cooking oil.',
      ],
      bullets: [
        'PTFE and PFOA-free ceramic nonstick coating',
        'Stay-cool riveted silicone handle',
        'Induction compatible base',
      ],
    },
    variants: [{ sku: 'KA-CERAMIC-10IN', select: [] }],
  });

  // ── Home & Kitchen: Small Appliances ──────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'countertop-blender',
    categorySlug: 'small-appliances',
    brandSlug: 'kitchenaid',
    title: 'KitchenAid K400 Variable Speed Countertop Blender',
    status: 'active',
    basePriceMinor: 21999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Easily blend the toughest ingredients with a 3-part blending system and 5-speed variable dial.',
      ],
      bullets: [
        '1.5 peak HP motor',
        '56 oz BPA-free ribbed pitcher',
        'Preset recipe programs: Ice Crush, Icy Drinks, Smoothie',
      ],
    },
    variants: [{ sku: 'KA-BLENDER-PRO', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'artisan-stand-mixer',
    categorySlug: 'small-appliances',
    brandSlug: 'kitchenaid',
    title: 'KitchenAid Artisan 5-Quart Tilt-Head Stand Mixer',
    status: 'active',
    basePriceMinor: 44999,
    currency: 'USD',
    description: {
      paragraphs: [
        'The culinary essential featuring 10 speeds to gently knead, thoroughly mix, and whip ingredients for endless recipes.',
      ],
      bullets: [
        '5-quart stainless steel bowl with comfortable handle',
        '59 touchpoints around the bowl for thorough mixing',
        'Includes coated flat beater, dough hook, and 6-wire whip',
      ],
    },
    variants: [{ sku: 'KA-MIXER-ART', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'digital-air-fryer',
    categorySlug: 'small-appliances',
    brandSlug: 'kitchenaid',
    title: 'Digital Touchscreen 6-Quart Air Fryer',
    status: 'active',
    basePriceMinor: 11999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Rapid 360-degree air circulation cooks food to crispy golden perfection with up to 85% less oil than deep frying.',
      ],
      bullets: [
        '8 one-touch preset cooking functions',
        'Dishwasher-safe nonstick fry basket',
        'Temperature control from 175°F to 400°F',
      ],
    },
    variants: [{ sku: 'KA-AIRFRYER-DIG', select: [] }],
  });

  // ── Sports & Outdoors: Fitness ────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'adjustable-dumbbell-pair',
    categorySlug: 'fitness',
    brandSlug: 'adidas',
    title: 'Adjustable Quick-Select Dumbbell Pair',
    status: 'active',
    basePriceMinor: 24900,
    currency: 'USD',
    description: {
      paragraphs: [
        'Replace an entire rack of free weights with a single pair of dumbbells that adjust smoothly from 5 to 50 lbs.',
      ],
      bullets: [
        'Smooth dial-select weight adjustment system',
        'High-density coated steel weight plates for quiet reps',
        'Ergonomic non-slip contoured hand grip',
      ],
    },
    variants: [{ sku: 'ADIDAS-DB-SET', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'high-density-yoga-mat',
    categorySlug: 'fitness',
    brandSlug: 'adidas',
    title: 'High-Density Non-Slip Yoga & Fitness Mat (6mm)',
    status: 'active',
    basePriceMinor: 3800,
    currency: 'USD',
    description: {
      paragraphs: [
        'Extra-thick cushioning provides joint protection and firm stability for yoga, pilates, and floor workout routines.',
      ],
      bullets: [
        '6mm dual-textured non-slip surface',
        'Eco-friendly TPE foam material free from PVC and latex',
        'Includes carrying strap',
      ],
    },
    variants: [{ sku: 'ADIDAS-YOGA-MAT', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'resistance-bands-set',
    categorySlug: 'fitness',
    brandSlug: 'nike',
    title: 'Heavy Duty Workout Resistance Exercise Bands',
    status: 'active',
    basePriceMinor: 2499,
    currency: 'USD',
    description: {
      paragraphs: [
        'Set of 5 color-coded resistance bands ranging from extra-light to extra-heavy for targeted strength and mobility conditioning.',
      ],
      bullets: [
        '100% natural snap-resistant Malaysian latex',
        'Color-coded progressive resistance levels (5-30 lbs)',
        'Compact breathable mesh carrying pouch',
      ],
    },
    variants: [{ sku: 'NIKE-BANDS-SET', select: [] }],
  });

  // ── Sports & Outdoors: Camping ────────────────────────────────────────────
  await upsertProduct(prisma, ctx, {
    slug: 'waterproof-dome-tent',
    categorySlug: 'camping',
    brandSlug: 'coleman',
    title: 'Coleman Sundome 4-Person Waterproof Camping Tent',
    status: 'active',
    basePriceMinor: 8999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Spacious, easy-pitch dome tent built with the WeatherTec system to withstand wind and rain on weekend getaways.',
      ],
      bullets: [
        'WeatherTec system with inverted seams and welded floor',
        'Continuous snag-free pole sleeves for 10-minute setup',
        'Ground vent and large windows for cross ventilation',
      ],
    },
    variants: [{ sku: 'COLEMAN-DOME-4P', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'ultralight-sleeping-bag',
    categorySlug: 'camping',
    brandSlug: 'coleman',
    title: 'Ultralight 3-Season Backpacking Sleeping Bag',
    status: 'active',
    basePriceMinor: 5999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Compact mummy-style sleeping bag rated to 30°F with water-resistant synthetic insulation and thermal collar.',
      ],
      bullets: [
        'Temperature rating down to 30°F (-1°C)',
        'Compresses into ultra-compact compression sack',
        'Durable ripstop nylon shell with DWR finish',
      ],
    },
    variants: [{ sku: 'COLEMAN-SLEEP-BAG', select: [] }],
  });

  await upsertProduct(prisma, ctx, {
    slug: 'hiking-backpack-45l',
    categorySlug: 'camping',
    brandSlug: 'coleman',
    title: 'Internal Frame Hiking & Trekking Backpack 45L',
    status: 'active',
    basePriceMinor: 7999,
    currency: 'USD',
    description: {
      paragraphs: [
        'Ergonomic multi-day trekking pack featuring breathable back suspension, hydration reservoir sleeve, and integrated rain cover.',
      ],
      bullets: [
        '45-liter gear capacity with sleeping bag compartment',
        'Adjustable torso suspension with padded hip belt',
        'Trekking pole loops and exterior gear bungee cords',
      ],
    },
    variants: [{ sku: 'COLEMAN-BACKPACK-45', select: [] }],
  });

  log.info(
    { categories: ctx.category.size, brands: ctx.brand.size, products: ctx.product.size },
    'demo catalog seeded',
  );
}
