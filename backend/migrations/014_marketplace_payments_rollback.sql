-- backend/migrations/014_marketplace_payments_rollback.sql
DROP FUNCTION IF EXISTS confirm_marketplace_payment_atomic(TEXT, TEXT, TEXT, JSONB);
DROP TABLE IF EXISTS "MarketplaceWebhookEvent";
DROP TABLE IF EXISTS "MarketplacePayment";
DROP INDEX IF EXISTS "uq_order_order_reference";
ALTER TABLE IF EXISTS "Order"
  DROP COLUMN IF EXISTS "paymentStatus",
  DROP COLUMN IF EXISTS "orderReference";
NOTIFY pgrst, 'reload schema';
