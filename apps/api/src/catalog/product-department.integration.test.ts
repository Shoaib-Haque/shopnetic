import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { loadProductDepartments } from './product-department.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('loadProductDepartments (plan/54 SR-P3, integration)', () => {
  let prisma: PrismaClient;
  let deepId: string;
  let rootOnlyId: string;
  const stamp = randomUUID().slice(0, 8);

  /** Paths are ltree segments made of the id, as the category service writes them. */
  async function category(name: string, parentPath: string | null, colorToken: string | null) {
    const row = await prisma.category.create({
      data: { slug: `${name}-${stamp}`, nameI18n: { en: `${name} ${stamp}` }, colorToken },
    });
    const segment = row.id.replaceAll('-', '');
    const path = parentPath ? `${parentPath}.${segment}` : segment;
    await prisma.$executeRaw`UPDATE catalog.category SET path = ${path}::ltree WHERE id = ${row.id}::uuid`;
    return { id: row.id, path };
  }

  async function product(categoryId: string, name: string): Promise<string> {
    const row = await prisma.product.create({
      data: { slug: `${name}-${stamp}`, titleI18n: { en: name }, categoryId },
    });
    return row.id;
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const root = await category('dept', null, 'sport');
    const mid = await category('mid', root.path, 'home');
    const leaf = await category('leaf', mid.path, null);
    const plain = await category('plain', null, null);
    deepId = await product(leaf.id, 'deep');
    rootOnlyId = await product(plain.id, 'shallow');
  });

  it('gives the top-level department, not the subcategory', async () => {
    const map = await loadProductDepartments(prisma, [deepId, deepId, rootOnlyId]);
    expect(map.get(deepId)).toEqual({
      slug: `dept-${stamp}`,
      name: { en: `dept ${stamp}` },
      colorToken: 'sport',
    });
    expect(map.get(rootOnlyId)).toMatchObject({ slug: `plain-${stamp}`, colorToken: null });
  });

  it('leaves out unknown products and asks nothing for an empty list', async () => {
    expect((await loadProductDepartments(prisma, [randomUUID()])).size).toBe(0);
    expect((await loadProductDepartments(prisma, [])).size).toBe(0);
  });
});
