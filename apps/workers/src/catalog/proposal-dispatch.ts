import { localizedTextSchema } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import type { DomainEventJob, NotificationDispatchJob } from '@shopnetic/events';

/** Outbox events of `ProductService.update`: staff decided on a waiting product. */
const NOTICE_OF: Partial<Record<string, string>> = {
  'product.approved': 'seller.proposal_approved',
  'product.rejected': 'seller.proposal_refused',
};

export function isProposalDispatchEvent(eventType: string): boolean {
  return NOTICE_OF[eventType] !== undefined;
}

/**
 * One bell per decision for the shop that proposed the product: the id is the event's, so a product
 * refused twice rings twice and a repeated job does not. Staff's note stays on the proposals page.
 */
export async function buildProposalDispatchJobs(
  job: DomainEventJob,
  prisma: Pick<PrismaClient, 'product' | 'seller'>,
): Promise<NotificationDispatchJob[]> {
  const eventKey = NOTICE_OF[job.eventType];
  if (!eventKey) return [];
  const product = await prisma.product.findUnique({
    where: { id: job.aggregateId },
    select: { titleI18n: true, slug: true, deletedAt: true, proposedBySellerId: true },
  });
  if (!product?.proposedBySellerId || product.deletedAt) return [];
  const seller = await prisma.seller.findUnique({
    where: { id: product.proposedBySellerId },
    select: { accountId: true, deletedAt: true },
  });
  if (!seller || seller.deletedAt) return [];
  const productTitle = localizedTextSchema.safeParse(product.titleI18n).data?.en ?? product.slug;
  return [
    {
      eventId: `proposal_${job.id}`,
      eventKey,
      accountIds: [seller.accountId],
      payload: { productTitle, _inAppPayload: { productTitle } },
    },
  ];
}
