import type { ProductDepartment } from '@shopnetic/contracts';
import { localized } from '@/lib/localized';

/**
 * The department's name on a cart, checkout or order line: its colour is never the only sign
 * (plan/54 SR-P4). Hidden by CSS in the old look.
 */
export function LineDepartment({
  department,
  locale,
}: {
  department: ProductDepartment | null | undefined;
  locale: string;
}) {
  if (!department) return null;
  return (
    <span className="aisle-line-dept">{localized(department.name, locale, department.slug)}</span>
  );
}
