// backend/src/__tests__/adp-operator.test.ts
import {
  encryptSensitiveData,
  decryptSensitiveData,
  maskAccountNumber,
} from '../services/encryption.service';
import { adpOperatorService } from '../services/adpOperator.service';
import { coverageZoneService } from '../services/coverageZone.service';
import { transactPayService } from '../services/transactpay.service';
import prisma from '../prisma/client';

jest.mock('../prisma/client', () => ({
  adpOperator: {
    findFirst: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  adpVerificationHistory: {
    create: jest.fn(),
  },
  role: {
    findUnique: jest.fn(),
  },
  user: {
    update: jest.fn(),
  },
}));

jest.mock('../services/supabase-admin.service', () => ({
  supabaseAdmin: {
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      neq: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
      insert: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({ data: null, error: null }),
      order: jest.fn().mockResolvedValue({ data: [], error: null }),
    })),
    storage: {
      from: jest.fn(() => ({
        createSignedUploadUrl: jest.fn().mockResolvedValue({
          data: { signedUrl: 'https://storage.supabase.co/upload', token: 'tok_123' },
          error: null,
        }),
        createSignedUrl: jest.fn().mockResolvedValue({
          data: { signedUrl: 'https://storage.supabase.co/download' },
          error: null,
        }),
      })),
    },
  },
}));

describe('ADP Operator & Financial Encryption Suite', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('1. Sensitive Financial Data Encryption (AES-256-GCM)', () => {
    it('should encrypt and decrypt a 10-digit NUBAN account number accurately', () => {
      const rawAccount = '0123456789';
      const encrypted = encryptSensitiveData(rawAccount);

      expect(encrypted).toBeDefined();
      expect(encrypted).not.toBe(rawAccount);
      expect(encrypted.split(':')).toHaveLength(3); // iv:authTag:ciphertext

      const decrypted = decryptSensitiveData(encrypted);
      expect(decrypted).toBe(rawAccount);
    });

    it('should throw an error if cipher text or auth tag has been tampered with', () => {
      const rawAccount = '9876543210';
      const encrypted = encryptSensitiveData(rawAccount);
      const [iv, authTag, cipher] = encrypted.split(':');

      // Tamper with the ciphertext
      const tamperedCipher = cipher.slice(0, -2) + 'aa';
      const tamperedPayload = `${iv}:${authTag}:${tamperedCipher}`;

      expect(() => decryptSensitiveData(tamperedPayload)).toThrow();
    });

    it('should correctly mask account numbers for public display', () => {
      expect(maskAccountNumber('0123456789')).toBe('******6789');
      expect(maskAccountNumber('2098765432')).toBe('******5432');
      expect(maskAccountNumber('1234')).toBe('****1234');
      expect(maskAccountNumber('')).toBe('******');
    });
  });

  describe('2. Matriculation Normalization & Application Reference', () => {
    it('should normalize matriculation number strings', () => {
      expect(adpOperatorService.normalizeMatric(' unilesa / 2023 / 001 ')).toBe('UNILESA/2023/001');
      expect(adpOperatorService.normalizeMatric('csc/2022/1045')).toBe('CSC/2022/1045');
    });

    it('should generate well-structured application references', () => {
      const ref = adpOperatorService.generateApplicationReference();
      expect(ref).toMatch(/^ADP-\d{8}-[A-Z0-9]{4}$/);
    });
  });

  describe('3. Application Submission Logic & Validations', () => {
    it('should reject application if required fields are missing', async () => {
      await expect(
        adpOperatorService.submitApplication('usr-1', {} as any)
      ).rejects.toThrow(/is required/i);
    });

    it('should reject application if account number is not 10 digits', async () => {
      await expect(
        adpOperatorService.submitApplication('usr-1', {
          coverageZoneId: 'zone-1',
          fullName: 'Adekunle Gold',
          matricNumber: 'CSC/2022/100',
          faculty: 'Science',
          department: 'Computer Science',
          academicLevel: '300L',
          phone: '08012345678',
          email: 'student@unilesa.edu.ng',
          studentIdDocPath: 'operators/usr-1/id.jpg',
          hostelName: 'Success Villa',
          hostelAddress: 'MichoDollar Area',
          bankName: 'Guaranty Trust Bank',
          bankCode: '058',
          accountNumber: '12345', // invalid length
          accountName: 'Adekunle Gold',
        })
      ).rejects.toThrow(/10-digit NUBAN/i);
    });

    it('should validate coverage zone with coverageZoneService', async () => {
      const validateSpy = jest
        .spyOn(coverageZoneService, 'validateActiveZone')
        .mockRejectedValue(new Error('Coverage zone is inactive or does not exist'));

      await expect(
        adpOperatorService.submitApplication('usr-1', {
          coverageZoneId: 'inactive-zone',
          fullName: 'Adekunle Gold',
          matricNumber: 'CSC/2022/100',
          faculty: 'Science',
          department: 'Computer Science',
          academicLevel: '300L',
          phone: '08012345678',
          email: 'student@unilesa.edu.ng',
          studentIdDocPath: 'operators/usr-1/id.jpg',
          hostelName: 'Success Villa',
          hostelAddress: 'MichoDollar Area',
          bankName: 'Guaranty Trust Bank',
          bankCode: '058',
          accountNumber: '0123456789',
          accountName: 'Adekunle Gold',
        })
      ).rejects.toThrow(/Coverage zone is inactive/);

      expect(validateSpy).toHaveBeenCalledWith('inactive-zone');
    });

    it('should reject if a duplicate active/pending matric exists', async () => {
      jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
        id: 'zone-1',
        name: 'NNPC',
        normalizedName: 'nnpc',
        targetAdpCount: 2,
        isActive: true,
      } as any);

      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'adp-existing',
        matricNumber: 'CSC/2022/100',
        status: 'PENDING_REVIEW',
      });

      await expect(
        adpOperatorService.submitApplication('usr-1', {
          coverageZoneId: 'zone-1',
          fullName: 'Adekunle Gold',
          matricNumber: 'CSC/2022/100',
          faculty: 'Science',
          department: 'Computer Science',
          academicLevel: '300L',
          phone: '08012345678',
          email: 'student@unilesa.edu.ng',
          studentIdDocPath: 'operators/usr-1/id.jpg',
          hostelName: 'Success Villa',
          hostelAddress: 'MichoDollar Area',
          bankName: 'Guaranty Trust Bank',
          bankCode: '058',
          accountNumber: '0123456789',
          accountName: 'Adekunle Gold',
        })
      ).rejects.toThrow(/already exists for this matriculation/);
    });

    it('should submit successfully with verified bank name enquiry and create initial audit history', async () => {
      jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
        id: 'zone-1',
        name: 'NNPC',
        normalizedName: 'nnpc',
        targetAdpCount: 2,
        isActive: true,
      } as any);

      // No duplicate matric
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(null);

      // Mock successful name enquiry
      jest.spyOn(transactPayService, 'nameEnquiry').mockResolvedValue({
        accountName: 'ADEKUNLE GOLD',
        accountNumber: '0123456789',
        bankCode: '058',
        responseCode: '00',
        status: 'SUCCESSFUL',
      });

      const mockCreated = {
        id: 'new-adp-uuid',
        applicationReference: 'ADP-20261127-F1E2',
        status: 'PENDING_REVIEW',
        studentVerificationStatus: 'PENDING',
        hostelVerificationStatus: 'PENDING',
        paymentVerificationStatus: 'PENDING',
        nameEnquiryVerifiedName: 'ADEKUNLE GOLD',
        accountNumberMasked: '******6789',
        accountNumberEncrypted: 'mock:enc:data',
        createdAt: new Date().toISOString(),
      };

      (prisma.adpOperator.create as jest.Mock).mockResolvedValue(mockCreated);
      (prisma.adpVerificationHistory.create as jest.Mock).mockResolvedValue({ id: 'hist-1' });

      const result = await adpOperatorService.submitApplication('usr-1', {
        coverageZoneId: 'zone-1',
        fullName: 'Adekunle Gold',
        matricNumber: 'CSC/2022/100',
        faculty: 'Science',
        department: 'Computer Science',
        academicLevel: '300L',
        phone: '08012345678',
        email: 'student@unilesa.edu.ng',
        studentIdDocPath: 'operators/usr-1/id.jpg',
        hostelName: 'Success Villa',
        hostelAddress: 'MichoDollar Area',
        bankName: 'Guaranty Trust Bank',
        bankCode: '058',
        accountNumber: '0123456789',
        accountName: 'Adekunle Gold',
      });

      expect(result.applicationReference).toBe('ADP-20261127-F1E2');
      expect(result.status).toBe('PENDING_REVIEW');
      expect(result.nameEnquiryVerifiedName).toBe('ADEKUNLE GOLD');
      expect(result.accountNumberMasked).toBe('******6789');
      // Ensure encrypted account number is NEVER leaked in response
      expect((result as any).accountNumberEncrypted).toBeUndefined();

      // Ensure initial audit history was logged
      expect(prisma.adpVerificationHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          adpOperatorId: 'new-adp-uuid',
          track: 'OVERALL',
          oldStatus: 'NONE',
          newStatus: 'PENDING_REVIEW',
        }),
      });
    });

    it('should set paymentVerificationStatus to MANUAL_REVIEW when TransactPay nameEnquiry fails', async () => {
      jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
        id: 'zone-1',
        name: 'NNPC',
      } as any);
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(null);

      // Name enquiry failure
      jest.spyOn(transactPayService, 'nameEnquiry').mockRejectedValue(new Error('Network timeout'));

      (prisma.adpOperator.create as jest.Mock).mockImplementation(async ({ data }) => ({
        ...data,
        id: 'adp-manual-review',
      }));

      const result = await adpOperatorService.submitApplication('usr-2', {
        coverageZoneId: 'zone-1',
        fullName: 'Tola Shina',
        matricNumber: 'BIO/2021/400',
        faculty: 'Science',
        department: 'Biochemistry',
        academicLevel: '400L',
        phone: '08087654321',
        email: 'tola@unilesa.edu.ng',
        studentIdDocPath: 'operators/usr-2/id.jpg',
        hostelName: 'Grace Lodge',
        hostelAddress: 'NNPC Area',
        bankName: 'Access Bank',
        bankCode: '044',
        accountNumber: '0691234567',
        accountName: 'Tola Shina',
      });

      expect(result.paymentVerificationStatus).toBe('MANUAL_REVIEW');
    });

    // ── Milestone 5 test cases ──────────────────────────────────────────────

    it('M5: should accept application with no matriculation number and record PENDING matric', async () => {
      jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
        id: 'zone-2', name: 'RCCG Mega',
      } as any);
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(null);
      jest.spyOn(transactPayService, 'nameEnquiry').mockResolvedValue({
        accountName: 'FUNMILAYO OKONKWO',
        accountNumber: '0112345678',
        bankCode: '033',
        responseCode: '00',
        status: 'SUCCESSFUL',
      });

      const mockCreated = {
        id: 'adp-pending-matric',
        applicationReference: 'ADP-20261129-B3C4',
        status: 'PENDING_REVIEW',
        matricNumber: 'PENDING',
        studentVerificationStatus: 'PENDING',
        studentVerificationNotes: 'Matric pending / New student - requires manual verification',
        hostelVerificationStatus: 'PENDING',
        paymentVerificationStatus: 'PENDING',
        nameEnquiryVerifiedName: 'FUNMILAYO OKONKWO',
        accountNumberMasked: '******5678',
        accountNumberEncrypted: 'mock:enc:data',
        createdAt: new Date().toISOString(),
      };

      (prisma.adpOperator.create as jest.Mock).mockResolvedValue(mockCreated);
      (prisma.adpVerificationHistory.create as jest.Mock).mockResolvedValue({ id: 'hist-m5-1' });

      const result = await adpOperatorService.submitApplication('usr-pending-matric', {
        coverageZoneId: 'zone-2',
        fullName: 'Funmilayo Okonkwo',
        // matricNumber deliberately omitted
        faculty: 'Arts',
        department: 'Theatre Arts',
        academicLevel: '100L',
        phone: '08011223344',
        email: 'funmi@unilesa.edu.ng',
        studentIdDocPath: 'operators/usr-pm/id.jpg',
        hostelName: 'Favour Lodge',
        hostelAddress: 'RCCG Mega Area',
        bankName: 'UBA',
        bankCode: '033',
        accountNumber: '0112345678',
        accountName: 'Funmilayo Okonkwo',
      });

      // Should succeed — matric recorded as PENDING
      expect(result.status).toBe('PENDING_REVIEW');

      // The create call must have stored PENDING as the matric value
      const createCall = (prisma.adpOperator.create as jest.Mock).mock.calls[0][0];
      expect(createCall.data.matricNumber).toBe('PENDING');
      // normalizedMatric must include the userId to avoid dedup collision between pending applicants
      expect(createCall.data.normalizedMatric).toMatch(/^PENDING-/);
      // studentVerificationNotes must flag manual verification required
      expect(createCall.data.studentVerificationNotes).toMatch(/pending/i);
    });

    it('M5: should accept application without studentIdDocPath and set verification notes', async () => {
      jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
        id: 'zone-3', name: 'Pedi',
      } as any);
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(null);
      jest.spyOn(transactPayService, 'nameEnquiry').mockResolvedValue({
        accountName: 'IBRAHIM MUSA',
        accountNumber: '0987654321',
        bankCode: '011',
        responseCode: '00',
        status: 'SUCCESSFUL',
      });

      (prisma.adpOperator.create as jest.Mock).mockImplementation(async ({ data }) => ({
        ...data,
        id: 'adp-no-doc',
        applicationReference: 'ADP-20261129-D5E6',
        createdAt: new Date().toISOString(),
      }));
      (prisma.adpVerificationHistory.create as jest.Mock).mockResolvedValue({ id: 'hist-m5-2' });

      const result = await adpOperatorService.submitApplication('usr-no-doc', {
        coverageZoneId: 'zone-3',
        fullName: 'Ibrahim Musa',
        matricNumber: 'ENG/2023/010',
        faculty: 'Engineering',
        department: 'Civil Engineering',
        academicLevel: '200L',
        phone: '08099887766',
        email: 'ibrahim@unilesa.edu.ng',
        // studentIdDocPath deliberately omitted (undefined)
        hostelName: 'Al-Noor Hall',
        hostelAddress: 'Pedi Zone',
        bankName: 'First Bank',
        bankCode: '011',
        accountNumber: '0987654321',
        accountName: 'Ibrahim Musa',
      });

      expect(result.status).toBe('PENDING_REVIEW');

      const createCall = (prisma.adpOperator.create as jest.Mock).mock.calls[0][0];
      // studentIdDocPath should be null (not throw)
      expect(createCall.data.studentIdDocPath).toBeNull();
      // Should have a verification note about missing doc
      expect(createCall.data.studentVerificationNotes).toMatch(/No ID card uploaded/i);
    });

    it('M5: should reject a second PENDING-matric submission from the same userId', async () => {
      jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
        id: 'zone-1', name: 'NNPC',
      } as any);

      // For PENDING matric, the matric dedup check is SKIPPED entirely.
      // Only the userId-level check runs — and it must return an existing application.
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue({
        id: 'adp-existing',
        status: 'PENDING_REVIEW',
      });

      await expect(
        adpOperatorService.submitApplication('usr-duplicate-pending', {
          coverageZoneId: 'zone-1',
          fullName: 'Duplicate Student',
          // No matric — will be PENDING
          faculty: 'Science',
          department: 'Physics',
          academicLevel: '300L',
          phone: '08055554444',
          email: 'dup@unilesa.edu.ng',
          hostelName: 'Double Lodge',
          hostelAddress: 'NNPC Area',
          bankName: 'Zenith Bank',
          bankCode: '057',
          accountNumber: '2100000001',
          accountName: 'Duplicate Student',
        })
      ).rejects.toThrow(/already have an active or pending ADP application/i);
    });

    it('M5: getStudentDocumentSignedUrl should return null (not throw) when no doc path is set', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue({
        id: 'adp-no-doc-2',
        userId: 'usr-no-doc-2',
        studentIdDocPath: null,   // null — no document uploaded
        applicationReference: 'ADP-20261129-X0Y0',
        status: 'PENDING_REVIEW',
        studentVerificationStatus: 'PENDING',
        hostelVerificationStatus: 'PENDING',
        paymentVerificationStatus: 'PENDING',
        isActive: false,
      });

      const url = await adpOperatorService.getStudentDocumentSignedUrl('adp-no-doc-2', 'admin-officer-9');
      // Must return null — not throw, not crash admin portal
      expect(url).toBeNull();
    });
  });

  describe('4. Operational Portal & Multi-Track Verification', () => {
    const mockApp = {
      id: 'op-1',
      userId: 'student-user-1',
      applicationReference: 'ADP-20261127-TEST',
      fullName: 'Boluwatife Adeleke',
      status: 'PENDING_REVIEW',
      studentVerificationStatus: 'PENDING',
      hostelVerificationStatus: 'PENDING',
      paymentVerificationStatus: 'PENDING',
      isActive: false,
    };

    it('should prevent officers from verifying their own application', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue(mockApp);

      await expect(
        adpOperatorService.verifyTrack({
          operatorId: 'op-1',
          track: 'STUDENT',
          status: 'APPROVED',
          officerUserId: 'student-user-1', // Same as applicant!
        })
      ).rejects.toThrow(/cannot verify or approve your own application/i);
    });

    it('should verify an individual track and log verification history', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue(mockApp);
      (prisma.adpOperator.update as jest.Mock).mockResolvedValue({
        ...mockApp,
        studentVerificationStatus: 'APPROVED',
        status: 'UNDER_VERIFICATION',
      });
      (prisma.adpVerificationHistory.create as jest.Mock).mockResolvedValue({ id: 'hist-2' });

      await adpOperatorService.verifyTrack({
        operatorId: 'op-1',
        track: 'STUDENT',
        status: 'APPROVED',
        notes: 'Valid student ID confirmed against UNILESA registry',
        officerUserId: 'admin-officer-9',
      });

      expect(prisma.adpOperator.update).toHaveBeenCalledWith({
        where: { id: 'op-1' },
        data: expect.objectContaining({
          studentVerificationStatus: 'APPROVED',
          studentVerifiedBy: 'admin-officer-9',
          status: 'UNDER_VERIFICATION',
        }),
      });

      expect(prisma.adpVerificationHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          adpOperatorId: 'op-1',
          track: 'STUDENT',
          oldStatus: 'PENDING',
          newStatus: 'APPROVED',
          officerUserId: 'admin-officer-9',
        }),
      });
    });

    it('should reject activation if not all 3 tracks are approved', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue({
        ...mockApp,
        studentVerificationStatus: 'APPROVED',
        hostelVerificationStatus: 'PENDING', // Not yet approved
        paymentVerificationStatus: 'APPROVED',
      });

      await expect(
        adpOperatorService.approveAndActivateOperator({
          operatorId: 'op-1',
          officerUserId: 'admin-officer-9',
        })
      ).rejects.toThrow(/All three tracks.*must be APPROVED first/i);
    });

    it('should activate operator and assign AdpOperator role when all 3 tracks are approved', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue({
        ...mockApp,
        studentVerificationStatus: 'APPROVED',
        hostelVerificationStatus: 'APPROVED',
        paymentVerificationStatus: 'APPROVED',
      });

      (prisma.role.findUnique as jest.Mock).mockResolvedValue({
        id: 'role-adp-id',
        name: 'AdpOperator',
      });

      await adpOperatorService.approveAndActivateOperator({
        operatorId: 'op-1',
        officerUserId: 'admin-officer-9',
        notes: 'Final activation approved',
      });

      expect(prisma.adpOperator.update).toHaveBeenCalledWith({
        where: { id: 'op-1' },
        data: expect.objectContaining({
          status: 'APPROVED',
          isActive: true,
        }),
      });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'student-user-1' },
        data: { roleId: 'role-adp-id' },
      });
    });

    it('should suspend an active operator with mandatory reason and log in history', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue({
        ...mockApp,
        status: 'APPROVED',
        isActive: true,
      });

      await adpOperatorService.suspendOperator({
        operatorId: 'op-1',
        officerUserId: 'admin-officer-9',
        reason: 'Temporary semester examination leave',
      });

      expect(prisma.adpOperator.update).toHaveBeenCalledWith({
        where: { id: 'op-1' },
        data: expect.objectContaining({
          status: 'SUSPENDED',
          isActive: false,
          suspensionReason: 'Temporary semester examination leave',
        }),
      });
    });
  });
});
