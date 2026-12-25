import {
  aisleColorTokenSchema,
  localizedTextSchema,
  type ProductDepartment,
} from '@shopnetic/contracts';
import type { PrismaService } from '../prisma/prisma.service.js';

interface DepartmentRow {
  product_id: string;
  slug: string;
  name_i18n: unknown;
  color_token: string | null;
}

/**
 * The top-level department of each product (plan/54 SR-P3): lines in the cart, the checkout and
 * orders wear its colour and show its name. Decoration only, so a bad row is left out, never thrown.
 */
export async function loadProductDepartments(
  prisma: Pick<PrismaService, '$queryRaw'>,
  productIds: readonly string[],
): Promise<Map<string, ProductDepartment>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const rows = await prisma.$queryRaw<DepartmentRow[]>`
    SELECT p.id AS product_id, root.slug, root.name_i18n, root.color_token
    FROM catalog.product p
    JOIN catalog.category c ON c.id = p.category_id
    JOIN catalog.category root ON root.path = subpath(c.path, 0, 1)
    WHERE p.id = ANY(${ids}::uuid[])`;
  const result = new Map<string, ProductDepartment>();
  for (const row of rows) {
    const name = localizedTextSchema.safeParse(row.name_i18n);
    if (!name.success) continue;
    result.set(row.product_id, {
      slug: row.slug,
      name: name.data,
      colorToken: aisleColorTokenSchema.safeParse(row.color_token).data ?? null,
    });
  }
  return result;
}
