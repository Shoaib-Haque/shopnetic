import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  GENERAL_GOODS_TAX_CODE,
  type EffectiveTaxCode,
  type TaxCodeOption,
  taxCodeOptionSchema,
} from '@shopnetic/contracts';
import type { StripeClient } from '@shopnetic/payments';
import { z } from 'zod';
import { AppError } from '../common/app-error.js';

/** Stripe client for tax calls, or null when no Stripe key is set (dev, tests). */
export const TAX_STRIPE_CLIENT = Symbol('TAX_STRIPE_CLIENT');

/** Where the list is kept between calls (Redis in the app). */
export const TAX_CODES_CACHE = Symbol('TAX_CODES_CACHE');
export interface TaxCodesCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

export const TAX_CODES_CACHE_KEY = 'tax:codes:v1';
export const TAX_CODES_TTL_SECONDS = 24 * 60 * 60;

/**
 * Used without a Stripe key (dev, tests): the two codes the TX0 probe confirmed on review
 * (plan/33 section 3.1.1). With a key the full Stripe list is used.
 */
export const FALLBACK_TAX_CODES: readonly TaxCodeOption[] = [
  {
    id: GENERAL_GOODS_TAX_CODE,
    name: 'General - Tangible Goods',
    description: 'A physical good that can be moved or touched.',
  },
  {
    id: 'txcd_30011000',
    name: 'Clothing & Footwear',
    description: 'Clothing and footwear for everyday wear.',
  },
];

const cachedListSchema = z.array(taxCodeOptionSchema);

/**
 * Stripe's tax code list for the admin picker and code checks (plan/33 TX-T4): read once a day
 * from Stripe and kept in Redis for 24 h. Only codes in the list may be saved.
 */
@Injectable()
export class TaxCodesService {
  private readonly logger = new Logger(TaxCodesService.name);

  constructor(
    @Inject(TAX_STRIPE_CLIENT) private readonly stripe: StripeClient | null,
    @Optional() @Inject(TAX_CODES_CACHE) private readonly cache?: TaxCodesCache,
  ) {}

  async list(): Promise<TaxCodeOption[]> {
    if (this.stripe === null) return [...FALLBACK_TAX_CODES];
    const cached = await this.readCache();
    if (cached) return cached;
    const tax = this.stripe.tax;
    if (!tax) throw this.unavailable();
    let codes: TaxCodeOption[];
    try {
      codes = (await tax.codes.list())
        .map((c) => ({ id: c.id, name: c.name, description: c.description }))
        .filter((c) => taxCodeOptionSchema.safeParse(c).success)
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
      this.logger.warn(`tax code list failed: ${err instanceof Error ? err.name : 'error'}`);
      throw this.unavailable();
    }
    if (codes.length === 0) throw this.unavailable();
    await this.writeCache(codes);
    return codes;
  }

  /** 422 `TAX_CODE_UNKNOWN` unless `code` is in the list; null (inherit) is always fine. */
  async assertKnown(code: string | null | undefined): Promise<void> {
    if (code === null || code === undefined) return;
    const known = await this.list();
    if (!known.some((c) => c.id === code)) {
      throw new AppError('TAX_CODE_UNKNOWN', 422, {
        detail: 'this tax code is not in Stripe’s list',
      });
    }
  }

  /** Adds Stripe's name to an effective code; null name when the list cannot be read. */
  async withName(code: Omit<EffectiveTaxCode, 'name'>): Promise<EffectiveTaxCode> {
    try {
      const found = (await this.list()).find((c) => c.id === code.code);
      return { ...code, name: found?.name ?? null };
    } catch {
      return { ...code, name: null };
    }
  }

  private unavailable(): AppError {
    return new AppError('TAX_CODES_UNAVAILABLE', 503, {
      detail: 'the tax code list could not be read; try again',
    });
  }

  private async readCache(): Promise<TaxCodeOption[] | null> {
    if (!this.cache) return null;
    try {
      const raw = await this.cache.get(TAX_CODES_CACHE_KEY);
      if (raw === null) return null;
      const parsed = cachedListSchema.safeParse(JSON.parse(raw));
      return parsed.success && parsed.data.length > 0 ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private async writeCache(codes: TaxCodeOption[]): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.set(TAX_CODES_CACHE_KEY, JSON.stringify(codes), TAX_CODES_TTL_SECONDS);
    } catch {
      // the list is read again next time
    }
  }
}
