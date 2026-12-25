import type { SellerMemberPermission } from '@shopnetic/contracts';

/** Permission keys hold `.` and `:`, which message keys may not. */
export function permissionLabelKey(permission: SellerMemberPermission): string {
  return `permissions.${permission.replace(/[.:]/g, '_')}`;
}

/** An audited action is already a path: `offer.create` is `activity.actions.offer.create`. */
export function actionLabelKey(action: string): string {
  return `activity.actions.${action}`;
}
