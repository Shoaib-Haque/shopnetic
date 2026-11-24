-- Migration M1: 20261124160000_order_lifecycle_enum_values
-- Expand existing enums for Order Lifecycle (plan/42 §3)

-- 1. orders.OrderStatus
ALTER TYPE "orders"."OrderStatus" ADD VALUE IF NOT EXISTS 'partially_shipped';
ALTER TYPE "orders"."OrderStatus" ADD VALUE IF NOT EXISTS 'shipped';
ALTER TYPE "orders"."OrderStatus" ADD VALUE IF NOT EXISTS 'partially_delivered';
ALTER TYPE "orders"."OrderStatus" ADD VALUE IF NOT EXISTS 'delivered';
ALTER TYPE "orders"."OrderStatus" ADD VALUE IF NOT EXISTS 'cancelled';
ALTER TYPE "orders"."OrderStatus" ADD VALUE IF NOT EXISTS 'returned';
ALTER TYPE "orders"."OrderStatus" ADD VALUE IF NOT EXISTS 'closed';

-- 2. orders.SubOrderStatus
ALTER TYPE "orders"."SubOrderStatus" ADD VALUE IF NOT EXISTS 'confirmed';
ALTER TYPE "orders"."SubOrderStatus" ADD VALUE IF NOT EXISTS 'packed';
ALTER TYPE "orders"."SubOrderStatus" ADD VALUE IF NOT EXISTS 'picked_up';
ALTER TYPE "orders"."SubOrderStatus" ADD VALUE IF NOT EXISTS 'delivered';
ALTER TYPE "orders"."SubOrderStatus" ADD VALUE IF NOT EXISTS 'returning';
ALTER TYPE "orders"."SubOrderStatus" ADD VALUE IF NOT EXISTS 'returned';
ALTER TYPE "orders"."SubOrderStatus" ADD VALUE IF NOT EXISTS 'cancelled';

-- 3. payment.PaymentAuthorizationStatus
ALTER TYPE "payment"."PaymentAuthorizationStatus" ADD VALUE IF NOT EXISTS 'captured';
ALTER TYPE "payment"."PaymentAuthorizationStatus" ADD VALUE IF NOT EXISTS 'expired';
ALTER TYPE "payment"."PaymentAuthorizationStatus" ADD VALUE IF NOT EXISTS 'void_pending';
