// backend/src/__tests__/delivery-fee.test.ts
import request from 'supertest';
import app from '../app';
import {
  getDeliveryFeeConfig,
  updateDeliveryFeeConfig,
  calculateAuthoritativeDeliveryFee,
  validateDeliveryFeeConfig,
  DEFAULT_DELIVERY_CONFIG,
} from '../services/deliveryFee.service';
import jwt from 'jsonwebtoken';
import { supabaseAdmin } from '../services/supabase-admin.service';

describe('Centralized Delivery Fee Management & Checkout Sync', () => {
  const JWT_SECRET = process.env.JWT_SECRET || 'affy-dev-secret-key-foodbank-2026';

  let checkoutCustomerToken = jwt.sign(
    { sub: 'cust-user-1', email: 'customer@affyfoodbank.ng', role: 'Customer', permissions: [] },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  beforeAll(async () => {
    process.env.TRANSACTPAY_PUBLIC_KEY = process.env.TRANSACTPAY_PUBLIC_KEY || 'test-pk';
    process.env.TRANSACTPAY_ENCRYPTION_KEY = process.env.TRANSACTPAY_ENCRYPTION_KEY || 'test-enc';
    if (supabaseAdmin) {
      const { data: activeUser } = await supabaseAdmin
        .from('User')
        .select('id, email')
        .eq('isActive', true)
        .limit(1)
        .maybeSingle();
      if (activeUser) {
        checkoutCustomerToken = jwt.sign(
          { sub: activeUser.id, email: activeUser.email, role: 'Customer', permissions: [] },
          JWT_SECRET,
          { expiresIn: '1h' }
        );
      }
    }
  });

  const logisticsToken = jwt.sign(
    { sub: 'logistics-user-1', email: 'logistics@affyfoodbank.ng', role: 'LogisticsStaff', permissions: [] },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  const financeToken = jwt.sign(
    { sub: 'finance-user-1', email: 'finance@affyfoodbank.ng', role: 'FinanceStaff', permissions: [] },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  const adminToken = jwt.sign(
    { sub: 'admin-user-1', email: 'admin@affyfoodbank.ng', role: 'Admin', permissions: ['*:*'] },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  // Restore initial config after tests
  afterAll(async () => {
    await updateDeliveryFeeConfig(DEFAULT_DELIVERY_CONFIG, 'Test Cleanup');
  });

  describe('Test A: Persistence across cold starts and reloads', () => {
    it('should persist an updated standard delivery fee and retrieve it from database', async () => {
      const testStandardFee = 180000; // ₦1,800
      const updated = await updateDeliveryFeeConfig(
        { standardFeeCents: testStandardFee },
        'Automated Test A'
      );
      expect(updated.standardFeeCents).toBe(testStandardFee);

      // Fetch freshly to verify persistence
      const fetched = await getDeliveryFeeConfig();
      expect(fetched.standardFeeCents).toBe(testStandardFee);
    });
  });

  describe('Test B: Location-specific rate synchronization', () => {
    it('should update a specific Ilesa zone fee and return it for checkout', async () => {
      const targetZone = 'Ilesa Central (Roundabout, Isokun, Imo)';
      const newZoneFee = 135000; // ₦1,350

      await updateDeliveryFeeConfig(
        {
          stateFees: {
            [targetZone]: newZoneFee,
          },
        },
        'Automated Test B'
      );

      const publicRes = await request(app).get('/api/v1/delivery-fee');
      expect(publicRes.status).toBe(200);
      expect(publicRes.body.stateFees[targetZone]).toBe(newZoneFee);
    });
  });

  describe('Test C: Authoritative order calculation', () => {
    it('should accurately compute order subtotal + location delivery fee', async () => {
      const subtotalCents = 1500000; // ₦15,000 (under threshold)
      const location = 'Ijebu-Jesa / Oriade'; // 200000 cents (₦2,000)

      const result = await calculateAuthoritativeDeliveryFee(subtotalCents, location, false);
      expect(result.deliveryFeeCents).toBe(200000);
      expect(result.isFree).toBe(false);
      expect(result.isExpress).toBe(false);

      const grandTotalCents = subtotalCents + result.deliveryFeeCents;
      expect(grandTotalCents).toBe(1700000); // ₦17,000
    });
  });

  describe('Test D: Free delivery bulk threshold enforcement', () => {
    it('should charge delivery when order is strictly below the free delivery threshold', async () => {
      const thresholdCents = 5000000; // ₦50,000
      const belowSubtotal = 4500000; // ₦45,000
      const location = 'Ilesa West (Breweries, Omi Aladiye, Ereja)';

      const result = await calculateAuthoritativeDeliveryFee(belowSubtotal, location, false);
      expect(result.isFree).toBe(false);
      expect(result.deliveryFeeCents).toBeGreaterThan(0);
    });

    it('should waive the base delivery fee when order meets or exceeds the threshold', async () => {
      const qualifyingSubtotal = 5500000; // ₦55,000
      const location = 'Ilesa West (Breweries, Omi Aladiye, Ereja)';

      const result = await calculateAuthoritativeDeliveryFee(qualifyingSubtotal, location, false);
      expect(result.isFree).toBe(true);
      expect(result.baseDeliveryFeeCents).toBe(0);
      expect(result.deliveryFeeCents).toBe(0);
    });
  });

  describe('Test E: Consistency across public and admin interfaces', () => {
    it('should return identical configuration on /delivery-fee and /admin/delivery-fee', async () => {
      const publicRes = await request(app).get('/api/v1/delivery-fee');
      const adminRes = await request(app)
        .get('/api/v1/admin/delivery-fee')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(publicRes.status).toBe(200);
      expect(adminRes.status).toBe(200);
      expect(publicRes.body.standardFeeCents).toBe(adminRes.body.standardFeeCents);
      expect(publicRes.body.freeDeliveryThresholdCents).toBe(adminRes.body.freeDeliveryThresholdCents);
      expect(publicRes.body.expressFeeCents).toBe(adminRes.body.expressFeeCents);
      expect(publicRes.body.stateFees).toEqual(adminRes.body.stateFees);
    });
  });

  describe('Extra Tests: Security, RBAC, Priority Surcharge & Input Validation', () => {
    it('should add express surcharge only when selected and keep it even on bulk orders', async () => {
      const qualifyingSubtotal = 7000000; // ₦70,000 (free base delivery)
      const location = 'Ilesa Central (Roundabout, Isokun, Imo)';

      // Normal free delivery
      const standardBulk = await calculateAuthoritativeDeliveryFee(qualifyingSubtotal, location, false);
      expect(standardBulk.deliveryFeeCents).toBe(0);

      // Express bulk delivery (free base delivery, but express surcharge applies)
      const expressBulk = await calculateAuthoritativeDeliveryFee(qualifyingSubtotal, location, true);
      expect(expressBulk.isFree).toBe(true);
      expect(expressBulk.baseDeliveryFeeCents).toBe(0);
      expect(expressBulk.expressFeeCents).toBe(250000);
      expect(expressBulk.deliveryFeeCents).toBe(250000);
    });

    it('should reject fee modification from unauthorized role (FinanceStaff)', async () => {
      const res = await request(app)
        .post('/api/v1/admin/delivery-fee')
        .set('Authorization', `Bearer ${financeToken}`)
        .send({ standardFeeCents: 100000 });

      expect(res.status).toBe(403);
      const errMsg = res.body.error || res.body.message;
      expect(errMsg).toMatch(/Only Logistics Staff or Administrators/);
    });

    it('should permit fee modification from authorized LogisticsStaff', async () => {
      const res = await request(app)
        .post('/api/v1/admin/delivery-fee')
        .set('Authorization', `Bearer ${logisticsToken}`)
        .send({ standardFeeCents: 160000 });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('success');
      expect(res.body.config.standardFeeCents).toBe(160000);
    });

    it('should validate inputs and reject negative fees or non-numeric values', () => {
      expect(() => {
        validateDeliveryFeeConfig({ standardFeeCents: -500 });
      }).toThrow(/non-negative/);

      expect(() => {
        validateDeliveryFeeConfig({ expressFeeCents: NaN });
      }).toThrow(/non-negative/);

      expect(() => {
        validateDeliveryFeeConfig({ stateFees: { 'Invalid Zone': -100 } });
      }).toThrow(/non-negative/);
    });

    it('should fallback to default fee when customer selects an unconfigured location', async () => {
      const result = await calculateAuthoritativeDeliveryFee(2000000, 'Unconfigured Remote Village', false);
      expect(result.deliveryFeeCents).toBe(150000); // Default fallback
    });

    it('Tamper test: ignores client-supplied prices and rejects unknown products', async () => {
      // 1. Verify retired wallet checkout returns HTTP 410 Gone
      const walletRes = await request(app)
        .post('/api/v1/orders/wallet-checkout')
        .send({ totalAmountCents: 50000 });
      expect(walletRes.status).toBe(410);

      // 2. The server now resolves every line from the catalogue and ignores
      // client-supplied priceCents. An unknown product must fail closed before
      // any payment is initiated, so a tampered client price can never set the total.
      const res = await request(app)
        .post('/api/v1/payments/transactpay/create-order')
        .set('Authorization', `Bearer ${checkoutCustomerToken}`)
        .send({
          email: 'tamper@affyfoodbank.ng',
          amountNaira: 500,
          deliveryCategory: 'OUTSIDE_ZONE',
          address: 'Ilesa Central (Roundabout, Isokun, Imo)',
          items: [
            { productId: 'test-p1', name: 'Rice', quantity: 1, priceCents: 1 },
          ],
        });

      expect(res.status).toBe(400);
      const errMsg = res.body.error || res.body.message;
      expect(errMsg).toMatch(/no longer available|not found/i);
    });

    it('Milestone 2: should support within-zone (₦700) and outside-zone (₦800) fees with pricing versioning', async () => {
      // 1. Check default authoritative delivery fees
      const config = await getDeliveryFeeConfig();
      expect(config.withinZoneFeeCents).toBe(70000); // ₦700
      expect(config.outsideZoneFeeCents).toBe(80000); // ₦800
      expect(config.pricingVersion).toBeGreaterThanOrEqual(1);

      // 2. Calculate authoritative fee for WITHIN_ZONE
      const withinZoneRes = await calculateAuthoritativeDeliveryFee(
        1000000,
        'NNPC',
        false,
        'WITHIN_ZONE'
      );
      expect(withinZoneRes.deliveryFeeCents).toBe(70000);
      expect(withinZoneRes.deliveryCategory).toBe('WITHIN_ZONE');

      // 3. Calculate authoritative fee for OUTSIDE_ZONE
      const outsideZoneRes = await calculateAuthoritativeDeliveryFee(
        1000000,
        'Iragbiji Road, Osogbo',
        false,
        'OUTSIDE_ZONE'
      );
      expect(outsideZoneRes.deliveryFeeCents).toBe(80000);
      expect(outsideZoneRes.deliveryCategory).toBe('OUTSIDE_ZONE');

      // 4. Update fees and verify pricing version increments and history is recorded
      const initialVersion = config.pricingVersion || 1;
      const updated = await updateDeliveryFeeConfig(
        {
          withinZoneFeeCents: 75000, // ₦750
          outsideZoneFeeCents: 85000, // ₦850
        },
        'Admin M2 Test'
      );
      expect(updated.pricingVersion).toBe(initialVersion + 1);
      expect(updated.withinZoneFeeCents).toBe(75000);
      expect(updated.outsideZoneFeeCents).toBe(85000);
      expect(updated.pricingHistory?.length).toBeGreaterThan(0);

      // 5. Test validation rejection for negative fees
      expect(() => {
        validateDeliveryFeeConfig({ withinZoneFeeCents: -100 });
      }).toThrow(/non-negative/);
      expect(() => {
        validateDeliveryFeeConfig({ outsideZoneFeeCents: -200 });
      }).toThrow(/non-negative/);

      // Restore defaults
      await updateDeliveryFeeConfig(
        {
          withinZoneFeeCents: 70000,
          outsideZoneFeeCents: 80000,
        },
        'Restore Defaults'
      );
    });

    it('Milestone 4: Server-side validation of delivery categories, doorstep rejection inside zones, and order recording', async () => {
      // 1. Rejects WITHIN_ZONE without an ADP operator (doorstep inside zone is strictly forbidden)
      const insideWithoutOp = await request(app)
        .post('/api/v1/payments/transactpay/create-order')
        .set('Authorization', `Bearer ${checkoutCustomerToken}`)
        .send({
          email: 'customer@affyfoodbank.ng',
          deliveryCategory: 'WITHIN_ZONE',
          items: [{ productId: 'p1', name: 'Rice', quantity: 1, priceCents: 100000 }],
        });
      expect(insideWithoutOp.status).toBe(400);
      expect(insideWithoutOp.body.message || insideWithoutOp.body.error).toMatch(/select an active Affy Delivery Port|Doorstep delivery is not offered/i);

      // 2. Rejects OUTSIDE_ZONE when an ADP operator is improperly passed
      const outsideWithOp = await request(app)
        .post('/api/v1/payments/transactpay/create-order')
        .set('Authorization', `Bearer ${checkoutCustomerToken}`)
        .send({
          email: 'customer@affyfoodbank.ng',
          deliveryCategory: 'OUTSIDE_ZONE',
          adpOperatorId: 'some-operator-id',
          address: 'No 10, Obasanjo Way, Osogbo',
          items: [{ productId: 'p1', name: 'Rice', quantity: 1, priceCents: 100000 }],
        });
      expect(outsideWithOp.status).toBe(400);
      expect(outsideWithOp.body.message || outsideWithOp.body.error).toMatch(/only allowed for within-zone pickup|only available inside official coverage zones/i);

      // 3. Rejects OUTSIDE_ZONE when street address is missing
      const outsideNoAddress = await request(app)
        .post('/api/v1/payments/transactpay/create-order')
        .set('Authorization', `Bearer ${checkoutCustomerToken}`)
        .send({
          email: 'customer@affyfoodbank.ng',
          deliveryCategory: 'OUTSIDE_ZONE',
          address: '',
          items: [{ productId: 'p1', name: 'Rice', quantity: 1, priceCents: 100000 }],
        });
      expect(outsideNoAddress.status).toBe(400);
      expect(outsideNoAddress.body.message || outsideNoAddress.body.error).toMatch(/Delivery address is required/i);

      // 4. A well-formed OUTSIDE_ZONE request still fails closed when the product
      // is not in the catalogue, because the server never trusts client prices.
      const validOutside = await request(app)
        .post('/api/v1/payments/transactpay/create-order')
        .set('Authorization', `Bearer ${checkoutCustomerToken}`)
        .send({
          email: 'customer@affyfoodbank.ng',
          deliveryCategory: 'OUTSIDE_ZONE',
          address: 'Plot 4, Ring Road, Osogbo, Osun State',
          amountNaira: 1800,
          items: [{ productId: 'p1', name: 'Beans', quantity: 1, priceCents: 100000 }],
        });
      expect(validOutside.status).toBe(400);
      expect(validOutside.body.message || validOutside.body.error).toMatch(/no longer available|not found/i);

      // 5. Rejects WITHIN_ZONE with invalid or non-existent adpOperatorId
      const invalidOp = await request(app)
        .post('/api/v1/payments/transactpay/create-order')
        .set('Authorization', `Bearer ${checkoutCustomerToken}`)
        .send({
          email: 'customer@affyfoodbank.ng',
          deliveryCategory: 'WITHIN_ZONE',
          adpOperatorId: '00000000-0000-0000-0000-000000000000',
          items: [{ productId: 'p1', name: 'Rice', quantity: 1, priceCents: 100000 }],
        });
      expect(invalidOp.status).toBe(400);
      expect(invalidOp.body.message || invalidOp.body.error).toMatch(/Selected Delivery Port is not active|not valid/i);
    });
  });
});
