-- Add `free_shipping` to CouponKind enum (must be in its own migration transaction before use)
ALTER TYPE "promotion"."CouponKind" ADD VALUE IF NOT EXISTS 'free_shipping';
