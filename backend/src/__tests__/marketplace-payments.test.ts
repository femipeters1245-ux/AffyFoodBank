import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';

// Mock supabaseAdmin, email service, deliveryFee service, and encryptTransactPayPayload
const mockRpc = jest.fn();
const mockFrom = jest.fn();

jest.mock('../services/supabase-admin.service', () => ({
  supabaseAdmin: {
    from: (...args: any[]) => mockFrom(...args),
    rpc: (...args: any[]) => mockRpc(...args),
  },
}));

jest.mock('../services/email.service', () => ({
  sendOrderReceiptEmail: jest.fn().mockResolvedValue(undefined),
  sendAdminOrderAlert: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../services/deliveryFee.service', () => ({
  getDeliveryFeeConfig: jest.fn().mockResolvedValue({
    withinZoneFeeCents: 70000, // ₦700
    outsideZoneFeeCents: 80000, // ₦800
    pricingVersion: 2,
  }),
}));

jest.mock('../services/transactpay.service', () => ({
  encryptTransactPayPayload: jest.fn().mockReturnValue('MOCK_ENCRYPTED_PAYLOAD'),
}));

import app from '../app';
import { marketplacePaymentService } from '../services/marketplacePayment.service';

describe('Marketplace TransactPay Integration & Security', () => {
  const JWT_SECRET = process.env.JWT_SECRET || 'affy-dev-secret-key-foodbank-2026';

  const customerToken = jwt.sign(
    { sub: 'cust-user-1', email: 'customer@example.com', role: 'Customer', permissions: [] },
    JWT_SECRET,
    { expiresIn: '1h' },
  );

  const otherCustomerToken = jwt.sign(
    { sub: 'cust-user-2', email: 'other@example.com', role: 'Customer', permissions: [] },
    JWT_SECRET,
    { expiresIn: '1h' },
  );

  const financeToken = jwt.sign(
    { sub: 'fin-user-1', email: 'finance@example.com', role: 'FinanceStaff', permissions: [] },
    JWT_SECRET,
    { expiresIn: '1h' },
  );

  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.TRANSACTPAY_PUBLIC_KEY = 'PK_TEST_123';
    process.env.TRANSACTPAY_ENCRYPTION_KEY = '<RSAKeyValue><Modulus>abc</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>';
    process.env.TRANSACTPAY_WEBHOOK_SECRET = '';
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  function createChain(result: { data?: any; error?: any } = { data: null, error: null }) {
    const chain: any = {
      select: jest.fn(() => chain),
      insert: jest.fn(() => chain),
      upsert: jest.fn(() => chain),
      update: jest.fn(() => chain),
      delete: jest.fn(() => chain),
      eq: jest.fn(() => chain),
      in: jest.fn(() => chain),
      lt: jest.fn(() => chain),
      limit: jest.fn(() => chain),
      maybeSingle: jest.fn().mockResolvedValue(result),
      single: jest.fn().mockResolvedValue(result),
      then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
    };
    return chain;
  }

  describe('Route Authentication & Public Config Safety', () => {
    it('rejects unauthenticated requests to checkout, retry, and status endpoints with 401', async () => {
      const r1 = await request(app).post('/api/v1/payments/transactpay/create-order').send({});
      const r2 = await request(app).post('/api/v1/payments/transactpay/retry').send({});
      const r3 = await request(app).get('/api/v1/payments/transactpay/status/AFB-PAY-123');

      expect(r1.status).toBe(401);
      expect(r2.status).toBe(401);
      expect(r3.status).toBe(401);
    });

    it('GET /transactpay/config never exposes encryptionKey or publicKey', async () => {
      const res = await request(app).get('/api/v1/payments/transactpay/config');
      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          hostedCheckoutOnly: true,
        }),
      );
      expect(res.body.encryptionKey).toBeUndefined();
      expect(res.body.publicKey).toBeUndefined();
    });
  });

  describe('Server-Side Price & Fee Recomputation', () => {
    it('ignores browser prices, creates PENDING order before gateway call, and returns checkoutUrl', async () => {
      const insertedPayloads: Record<string, any[]> = {
        Order: [],
        OrderItem: [],
        MarketplacePayment: [],
      };

      mockFrom.mockImplementation((table: string) => {
        if (table === 'User') {
          return createChain({
            data: { id: 'cust-user-1', email: 'customer@example.com', firstName: 'Ada', lastName: 'Obi', isActive: true },
          });
        }
        if (table === 'CustomerProfile') {
          return createChain({ data: { id: 'prof-1', phone: '+2348012345678' } });
        }
        if (table === 'Product') {
          return createChain({
            data: [{ id: 'prod-1', name: 'Oloyin Beans', priceCents: 120000, unitId: 'unit-1', isActive: true }],
          });
        }
        if (table === 'Inventory') {
          return createChain({ data: [{ productId: 'prod-1', quantity: 10 }] });
        }
        if (table === 'Unit') {
          return createChain({ data: [{ id: 'unit-1' }] });
        }
        if (table === 'Order' || table === 'OrderItem' || table === 'MarketplacePayment') {
          const chain = createChain({ data: null, error: null });
          chain.insert = jest.fn((payload: any) => {
            insertedPayloads[table].push(payload);
            return chain;
          });
          return chain;
        }
        return createChain({ data: null, error: null });
      });

      global.fetch = jest.fn().mockResolvedValue({
        json: async () => ({
          statusCode: '01',
          data: {
            checkout_url: 'https://checkout.transactpay.ai/pay/test-session-1',
            processorReference: 'TP-PROC-001',
          },
        }),
      }) as any;

      const res = await request(app)
        .post('/api/v1/payments/transactpay/create-order')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          // Tampered browser prices & fee — must be ignored by server
          items: [{ productId: 'prod-1', quantity: 2, priceCents: 100 }],
          deliveryCategory: 'OUTSIDE_ZONE',
          deliveryFeeCents: 0,
          totalAmountCents: 200,
          address: '14 Test Street, Ilesa',
          phone: '+2348012345678',
        });

      expect(res.status).toBe(200);
      expect(res.body.checkoutUrl).toBe('https://checkout.transactpay.ai/pay/test-session-1');

      // 2 * ₦1,200 (120000) + ₦800 (80000) = ₦3,200 (320000 kobo)
      expect(insertedPayloads.Order[0].totalAmountCents).toBe(320000);
      expect(insertedPayloads.Order[0].status).toBe('PENDING');
      expect(insertedPayloads.Order[0].paymentStatus).toBe('PENDING');
      expect(insertedPayloads.MarketplacePayment[0].amountCents).toBe(320000);
      expect(insertedPayloads.MarketplacePayment[0].status).toBe('PENDING');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('Shared Verification & Atomic Confirmation', () => {
    it('confirms order atomically only when TransactPay verify returns 00 + statusId 5 + matching amount/currency', async () => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'MarketplacePayment') {
          return createChain({
            data: {
              id: 'pay-1',
              orderId: 'ord-1',
              customerProfileId: 'prof-1',
              reference: 'AFB-PAY-ABC123',
              amountCents: 320000,
              currency: 'NGN',
              status: 'PENDING',
            },
          });
        }
        if (table === 'Order') {
          return createChain({ data: { id: 'ord-1', orderReference: 'AFB-ORD-XYZ', status: 'PENDING' } });
        }
        if (table === 'CustomerProfile') {
          return createChain({ data: { id: 'prof-1', userId: 'cust-user-1' } });
        }
        if (table === 'User') {
          return createChain({ data: { email: 'customer@example.com' } });
        }
        return createChain({ data: null, error: null });
      });

      mockRpc.mockResolvedValue({ data: { ok: true, alreadyConfirmed: false }, error: null });

      global.fetch = jest.fn().mockResolvedValue({
        json: async () => ({
          statusCode: '00',
          data: {
            statusId: 5,
            status: 'Successful',
            orderReference: 'AFB-PAY-ABC123',
            paymentReference: 'TP-TXN-999',
            totalAmountCharged: 3200, // ₦3,200 = 320000 kobo
            currency: 'NGN',
            paymentMethod: 'Card',
          },
        }),
      }) as any;

      const res = await request(app)
        .get('/api/v1/payments/transactpay/status/AFB-PAY-ABC123')
        .set('Authorization', `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.paymentStatus).toBe('SUCCESSFUL');
      expect(res.body.verified).toBe(true);
      expect(mockRpc).toHaveBeenCalledWith('confirm_marketplace_payment_atomic', {
        p_reference: 'AFB-PAY-ABC123',
        p_provider_ref: 'TP-TXN-999',
        p_channel: 'Card',
        p_verify_payload: expect.any(Object),
      });
    });

    it('flags payment for review and NEVER marks paid on amount mismatch', async () => {
      const updateSpy = jest.fn();
      mockFrom.mockImplementation((table: string) => {
        if (table === 'MarketplacePayment') {
          const chain = createChain({
            data: {
              id: 'pay-1',
              orderId: 'ord-1',
              customerProfileId: 'prof-1',
              reference: 'AFB-PAY-MISMATCH',
              amountCents: 320000,
              currency: 'NGN',
              status: 'PENDING',
            },
          });
          chain.update = jest.fn((payload: any) => {
            updateSpy(payload);
            return chain;
          });
          return chain;
        }
        if (table === 'Order') {
          return createChain({ data: { id: 'ord-1', orderReference: 'AFB-ORD-1', status: 'PENDING' } });
        }
        if (table === 'CustomerProfile') {
          return createChain({ data: { id: 'prof-1', userId: 'cust-user-1' } });
        }
        return createChain({ data: null, error: null });
      });

      global.fetch = jest.fn().mockResolvedValue({
        json: async () => ({
          statusCode: '00',
          data: {
            statusId: 5,
            status: 'Successful',
            orderReference: 'AFB-PAY-MISMATCH',
            totalAmountCharged: 100, // ₦100 instead of ₦3,200!
            currency: 'NGN',
          },
        }),
      }) as any;

      const outcome = await marketplacePaymentService.verifyAndConfirmPayment('AFB-PAY-MISMATCH', 'cust-user-1');
      expect(outcome.paymentStatus).toBe('FLAGGED_FOR_REVIEW');
      expect(outcome.verified).toBe(false);
      expect(mockRpc).not.toHaveBeenCalled();
      expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'FLAGGED_FOR_REVIEW' }));
    });

    it('returns idempotently when payment is already SUCCESSFUL without re-calling gateway or RPC', async () => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'MarketplacePayment') {
          return createChain({
            data: {
              id: 'pay-1',
              orderId: 'ord-1',
              customerProfileId: 'prof-1',
              reference: 'AFB-PAY-DONE',
              amountCents: 320000,
              currency: 'NGN',
              status: 'SUCCESSFUL',
              providerReference: 'TP-TXN-1',
              channel: 'Card',
              verifiedAt: '2026-12-31T00:00:00.000Z',
            },
          });
        }
        if (table === 'Order') {
          return createChain({ data: { id: 'ord-1', orderReference: 'AFB-ORD-1', status: 'PROCESSING' } });
        }
        if (table === 'CustomerProfile') {
          return createChain({ data: { id: 'prof-1', userId: 'cust-user-1' } });
        }
        return createChain({ data: null, error: null });
      });

      global.fetch = jest.fn() as any;

      const outcome = await marketplacePaymentService.verifyAndConfirmPayment('AFB-PAY-DONE', 'cust-user-1');
      expect(outcome.paymentStatus).toBe('SUCCESSFUL');
      expect(outcome.alreadyConfirmed).toBe(true);
      expect(global.fetch).not.toHaveBeenCalled();
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('enforces customer isolation (403 when querying another user payment)', async () => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'MarketplacePayment') {
          return createChain({
            data: {
              id: 'pay-1',
              orderId: 'ord-1',
              customerProfileId: 'prof-1',
              reference: 'AFB-PAY-PRIVATE',
              amountCents: 320000,
              currency: 'NGN',
              status: 'PENDING',
            },
          });
        }
        if (table === 'Order') {
          return createChain({ data: { id: 'ord-1', orderReference: 'AFB-ORD-1', status: 'PENDING' } });
        }
        if (table === 'CustomerProfile') {
          return createChain({ data: { id: 'prof-1', userId: 'cust-user-1' } });
        }
        return createChain({ data: null, error: null });
      });

      const res = await request(app)
        .get('/api/v1/payments/transactpay/status/AFB-PAY-PRIVATE')
        .set('Authorization', `Bearer ${otherCustomerToken}`);

      expect(res.status).toBe(403);
    });
  });

  describe('Webhook Idempotency & Role Checks', () => {
    it('returns 200 duplicate=true on duplicate webhook event without re-verifying', async () => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'MarketplaceWebhookEvent') {
          return createChain({ data: null, error: { code: '23505', message: 'duplicate key value' } });
        }
        return createChain({ data: null, error: null });
      });

      const res = await request(app)
        .post('/api/v1/payments/transactpay/webhook/order')
        .send({
          data: {
            orderReference: 'AFB-PAY-DUP',
            paymentReference: 'TP-TXN-DUP',
            status: 'Successful',
          },
        });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          eventKey: 'AFB-PAY-DUP:TP-TXN-DUP',
        }),
      );
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('restricts admin finance reverify endpoint to FinanceStaff/Admin (403 for customer)', async () => {
      const custRes = await request(app)
        .post('/api/v1/admin/finance/payments/AFB-PAY-123/reverify')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(custRes.status).toBe(403);

      const spy = jest
        .spyOn(marketplacePaymentService, 'verifyAndConfirmPayment')
        .mockResolvedValue({
          reference: 'AFB-PAY-123',
          orderId: 'ord-1',
          orderReference: 'AFB-ORD-1',
          paymentStatus: 'PENDING',
          orderStatus: 'PENDING',
          verified: false,
          amountCents: 320000,
          providerReference: null,
          channel: null,
          verifiedAt: null,
          message: 'Still pending',
        });

      const finRes = await request(app)
        .post('/api/v1/admin/finance/payments/AFB-PAY-123/reverify')
        .set('Authorization', `Bearer ${financeToken}`);
      expect(finRes.status).toBe(200);
      expect(spy).toHaveBeenCalledWith('AFB-PAY-123', 'fin-user-1', true);
    });
  });

  describe('Stale Pending Order Cleanup (24h)', () => {
    it('permanently deletes unpaid PENDING orders older than 24h and confirms paid ones', async () => {
      const deleteSpy = jest.fn();

      mockFrom.mockImplementation((table: string) => {
        if (table === 'MarketplacePayment') {
          return createChain({
            data: [{ reference: 'AFB-PAY-OLD', orderId: 'ord-old-1', createdAt: '2026-01-01T00:00:00.000Z' }],
            error: null,
          });
        }
        if (table === 'Order') {
          const chain = createChain({ data: { id: 'ord-old-1', paymentStatus: 'PENDING' }, error: null });
          chain.delete = jest.fn(() => {
            deleteSpy('ord-old-1');
            return chain;
          });
          return chain;
        }
        return createChain({ data: null, error: null });
      });

      jest.spyOn(marketplacePaymentService, 'verifyAndConfirmPayment').mockResolvedValue({
        reference: 'AFB-PAY-OLD',
        orderId: 'ord-old-1',
        orderReference: 'AFB-ORD-OLD',
        paymentStatus: 'PENDING',
        orderStatus: 'PENDING',
        verified: false,
        amountCents: 100000,
        providerReference: null,
        channel: null,
        verifiedAt: null,
        message: 'Pending',
      });

      const result = await marketplacePaymentService.reconcileAndDeleteStalePendingOrders();
      expect(result).toEqual({ verified: 0, deleted: 1 });
      expect(deleteSpy).toHaveBeenCalledWith('ord-old-1');
    });
  });
});
