import { PRODUCT_MISSING } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';

/**
 * Maps a catalog API error `code` to a key in the `catalog` message namespace.
 * Never surface the server's own text (plan/CODING-RULES.md section F2).
 */
const CODE_TO_KEY: Record<string, string> = {
  CATEGORY_SLUG_TAKEN: 'errors.categorySlugTaken',
  CATEGORY_NAME_TAKEN: 'errors.categoryNameTaken',
  CATEGORY_PARENT_INVALID: 'errors.categoryParentInvalid',
  CATEGORY_PARENT_ARCHIVED: 'errors.categoryParentArchived',
  CATEGORY_HAS_CHILDREN: 'errors.categoryHasChildren',
  CATEGORY_CYCLE: 'errors.categoryCycle',
  BRAND_SLUG_TAKEN: 'errors.brandSlugTaken',
  BRAND_NAME_TAKEN: 'errors.brandNameTaken',
  BRAND_ALIAS_TAKEN: 'errors.brandAliasTaken',
  BRAND_MERGE_INVALID: 'errors.brandMergeInvalid',
  OPTION_TYPE_CODE_TAKEN: 'errors.optionTypeCodeTaken',
  OPTION_TYPE_NAME_TAKEN: 'errors.optionTypeNameTaken',
  OPTION_VALUE_CODE_TAKEN: 'errors.optionValueCodeTaken',
  OPTION_VALUE_LABEL_TAKEN: 'errors.optionValueLabelTaken',
  OPTION_VALUE_IN_USE: 'errors.optionValueInUse',
  CATEGORY_OPTION_INVALID: 'errors.categoryOptionInvalid',
  CATEGORY_OPTION_IN_USE: 'errors.categoryOptionInUse',
  OPTION_TYPE_ARCHIVED: 'errors.optionTypeArchived',
  VALUE_SET_NAME_TAKEN: 'errors.valueSetNameTaken',
  VALUE_SET_IN_USE: 'errors.valueSetInUse',
  VALUE_SET_TYPE_MISMATCH: 'errors.valueSetTypeMismatch',
  VALUE_SET_ARCHIVED: 'errors.valueSetArchived',
  SIZE_CHART_EXISTS: 'errors.sizeChartExists',
  SIZE_CHART_ARCHIVED: 'errors.sizeChartArchived',
  PRODUCT_SLUG_TAKEN: 'errors.productSlugTaken',
  PRODUCT_KIND_LOCKED: 'errors.productKindLocked',
  PRODUCT_CATEGORY_INVALID: 'errors.productCategoryInvalid',
  PRODUCT_BRAND_INVALID: 'errors.productBrandInvalid',
  PRODUCT_BRAND_REQUIRED: 'errors.productBrandRequired',
  PRODUCT_BRAND_NOT_ALLOWED: 'errors.productBrandNotAllowed',
  CATEGORY_HAS_PRODUCTS: 'errors.categoryHasProducts',
  BRAND_HAS_PRODUCTS: 'errors.brandHasProducts',
  BRAND_PARENT_ARCHIVED: 'errors.brandParentArchived',
  PRODUCT_PARENT_ARCHIVED: 'errors.productParentArchived',
  PRODUCT_IN_REVIEW: 'errors.productInReview',
  PROPOSAL_SELLER_NOT_APPROVED: 'errors.proposalSellerNotApproved',
  DIGITAL_NOT_ALLOWED: 'errors.digitalNotAllowed',
  PRODUCT_OPTION_NOT_CONFIGURED: 'errors.categoryOptionNotConfigured',
  PRODUCT_OPTION_VALUE_INVALID: 'errors.productOptionValueInvalid',
  VARIANT_COMBO_EXISTS: 'errors.variantComboExists',
  VARIANT_SELECTION_INVALID: 'errors.variantSelectionInvalid',
  VARIANT_ALREADY_ACTIVE: 'errors.variantAlreadyActive',
  MEDIA_TAG_INVALID: 'errors.mediaTagInvalid',
  MEDIA_FILE_KEY_CONFLICT: 'errors.mediaFileKeyConflict',
  MEDIA_BACKGROUND_UNAVAILABLE: 'errors.mediaBackgroundUnavailable',
  MEDIA_TYPE_INVALID: 'errors.mediaTypeInvalid',
  MEDIA_VIDEO_DURATION_EXCEEDED: 'errors.mediaVideoDurationExceeded',
  MEDIA_VIDEO_RESOLUTION_EXCEEDED: 'errors.mediaVideoResolutionExceeded',
  MEDIA_FILE_TOO_LARGE: 'errors.mediaFileTooLarge',
  MEDIA_CONTENT_PROHIBITED: 'errors.mediaContentProhibited',
  MEDIA_LIMIT_EXCEEDED: 'errors.mediaLimitExceeded',
  MEDIA_RULES_VIOLATED: 'errors.mediaRulesViolated',
  SELLER_NOT_FOUND: 'errors.sellerNotFound',
  SELLER_NOT_APPROVED: 'errors.sellerNotApproved',
  OFFER_NOT_FOUND: 'errors.offerNotFound',
  OFFER_ALREADY_EXISTS: 'errors.offerAlreadyExists',
  OFFER_PRICE_INVALID: 'errors.offerPriceInvalid',
  OFFER_SALE_PRICE_INVALID: 'errors.offerSalePriceInvalid',
  OFFER_SALE_DATES_INVALID: 'errors.offerSaleDatesInvalid',
  OFFER_ORDER_LIMITS_INVALID: 'errors.offerOrderLimitsInvalid',
  OFFER_WAREHOUSE_REQUIRED: 'errors.offerWarehouseRequired',
  WAREHOUSE_NOT_FOUND: 'errors.warehouseNotFound',
  RESTOCK_ETA_PAST: 'errors.restockEtaPast',
  STOCK_INSUFFICIENT: 'errors.stockInsufficient',
  LIVE_ENTITY_DRIFTED: 'errors.liveEntityDrifted',
  SHADOW_DRAFT_NOT_FOUND: 'errors.shadowDraftNotFound',
  SHADOW_DRAFT_NOT_PENDING: 'errors.shadowDraftNotPending',
  SHADOW_DRAFT_CONFLICT: 'errors.shadowDraftConflict',
  SHADOW_DRAFT_ACTION_INVALID: 'errors.validation',
  TAX_CODE_UNKNOWN: 'errors.taxCodeUnknown',
  TAX_CODES_UNAVAILABLE: 'errors.taxCodesUnavailable',
  NOT_FOUND: 'errors.notFound',
  CONFLICT: 'errors.conflict',
  VALIDATION_ERROR: 'errors.validation',
  UNAUTHENTICATED: 'errors.unauthenticated',
  FORBIDDEN: 'errors.forbidden',
  // Everything else (500/502/503/404/429/malformed) intentionally falls through
  // to `errors.generic` — one "try again" line. Only a true network failure
  // (the request never reached the server) gets its own copy, because the
  // user's fix is different: check the connection, not retry.
  OFFLINE: 'errors.offline',
};

export function catalogErrorKey(code: string | undefined): string {
  return (code && CODE_TO_KEY[code]) || 'errors.generic';
}

/** Q36: names each thing a product still needs before it can go live; null for other errors. */
export function notReadyText(
  error: unknown,
  t: (key: string, values?: Record<string, string>) => string,
): string | null {
  if (!(error instanceof AdminApiError) || error.code !== 'PRODUCT_NOT_READY') return null;
  const fields = new Set(error.details?.errors?.map((e) => e.field));
  const missing = PRODUCT_MISSING.filter((what) => fields.has(what));
  return [t('errors.productNotReady'), ...missing.map((what) => t(`errors.missing.${what}`))].join(
    ' ',
  );
}
