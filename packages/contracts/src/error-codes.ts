/**
 * Stable machine-readable error codes. The server returns one of these + params;
 * the client renders the localized message via `t(\`errors.${code}\`, params)`
 * (plan/24-i18n-localization.md section 4). Never return a human sentence as the
 * primary error.
 *
 * Extended as endpoints are built. Keys are stable once shipped.
 */
export const ErrorCode = {
  // Generic / transport
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL: 'INTERNAL',
  /** plan/53 SD4: too many rows for one Excel sheet download; CSV still works. */
  EXPORT_TOO_LARGE: 'EXPORT_TOO_LARGE',

  // Auth / identity
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  VERIFICATION_TOKEN_INVALID: 'VERIFICATION_TOKEN_INVALID',
  VERIFICATION_TOKEN_EXPIRED: 'VERIFICATION_TOKEN_EXPIRED',
  REFRESH_TOKEN_INVALID: 'REFRESH_TOKEN_INVALID',
  SESSION_REVOKED: 'SESSION_REVOKED',
  PASSWORD_BREACHED: 'PASSWORD_BREACHED',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  ACCOUNT_ANONYMIZED: 'ACCOUNT_ANONYMIZED',

  // Staff plane
  MFA_REQUIRED: 'MFA_REQUIRED',
  MFA_INVALID: 'MFA_INVALID',
  MFA_ALREADY_ENROLLED: 'MFA_ALREADY_ENROLLED',
  STAFF_PLANE_REQUIRED: 'STAFF_PLANE_REQUIRED',
  INVITE_INVALID: 'INVITE_INVALID',
  INVITE_EXPIRED: 'INVITE_EXPIRED',
  INVITE_EMAIL_TAKEN: 'INVITE_EMAIL_TAKEN',
  /** Distinct from `INVITE_INVALID` (unknown/malformed token) — this
   * invite was real and already accepted. Not a security problem, same
   * reasoning as `PASSWORD_RESET_TOKEN_ALREADY_USED` below. */
  INVITE_ALREADY_ACCEPTED: 'INVITE_ALREADY_ACCEPTED',
  CANNOT_MODIFY_SELF: 'CANNOT_MODIFY_SELF',
  PASSWORD_RESET_TOKEN_INVALID: 'PASSWORD_RESET_TOKEN_INVALID',
  PASSWORD_RESET_TOKEN_EXPIRED: 'PASSWORD_RESET_TOKEN_EXPIRED',
  /** Distinct from `_INVALID` (unknown/malformed token) — this token was
   * real and already consumed. Not a security problem, so it gets its own
   * calmer message instead of reusing the "invalid" copy. */
  PASSWORD_RESET_TOKEN_ALREADY_USED: 'PASSWORD_RESET_TOKEN_ALREADY_USED',

  // Catalog
  CATEGORY_SLUG_TAKEN: 'CATEGORY_SLUG_TAKEN',
  CATEGORY_NAME_TAKEN: 'CATEGORY_NAME_TAKEN',
  CATEGORY_PARENT_INVALID: 'CATEGORY_PARENT_INVALID',
  CATEGORY_PARENT_ARCHIVED: 'CATEGORY_PARENT_ARCHIVED',
  CATEGORY_HAS_CHILDREN: 'CATEGORY_HAS_CHILDREN',
  CATEGORY_HAS_PRODUCTS: 'CATEGORY_HAS_PRODUCTS',
  CATEGORY_CYCLE: 'CATEGORY_CYCLE',
  /** plan/33 TX-T4: the code is not in Stripe's tax code list. */
  TAX_CODE_UNKNOWN: 'TAX_CODE_UNKNOWN',
  /** plan/33 TX-T4: Stripe's tax code list could not be read (no cached copy). */
  TAX_CODES_UNAVAILABLE: 'TAX_CODES_UNAVAILABLE',
  /** plan/33 TX-T17: a tax-exempt end date before today (UTC). */
  TAX_EXEMPT_UNTIL_PAST: 'TAX_EXEMPT_UNTIL_PAST',
  /** plan/33 TX-T10 (TX-D3): tax could not be calculated (Stripe Tax down or timed out); no order. */
  TAX_UNAVAILABLE: 'TAX_UNAVAILABLE',
  /** plan/33 TX-T10: Stripe Tax cannot place the shipping address. */
  TAX_ADDRESS_INVALID: 'TAX_ADDRESS_INVALID',
  BRAND_SLUG_TAKEN: 'BRAND_SLUG_TAKEN',
  BRAND_NAME_TAKEN: 'BRAND_NAME_TAKEN',
  BRAND_ALIAS_TAKEN: 'BRAND_ALIAS_TAKEN',
  BRAND_MERGE_INVALID: 'BRAND_MERGE_INVALID',
  BRAND_HAS_PRODUCTS: 'BRAND_HAS_PRODUCTS',
  BRAND_PARENT_ARCHIVED: 'BRAND_PARENT_ARCHIVED',
  OPTION_TYPE_CODE_TAKEN: 'OPTION_TYPE_CODE_TAKEN',
  OPTION_TYPE_NAME_TAKEN: 'OPTION_TYPE_NAME_TAKEN',
  OPTION_VALUE_CODE_TAKEN: 'OPTION_VALUE_CODE_TAKEN',
  OPTION_VALUE_LABEL_TAKEN: 'OPTION_VALUE_LABEL_TAKEN',
  OPTION_VALUE_IN_USE: 'OPTION_VALUE_IN_USE',
  OPTION_TYPE_ARCHIVED: 'OPTION_TYPE_ARCHIVED',
  VALUE_SET_NAME_TAKEN: 'VALUE_SET_NAME_TAKEN',
  VALUE_SET_IN_USE: 'VALUE_SET_IN_USE',
  VALUE_SET_TYPE_MISMATCH: 'VALUE_SET_TYPE_MISMATCH',
  VALUE_SET_ARCHIVED: 'VALUE_SET_ARCHIVED',
  SIZE_CHART_EXISTS: 'SIZE_CHART_EXISTS',
  SIZE_CHART_ARCHIVED: 'SIZE_CHART_ARCHIVED',
  CATEGORY_OPTION_INVALID: 'CATEGORY_OPTION_INVALID',
  CATEGORY_OPTION_IN_USE: 'CATEGORY_OPTION_IN_USE',
  PRODUCT_SLUG_TAKEN: 'PRODUCT_SLUG_TAKEN',
  PRODUCT_CATEGORY_INVALID: 'PRODUCT_CATEGORY_INVALID',
  PRODUCT_BRAND_INVALID: 'PRODUCT_BRAND_INVALID',
  PRODUCT_BRAND_REQUIRED: 'PRODUCT_BRAND_REQUIRED',
  PRODUCT_BRAND_NOT_ALLOWED: 'PRODUCT_BRAND_NOT_ALLOWED',
  PRODUCT_OPTION_NOT_CONFIGURED: 'PRODUCT_OPTION_NOT_CONFIGURED',
  PRODUCT_OPTION_VALUE_INVALID: 'PRODUCT_OPTION_VALUE_INVALID',
  PRODUCT_PARENT_ARCHIVED: 'PRODUCT_PARENT_ARCHIVED',
  PRODUCT_IN_REVIEW: 'PRODUCT_IN_REVIEW',
  /** Q36: no photo, offer or price yet; `fields` names each missing thing. */
  PRODUCT_NOT_READY: 'PRODUCT_NOT_READY',
  /** The seller of a proposal was suspended or closed before staff approved it. */
  PROPOSAL_SELLER_NOT_APPROVED: 'PROPOSAL_SELLER_NOT_APPROVED',
  PRODUCT_NOT_RESUBMITTABLE: 'PRODUCT_NOT_RESUBMITTABLE',
  VARIANT_COMBO_EXISTS: 'VARIANT_COMBO_EXISTS',
  VARIANT_SELECTION_INVALID: 'VARIANT_SELECTION_INVALID',
  VARIANT_ALREADY_ACTIVE: 'VARIANT_ALREADY_ACTIVE',
  MEDIA_TAG_INVALID: 'MEDIA_TAG_INVALID',
  MEDIA_FILE_KEY_CONFLICT: 'MEDIA_FILE_KEY_CONFLICT',
  MEDIA_BACKGROUND_UNAVAILABLE: 'MEDIA_BACKGROUND_UNAVAILABLE',
  MEDIA_TYPE_INVALID: 'MEDIA_TYPE_INVALID',
  MEDIA_VIDEO_DURATION_EXCEEDED: 'MEDIA_VIDEO_DURATION_EXCEEDED',
  MEDIA_VIDEO_RESOLUTION_EXCEEDED: 'MEDIA_VIDEO_RESOLUTION_EXCEEDED',
  MEDIA_FILE_TOO_LARGE: 'MEDIA_FILE_TOO_LARGE',
  MEDIA_DIMENSIONS_TOO_SMALL: 'MEDIA_DIMENSIONS_TOO_SMALL',
  MEDIA_LIMIT_EXCEEDED: 'MEDIA_LIMIT_EXCEEDED',
  MEDIA_CONTENT_PROHIBITED: 'MEDIA_CONTENT_PROHIBITED',
  MEDIA_RULES_VIOLATED: 'MEDIA_RULES_VIOLATED',

  // Shadow Drafts / Review Queue
  SHADOW_DRAFT_NOT_FOUND: 'SHADOW_DRAFT_NOT_FOUND',
  SHADOW_DRAFT_NOT_PENDING: 'SHADOW_DRAFT_NOT_PENDING',
  SHADOW_DRAFT_CONFLICT: 'SHADOW_DRAFT_CONFLICT',
  SHADOW_DRAFT_ACTION_INVALID: 'SHADOW_DRAFT_ACTION_INVALID',
  LIVE_ENTITY_DRIFTED: 'LIVE_ENTITY_DRIFTED',

  // Seller
  SELLER_NOT_FOUND: 'SELLER_NOT_FOUND',
  /** plan/53 SD5: only the shop's owner may do this. */
  SELLER_OWNER_ONLY: 'SELLER_OWNER_ONLY',
  /** plan/53 SD-P6: 10 members and open invites per shop. */
  TEAM_FULL: 'TEAM_FULL',
  TEAM_ALREADY_MEMBER: 'TEAM_ALREADY_MEMBER',
  TEAM_MEMBER_NOT_FOUND: 'TEAM_MEMBER_NOT_FOUND',
  /** The signed-in account's email is not the invited one, or is not verified. */
  TEAM_INVITE_WRONG_ACCOUNT: 'TEAM_INVITE_WRONG_ACCOUNT',
  /** The account already owns a shop or is a member of one. */
  TEAM_ACCOUNT_HAS_SHOP: 'TEAM_ACCOUNT_HAS_SHOP',
  SELLER_NOT_APPROVED: 'SELLER_NOT_APPROVED',
  SELLER_STATUS_TRANSITION_INVALID: 'SELLER_STATUS_TRANSITION_INVALID',

  // Seller payouts (plan/45 P3)
  /** "Record payment outside Stripe" above what the seller can be paid; `extra.payableMinor`. */
  PAYOUT_AMOUNT_TOO_HIGH: 'PAYOUT_AMOUNT_TOO_HIGH',
  /** "Retry failed" on a run with no failed or pending payouts. */
  PAYOUT_NOTHING_TO_RETRY: 'PAYOUT_NOTHING_TO_RETRY',
  /** Seller accepted a payout terms version that is no longer the current one (plan/45 P4). */
  PAYOUT_TERMS_OUTDATED: 'PAYOUT_TERMS_OUTDATED',
  SELLER_STATUS_REASON_REQUIRED: 'SELLER_STATUS_REASON_REQUIRED',
  SELLER_ALREADY_EXISTS: 'SELLER_ALREADY_EXISTS',
  SHOP_SLUG_TAKEN: 'SHOP_SLUG_TAKEN',
  SHOP_NOT_FOUND: 'SHOP_NOT_FOUND',

  // Inventory & Offers
  OFFER_NOT_FOUND: 'OFFER_NOT_FOUND',
  OFFER_ALREADY_EXISTS: 'OFFER_ALREADY_EXISTS',
  OFFER_VARIANT_INVALID: 'OFFER_VARIANT_INVALID',
  OFFER_PRICE_INVALID: 'OFFER_PRICE_INVALID',
  OFFER_SALE_PRICE_INVALID: 'OFFER_SALE_PRICE_INVALID',
  OFFER_SALE_DATES_INVALID: 'OFFER_SALE_DATES_INVALID',
  OFFER_ORDER_LIMITS_INVALID: 'OFFER_ORDER_LIMITS_INVALID',
  OFFER_WAREHOUSE_REQUIRED: 'OFFER_WAREHOUSE_REQUIRED',
  WAREHOUSE_NOT_FOUND: 'WAREHOUSE_NOT_FOUND',
  WAREHOUSE_HAS_STOCK: 'WAREHOUSE_HAS_STOCK',
  STOCK_INSUFFICIENT: 'STOCK_INSUFFICIENT',
  RESTOCK_ETA_PAST: 'RESTOCK_ETA_PAST',

  // Bulk Import
  IMPORT_FILE_TOO_LARGE: 'IMPORT_FILE_TOO_LARGE',
  IMPORT_ROW_LIMIT_EXCEEDED: 'IMPORT_ROW_LIMIT_EXCEEDED',
  IMPORT_FILE_EMPTY: 'IMPORT_FILE_EMPTY',
  IMPORT_FILE_INVALID: 'IMPORT_FILE_INVALID',
  IMPORT_JOB_NOT_FOUND: 'IMPORT_JOB_NOT_FOUND',

  // Search
  /** The search engine (Meilisearch) is unreachable or rejected the query —
   * 503, distinct from a successful search with zero hits so clients can show
   * an error state instead of "no results" (CODING-RULES section E5). */
  SEARCH_UNAVAILABLE: 'SEARCH_UNAVAILABLE',

  // KYC
  KYC_DOCUMENT_NOT_FOUND: 'KYC_DOCUMENT_NOT_FOUND',
  KYC_REASON_REQUIRED: 'KYC_REASON_REQUIRED',
  KYC_ALREADY_VERIFIED: 'KYC_ALREADY_VERIFIED',

  // Cart
  CART_NOT_FOUND: 'CART_NOT_FOUND',
  CART_ITEM_NOT_FOUND: 'CART_ITEM_NOT_FOUND',
  SAVED_ITEM_NOT_FOUND: 'SAVED_ITEM_NOT_FOUND',
  CART_LIMIT_EXCEEDED: 'CART_LIMIT_EXCEEDED',
  SAVED_ITEMS_LIMIT_EXCEEDED: 'SAVED_ITEMS_LIMIT_EXCEEDED',
  QTY_UNAVAILABLE: 'QTY_UNAVAILABLE',
  CURRENCY_MISMATCH: 'CURRENCY_MISMATCH',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  IDEMPOTENCY_IN_PROGRESS: 'IDEMPOTENCY_IN_PROGRESS',

  // Address & Identity
  ADDRESS_LIMIT: 'ADDRESS_LIMIT',
  ADDRESS_NOT_FOUND: 'ADDRESS_NOT_FOUND',

  // Checkout & Orders
  CART_EMPTY: 'CART_EMPTY',
  CART_BLOCKED: 'CART_BLOCKED',
  CURRENCY_UNSUPPORTED: 'CURRENCY_UNSUPPORTED',
  CHECKOUT_SESSION_NOT_FOUND: 'CHECKOUT_SESSION_NOT_FOUND',
  STOCK_UNAVAILABLE: 'STOCK_UNAVAILABLE',
  HOLD_EXPIRED: 'HOLD_EXPIRED',
  TOTAL_CHANGED: 'TOTAL_CHANGED',
  /** plan/50 SH-T10: Shopnetic does not deliver to this address (`lineIds`, fresh `session`). */
  ZONE_NOT_SERVED: 'ZONE_NOT_SERVED',
  /** plan/50 SH-T2: a state or ZIP beginning is in another live zone (`errors`: area → zone name). */
  ZONE_AREA_TAKEN: 'ZONE_AREA_TAKEN',
  PAYMENT_DECLINED: 'PAYMENT_DECLINED',
  PAYMENT_ACTION_REQUIRED: 'PAYMENT_ACTION_REQUIRED',
  SAVED_CARD_EXPIRED: 'SAVED_CARD_EXPIRED',
  SAVED_CARD_UNAVAILABLE: 'SAVED_CARD_UNAVAILABLE',
  STRIPE_COUNTRY_UNSUPPORTED: 'STRIPE_COUNTRY_UNSUPPORTED',
  STRIPE_NOT_ENABLED: 'STRIPE_NOT_ENABLED',
  PAYMENT_PROVIDER_ERROR: 'PAYMENT_PROVIDER_ERROR',
  COD_NOT_AVAILABLE: 'COD_NOT_AVAILABLE',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  PAYMENT_PENDING: 'PAYMENT_PENDING',
  CAPTURE_FAILED: 'CAPTURE_FAILED',
  ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',

  // Carrier labels (plan/50 SH4a), one per failure mode
  /** `CARRIER_PROVIDER=none`: no label can be bought (SH-T32). */
  CARRIER_NOT_AVAILABLE: 'CARRIER_NOT_AVAILABLE',
  /** A carrier box is packed by buying its label. */
  LABEL_NEEDED: 'LABEL_NEEDED',
  /** A label of the box is waiting for the card or being bought. */
  LABEL_PENDING: 'LABEL_PENDING',
  /** The carrier did not find the buyer's address. */
  LABEL_ADDRESS_INVALID: 'LABEL_ADDRESS_INVALID',
  /** The warehouse address is not a US sender address. */
  LABEL_SENDER_INVALID: 'LABEL_SENDER_INVALID',
  /** No carrier offered a rate. */
  LABEL_NO_RATE: 'LABEL_NO_RATE',
  /** Above the label limit (SH-T43); the box is on the admin list. */
  LABEL_TOO_EXPENSIVE: 'LABEL_TOO_EXPENSIVE',
  /** plan/50 SH-T75: a carrier return whose boxes have no bought label to take the size from. */
  LABEL_NO_SIZE: 'LABEL_NO_SIZE',
  /** The carrier service did not answer. */
  LABEL_PROVIDER_DOWN: 'LABEL_PROVIDER_DOWN',
  /** The box has left; its label can no longer be voided (SH-T49). */
  LABEL_ALREADY_SCANNED: 'LABEL_ALREADY_SCANNED',
  /** From the first capture on the buyer can no longer cancel (SH-T45). */
  PAID_NO_CANCEL: 'PAID_NO_CANCEL',
  LABEL_NOT_FOUND: 'LABEL_NOT_FOUND',
  /** A carrier bill above what Shopnetic still owes the carrier (SH-T51). */
  CARRIER_BILL_ABOVE_OWED: 'CARRIER_BILL_ABOVE_OWED',

  // Documents & Packing Slips (plan/46)
  DOCUMENT_NOT_FOUND: 'DOCUMENT_NOT_FOUND',
  DOCUMENT_NOT_READY: 'DOCUMENT_NOT_READY',
  PACKING_SLIP_NOT_AVAILABLE: 'PACKING_SLIP_NOT_AVAILABLE',

  // Delivery (plan/42)
  PARCEL_NOT_FOUND: 'PARCEL_NOT_FOUND',
  PARCEL_TAKEN: 'PARCEL_TAKEN',
  CODE_INVALID: 'CODE_INVALID',
  CODE_LOCKED: 'CODE_LOCKED',
  ATTEMPT_TOO_SOON: 'ATTEMPT_TOO_SOON',
  /** plan/47 RT3: the refunds of a parcel would be more than was captured. */
  REFUND_EXCEEDS_CAPTURED: 'REFUND_EXCEEDS_CAPTURED',
  // Buyer wallet (plan/47 RT4)
  WALLET_CHANGED: 'WALLET_CHANGED',
  WALLET_CASHOUT_OPEN: 'WALLET_CASHOUT_OPEN',
  WALLET_CASHOUT_TOO_SMALL: 'WALLET_CASHOUT_TOO_SMALL',
  WALLET_CASHOUT_OVER_BALANCE: 'WALLET_CASHOUT_OVER_BALANCE',
  WALLET_CASHOUT_NOT_OPEN: 'WALLET_CASHOUT_NOT_OPEN',
  WALLET_NOT_SETTLED: 'WALLET_NOT_SETTLED',
  PAYMENT_METHOD_REQUIRED: 'PAYMENT_METHOD_REQUIRED',
  OWN_CASH: 'OWN_CASH',

  // Disputes (plan/35)
  DISPUTE_NOT_ALLOWED: 'DISPUTE_NOT_ALLOWED',
  // Returns (plan/47)
  RETURN_NOT_ALLOWED: 'RETURN_NOT_ALLOWED',
  RETURN_NOT_FOUND: 'RETURN_NOT_FOUND',
  INVALID_STATE: 'INVALID_STATE',

  // Coupons & Promotions (plan/34)
  COUPON_NOT_FOUND: 'COUPON_NOT_FOUND',
  COUPON_NOT_STARTED: 'COUPON_NOT_STARTED',
  COUPON_EXPIRED: 'COUPON_EXPIRED',
  COUPON_PAUSED: 'COUPON_PAUSED',
  COUPON_PAUSED_BY_ADMIN: 'COUPON_PAUSED_BY_ADMIN',
  COUPON_ENDED: 'COUPON_ENDED',
  COUPON_NOT_ACCEPTED: 'COUPON_NOT_ACCEPTED',
  COUPON_MIN_SPEND: 'COUPON_MIN_SPEND',
  COUPON_LIMIT_REACHED: 'COUPON_LIMIT_REACHED',
  COUPON_BUYER_LIMIT_REACHED: 'COUPON_BUYER_LIMIT_REACHED',
  COUPON_BUDGET_SPENT: 'COUPON_BUDGET_SPENT',
  COUPON_NO_ELIGIBLE_ITEMS: 'COUPON_NO_ELIGIBLE_ITEMS',
  COUPON_SLOT_TAKEN: 'COUPON_SLOT_TAKEN',
  COUPON_INVALID: 'COUPON_INVALID',
  COUPON_CODE_CONFLICT: 'COUPON_CODE_CONFLICT',
  PROMOTION_CHANGED: 'PROMOTION_CHANGED',
  /** C5: the product already has a volume price from this seller (VP1). */
  VOLUME_PRICE_EXISTS: 'VOLUME_PRICE_EXISTS',
  /** C6a: points need a balance of 500 (CP-D44). */
  POINTS_BELOW_MINIMUM: 'POINTS_BELOW_MINIMUM',
  /** C6a: more points than fit this cart or the balance (CP-D44). */
  POINTS_OVER_LIMIT: 'POINTS_OVER_LIMIT',
  /** C6a: a manual adjustment would take more points than the buyer has (LP8). */
  POINTS_INSUFFICIENT: 'POINTS_INSUFFICIENT',
  /** C6b: one check-in per day (CI1). */
  CHECKIN_DONE: 'CHECKIN_DONE',

  // Buyer management (plan/43)
  /** BM-D9: a suspended buyer without a seller cannot sign in. */
  ACCOUNT_SUSPENDED: 'ACCOUNT_SUSPENDED',
  /** BM-D9: a banned buyer without a seller cannot sign in. */
  ACCOUNT_BANNED: 'ACCOUNT_BANNED',
  /** BM-D7: a suspended or banned account that owns a seller cannot buy, review, ask or check in. */
  BUYER_BLOCKED: 'BUYER_BLOCKED',
  /** BM1: the action does not fit the buyer's current status (e.g. reinstate an active buyer). */
  BUYER_STATUS_INVALID: 'BUYER_STATUS_INVALID',
  BUYER_NOT_FOUND: 'BUYER_NOT_FOUND',
  /** BM-D3: anonymize refused while a parcel or dispute is open, or the account owns a seller. */
  BUYER_ANONYMIZE_BLOCKED: 'BUYER_ANONYMIZE_BLOCKED',
  /** BM3: the typed email does not match the buyer's email. */
  BUYER_CONFIRM_MISMATCH: 'BUYER_CONFIRM_MISMATCH',
  /** BM-D4: sign-in to an account set to be deleted; the body has `deletionDueAt`. */
  ACCOUNT_DELETION_SCHEDULED: 'ACCOUNT_DELETION_SCHEDULED',
  // Messaging (plan/48 MS-T7)
  MESSAGING_RESTRICTED: 'MESSAGING_RESTRICTED',
  THREAD_LOCKED: 'THREAD_LOCKED',
  BLOCKED: 'BLOCKED',
  CONTACT_DETAILS_NOT_ALLOWED: 'CONTACT_DETAILS_NOT_ALLOWED',
  PRE_SALE_LIMIT: 'PRE_SALE_LIMIT',
  SELLER_CANNOT_START: 'SELLER_CANNOT_START',
  // Campaigns (plan/49 CM1)
  CAMPAIGN_SLUG_TAKEN: 'CAMPAIGN_SLUG_TAKEN',
  /** Dates, discount, split and scope stay as they were once a seller took part. */
  CAMPAIGN_TERMS_LOCKED: 'CAMPAIGN_TERMS_LOCKED',
  /** The campaign is not in a state that allows this (applications closed, started, ended). */
  CAMPAIGN_CLOSED: 'CAMPAIGN_CLOSED',
  /** CM-T24: deal quantity exhausted or fewer units left than requested. */
  DEAL_SOLD_OUT: 'DEAL_SOLD_OUT',
  /** CM-T24: per-buyer limit reached on a flash deal. */
  DEAL_LIMIT_REACHED: 'DEAL_LIMIT_REACHED',
  /** CM-T35: reminder requested for a campaign that is not scheduled anymore. */
  CAMPAIGN_REMINDER_CLOSED: 'CAMPAIGN_REMINDER_CLOSED',
  /** CM-T40: results requested before the campaign ever started. */
  CAMPAIGN_RESULTS_NOT_READY: 'CAMPAIGN_RESULTS_NOT_READY',
  /** CM-T43: slot already has the maximum allowed items in overlapping dates. */
  SLOT_FULL: 'SLOT_FULL',
  /** CM-T43: category banner or featured row overlaps an existing item. */
  SLOT_OVERLAP: 'SLOT_OVERLAP',
  /** An uploaded file has no bytes. */
  MEDIA_FILE_EMPTY: 'MEDIA_FILE_EMPTY',
  /** plan/51 DG-D4: staff have not allowed this seller to sell digital goods. */
  DIGITAL_NOT_ALLOWED: 'DIGITAL_NOT_ALLOWED',
  /** plan/51: no digital offer with this id for this seller. */
  DIGITAL_OFFER_NOT_FOUND: 'DIGITAL_OFFER_NOT_FOUND',
  /** plan/51: files on a key product, keys on a file product, or either on a physical one. */
  DIGITAL_WRONG_KIND: 'DIGITAL_WRONG_KIND',
  /** plan/51 DG-P5: an offer has at most 10 files. */
  DIGITAL_FILE_LIMIT: 'DIGITAL_FILE_LIMIT',
  /** plan/51 DG-P5: file type not allowed, its bytes do not match its name, or over 500 MB. */
  DIGITAL_FILE_INVALID: 'DIGITAL_FILE_INVALID',
  DIGITAL_FILE_NOT_FOUND: 'DIGITAL_FILE_NOT_FOUND',
  /** plan/51 DG-P6: a file is opened only after the virus check passed. */
  DIGITAL_FILE_NOT_CLEAN: 'DIGITAL_FILE_NOT_CLEAN',
  DIGITAL_KEY_NOT_FOUND: 'DIGITAL_KEY_NOT_FOUND',
  /** plan/51: only a free key can be withdrawn. */
  DIGITAL_KEY_NOT_FREE: 'DIGITAL_KEY_NOT_FREE',
  /** plan/51: no key in the text, or more than 1,000 lines. */
  DIGITAL_KEYS_INVALID: 'DIGITAL_KEYS_INVALID',
  /** plan/51 DG-T28: approve needs a clean file (and none waiting or refused) or a free key. */
  DIGITAL_REVIEW_NOT_READY: 'DIGITAL_REVIEW_NOT_READY',
  /** plan/51 DG-T4: the kind of a product cannot change once it has an offer. */
  PRODUCT_KIND_LOCKED: 'PRODUCT_KIND_LOCKED',
  /** plan/51: a digital offer has no warehouse stock. */
  DIGITAL_NO_STOCK: 'DIGITAL_NO_STOCK',
  /** plan/51 DG-P10: the buyer already owns this file and its year still runs (`offerId`). */
  DIGITAL_ALREADY_OWNED: 'DIGITAL_ALREADY_OWNED',
  /** plan/51 DG3: no such bought item for this buyer (also another buyer's item). */
  DIGITAL_ACCESS_NOT_FOUND: 'DIGITAL_ACCESS_NOT_FOUND',
  /** The item's year is over, or it was refunded or blocked (`status`). */
  DIGITAL_ACCESS_ENDED: 'DIGITAL_ACCESS_ENDED',
  /** DG-D6: the 10 downloads of this file are used; the seller can add more. */
  DIGITAL_DOWNLOADS_USED: 'DIGITAL_DOWNLOADS_USED',
  /** The file has no checked version to download right now. */
  DIGITAL_FILE_NOT_READY: 'DIGITAL_FILE_NOT_READY',
  /** DG-T15: used, refund time over, or a case is open (`reason`: used | window | case | status). */
  DIGITAL_REFUND_NOT_ALLOWED: 'DIGITAL_REFUND_NOT_ALLOWED',
  /** DG-T56: an open chargeback keeps the access blocked until the bank decides. */
  DIGITAL_CHARGEBACK_OPEN: 'DIGITAL_CHARGEBACK_OPEN',
  /** DG-T55, DG-T56: the action does not fit the item's status (`reason`: the status). */
  DIGITAL_ACCESS_STATE: 'DIGITAL_ACCESS_STATE',
  /** plan/52 RC-T38: the product is already hidden from suggestions. */
  RECO_ALREADY_HIDDEN: 'RECO_ALREADY_HIDDEN',
  /** plan/53 SD-D9: there is no hidden-offers step or suspension to appeal right now. */
  SELLER_APPEAL_NOT_ALLOWED: 'SELLER_APPEAL_NOT_ALLOWED',
  /** plan/53 SD-D9: an appeal for this action was already sent (one per action). */
  SELLER_APPEAL_ALREADY_SENT: 'SELLER_APPEAL_ALREADY_SENT',
  /** plan/53 SD-T18: the shop policy changed since the form was opened. */
  SHOP_POLICY_STALE: 'SHOP_POLICY_STALE',
  /** plan/53 SD-P4: an appeal file is missing, too big or not a PDF, JPG or PNG. */
  SELLER_APPEAL_FILE_INVALID: 'SELLER_APPEAL_FILE_INVALID',
  /** plan/53 SD1: the health case is closed or the action does not fit its step. */
  SELLER_HEALTH_CASE_STATE: 'SELLER_HEALTH_CASE_STATE',
  /** plan/55 FR-P3: too many declined cards in an hour; other ways to pay still work. */
  CARD_TRIES_LIMIT: 'CARD_TRIES_LIMIT',
  /** plan/55 FR-T7: the order waits for the payment check. */
  ORDER_ON_HOLD: 'ORDER_ON_HOLD',
  /** plan/55 FR-T11: somebody decided first; `state` and `decidedBy` say what and who. */
  ORDER_CHECK_DECIDED: 'ORDER_CHECK_DECIDED',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
