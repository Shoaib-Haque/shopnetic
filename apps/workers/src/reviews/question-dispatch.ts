import { localizedTextSchema } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

export type QuestionDispatchDb = Pick<
  PrismaClient,
  'productQuestion' | 'productAnswer' | 'product' | 'variant' | 'offer' | 'seller'
>;

export function isQuestionDispatchEvent(eventType: string): boolean {
  return eventType === DomainEvent.QUESTION_CREATED || eventType === DomainEvent.ANSWER_CREATED;
}

/**
 * Bells for product questions and answers. The event is written when the text is sent and again
 * when staff publish a held one, so the status now decides, and the notice's id is made from the
 * question or answer: however often it runs, one bell. The notice never holds what the buyer wrote.
 */
export async function buildQuestionDispatchJobs(
  job: DomainEventJob,
  prisma: QuestionDispatchDb,
): Promise<NotificationDispatchJob[]> {
  return job.eventType === DomainEvent.ANSWER_CREATED
    ? answered(prisma, job.aggregateId)
    : asked(prisma, job.aggregateId);
}

/** To the shops that see the question on their Reviews page (`QaService.listSellerQuestions`). */
async function asked(
  prisma: QuestionDispatchDb,
  questionId: string,
): Promise<NotificationDispatchJob[]> {
  const question = await prisma.productQuestion.findUnique({ where: { id: questionId } });
  if (question?.status !== 'published') return [];
  const variants = await prisma.variant.findMany({
    where: { productId: question.productId },
    select: { id: true },
  });
  const offers = await prisma.offer.findMany({
    where: { variantId: { in: variants.map((v) => v.id) }, deletedAt: null },
    select: { sellerId: true },
    distinct: ['sellerId'],
  });
  const shops = await prisma.seller.findMany({
    where: {
      id: { in: offers.map((o) => o.sellerId) },
      status: 'approved',
      deletedAt: null,
      accountId: { not: question.accountId },
    },
    select: { accountId: true },
  });
  const product = await productOf(prisma, question.productId);
  if (!product || shops.length === 0) return [];
  return [
    {
      eventId: `question_${questionId}`,
      eventKey: 'seller.question_new',
      accountIds: shops.map((s) => s.accountId),
      payload: { ...product, _inAppPayload: { questionId, productTitle: product.productTitle } },
    },
  ];
}

async function answered(
  prisma: QuestionDispatchDb,
  answerId: string,
): Promise<NotificationDispatchJob[]> {
  const answer = await prisma.productAnswer.findUnique({
    where: { id: answerId },
    include: { question: true },
  });
  if (answer?.status !== 'published' || answer.question.status !== 'published') return [];
  const { id: questionId, accountId, productId } = answer.question;
  if (answer.accountId === accountId) return [];
  const product = await productOf(prisma, productId);
  if (!product) return [];
  return [
    {
      eventId: `answer_${answerId}`,
      eventKey: 'buyer.question_answered',
      accountIds: [accountId],
      payload: { ...product, _inAppPayload: { questionId, ...product } },
    },
  ];
}

async function productOf(
  prisma: QuestionDispatchDb,
  productId: string,
): Promise<{ productTitle: string; productSlug: string } | null> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { titleI18n: true, slug: true, deletedAt: true },
  });
  if (!product || product.deletedAt) return null;
  const title = localizedTextSchema.safeParse(product.titleI18n).data?.en;
  return { productTitle: title ?? product.slug, productSlug: product.slug };
}
