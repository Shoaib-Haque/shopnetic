-- SH1 (plan/50 section 4.2): from this release on checkout charges the zone price. Admins could still
-- change the platform price after SH0, so the "Rest of USA" zone takes it over once more.
-- orders.platform_shipping stays: flat_rate_minor is the return pickup price (plan/47 RT-D3) and
-- default_weight_g the weight of a variant without one. free_over_minor is no longer read.
UPDATE "shipping"."zone" z
SET "base_fee_minor" = p."flat_rate_minor",
    "free_over_minor" = p."free_over_minor",
    "updated_by" = p."updated_by",
    "updated_at" = CURRENT_TIMESTAMP
FROM "orders"."platform_shipping" p
WHERE z."is_rest" AND p."id" = 1;
