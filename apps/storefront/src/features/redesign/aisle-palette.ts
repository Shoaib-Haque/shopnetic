import {
  resolveAisleColor,
  type AisleColorToken,
  type ProductDepartment,
} from '@shopnetic/contracts';

export { AISLE_COLORS, resolveAisleColor, type AisleColorToken } from '@shopnetic/contracts';

export function aisleClassName(token: AisleColorToken): string {
  return `a-${token}`;
}

/**
 * Picture box of a cart, checkout or order line. The classes only have an effect in the redesign
 * (`aisles.css`), so shared components may always set them.
 */
export function linePictureClass(department: ProductDepartment | null | undefined): string {
  if (!department) return 'aisle-line-pic';
  const token = resolveAisleColor({ colorToken: department.colorToken, slug: department.slug });
  return `aisle-line-pic ${aisleClassName(token)}`;
}
