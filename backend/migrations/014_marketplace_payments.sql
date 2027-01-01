-- backend/migrations/014_marketplace_payments.sql
-- Additive, reversible migration for server-verified TransactPay Marketplace Payments.
-- Rollback: backend/migrations/014_marketplace_payments_rollback.sql

CREATE TABLE IF NOT EXISTS "Order_backup_pre_orderfix" AS TABLE "Order";
CREATE TABLE IF NOT EXISTS "OrderItem_backup_pre_orderfix" AS TABLE "OrderItem";
CREATE TABLE IF NOT EXISTS "Delivery_backup_pre_orderfix" AS TABLE "Delivery";
CREATE TABLE IF NOT EXISTS "Inventory_backup_pre_orderfix" AS TABLE "Inventory";

ALTER TABLE IF EXISTS "Order"
  ADD COLUMN IF NOT EXISTS "orderReference" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentStatus" TEXT NOT NULL DEFAULT 'PENDING';

CREATE UNIQUE INDEX IF NOT EXISTS "uq_order_order_reference"
  ON "Order" ("orderReference")
  WHERE "orderReference" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "MarketplacePayment" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "orderId" UUID NOT NULL REFERENCES "Order"("id") ON DELETE CASCADE,
  "customerProfileId" UUID NOT NULL REFERENCES "CustomerProfile"("id") ON DELETE CASCADE,
  "reference" TEXT NOT NULL UNIQUE,
  "providerReference" TEXT UNIQUE,
  "amountCents" BIGINT NOT NULL,
  "currency" VARCHAR(10) NOT NULL DEFAULT 'NGN',
  "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  "checkoutUrl" TEXT,
  "channel" VARCHAR(50),
  "failureReason" TEXT,
  "rawCreatePayload" JSONB,
  "rawVerifyPayload" JSONB,
  "verifiedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "idx_mp_payment_order" ON "MarketplacePayment" ("orderId");
CREATE INDEX IF NOT EXISTS "idx_mp_payment_status_created" ON "MarketplacePayment" ("status", "createdAt" DESC);

CREATE TABLE IF NOT EXISTS "MarketplaceWebhookEvent" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "eventKey" TEXT NOT NULL UNIQUE,
  "reference" TEXT,
  "providerReference" TEXT,
  "rawPayload" JSONB NOT NULL,
  "processed" BOOLEAN NOT NULL DEFAULT FALSE,
  "processedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE IF EXISTS "MarketplacePayment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "MarketplaceWebhookEvent" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION confirm_marketplace_payment_atomic(
  p_reference TEXT,
  p_provider_ref TEXT,
  p_channel TEXT,
  p_verify_payload JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_pay "MarketplacePayment"%ROWTYPE;
  v_item RECORD;
  v_stock_shortage BOOLEAN := FALSE;
  v_cur_qty NUMERIC;
BEGIN
  SELECT * INTO v_pay
  FROM "MarketplacePayment"
  WHERE "reference" = p_reference
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'PAYMENT_NOT_FOUND');
  END IF;

  IF v_pay."status" = 'SUCCESSFUL' THEN
    RETURN jsonb_build_object('ok', true, 'alreadyConfirmed', true, 'orderId', v_pay."orderId");
  END IF;

  IF v_pay."status" NOT IN ('PENDING', 'FLAGGED_FOR_REVIEW') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'INVALID_STATE_' || v_pay."status");
  END IF;

  UPDATE "MarketplacePayment"
  SET "status" = 'SUCCESSFUL',
      "providerReference" = COALESCE(NULLIF(p_provider_ref, ''), "providerReference"),
      "channel" = COALESCE(NULLIF(p_channel, ''), "channel"),
      "rawVerifyPayload" = p_verify_payload,
      "verifiedAt" = NOW(),
      "updatedAt" = NOW()
  WHERE "id" = v_pay."id";

  FOR v_item IN
    SELECT "productId", "quantity" FROM "OrderItem" WHERE "orderId"::text = v_pay."orderId"::text
  LOOP
    SELECT "quantity" INTO v_cur_qty
    FROM "Inventory"
    WHERE "productId"::text = v_item."productId"::text
    FOR UPDATE;

    IF FOUND THEN
      IF v_cur_qty < v_item."quantity" THEN
        v_stock_shortage := TRUE;
      END IF;
      UPDATE "Inventory"
      SET "quantity" = GREATEST(0, "quantity" - v_item."quantity"),
          "updatedAt" = NOW()
      WHERE "productId"::text = v_item."productId"::text;
    END IF;
  END LOOP;

  UPDATE "Order"
  SET "status" = 'PROCESSING',
      "paymentStatus" = CASE WHEN v_stock_shortage THEN 'PAID_STOCK_REVIEW' ELSE 'PAID' END,
      "updatedAt" = NOW()
  WHERE "id" = v_pay."orderId";

  UPDATE "Delivery"
  SET "status" = 'READY_FOR_DISPATCH',
      "updatedAt" = NOW()
  WHERE "orderId"::text = v_pay."orderId"::text AND "status" = 'PENDING';

  RETURN jsonb_build_object(
    'ok', true,
    'alreadyConfirmed', false,
    'orderId', v_pay."orderId",
    'stockShortage', v_stock_shortage
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
