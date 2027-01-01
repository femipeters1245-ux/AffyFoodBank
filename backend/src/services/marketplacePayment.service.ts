// backend/src/services/marketplacePayment.service.ts
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { supabaseAdmin } from './supabase-admin.service';
import { encryptTransactPayPayload } from './transactpay.service';
import { getDeliveryFeeConfig } from './deliveryFee.service';
import { sendOrderReceiptEmail, sendAdminOrderAlert } from './email.service';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors';
import logger from '../utils/logger';

const TRANSACTPAY_BASE_URL =
  process.env.TRANSACTPAY_BASE_URL || 'https://payment-api-service.transactpay.ai';

function getTransactPayPublicKey(): string {
  return process.env.TRANSACTPAY_PUBLIC_KEY || process.env.TRANSACTPAY_PUBLIC_KEY_TEST || '';
}

function getTransactPayEncryptionKey(): string {
  return process.env.TRANSACTPAY_ENCRYPTION_KEY || process.env.TRANSACTPAY_RSA_KEY_TEST || '';
}

function generateUniqueRef(prefix: string): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${prefix}-${datePart}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export interface CreateMarketplaceCheckoutInput {
  items: Array<{ productId: string; quantity: number }>;
  deliveryCategory: 'WITHIN_ZONE' | 'OUTSIDE_ZONE';
  zoneId?: string;
  adpOperatorId?: string;
  address?: string;
  phone?: string;
  originUrl: string;
}

export interface VerificationOutcome {
  reference: string;
  orderId: string;
  orderReference: string | null;
  paymentStatus: 'PENDING' | 'SUCCESSFUL' | 'FAILED' | 'CANCELLED' | 'FLAGGED_FOR_REVIEW';
  orderStatus: string;
  verified: boolean;
  alreadyConfirmed?: boolean;
  amountCents: number;
  providerReference: string | null;
  channel: string | null;
  verifiedAt: string | null;
  message: string;
}

class MarketplacePaymentService {
  /**
   * Step 2: Server-authoritative order & TransactPay payment creation.
   * Authenticates from JWT user, recomputes all item prices & delivery fees from DB,
   * creates PENDING order + MarketplacePayment BEFORE calling TransactPay,
   * and returns the hosted checkoutUrl from the TransactPay response.
   */
  async createCheckoutOrder(
    authUser: { sub: string; email: string },
    input: CreateMarketplaceCheckoutInput,
  ) {
    if (!supabaseAdmin) {
      throw new BadRequestError('Database service unavailable');
    }

    const publicKey = getTransactPayPublicKey();
    const encKey = getTransactPayEncryptionKey();
    if (!publicKey || !encKey) {
      throw new BadRequestError('TransactPay gateway credentials are not configured on this server.');
    }

    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestError('Your basket is empty.');
    }

    // 1. Load real customer user & profile from DB
    const { data: dbUser } = await supabaseAdmin
      .from('User')
      .select('id, email, firstName, lastName, isActive')
      .eq('id', authUser.sub)
      .maybeSingle();

    if (!dbUser || dbUser.isActive === false) {
      throw new ForbiddenError('Account is inactive or not found.');
    }

    let { data: profile } = await supabaseAdmin
      .from('CustomerProfile')
      .select('id, phone')
      .eq('userId', authUser.sub)
      .maybeSingle();

    if (!profile) {
      const newProfId = uuidv4();
      const { data: createdProf, error: pErr } = await supabaseAdmin
        .from('CustomerProfile')
        .insert({
          id: newProfId,
          userId: authUser.sub,
          phone: input.phone || null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .select('id, phone')
        .single();
      if (pErr) throw new BadRequestError(`Could not create customer profile: ${pErr.message}`);
      profile = createdProf;
    }

    // 2. Validate delivery category & recompute delivery fee from authoritative DeliveryFeeConfig
    const feeConfig = await getDeliveryFeeConfig();
    let deliveryFeeCents = feeConfig.outsideZoneFeeCents;
    let validAdpOperator: any = null;
    let collectionVerificationCode: string | null = null;

    if (input.deliveryCategory === 'WITHIN_ZONE') {
      if (!input.adpOperatorId) {
        throw new BadRequestError('Please select an active Affy Delivery Port (ADP) for within-zone pickup.');
      }
      const { data: op } = await supabaseAdmin
        .from('AdpOperator')
        .select('id, hostelName, hostelAddress, status, isActive, coverageZoneId, coverageZone:CoverageZone(id, name)')
        .eq('id', input.adpOperatorId)
        .maybeSingle();

      if (!op || op.status !== 'APPROVED' || op.isActive === false) {
        throw new BadRequestError('Selected Delivery Port is not active. Please choose another.');
      }
      validAdpOperator = op;
      deliveryFeeCents = feeConfig.withinZoneFeeCents;
      collectionVerificationCode = crypto.randomInt(100000, 1000000).toString();
    } else if (input.deliveryCategory === 'OUTSIDE_ZONE') {
      if (input.adpOperatorId) {
        throw new BadRequestError('ADP pickup selection is only allowed for within-zone pickup.');
      }
      if (!input.address || !input.address.trim()) {
        throw new BadRequestError('Delivery address is required for doorstep delivery.');
      }
      deliveryFeeCents = feeConfig.outsideZoneFeeCents;
    } else {
      throw new BadRequestError('Invalid delivery category.');
    }

    // 3. Recompute item prices and check stock from DB (never trust browser prices)
    const productIds = Array.from(new Set(input.items.map((i) => i.productId).filter(Boolean)));
    if (productIds.length === 0) {
      throw new BadRequestError('Valid product IDs are required.');
    }

    const [{ data: dbProducts }, { data: dbInventories }, { data: defaultUnits }] = await Promise.all([
      supabaseAdmin.from('Product').select('id, name, priceCents, unitId, isActive').in('id', productIds),
      supabaseAdmin.from('Inventory').select('productId, quantity').in('productId', productIds),
      supabaseAdmin.from('Unit').select('id').limit(1),
    ]);

    const prodMap = new Map((dbProducts || []).map((p: any) => [p.id, p]));
    const invMap = new Map((dbInventories || []).map((i: any) => [i.productId, Number(i.quantity ?? 0)]));
    const fallbackUnitId = defaultUnits?.[0]?.id;

    let itemsSubtotalCents = 0;
    const orderItemsToInsert: Array<{
      id: string;
      productId: string;
      quantity: number;
      unitId: string;
      priceAtPurchaseCents: number;
    }> = [];

    for (const item of input.items) {
      const qty = Math.floor(Number(item.quantity));
      if (!Number.isFinite(qty) || qty < 1) {
        throw new BadRequestError('Item quantity must be a whole number of at least 1.');
      }
      const prod = prodMap.get(item.productId);
      if (!prod || prod.isActive === false) {
        throw new BadRequestError('One or more items in your basket are no longer available.');
      }
      const availableStock = invMap.get(prod.id) ?? 0;
      if (availableStock < qty) {
        throw new BadRequestError(`Insufficient stock for "${prod.name}". Only ${availableStock} left.`);
      }
      const unitPriceCents = Number(prod.priceCents);
      if (!Number.isFinite(unitPriceCents) || unitPriceCents <= 0) {
        throw new BadRequestError(`Invalid price configuration for "${prod.name}".`);
      }

      itemsSubtotalCents += unitPriceCents * qty;
      orderItemsToInsert.push({
        id: uuidv4(),
        productId: prod.id,
        quantity: qty,
        unitId: prod.unitId || fallbackUnitId,
        priceAtPurchaseCents: unitPriceCents,
      });
    }

    const totalAmountCents = itemsSubtotalCents + deliveryFeeCents;
    const totalAmountNaira = totalAmountCents / 100;

    // 4. Create Order, OrderItem, Delivery & MarketplacePayment BEFORE calling TransactPay
    const orderId = uuidv4();
    let orderReference = generateUniqueRef('AFB-ORD');
    let paymentReference = generateUniqueRef('AFB-PAY');
    const nowIso = new Date().toISOString();

    const adpSnapshot = validAdpOperator
      ? {
          deliveryCategory: 'WITHIN_ZONE',
          deliveryFeeAppliedCents: deliveryFeeCents,
          pricingVersion: feeConfig.pricingVersion || 1,
          hostelName: validAdpOperator.hostelName,
          hostelAddress: validAdpOperator.hostelAddress,
          zoneName: validAdpOperator.coverageZone?.name || 'UNILESA Zone',
          collectionVerificationCode,
          assignedAt: nowIso,
        }
      : {
          deliveryCategory: 'OUTSIDE_ZONE',
          deliveryFeeAppliedCents: deliveryFeeCents,
          pricingVersion: feeConfig.pricingVersion || 1,
          assignedAt: nowIso,
        };

    let ordErr: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await supabaseAdmin.from('Order').insert({
        id: orderId,
        customerProfileId: profile.id,
        totalAmountCents,
        currency: 'NGN',
        status: 'PENDING',
        orderReference,
        paymentStatus: 'PENDING',
        adpOperatorId: validAdpOperator ? validAdpOperator.id : null,
        adpSnapshot,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      ordErr = res.error;
      if (!ordErr || ordErr.code !== '23505') break;
      orderReference = generateUniqueRef('AFB-ORD');
    }

    if (ordErr) {
      throw new BadRequestError(`Failed to create order: ${ordErr.message}`);
    }

    const { error: oiErr } = await supabaseAdmin.from('OrderItem').insert(
      orderItemsToInsert.map((it) => ({
        ...it,
        orderId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })),
    );
    if (oiErr) {
      await supabaseAdmin.from('Order').delete().eq('id', orderId);
      throw new BadRequestError(`Failed to save order items: ${oiErr.message}`);
    }

    const customerName = `${dbUser.firstName || ''} ${dbUser.lastName || ''}`.trim() || dbUser.email.split('@')[0];
    const customerPhone = input.phone?.trim() || profile.phone || '+2348000000000';

    await supabaseAdmin.from('Delivery').insert({
      id: uuidv4(),
      orderId,
      status: 'PENDING',
      notes: validAdpOperator
        ? `[ADP Pickup Port: ${validAdpOperator.hostelName}] Order Reference: ${orderReference}. Customer: ${customerName}. Phone: ${customerPhone}.`
        : `Order Reference: ${orderReference}. Customer: ${customerName}. Phone: ${customerPhone}. Address: ${input.address}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const paymentId = uuidv4();
    let payErr: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await supabaseAdmin.from('MarketplacePayment').insert({
        id: paymentId,
        orderId,
        customerProfileId: profile.id,
        reference: paymentReference,
        amountCents: totalAmountCents,
        currency: 'NGN',
        status: 'PENDING',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      payErr = res.error;
      if (!payErr || payErr.code !== '23505') break;
      paymentReference = generateUniqueRef('AFB-PAY');
    }

    if (payErr) {
      await supabaseAdmin.from('Order').delete().eq('id', orderId);
      throw new BadRequestError(`Failed to create payment record: ${payErr.message}`);
    }

    // 5. Call TransactPay Create Order with exact server-computed NGN amount
    const cleanOrigin = input.originUrl.replace(/\/$/, '');
    const tpPayload = {
      customer: {
        firstname: dbUser.firstName || customerName.split(' ')[0] || 'Customer',
        lastname: dbUser.lastName || customerName.split(' ').slice(1).join(' ') || 'User',
        mobile: customerPhone,
        country: 'NG',
        email: dbUser.email,
      },
      order: {
        amount: totalAmountNaira,
        reference: paymentReference,
        description: `AffyFoodBank Order ${orderReference}`,
        currency: 'NGN',
      },
      payment: {
        RedirectUrl: `${cleanOrigin}/payment/return?ref=${encodeURIComponent(paymentReference)}`,
      },
    };

    try {
      const encryptedData = encryptTransactPayPayload(tpPayload, encKey);
      const tpRes = await fetch(`${TRANSACTPAY_BASE_URL}/payment/order/create`, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-key': publicKey,
        },
        body: JSON.stringify({ data: encryptedData }),
      });

      const resData: any = await tpRes.json();
      const orderData = resData?.data?.order || resData?.data || {};
      const checkoutUrl =
        resData?.data?.checkout_url ||
        resData?.data?.checkoutUrl ||
        orderData?.checkoutUrl ||
        orderData?.checkout_url ||
        null;
      const providerRef =
        orderData?.processorReference ||
        resData?.data?.processorReference ||
        resData?.data?.paymentReference ||
        null;

      if ((resData?.statusCode === '01' || resData?.status === 'success') && checkoutUrl) {
        await supabaseAdmin
          .from('MarketplacePayment')
          .update({
            checkoutUrl,
            providerReference: providerRef,
            rawCreatePayload: resData,
            updatedAt: new Date().toISOString(),
          })
          .eq('id', paymentId);

        return {
          status: 'success',
          orderId,
          orderReference,
          paymentReference,
          providerReference: providerRef,
          amountCents: totalAmountCents,
          amountNaira: totalAmountNaira,
          deliveryFeeCents,
          checkoutUrl,
        };
      }

      const failMsg =
        resData?.statusDescription ||
        resData?.message ||
        'TransactPay did not return a hosted checkout URL.';

      await supabaseAdmin
        .from('MarketplacePayment')
        .update({
          status: 'FAILED',
          failureReason: failMsg,
          rawCreatePayload: resData,
          updatedAt: new Date().toISOString(),
        })
        .eq('id', paymentId);

      throw new BadRequestError(`Payment initiation failed: ${failMsg}`);
    } catch (err: any) {
      if (err instanceof BadRequestError) throw err;

      await supabaseAdmin
        .from('MarketplacePayment')
        .update({
          status: 'FAILED',
          failureReason: err?.message || 'Gateway unreachable',
          updatedAt: new Date().toISOString(),
        })
        .eq('id', paymentId);

      throw new BadRequestError(
        'TransactPay gateway is temporarily unavailable. Your basket has been preserved—please try again.',
      );
    }
  }

  /**
   * Step 3: Retry payment for an existing unpaid order (new attempt, new reference).
   */
  async retryOrderPayment(authUserId: string, orderId: string, originUrl: string) {
    if (!supabaseAdmin) throw new BadRequestError('Database service unavailable');

    const { data: order } = await supabaseAdmin
      .from('Order')
      .select('id, orderReference, totalAmountCents, currency, paymentStatus, customerProfileId')
      .eq('id', orderId)
      .maybeSingle();

    if (!order) throw new NotFoundError('Order not found');

    const { data: profile } = await supabaseAdmin
      .from('CustomerProfile')
      .select('id, userId, phone')
      .eq('id', order.customerProfileId)
      .maybeSingle();

    if (!profile || profile.userId !== authUserId) {
      throw new ForbiddenError('You do not have access to this order');
    }
    if (order.paymentStatus === 'PAID' || order.paymentStatus === 'PAID_STOCK_REVIEW') {
      throw new BadRequestError('This order has already been paid.');
    }

    const { data: dbUser } = await supabaseAdmin
      .from('User')
      .select('email, firstName, lastName')
      .eq('id', authUserId)
      .single();

    // Close any prior PENDING attempts for this order
    await supabaseAdmin
      .from('MarketplacePayment')
      .update({ status: 'CANCELLED', updatedAt: new Date().toISOString() })
      .eq('orderId', orderId)
      .eq('status', 'PENDING');

    const newRef = generateUniqueRef('AFB-PAY');
    const newPaymentId = uuidv4();
    const nowIso = new Date().toISOString();

    await supabaseAdmin.from('MarketplacePayment').insert({
      id: newPaymentId,
      orderId,
      customerProfileId: profile.id,
      reference: newRef,
      amountCents: Number(order.totalAmountCents),
      currency: 'NGN',
      status: 'PENDING',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const publicKey = getTransactPayPublicKey();
    const encKey = getTransactPayEncryptionKey();
    const cleanOrigin = originUrl.replace(/\/$/, '');

    const tpPayload = {
      customer: {
        firstname: dbUser?.firstName || 'Customer',
        lastname: dbUser?.lastName || 'User',
        mobile: profile.phone || '+2348000000000',
        country: 'NG',
        email: dbUser?.email,
      },
      order: {
        amount: Number(order.totalAmountCents) / 100,
        reference: newRef,
        description: `AffyFoodBank Order ${order.orderReference || orderId.slice(0, 8)}`,
        currency: 'NGN',
      },
      payment: {
        RedirectUrl: `${cleanOrigin}/payment/return?ref=${encodeURIComponent(newRef)}`,
      },
    };

    const encryptedData = encryptTransactPayPayload(tpPayload, encKey);
    const tpRes = await fetch(`${TRANSACTPAY_BASE_URL}/payment/order/create`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': publicKey,
      },
      body: JSON.stringify({ data: encryptedData }),
    });

    const resData: any = await tpRes.json();
    const orderData = resData?.data?.order || resData?.data || {};
    const checkoutUrl =
      resData?.data?.checkout_url ||
      resData?.data?.checkoutUrl ||
      orderData?.checkoutUrl ||
      orderData?.checkout_url ||
      null;

    if ((resData?.statusCode === '01' || resData?.status === 'success') && checkoutUrl) {
      await supabaseAdmin
        .from('MarketplacePayment')
        .update({
          checkoutUrl,
          providerReference: orderData?.processorReference || resData?.data?.processorReference || null,
          rawCreatePayload: resData,
          updatedAt: new Date().toISOString(),
        })
        .eq('id', newPaymentId);

      return { status: 'success', paymentReference: newRef, checkoutUrl };
    }

    await supabaseAdmin
      .from('MarketplacePayment')
      .update({ status: 'FAILED', rawCreatePayload: resData, updatedAt: new Date().toISOString() })
      .eq('id', newPaymentId);

    throw new BadRequestError(resData?.statusDescription || 'Could not initiate payment retry.');
  }

  /**
   * Step 4: ONE shared verification function called by return page, webhook, admin re-verify, and stale sweep.
   * Calls POST /payment/order/verify, checks amount/currency/reference, and confirms atomically via DB RPC.
   */
  async verifyAndConfirmPayment(
    reference: string,
    requestingUserId?: string,
    isAdminOverride = false,
  ): Promise<VerificationOutcome> {
    if (!supabaseAdmin) throw new BadRequestError('Database service unavailable');

    const { data: payment } = await supabaseAdmin
      .from('MarketplacePayment')
      .select('*')
      .eq('reference', reference)
      .maybeSingle();

    if (!payment) {
      throw new NotFoundError('Payment reference not found.');
    }

    const [{ data: order }, { data: profile }] = await Promise.all([
      supabaseAdmin.from('Order').select('*').eq('id', payment.orderId).single(),
      supabaseAdmin.from('CustomerProfile').select('id, userId').eq('id', payment.customerProfileId).single(),
    ]);

    if (requestingUserId && !isAdminOverride && profile?.userId !== requestingUserId) {
      throw new ForbiddenError('You do not have permission to view this payment.');
    }

    // Already confirmed — idempotent return
    if (payment.status === 'SUCCESSFUL') {
      return {
        reference: payment.reference,
        orderId: payment.orderId,
        orderReference: order?.orderReference || null,
        paymentStatus: 'SUCCESSFUL',
        orderStatus: order?.status || 'PROCESSING',
        verified: true,
        alreadyConfirmed: true,
        amountCents: Number(payment.amountCents),
        providerReference: payment.providerReference,
        channel: payment.channel,
        verifiedAt: payment.verifiedAt,
        message: 'Payment verified and confirmed.',
      };
    }

    // Query TransactPay /payment/order/verify
    const publicKey = getTransactPayPublicKey();
    let resData: any = null;
    try {
      const tpRes = await fetch(`${TRANSACTPAY_BASE_URL}/payment/order/verify`, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-key': publicKey,
        },
        body: JSON.stringify({ orderReference: payment.reference }),
      });
      resData = await tpRes.json();
    } catch (err: any) {
      logger.warn('[MarketplacePayment] TransactPay verify unreachable:', err?.message);
      return {
        reference: payment.reference,
        orderId: payment.orderId,
        orderReference: order?.orderReference || null,
        paymentStatus: payment.status,
        orderStatus: order?.status || 'PENDING',
        verified: false,
        amountCents: Number(payment.amountCents),
        providerReference: payment.providerReference,
        channel: payment.channel,
        verifiedAt: null,
        message: 'We are confirming your payment with TransactPay. Please check again shortly.',
      };
    }

    const gatewayData = resData?.data || resData || {};
    const statusId = Number(gatewayData?.statusId ?? gatewayData?.order?.statusId ?? 0);
    const statusStr = String(gatewayData?.status || gatewayData?.order?.status || '').toLowerCase();
    const providerRef =
      gatewayData?.paymentReference ||
      gatewayData?.order?.processorReference ||
      gatewayData?.processorReference ||
      null;
    const channel = gatewayData?.paymentMethod || 'TRANSACTPAY';

    // Explicit failure / cancellation from TransactPay
    if (statusStr === 'failed' || statusStr === 'declined' || statusId === 2) {
      if (payment.status === 'PENDING') {
        await supabaseAdmin
          .from('MarketplacePayment')
          .update({
            status: 'FAILED',
            failureReason: gatewayData?.statusDescription || resData?.statusDescription || 'Payment failed',
            rawVerifyPayload: resData,
            updatedAt: new Date().toISOString(),
          })
          .eq('id', payment.id);
      }
      return {
        reference: payment.reference,
        orderId: payment.orderId,
        orderReference: order?.orderReference || null,
        paymentStatus: 'FAILED',
        orderStatus: order?.status || 'PENDING',
        verified: false,
        amountCents: Number(payment.amountCents),
        providerReference: providerRef,
        channel,
        verifiedAt: null,
        message: 'Payment failed. You can retry payment for this order.',
      };
    }

    if (statusStr === 'cancelled' || statusStr === 'abandoned') {
      if (payment.status === 'PENDING') {
        await supabaseAdmin
          .from('MarketplacePayment')
          .update({
            status: 'CANCELLED',
            failureReason: 'Payment cancelled by user',
            rawVerifyPayload: resData,
            updatedAt: new Date().toISOString(),
          })
          .eq('id', payment.id);
      }
      return {
        reference: payment.reference,
        orderId: payment.orderId,
        orderReference: order?.orderReference || null,
        paymentStatus: 'CANCELLED',
        orderStatus: order?.status || 'PENDING',
        verified: false,
        amountCents: Number(payment.amountCents),
        providerReference: providerRef,
        channel,
        verifiedAt: null,
        message: 'Payment was cancelled. You can retry payment for this order.',
      };
    }

    // Success check from TransactPay
    const isGatewaySuccess =
      (resData?.statusCode === '00' || resData?.status === 'success') &&
      (statusId === 5 || statusStr === 'successful');

    if (!isGatewaySuccess) {
      return {
        reference: payment.reference,
        orderId: payment.orderId,
        orderReference: order?.orderReference || null,
        paymentStatus: 'PENDING',
        orderStatus: order?.status || 'PENDING',
        verified: false,
        amountCents: Number(payment.amountCents),
        providerReference: providerRef,
        channel,
        verifiedAt: null,
        message: 'We are confirming your payment. Please wait a moment and check again.',
      };
    }

    // Strict integrity checks against OUR stored record
    const paidNaira = Number(gatewayData?.totalAmountCharged ?? gatewayData?.order?.amount ?? 0);
    const paidCents = Math.round(paidNaira * 100);
    const currency = String(gatewayData?.currency || gatewayData?.order?.currency || 'NGN').toUpperCase();
    const returnedRef = String(gatewayData?.orderReference || gatewayData?.reference || payment.reference);

    if (
      currency !== 'NGN' ||
      returnedRef !== payment.reference ||
      Math.abs(paidCents - Number(payment.amountCents)) > 1
    ) {
      await supabaseAdmin
        .from('MarketplacePayment')
        .update({
          status: 'FLAGGED_FOR_REVIEW',
          failureReason: `Integrity mismatch: paid=${paidCents} expected=${payment.amountCents} currency=${currency}`,
          rawVerifyPayload: resData,
          updatedAt: new Date().toISOString(),
        })
        .eq('id', payment.id);

      return {
        reference: payment.reference,
        orderId: payment.orderId,
        orderReference: order?.orderReference || null,
        paymentStatus: 'FLAGGED_FOR_REVIEW',
        orderStatus: order?.status || 'PENDING',
        verified: false,
        amountCents: Number(payment.amountCents),
        providerReference: providerRef,
        channel,
        verifiedAt: null,
        message: 'Payment amount/currency mismatch detected and flagged for admin review.',
      };
    }

    // Atomic DB confirmation (FOR UPDATE lock + stock decrement + order PAID)
    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc(
      'confirm_marketplace_payment_atomic',
      {
        p_reference: payment.reference,
        p_provider_ref: providerRef || '',
        p_channel: channel,
        p_verify_payload: resData,
      },
    );

    if (rpcErr || !rpcRes?.ok) {
      throw new BadRequestError(rpcErr?.message || rpcRes?.reason || 'Atomic confirmation failed.');
    }

    // Send confirmation email ONLY on first confirmation
    if (!rpcRes.alreadyConfirmed && profile?.userId) {
      const { data: u } = await supabaseAdmin
        .from('User')
        .select('email')
        .eq('id', profile.userId)
        .maybeSingle();

      if (u?.email) {
        sendOrderReceiptEmail({
          to: u.email,
          orderReference: order?.orderReference || payment.reference,
          amountNaira: Number(payment.amountCents) / 100,
          channel,
        }).catch(() => {});
        sendAdminOrderAlert({
          orderReference: order?.orderReference || payment.reference,
          amountNaira: Number(payment.amountCents) / 100,
          customerEmail: u.email,
        }).catch(() => {});
      }
    }

    return {
      reference: payment.reference,
      orderId: payment.orderId,
      orderReference: order?.orderReference || null,
      paymentStatus: 'SUCCESSFUL',
      orderStatus: 'PROCESSING',
      verified: true,
      alreadyConfirmed: Boolean(rpcRes.alreadyConfirmed),
      amountCents: Number(payment.amountCents),
      providerReference: providerRef,
      channel,
      verifiedAt: new Date().toISOString(),
      message: 'Payment verified and confirmed.',
    };
  }

  /**
   * Daily stale pending payment sweep:
   * 1. Re-verifies all PENDING payments (so paid customers who closed the tab are confirmed).
   * 2. Permanently deletes unpaid/failed/cancelled pending orders older than 24 hours.
   */
  async reconcileAndDeleteStalePendingOrders() {
    if (!supabaseAdmin) return { verified: 0, deleted: 0 };
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const { data: pendingPayments } = await supabaseAdmin
      .from('MarketplacePayment')
      .select('reference, orderId, createdAt')
      .eq('status', 'PENDING')
      .lt('createdAt', cutoff)
      .limit(100);

    let verified = 0;
    let deleted = 0;

    for (const p of pendingPayments || []) {
      try {
        const outcome = await this.verifyAndConfirmPayment(p.reference, undefined, true);
        if (outcome.verified) {
          verified++;
          continue;
        }
        // Still not paid after 24h — permanently delete the unpaid pending order
        const { data: ord } = await supabaseAdmin
          .from('Order')
          .select('id, paymentStatus')
          .eq('id', p.orderId)
          .maybeSingle();

        if (ord && ord.paymentStatus === 'PENDING') {
          await supabaseAdmin.from('Order').delete().eq('id', ord.id);
          deleted++;
        }
      } catch (err: any) {
        logger.warn(`[StalePendingSweep] Error processing ${p.reference}:`, err?.message);
      }
    }

    return { verified, deleted };
  }
}

export const marketplacePaymentService = new MarketplacePaymentService();
