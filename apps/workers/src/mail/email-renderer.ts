import { formatMoney, mediaVariantsSchema, resolveMediaUrl } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import type { Logger } from '@shopnetic/observability';
import type { WorkersEnv } from '../config/env.js';
import { title } from '../orders/notice-reader.js';
import { renderEmailHtml, type EmailInput, type EmailItem, type EmailSite } from './email-html.js';

export interface EmailRequest extends Omit<EmailInput, 'items'> {
  /** Look up pictures and prices of this order, or of this parcel only. */
  orderId?: string | undefined;
  subOrderId?: string | undefined;
}

/** The HTML part, or `null` when it could not be made: the text part is then sent alone. */
export type EmailRenderer = (request: EmailRequest) => Promise<string | null>;

/** Shown 80 wide, twice that for sharp screens. */
const PICTURE_MIN_WIDTH = 160;

type SiteEnv = Pick<
  WorkersEnv,
  | 'APP_WEB_URL'
  | 'SELLER_WEB_URL'
  | 'ADMIN_WEB_URL'
  | 'PLATFORM_LEGAL_NAME'
  | 'PLATFORM_LEGAL_ADDRESS'
  | 'STORAGE_PUBLIC_BASE_URL'
>;

export function createEmailRenderer(deps: {
  prisma: Pick<PrismaClient, 'orderLine' | 'mediaAsset'>;
  env: SiteEnv;
  logger: Pick<Logger, 'warn'>;
}): EmailRenderer {
  const { env, logger, prisma } = deps;
  const site: EmailSite = {
    appWebUrl: env.APP_WEB_URL.replace(/\/$/, ''),
    sellerWebUrl: env.SELLER_WEB_URL.replace(/\/$/, ''),
    adminWebUrl: env.ADMIN_WEB_URL.replace(/\/$/, ''),
    legalName: env.PLATFORM_LEGAL_NAME,
    legalAddress: env.PLATFORM_LEGAL_ADDRESS,
  };

  /** Small JPEG copies of uploaded photos: several mail programs cannot show WebP or AVIF. */
  async function jpegsOf(keys: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (keys.length === 0) return out;
    const assets = await prisma.mediaAsset.findMany({
      where: { fileKey: { in: [...new Set(keys)] } },
      select: { fileKey: true, variants: true },
    });
    for (const asset of assets) {
      const variants = mediaVariantsSchema.safeParse(asset.variants);
      if (!variants.success) continue;
      const jpeg = Object.values(variants.data)
        .flatMap((formats) => (formats['jpeg'] ? [formats['jpeg']] : []))
        .sort((a, b) => a.width - b.width)
        .find((file) => file.width >= PICTURE_MIN_WIDTH);
      if (jpeg) out.set(asset.fileKey, jpeg.key);
    }
    return out;
  }

  async function itemsOf(request: EmailRequest): Promise<EmailItem[]> {
    const { orderId, subOrderId, text } = request;
    const where = subOrderId ? { subOrderId } : orderId ? { subOrder: { orderId } } : null;
    if (!where || !/^- \d+x /m.test(text)) return [];
    try {
      const lines = await prisma.orderLine.findMany({
        where,
        select: {
          titleSnapshot: true,
          qty: true,
          mediaKey: true,
          unitPriceMinor: true,
          subOrder: { select: { order: { select: { currency: true } } } },
        },
      });
      const jpegs = await jpegsOf(lines.flatMap((l) => (l.mediaKey ? [l.mediaKey] : [])));
      return lines.map((l) => ({
        title: title(l.titleSnapshot),
        qty: l.qty,
        imageUrl: l.mediaKey
          ? resolveMediaUrl(jpegs.get(l.mediaKey) ?? l.mediaKey, env.STORAGE_PUBLIC_BASE_URL)
          : null,
        price: formatMoney(Number(l.unitPriceMinor), l.subOrder.order.currency, 'en'),
      }));
    } catch (err: unknown) {
      logger.warn(
        { key: request.key, err: err instanceof Error ? err.message : String(err) },
        'email item pictures not loaded',
      );
      return [];
    }
  }

  return async (request) => {
    const items = await itemsOf(request);
    try {
      return renderEmailHtml({ ...request, items }, site);
    } catch (err: unknown) {
      logger.warn(
        { key: request.key, err: err instanceof Error ? err.message : String(err) },
        'email HTML not made; text only',
      );
      return null;
    }
  };
}
