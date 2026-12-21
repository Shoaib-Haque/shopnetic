import {
  sellerReturnViewSchema,
  type LabelBoxSize,
  type SellerReturnView,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { labelLinkEnvelopeSchema, parsed, request, sendJson } from '@/features/orders/api';

const returnEnvelopeSchema = z.object({ data: sellerReturnViewSchema });
const pathOf = (returnNumber: string): string => `/returns/${encodeURIComponent(returnNumber)}`;

export async function fetchReturn(returnNumber: string): Promise<SellerReturnView> {
  return parsed(returnEnvelopeSchema, await request(pathOf(returnNumber))).data;
}

/** plan/50 SH-T73: buys the label that sends the rejected items back to the buyer. */
export async function requestSendBackLabel(
  returnNumber: string,
  expectedUpdatedAt: string,
  size: LabelBoxSize,
): Promise<SellerReturnView> {
  const body = await request(
    `${pathOf(returnNumber)}/send-back-label`,
    sendJson('POST', { ...size, expectedUpdatedAt }),
  );
  return parsed(returnEnvelopeSchema, body).data;
}

export async function voidSendBackLabel(
  returnNumber: string,
  expectedUpdatedAt: string,
): Promise<SellerReturnView> {
  const body = await request(
    `${pathOf(returnNumber)}/send-back-label/void`,
    sendJson('POST', { expectedUpdatedAt }),
  );
  return parsed(returnEnvelopeSchema, body).data;
}

/** A link to the send-back label that lives 5 minutes. */
export async function sendBackLabelLink(returnNumber: string): Promise<string> {
  const body = await request(`${pathOf(returnNumber)}/send-back-label/file`);
  return parsed(labelLinkEnvelopeSchema, body).data.url;
}
