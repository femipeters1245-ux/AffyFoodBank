// backend/src/__tests__/zones-routes.test.ts
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { coverageZoneService } from '../services/coverageZone.service';

describe('Zones Route Resolution & Admin Oversight (/api/v1/zones)', () => {
  const JWT_SECRET = process.env.JWT_SECRET || 'affy-dev-secret-key-foodbank-2026';

  const adminToken = jwt.sign(
    { sub: 'admin-user-1', email: 'admin@affyfoodbank.ng', role: 'Admin', permissions: ['*:*'] },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  const customerToken = jwt.sign(
    { sub: 'cust-user-1', email: 'student@unilesa.edu.ng', role: 'Customer', permissions: [] },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('GET /api/v1/zones returns all 13 active coverage zones', async () => {
    const res = await request(app).get('/api/v1/zones');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBe(13);
  });

  it('GET /api/v1/zones/admin does NOT match /:zoneId and returns 200 with all 13 zones for Admin', async () => {
    const spyValidate = jest.spyOn(coverageZoneService, 'validateActiveZone');

    const res = await request(app)
      .get('/api/v1/zones/admin')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(spyValidate).not.toHaveBeenCalledWith('admin');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBe(13);
  });

  it('GET /api/v1/zones/admin rejects unauthenticated requests with 401 and non-admin with 403', async () => {
    const unauth = await request(app).get('/api/v1/zones/admin');
    expect(unauth.status).toBe(401);

    const forbidden = await request(app)
      .get('/api/v1/zones/admin')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(forbidden.status).toBe(403);
  });

  it('GET /api/v1/zones/:zoneId returns a clear, handled 400 JSON error for an unknown zone ID', async () => {
    const res = await request(app).get('/api/v1/zones/nonexistent-zone-id-999');
    expect(res.status).toBe(400);
    expect(res.body).toEqual(
      expect.objectContaining({
        code: 'BAD_REQUEST',
        error: expect.stringMatching(/does not exist/i),
      })
    );
  });
});
