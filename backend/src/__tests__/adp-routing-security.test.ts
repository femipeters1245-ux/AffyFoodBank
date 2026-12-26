// backend/src/__tests__/adp-routing-security.test.ts
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../prisma/client';
import { adpOperatorService } from '../services/adpOperator.service';
import { systemSettingService } from '../services/systemSetting.service';
import { coverageZoneService } from '../services/coverageZone.service';
import { ForbiddenError } from '../utils/errors';

jest.mock('../prisma/client', () => ({
  adpOperator: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  adpVerificationHistory: {
    create: jest.fn(),
  },
  order: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
  },
  adpEarning: {
    findMany: jest.fn(),
  },
}));

jest.mock('../services/supabase-admin.service', () => ({
  supabaseAdmin: null,
  isSupabaseAdminConfigured: false,
}));

describe('ADP Routing, One-App-Per-User & Dashboard Security (Phases 2-5)', () => {
  const JWT_SECRET = process.env.JWT_SECRET || 'affy-dev-secret-key-foodbank-2026';

  const makeToken = (sub: string, role = 'Customer') =>
    jwt.sign({ sub, email: `${sub}@unilesa.edu.ng`, role, permissions: [] }, JWT_SECRET, {
      expiresIn: '1h',
    });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(systemSettingService, 'getAdpRegistrationStatus').mockResolvedValue('OPEN');
  });

  describe('1. Single Source of Truth: getMyAdpStatus', () => {
    it('returns NO_APPLICATION when user has no records', async () => {
      (prisma.adpOperator.findMany as jest.Mock).mockResolvedValue([]);
      const res = await adpOperatorService.getMyAdpStatus('user-new');
      expect(res.state).toBe('NO_APPLICATION');
      expect(res.canApply).toBe(true);
      expect(res.canAccessDashboard).toBe(false);
      expect(res.application).toBeNull();
    });

    it('returns PENDING without leaking sensitive bank details', async () => {
      (prisma.adpOperator.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'app-1',
          applicationReference: 'ADP-20261202-AAA1',
          fullName: 'Adaeze Obi',
          matricNumber: 'CSC/2022/001',
          hostelName: 'Emerald Hostel',
          hostelAddress: 'Campus Gate',
          coverageZoneId: 'zone-1',
          coverageZone: { name: 'Campus Gate' },
          status: 'PENDING',
          isActive: false,
          accountNumberEncrypted: 'secret-cipher',
          accountNumberMasked: '******6789',
          bankCode: '058',
          createdAt: new Date().toISOString(),
        },
      ]);

      const res = await adpOperatorService.getMyAdpStatus('user-pending');
      expect(res.state).toBe('PENDING');
      expect(res.canApply).toBe(false);
      expect(res.canAccessDashboard).toBe(false);
      expect(res.application?.zoneName).toBe('Campus Gate');
      expect((res.application as any).accountNumberEncrypted).toBeUndefined();
      expect((res.application as any).accountNumberMasked).toBeUndefined();
      expect((res.application as any).bankCode).toBeUndefined();
    });

    it('returns APPROVED_ACTIVE when status=APPROVED and isActive=true', async () => {
      (prisma.adpOperator.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'app-2',
          applicationReference: 'ADP-20261202-BBB2',
          status: 'APPROVED',
          isActive: true,
          coverageZone: { name: 'NNPC' },
        },
      ]);

      const res = await adpOperatorService.getMyAdpStatus('user-active');
      expect(res.state).toBe('APPROVED_ACTIVE');
      expect(res.canAccessDashboard).toBe(true);
    });

    it('returns REJECTED with canResubmit=false unless reopenedForCorrection=true', async () => {
      (prisma.adpOperator.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'app-3',
          status: 'REJECTED',
          isActive: false,
          rejectionReason: 'Hostel not in coverage zone',
          reopenedForCorrection: false,
        },
      ]);

      const locked = await adpOperatorService.getMyAdpStatus('user-rejected');
      expect(locked.state).toBe('REJECTED');
      expect(locked.canResubmit).toBe(false);

      (prisma.adpOperator.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'app-3',
          status: 'REJECTED',
          isActive: false,
          rejectionReason: 'Hostel not in coverage zone',
          reopenedForCorrection: true,
        },
      ]);

      const reopened = await adpOperatorService.getMyAdpStatus('user-rejected');
      expect(reopened.state).toBe('REJECTED');
      expect(reopened.canResubmit).toBe(true);
    });

    it('returns BLOCKED for BLOCKED or SUSPENDED operators', async () => {
      (prisma.adpOperator.findMany as jest.Mock).mockResolvedValue([
        { id: 'app-4', status: 'BLOCKED', isActive: false },
      ]);
      const blocked = await adpOperatorService.getMyAdpStatus('user-blocked');
      expect(blocked.state).toBe('BLOCKED');
      expect(blocked.canAccessDashboard).toBe(false);
    });
  });

  describe('2. Phase 5: Server-side Dashboard & Operator Action Protection (403 Forbidden)', () => {
    it('blocks PENDING user from getOperatorDashboardData and returns HTTP 403 on /api/v1/adp/my/dashboard', async () => {
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue({
        id: 'app-p',
        userId: 'usr-p',
        status: 'PENDING',
        isActive: false,
      });

      await expect(adpOperatorService.getOperatorDashboardData('usr-p')).rejects.toThrow(
        ForbiddenError
      );

      const res = await request(app)
        .get('/api/v1/adp/my/dashboard')
        .set('Authorization', `Bearer ${makeToken('usr-p')}`);
      expect(res.status).toBe(403);
    });

    it('blocks BLOCKED operator from dashboard and collection confirmation', async () => {
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue({
        id: 'app-b',
        userId: 'usr-b',
        status: 'BLOCKED',
        isActive: false,
      });

      await expect(adpOperatorService.getOperatorDashboardData('usr-b')).rejects.toThrow(
        ForbiddenError
      );
      await expect(
        adpOperatorService.confirmOrderCollection('usr-b', 'ord-1', '123456')
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe('3. Phase 2: One Application Per Customer & Reopen Workflow', () => {
    it('returns HTTP 409 with existing application on duplicate POST /api/v1/adp/apply without creating a new row', async () => {
      jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
        id: 'zone-1',
        name: 'NNPC',
        isActive: true,
      } as any);

      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue({
        id: 'app-existing',
        applicationReference: 'ADP-20261202-EXIST',
        fullName: 'Existing Applicant',
        matricNumber: 'CSC/2022/100',
        hostelName: 'Alpha Hall',
        hostelAddress: 'NNPC',
        coverageZoneId: 'zone-1',
        coverageZone: { name: 'NNPC' },
        status: 'PENDING',
        isActive: false,
        createdAt: new Date().toISOString(),
      });

      const res = await request(app)
        .post('/api/v1/adp/apply')
        .set('Authorization', `Bearer ${makeToken('usr-dup')}`)
        .send({
          coverageZoneId: 'zone-1',
          fullName: 'Existing Applicant',
          matricNumber: 'CSC/2022/100',
          phone: '08012345678',
          email: 'dup@unilesa.edu.ng',
          hostelName: 'Alpha Hall',
          hostelAddress: 'NNPC',
          bankName: 'GTBank',
          bankCode: '058',
          accountNumber: '0123456789',
          accountName: 'Existing Applicant',
        });

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('existing');
      expect(res.body.data.applicationReference).toBe('ADP-20261202-EXIST');
      expect(prisma.adpOperator.create).not.toHaveBeenCalled();
    });

    it('allows admin to reopen a REJECTED application and logs history, while preventing self-reopen', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue({
        id: 'app-rej',
        userId: 'student-1',
        status: 'REJECTED',
      });

      await expect(
        adpOperatorService.reopenRejectedApplication({
          operatorId: 'app-rej',
          officerUserId: 'student-1',
        })
      ).rejects.toThrow(/cannot reopen your own/i);

      await adpOperatorService.reopenRejectedApplication({
        operatorId: 'app-rej',
        officerUserId: 'admin-1',
        reason: 'Please correct your hostel zone',
      });

      expect(prisma.adpOperator.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'app-rej' },
          data: expect.objectContaining({
            reopenedForCorrection: true,
            reopenedBy: 'admin-1',
          }),
        })
      );
      expect(prisma.adpVerificationHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            newStatus: 'REOPENED',
            officerUserId: 'admin-1',
          }),
        })
      );
    });
  });
});
