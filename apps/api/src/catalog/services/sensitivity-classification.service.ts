import { Injectable } from '@nestjs/common';
import {
  PRICE_SPIKE_THRESHOLD_RATIO,
  type ClassificationResult,
  type ClassifiedFieldChange,
  type FieldSensitivityTier,
  type UpdateProductRequest,
} from '@shopnetic/contracts';
import type { Product as ProductRow } from '@shopnetic/db';

export interface OfferClassificationCurrent {
  priceMinor: bigint | number;
  currency: string;
  condition: string;
  conditionNotes?: string | null;
  salePriceMinor?: bigint | number | null;
  saleStartsAt?: Date | string | null;
  saleEndsAt?: Date | string | null;
  compareAtMinor?: bigint | number | null;
  handlingDays?: number | null;
  minQty?: number | null;
  maxQty?: number | null;
}

export interface OfferClassificationProposed {
  priceMinor?: bigint | number;
  currency?: string;
  condition?: string;
  conditionNotes?: string | null;
  salePriceMinor?: bigint | number | null;
  saleStartsAt?: Date | string | null;
  saleEndsAt?: Date | string | null;
  compareAtMinor?: bigint | number | null;
  handlingDays?: number | null;
  minQty?: number | null;
  maxQty?: number | null;
}

export interface StockClassificationCurrent {
  onHand: number;
  safetyStock?: number | null;
  backorder?: boolean | null;
  restockEta?: Date | string | null;
}

export interface StockClassificationProposed {
  onHand?: number;
  safetyStock?: number | null;
  backorder?: boolean | null;
  restockEta?: Date | string | null;
}

/**
 * 3-Tier Sensitivity Classifier for Catalog & Inventory updates (plan/32 §6).
 *
 * Tier 1 (Low Risk / Auto-Approved): Stock, tags, routine sale adjustments, price change < 30%.
 * Tier 2 (Medium Risk / Apply + Async Audit Log): Description, specs, condition notes.
 * Tier 3 (High Risk / Hard Block via Shadow Draft): Title, brand, category, slug, currency,
 * condition, price change >= 30%.
 */
@Injectable()
export class SensitivityClassificationService {
  /**
   * Helper to determine if a price change constitutes a spike (>= 30% relative change).
   */
  isPriceSpike(
    currentMinor: bigint | number | null | undefined,
    proposedMinor: bigint | number | null | undefined,
  ): boolean {
    if (currentMinor === null || currentMinor === undefined) {
      return proposedMinor !== null && proposedMinor !== undefined;
    }
    if (proposedMinor === null || proposedMinor === undefined) {
      return true;
    }
    const cur = Number(currentMinor);
    const next = Number(proposedMinor);
    if (cur === next) return false;
    if (cur <= 0) return true;
    const ratio = Math.abs(next - cur) / cur;
    return ratio >= PRICE_SPIKE_THRESHOLD_RATIO;
  }

  /**
   * Classify updates to a Product entity (`catalog.product`).
   */
  classifyProductUpdate(current: ProductRow, proposed: UpdateProductRequest): ClassificationResult {
    const changes: ClassifiedFieldChange[] = [];

    // Tier 3 checks: categoryId
    if (
      (proposed as Record<string, unknown>)['categoryId'] !== undefined &&
      (proposed as Record<string, unknown>)['categoryId'] !== current.categoryId
    ) {
      changes.push({
        field: 'categoryId',
        tier: 3,
        currentValue: current.categoryId,
        proposedValue: (proposed as Record<string, unknown>)['categoryId'],
        reason: 'Category re-mapping is a critical structural taxonomy change',
      });
    }

    // Tier 3 checks: brandId
    if (proposed.brandId !== undefined && proposed.brandId !== current.brandId) {
      changes.push({
        field: 'brandId',
        tier: 3,
        currentValue: current.brandId,
        proposedValue: proposed.brandId,
        reason: 'Brand modification affects brand governance and manufacturer attribution',
      });
    }

    // Tier 3 checks: titleI18n
    if (proposed.title !== undefined) {
      const currentTitleJson = JSON.stringify(current.titleI18n ?? {});
      const proposedTitleJson = JSON.stringify(proposed.title ?? {});
      if (currentTitleJson !== proposedTitleJson) {
        changes.push({
          field: 'titleI18n',
          tier: 3,
          currentValue: current.titleI18n,
          proposedValue: proposed.title,
          reason: 'Product title changes represent core listing identity modifications',
        });
      }
    }

    // Tier 3 checks: slug
    if (proposed.slug !== undefined && proposed.slug !== current.slug) {
      changes.push({
        field: 'slug',
        tier: 3,
        currentValue: current.slug,
        proposedValue: proposed.slug,
        reason: 'Slug changes break existing storefront canonical URLs and inbound SEO backlinks',
      });
    }

    // Tier 3 checks: currency
    if (proposed.currency !== undefined && proposed.currency !== current.currency) {
      changes.push({
        field: 'currency',
        tier: 3,
        currentValue: current.currency,
        proposedValue: proposed.currency,
        reason: 'Currency modification changes pricing semantics and settlement currency',
      });
    }

    // Conditional: basePriceMinor (< 30% -> Tier 1, >= 30% -> Tier 3)
    if (proposed.basePriceMinor !== undefined) {
      const curNum = current.basePriceMinor !== null ? Number(current.basePriceMinor) : null;
      const nextNum = proposed.basePriceMinor !== null ? Number(proposed.basePriceMinor) : null;

      if (curNum !== nextNum) {
        const spike = this.isPriceSpike(curNum, nextNum);
        changes.push({
          field: 'basePriceMinor',
          tier: spike ? 3 : 1,
          currentValue: curNum,
          proposedValue: nextNum,
          reason: spike
            ? 'Catalog reference price change exceeds 30% threshold (price spike)'
            : 'Catalog reference price change within routine 30% threshold',
        });
      }
    }

    // Tier 2 checks: descriptionI18n
    if (proposed.description !== undefined) {
      const currentDescJson = JSON.stringify(current.descriptionI18n ?? null);
      const proposedDescJson = JSON.stringify(proposed.description ?? null);
      if (currentDescJson !== proposedDescJson) {
        changes.push({
          field: 'descriptionI18n',
          tier: 2,
          currentValue: current.descriptionI18n,
          proposedValue: proposed.description,
          reason: 'Marketing and descriptive copy change requiring async audit logging',
        });
      }
    }

    // Tier 2 checks: spec
    if (proposed.spec !== undefined) {
      const currentSpecJson = JSON.stringify(current.spec ?? {});
      const proposedSpecJson = JSON.stringify(proposed.spec ?? {});
      if (currentSpecJson !== proposedSpecJson) {
        changes.push({
          field: 'spec',
          tier: 2,
          currentValue: current.spec,
          proposedValue: proposed.spec,
          reason: 'Product specification metadata update requiring async audit logging',
        });
      }
    }

    return this.buildResult(changes);
  }

  /**
   * Classify updates to an Offer entity (`inventory.offer`).
   */
  classifyOfferUpdate(
    current: OfferClassificationCurrent,
    proposed: OfferClassificationProposed,
  ): ClassificationResult {
    const changes: ClassifiedFieldChange[] = [];

    // Tier 3: currency
    if (proposed.currency !== undefined && proposed.currency !== current.currency) {
      changes.push({
        field: 'currency',
        tier: 3,
        currentValue: current.currency,
        proposedValue: proposed.currency,
        reason: 'Offer currency modification affects settlement and order pricing semantics',
      });
    }

    // Tier 3: condition
    if (proposed.condition !== undefined && proposed.condition !== current.condition) {
      changes.push({
        field: 'condition',
        tier: 3,
        currentValue: current.condition,
        proposedValue: proposed.condition,
        reason:
          'Condition changes (new vs refurbished vs used) have buyer-trust and compliance impact',
      });
    }

    // Conditional: priceMinor (< 30% -> Tier 1, >= 30% -> Tier 3)
    if (proposed.priceMinor !== undefined) {
      const curNum = Number(current.priceMinor);
      const nextNum = Number(proposed.priceMinor);
      if (curNum !== nextNum) {
        const spike = this.isPriceSpike(curNum, nextNum);
        changes.push({
          field: 'priceMinor',
          tier: spike ? 3 : 1,
          currentValue: curNum,
          proposedValue: nextNum,
          reason: spike
            ? 'Offer price change exceeds 30% threshold (price spike)'
            : 'Offer price change within routine 30% threshold',
        });
      }
    }

    // Tier 2: conditionNotes (Decision 14 split)
    if (
      proposed.conditionNotes !== undefined &&
      proposed.conditionNotes !== current.conditionNotes
    ) {
      changes.push({
        field: 'conditionNotes',
        tier: 2,
        currentValue: current.conditionNotes,
        proposedValue: proposed.conditionNotes,
        reason: 'Condition notes free text update requiring async audit logging',
      });
    }

    // Tier 1: sale and logistics operational fields
    const tier1OfferFields: Array<keyof OfferClassificationProposed> = [
      'salePriceMinor',
      'saleStartsAt',
      'saleEndsAt',
      'compareAtMinor',
      'handlingDays',
      'minQty',
      'maxQty',
    ];

    for (const key of tier1OfferFields) {
      if (proposed[key] !== undefined && proposed[key] !== current[key]) {
        changes.push({
          field: key,
          tier: 1,
          currentValue: current[key],
          proposedValue: proposed[key],
          reason: 'Routine operational offer adjustment auto-approved',
        });
      }
    }

    return this.buildResult(changes);
  }

  /**
   * Classify updates to a Stock entity (`inventory.stock`).
   */
  classifyStockUpdate(
    current: StockClassificationCurrent,
    proposed: StockClassificationProposed,
  ): ClassificationResult {
    const changes: ClassifiedFieldChange[] = [];

    const stockFields: Array<keyof StockClassificationProposed> = [
      'onHand',
      'safetyStock',
      'backorder',
      'restockEta',
    ];

    for (const key of stockFields) {
      if (proposed[key] !== undefined && proposed[key] !== current[key]) {
        changes.push({
          field: key,
          tier: 1,
          currentValue: current[key],
          proposedValue: proposed[key],
          reason: 'Inventory stock count or threshold update auto-approved',
        });
      }
    }

    return this.buildResult(changes);
  }

  private buildResult(changes: ClassifiedFieldChange[]): ClassificationResult {
    const tier1Fields = changes.filter((c) => c.tier === 1).map((c) => c.field);
    const tier2Fields = changes.filter((c) => c.tier === 2).map((c) => c.field);
    const tier3Fields = changes.filter((c) => c.tier === 3).map((c) => c.field);

    let maxTier: FieldSensitivityTier = 1;
    if (tier3Fields.length > 0) {
      maxTier = 3;
    } else if (tier2Fields.length > 0) {
      maxTier = 2;
    }

    return {
      maxTier,
      requiresReview: maxTier === 3,
      tier1Fields,
      tier2Fields,
      tier3Fields,
      changes,
    };
  }
}
