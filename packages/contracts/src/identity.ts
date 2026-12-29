import { z } from 'zod';

/** Serialisable view of the authenticated actor — `GET /identity/v1/me`. */
export const grantViewSchema = z.object({
  role: z.string(),
  scopeType: z.enum(['self', 'seller', 'global']),
  scopeId: z.string().nullable(),
});
export type GrantView = z.infer<typeof grantViewSchema>;

export const actorViewSchema = z.object({
  accountId: z.string(),
  plane: z.enum(['marketplace', 'staff']),
  permissions: z.array(z.string()),
  grants: z.array(grantViewSchema),
});
export type ActorView = z.infer<typeof actorViewSchema>;

/** One audit-log row — `GET /identity/v1/audit-events`. `before`/`after` are
 * whatever JSON the writing call recorded (shape varies per `action`), shown
 * as a raw diff in the UI rather than modeled per action type. */
export const auditEventSchema = z.object({
  id: z.string(),
  actorAccountId: z.string().nullable(),
  /** null when the actor account no longer exists or the event is systemic */
  actorEmail: z.string().nullable(),
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  reason: z.string().nullable(),
  ip: z.string().nullable(),
  correlationId: z.string().nullable(),
  createdAt: z.string(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

/** Cursor-paginated envelope for `GET /identity/v1/audit-events`'s `meta`. */
export const auditEventsMetaSchema = z.object({
  requestId: z.string(),
  count: z.number(),
  nextCursor: z.string().optional(),
  names: z.record(z.string(), z.string()).optional(),
});
export type AuditEventsMeta = z.infer<typeof auditEventsMetaSchema>;

/**
 * Target types whose entities the audit log resolver actively covers and resolves in `meta.names`.
 * When an event's `targetType` is in this list but its `targetId` is absent from `meta.names`,
 * it indicates the entity was deleted or not found, warranting the "(deleted / not found)" suffix.
 * Target types not in this list (e.g. `email`, `platform_shipping`) carry a readable id already or
 * have nothing to look up, and render their targetId plain.
 */
export const RESOLVABLE_AUDIT_TARGET_TYPES = [
  'account',
  'address',
  'bogo_deal',
  'brand',
  'buyer',
  'category',
  'category_option',
  'coupon',
  'dispute_case',
  'import_job',
  'kyc_document',
  'label',
  'media_asset',
  'messaging_thread',
  'misinformation_report',
  'notification_template',
  'offer',
  'option_type',
  'option_value',
  'order',
  'parcel',
  'platform_campaign',
  'product',
  'product_answer',
  'product_option',
  'product_question',
  'product_review',
  'product_shadow_draft',
  'return_request',
  'seller',
  'seller_appeal',
  'seller_health_case',
  'session',
  'session_family',
  'shipping_label',
  'shipping_zone',
  'size_chart',
  'slot_item',
  'spend_tier',
  'stock',
  'sub_order',
  'value_set',
  'variant',
  'volume_price',
  'warehouse',
] as const;

export type ResolvableAuditTargetType = (typeof RESOLVABLE_AUDIT_TARGET_TYPES)[number];

export const RESOLVABLE_AUDIT_TARGET_TYPES_SET = new Set<string>(RESOLVABLE_AUDIT_TARGET_TYPES);

/**
 * Entity ID keys in audit payloads and diffs that the audit log resolver actively covers and attempts
 * to resolve in `meta.names`. Only these keys receive the "(deleted / not found)" suffix when absent.
 * Non-entity or un-resolved ID types (e.g. requestId, sessionId, familyId) render plain.
 */
export const RESOLVED_AUDIT_ENTITY_ID_KEYS = [
  'targetId',
  'target_id',
  'accountId',
  'actorId',
  'brandId',
  'mergedIntoBrandId',
  'categoryId',
  'productId',
  'sellerId',
  'proposedBySellerId',
  'optionTypeId',
  'optionValueId',
  'requiredValueId',
  'valueId',
  'valueSetId',
  'variantId',
  'mediaAssetId',
  'imageId',
  'videoId',
  'warehouseId',
  'offerId',
  'stockId',
  'kycDocumentId',
  'importJobId',
  'draftId',
  'shadowDraftId',
] as const;

export type ResolvedAuditEntityIdKey = (typeof RESOLVED_AUDIT_ENTITY_ID_KEYS)[number];

export const RESOLVED_AUDIT_ENTITY_ID_KEYS_SET = new Set<string>(RESOLVED_AUDIT_ENTITY_ID_KEYS);
