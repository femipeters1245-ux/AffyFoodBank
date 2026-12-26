// backend/src/__tests__/adp-registration-toggle.test.ts
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../prisma/client';
import { systemSettingService } from '../services/systemSetting.service';
import { adpOperatorService } from '../services/adpOperator.service';

jest.mock('../prisma/client', () => ({
  __esModule: true,
  default: {
    adpOperator: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  },
}));

const JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-adp-toggle';
process.env.JWT_SECRET = JWT_SECRET;

function signToken(payload: { sub: string; email: string; role: string; permissions?: string[] }) {
  return jwt.sign(
    {
      sub: payload.sub,
      email: payload.email,
      roleId: 'role-1',
      role: payload.role,
      permissions: payload.permissions ?? [],
      profileId: 'prof-1',
    },
    JWT_SECRET,
    { expiresIn: '1h' },
  );
}

describe('ADP Registration Availability Toggle (OPEN / CLOSED)', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('GET /api/v1/adp/registration-status returns CLOSED by default / fail-closed without auth', async () => {
    const res = await request(app).get('/api/v1/adp/registration-status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'CLOSED' });
  });

  it('POST /api/v1/adp/apply rejects new submission with 403 ADP_REGISTRATION_CLOSED when CLOSED (before any validation or DB write)', async () => {
    jest.spyOn(systemSettingService, 'getAdpRegistrationStatus').mockResolvedValue('CLOSED');
    (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(null);

    const token = signToken({ sub: 'cust-1', email: 'student@unilesa.edu.ng', role: 'Customer' });
    const res = await request(app)
      .post('/api/v1/adp/apply')
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: 'ADP registration is temporarily closed',
      code: 'ADP_REGISTRATION_CLOSED',
    });
    expect(prisma.adpOperator.create).not.toHaveBeenCalled();
  });

  it('allows reopened REJECTED application to proceed past the CLOSED gate', async () => {
    jest.spyOn(systemSettingService, 'getAdpRegistrationStatus').mockResolvedValue('CLOSED');
    (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue({
      id: 'app-reopened',
      userId: 'cust-reopened',
      status: 'REJECTED',
      reopenedForCorrection: true,
    });

    await expect(adpOperatorService.assertAdpRegistrationOpenForUser('cust-reopened')).resolves.toBeUndefined();
  });

  it('PATCH /api/v1/admin/adp/registration-status blocks FinanceStaff, LogisticsStaff, Customer, and AdpOperator with 403', async () => {
    for (const role of ['FinanceStaff', 'LogisticsStaff', 'Customer', 'AdpOperator']) {
      const token = signToken({ sub: `usr-${role}`, email: `${role.toLowerCase()}@affyfoodbank.ng`, role });
      const res = await request(app)
        .patch('/api/v1/admin/adp/registration-status')
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'OPEN' });
      expect(res.status).toBe(403);
    }
  });

  it('PATCH /api/v1/admin/adp/registration-status allows SuperAdmin / affybrand@gmail.com', async () => {
    const spy = jest.spyOn(systemSettingService, 'setAdpRegistrationStatus').mockResolvedValue({
      status: 'OPEN',
      updatedBy: 'affybrand@gmail.com',
      updatedAt: '2026-12-26T16:00:00.000Z',
    });

    const token = signToken({
      sub: 'admin-1',
      email: 'affybrand@gmail.com',
      role: 'Admin',
      permissions: ['*:*'],
    });
    const res = await request(app)
      .patch('/api/v1/admin/adp/registration-status')
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'OPEN' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('OPEN');
    expect(spy).toHaveBeenCalledWith('OPEN', expect.objectContaining({ email: 'affybrand@gmail.com' }));
  });
});
