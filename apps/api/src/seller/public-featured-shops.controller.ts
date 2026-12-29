import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  GOOD_SHOP_MIN_RATING,
  SELLER_RATING_MIN_COUNT,
  type PublicFeaturedShop,
  type PublicFeaturedShopProduct,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { ok } from '../common/envelope.js';
import { publicMediaUrl } from '../common/media-url.js';
import { StorageService } from '../storage/storage.service.js';

interface FeaturedShopProductRow {
  product_id: string;
  slug: string;
  title: string;
  file_key: string | null;
  is_cutout: boolean | null;
  dept_slug: string | null;
  color_token: string | null;
}

interface FeaturedShopRow {
  seller_id: string;
  slug: string;
  display_name: string;
  rating_avg: string | number;
  rating_count: number;
  in_stock_product_count: number;
  department_slug: string | null;
  products: FeaturedShopProductRow[] | null;
}

const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 6;
const MIN_IN_STOCK_PRODUCTS = 3;

/**
 * Public read endpoint for the storefront "Good shops" row (plan/54 SR-D21 M13).
 * One parameterized SQL query: open approved shops (not on vacation, not deleted),
 * rated 4 or better by enough buyers (`>= SELLER_RATING_MIN_COUNT`), at least 3 distinct active
 * products in stock, preferring one shop per top-level department.
 */
@Controller('catalog/featured-shops')
export class PublicFeaturedShopsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query('limit') rawLimit?: string,
  ): Promise<{ data: PublicFeaturedShop[]; meta: { requestId: string; count: number } }> {
    const parsed = Number.parseInt(rawLimit ?? '', 10);
    const limit =
      Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, MAX_LIMIT) : DEFAULT_LIMIT;

    const rows = await this.prisma.$queryRaw<FeaturedShopRow[]>`
      WITH in_stock_products AS (
        SELECT DISTINCT ON (s.id, p.id)
          s.id AS seller_id,
          sh.slug AS shop_slug,
          sh.display_name,
          s.rating_avg,
          s.rating_count,
          p.id AS product_id,
          p.slug AS product_slug,
          COALESCE(NULLIF(p.title_i18n->>'en', ''), p.slug) AS title,
          p.rating_avg AS product_rating_avg,
          root.slug AS dept_slug,
          root.color_token,
          ma.file_key,
          ma.is_cutout
        FROM inventory.offer o
        JOIN seller.seller s ON s.id = o.seller_id
        JOIN seller.shop sh ON sh.seller_id = s.id
        JOIN catalog.variant v ON v.id = o.variant_id
        JOIN catalog.product p ON p.id = v.product_id
        JOIN catalog.category c ON c.id = p.category_id
        JOIN catalog.category root ON root.path = subpath(c.path, 0, 1)
        LEFT JOIN LATERAL (
          SELECT m.file_key, m.is_cutout
          FROM catalog.media_asset m
          WHERE m.owner_type = 'product'
            AND m.owner_id = p.id
            AND m.kind = 'image'
            AND m.status = 'active'
          ORDER BY m.position ASC, m.created_at ASC
          LIMIT 1
        ) ma ON TRUE
        WHERE s.status = 'approved'
          AND s.deleted_at IS NULL
          AND s.rating_count >= ${SELLER_RATING_MIN_COUNT}
          AND s.rating_avg >= ${GOOD_SHOP_MIN_RATING}
          AND sh.deleted_at IS NULL
          AND (sh.vacation_until IS NULL OR sh.vacation_until <= NOW())
          AND o.status = 'active'
          AND o.deleted_at IS NULL
          AND v.status = 'active'
          AND v.deleted_at IS NULL
          AND p.status = 'active'
          AND p.deleted_at IS NULL
          AND (
            (p.kind = 'physical' AND EXISTS (
              SELECT 1 FROM inventory.stock st
              WHERE st.offer_id = o.id
                AND ((st.on_hand - st.reserved - st.safety_stock) > 0 OR st.backorder = TRUE)
            ))
            OR (p.kind IN ('digital_file', 'digital_key') AND o.digital_approved_at IS NOT NULL)
          )
        ORDER BY s.id, p.id, p.rating_avg DESC
      ),
      shop_dept AS (
        SELECT
          seller_id,
          dept_slug,
          COUNT(*)::int AS dept_count,
          ROW_NUMBER() OVER (PARTITION BY seller_id ORDER BY COUNT(*) DESC, dept_slug ASC) AS rn
        FROM in_stock_products
        GROUP BY seller_id, dept_slug
      ),
      eligible_shops AS (
        SELECT
          isp.seller_id,
          isp.shop_slug AS slug,
          isp.display_name,
          isp.rating_avg,
          isp.rating_count,
          COUNT(*)::int AS in_stock_product_count,
          sd.dept_slug AS department_slug
        FROM in_stock_products isp
        LEFT JOIN shop_dept sd ON sd.seller_id = isp.seller_id AND sd.rn = 1
        GROUP BY
          isp.seller_id,
          isp.shop_slug,
          isp.display_name,
          isp.rating_avg,
          isp.rating_count,
          sd.dept_slug
        HAVING COUNT(*) >= ${MIN_IN_STOCK_PRODUCTS}
      ),
      picked_shops AS (
        SELECT
          es.*,
          ROW_NUMBER() OVER (
            PARTITION BY es.department_slug
            ORDER BY es.rating_avg DESC, es.rating_count DESC, es.in_stock_product_count DESC, es.seller_id ASC
          ) AS dept_rank
        FROM eligible_shops es
      ),
      top_shops AS (
        SELECT *
        FROM picked_shops
        ORDER BY dept_rank ASC, rating_avg DESC, rating_count DESC, in_stock_product_count DESC, seller_id ASC
        LIMIT ${limit}
      ),
      ranked_products AS (
        SELECT
          isp.*,
          ROW_NUMBER() OVER (
            PARTITION BY isp.seller_id
            ORDER BY (isp.file_key IS NOT NULL) DESC, isp.product_rating_avg DESC, isp.product_id ASC
          ) AS prn
        FROM in_stock_products isp
        JOIN top_shops ts ON ts.seller_id = isp.seller_id
      )
      SELECT
        ts.seller_id,
        ts.slug,
        ts.display_name,
        ts.rating_avg::float8 AS rating_avg,
        ts.rating_count::int AS rating_count,
        ts.in_stock_product_count::int AS in_stock_product_count,
        ts.department_slug,
        COALESCE(
          json_agg(
            json_build_object(
              'product_id', rp.product_id,
              'slug', rp.product_slug,
              'title', rp.title,
              'file_key', rp.file_key,
              'is_cutout', rp.is_cutout,
              'dept_slug', rp.dept_slug,
              'color_token', rp.color_token
            )
            ORDER BY rp.prn ASC
          ) FILTER (WHERE rp.product_id IS NOT NULL),
          '[]'::json
        ) AS products
      FROM top_shops ts
      LEFT JOIN ranked_products rp ON rp.seller_id = ts.seller_id AND rp.prn <= 3
      GROUP BY
        ts.seller_id,
        ts.slug,
        ts.display_name,
        ts.rating_avg,
        ts.rating_count,
        ts.in_stock_product_count,
        ts.department_slug,
        ts.dept_rank
      ORDER BY ts.dept_rank ASC, ts.rating_avg DESC, ts.rating_count DESC, ts.in_stock_product_count DESC, ts.seller_id ASC
    `;

    const baseUrl = this.storage.getEnv().STORAGE_PUBLIC_BASE_URL;
    const shops: PublicFeaturedShop[] = rows.map((row) => {
      const products: PublicFeaturedShopProduct[] = (row.products ?? []).map((p) => ({
        productId: p.product_id,
        slug: p.slug,
        title: p.title,
        primaryImageUrl: p.file_key ? publicMediaUrl(baseUrl, p.file_key) : null,
        primaryImageIsCutout: p.is_cutout,
        categoryPath: p.dept_slug ? [p.dept_slug] : [],
        categoryColorToken: p.color_token,
      }));
      return {
        sellerId: row.seller_id,
        slug: row.slug,
        displayName: row.display_name,
        ratingAvg: Number(row.rating_avg),
        ratingCount: Number(row.rating_count),
        inStockProductCount: Number(row.in_stock_product_count),
        departmentSlug: row.department_slug,
        products,
      };
    });

    const base = ok(req, shops);
    return {
      data: base.data,
      meta: { ...base.meta, count: shops.length },
    };
  }
}
