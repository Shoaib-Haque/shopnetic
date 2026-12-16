import type { MetadataRoute } from 'next';
import { routing } from '@/i18n/routing';
import {
  fetchBrandDirectory,
  fetchCategories,
  fetchPublicCampaigns,
  searchProducts,
} from '@/features/catalog/api';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = (process.env['NEXT_PUBLIC_SITE_URL'] || 'http://localhost:3000').replace(
    /\/$/,
    '',
  );
  const locales = routing.locales;

  const entries: MetadataRoute.Sitemap = [];

  // Home Pages
  for (const locale of locales) {
    entries.push({
      url: `${siteUrl}/${locale}`,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 1.0,
    });
  }

  // Categories
  const categories = await fetchCategories();
  for (const cat of categories) {
    for (const locale of locales) {
      entries.push({
        url: `${siteUrl}/${locale}/c/${cat.slug}`,
        lastModified: new Date(),
        changeFrequency: 'daily',
        priority: 0.8,
      });
    }
  }

  // Brands Directory & Active Brand Pages
  let brands: Awaited<ReturnType<typeof fetchBrandDirectory>> = [];
  try {
    brands = await fetchBrandDirectory();
  } catch {
    // Gracefully degrade sitemap if catalog API is temporarily down (B5)
  }
  for (const locale of locales) {
    entries.push({
      url: `${siteUrl}/${locale}/brands`,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 0.8,
    });
  }
  for (const brand of brands) {
    for (const locale of locales) {
      entries.push({
        url: `${siteUrl}/${locale}/brands/${brand.slug}`,
        lastModified: new Date(),
        changeFrequency: 'daily',
        priority: 0.8,
      });
    }
  }

  // Scheduled and live campaigns (plan/49 CM-T29)
  let campaigns: Awaited<ReturnType<typeof fetchPublicCampaigns>> = [];
  try {
    campaigns = await fetchPublicCampaigns();
  } catch {
    // Gracefully degrade sitemap if catalog API is temporarily down
  }
  for (const campaign of campaigns) {
    for (const locale of locales) {
      entries.push({
        url: `${siteUrl}/${locale}/campaigns/${campaign.slug}`,
        lastModified: new Date(campaign.updatedAt),
        changeFrequency: 'hourly',
        priority: 0.85,
      });
    }
  }

  // Active Products from Search
  const productsRes = await searchProducts({ page: 1, sortBy: 'relevance', limit: 100 });
  if (productsRes?.hits) {
    for (const p of productsRes.hits) {
      for (const locale of locales) {
        entries.push({
          url: `${siteUrl}/${locale}/p/${p.slug}`,
          lastModified: new Date(p.updatedAt),
          changeFrequency: 'hourly',
          priority: 0.9,
        });
      }
    }
  }

  return entries;
}
