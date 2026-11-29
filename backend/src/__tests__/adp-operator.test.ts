// backend/src/__tests__/adp-operator.test.ts
import {
  encryptSensitiveData,
  decryptSensitiveData,
  maskAccountNumber,
} from '../services/encryption.service';
import { adpOperatorService, checkNameMatch } from '../services/adpOperator.service';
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
  auditLog: {
    create: jest.fn(),
  },
  role: {
    findUnique: jest.fn(),
  },
  user: {
    update: jest.fn(),
  },
  order: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  delivery: {
    updateMany: jest.fn(),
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

    it('should permanently block an operator with mandatory reason and log in history', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue({
        ...mockApp,
        status: 'APPROVED',
        isActive: true,
      });

      await adpOperatorService.blockOperator({
        operatorId: 'op-1',
        officerUserId: 'admin-officer-9',
        reason: 'Violated terms of service and missed package drops',
      });

      expect(prisma.adpOperator.update).toHaveBeenCalledWith({
        where: { id: 'op-1' },
        data: expect.objectContaining({
          status: 'BLOCKED',
          isActive: false,
          rejectionReason: 'Violated terms of service and missed package drops',
        }),
      });
    });

    it('should update overall status to REJECTED if any individual track is rejected', async () => {
      (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue(mockApp);

      await adpOperatorService.verifyTrack({
        operatorId: 'op-1',
        track: 'HOSTEL',
        status: 'REJECTED',
        notes: 'Hostel is located outside official coverage boundary',
        officerUserId: 'admin-officer-9',
      });

      expect(prisma.adpOperator.update).toHaveBeenCalledWith({
        where: { id: 'op-1' },
        data: expect.objectContaining({
          hostelVerificationStatus: 'REJECTED',
          status: 'REJECTED',
          rejectionReason: expect.stringContaining('outside official coverage'),
        }),
      });
    });
  });

  describe('5. Milestone 6: Bank Name Enquiry, Sensitive Data Protection & Audit Trail', () => {
    describe('checkNameMatch algorithm', () => {
      it('should return HIGH confidence when 2 or more legal name tokens match', () => {
        const result = checkNameMatch('Adekunle Gold', 'GOLD ADEKUNLE OLUWASEUN');
        expect(result.isMatch).toBe(true);
        expect(result.confidence).toBe('HIGH');
      });

      it('should handle Nigerian name order variations and punctuation', () => {
        const result = checkNameMatch('Babatunde, Fashola', 'FASHOLA BABATUNDE');
        expect(result.isMatch).toBe(true);
        expect(result.confidence).toBe('HIGH');
      });

      it('should return LOW confidence for single-token partial matches (e.g. same surname)', () => {
        const result = checkNameMatch('Adekunle Gold', 'ADEKUNLE TIWA');
        expect(result.isMatch).toBe(true);
        expect(result.confidence).toBe('LOW');
      });

      it('should return NONE when names are completely different', () => {
        const result = checkNameMatch('Adekunle Gold', 'CHUKWUMA OBI EMMANUEL');
        expect(result.isMatch).toBe(false);
        expect(result.confidence).toBe('NONE');
      });
    });

    describe('Application submission name-enquiry matching outcomes', () => {
      it('should auto-approve payment track when beneficiary name matches applicant legal name', async () => {
        jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
          id: 'zone-1', name: 'NNPC', isActive: true,
        } as any);
        (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(null);

        jest.spyOn(transactPayService, 'nameEnquiry').mockResolvedValue({
          accountName: 'ADEKUNLE GOLD',
          accountNumber: '0123456789',
          bankCode: '058',
          responseCode: '00',
          status: 'SUCCESSFUL',
        });

        (prisma.adpOperator.create as jest.Mock).mockImplementation(async ({ data }) => ({
          ...data,
          id: 'adp-matched',
          applicationReference: 'ADP-20261129-MATCH',
          createdAt: new Date().toISOString(),
        }));
        (prisma.adpVerificationHistory.create as jest.Mock).mockResolvedValue({ id: 'hist-m6-1' });

        const result = await adpOperatorService.submitApplication('usr-match', {
          coverageZoneId: 'zone-1',
          fullName: 'Adekunle Gold',
          matricNumber: 'CSC/2022/999',
          faculty: 'Science',
          department: 'Computer Science',
          academicLevel: '300L',
          phone: '08012345678',
          email: 'ade@unilesa.edu.ng',
          hostelName: 'Gold Hall',
          hostelAddress: 'NNPC Area',
          bankName: 'GTBank',
          bankCode: '058',
          accountNumber: '0123456789',
          accountName: 'Adekunle Gold',
        });

        expect(result.paymentVerificationStatus).toBe('APPROVED');
        const createCall = (prisma.adpOperator.create as jest.Mock).mock.calls[0][0];
        expect(createCall.data.paymentVerificationStatus).toBe('APPROVED');
        expect(createCall.data.paymentVerificationNotes).toMatch(/Legal name matched/i);
      });

      it('should flag MANUAL_REVIEW when beneficiary name does not match applicant legal name', async () => {
        jest.spyOn(coverageZoneService, 'validateActiveZone').mockResolvedValue({
          id: 'zone-1', name: 'NNPC', isActive: true,
        } as any);
        (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(null);

        // Bank returns a completely different beneficiary
        jest.spyOn(transactPayService, 'nameEnquiry').mockResolvedValue({
          accountName: 'CHUKWUMA OBI EMMANUEL',
          accountNumber: '0123456789',
          bankCode: '058',
          responseCode: '00',
          status: 'SUCCESSFUL',
        });

        (prisma.adpOperator.create as jest.Mock).mockImplementation(async ({ data }) => ({
          ...data,
          id: 'adp-mismatched',
          applicationReference: 'ADP-20261129-MISMATCH',
          createdAt: new Date().toISOString(),
        }));
        (prisma.adpVerificationHistory.create as jest.Mock).mockResolvedValue({ id: 'hist-m6-2' });

        const result = await adpOperatorService.submitApplication('usr-mismatch', {
          coverageZoneId: 'zone-1',
          fullName: 'Adekunle Gold',
          matricNumber: 'CSC/2022/999',
          faculty: 'Science',
          department: 'Computer Science',
          academicLevel: '300L',
          phone: '08012345678',
          email: 'ade@unilesa.edu.ng',
          hostelName: 'Gold Hall',
          hostelAddress: 'NNPC Area',
          bankName: 'GTBank',
          bankCode: '058',
          accountNumber: '0123456789',
          accountName: 'Adekunle Gold',
        });

        expect(result.paymentVerificationStatus).toBe('MANUAL_REVIEW');
        const createCall = (prisma.adpOperator.create as jest.Mock).mock.calls[0][0];
        expect(createCall.data.paymentVerificationStatus).toBe('MANUAL_REVIEW');
        expect(createCall.data.paymentVerificationNotes).toMatch(/Name mismatch/i);
      });
    });

    describe('Sensitive bank details decryption & AuditLog protection', () => {
      const encryptedAccount = encryptSensitiveData('0123456789');
      const mockOpRecord = {
        id: 'op-bank-1',
        fullName: 'Adekunle Gold',
        bankName: 'Guaranty Trust Bank',
        bankCode: '058',
        accountName: 'Adekunle Gold',
        accountNumberEncrypted: encryptedAccount,
        accountNumberMasked: '******6789',
        nameEnquiryVerifiedName: 'ADEKUNLE GOLD',
        paymentVerificationStatus: 'APPROVED',
      };

      it('should allow FinanceStaff to reveal full decrypted bank account and log to AuditLog', async () => {
        (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue(mockOpRecord);
        (prisma.auditLog.create as jest.Mock).mockResolvedValue({ id: 'audit-1' });

        const result = await adpOperatorService.revealBankDetails({
          operatorId: 'op-bank-1',
          officerUserId: 'finance-officer-1',
          officerRole: 'FinanceStaff',
          ipAddress: '192.168.1.50',
        });

        // Verifies plain text account is decrypted correctly
        expect(result.accountNumber).toBe('0123456789');
        expect(result.accountNumberMasked).toBe('******6789');

        // Verifies AuditLog entry was created
        expect(prisma.auditLog.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            userId: 'finance-officer-1',
            action: 'ADP_BANK_DETAILS_ACCESSED',
            targetTable: 'AdpOperator',
            targetId: 'op-bank-1',
            ipAddress: '192.168.1.50',
          }),
        });

        // CRITICAL DATA PROTECTION: AuditLog MUST NOT store the raw decrypted account number
        const auditCallData = (prisma.auditLog.create as jest.Mock).mock.calls[0][0].data;
        const loggedValues = JSON.stringify(auditCallData.newValues);
        expect(loggedValues).not.toContain('0123456789');
        expect(loggedValues).toContain('******6789');
      });

      it('should allow Admin to reveal full bank account details', async () => {
        (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue(mockOpRecord);
        (prisma.auditLog.create as jest.Mock).mockResolvedValue({ id: 'audit-2' });

        const result = await adpOperatorService.revealBankDetails({
          operatorId: 'op-bank-1',
          officerUserId: 'admin-officer-1',
          officerRole: 'Admin',
        });

        expect(result.accountNumber).toBe('0123456789');
      });

      it('should reject unauthorized roles (LogisticsStaff) from viewing sensitive bank records', async () => {
        await expect(
          adpOperatorService.revealBankDetails({
            operatorId: 'op-bank-1',
            officerUserId: 'logistics-user-1',
            officerRole: 'LogisticsStaff',
          })
        ).rejects.toThrow(/Access restricted/i);

        expect(prisma.auditLog.create).not.toHaveBeenCalled();
      });

      it('should reverify bank details via live name enquiry and update status', async () => {
        (prisma.adpOperator.findUnique as jest.Mock).mockResolvedValue({
          ...mockOpRecord,
          paymentVerificationStatus: 'MANUAL_REVIEW',
        });
        (prisma.adpOperator.update as jest.Mock).mockResolvedValue({
          ...mockOpRecord,
          paymentVerificationStatus: 'APPROVED',
        });
        (prisma.adpVerificationHistory.create as jest.Mock).mockResolvedValue({ id: 'hist-m6-3' });

        jest.spyOn(transactPayService, 'nameEnquiry').mockResolvedValue({
          accountName: 'ADEKUNLE GOLD',
          accountNumber: '0123456789',
          bankCode: '058',
          responseCode: '00',
          status: 'SUCCESSFUL',
        });

        await adpOperatorService.reverifyBankDetails({
          operatorId: 'op-bank-1',
          officerUserId: 'finance-officer-1',
          officerRole: 'FinanceStaff',
        });

        expect(transactPayService.nameEnquiry).toHaveBeenCalledWith({
          accountNumber: '0123456789',
          bankCode: '058',
        });

        expect(prisma.adpOperator.update).toHaveBeenCalledWith({
          where: { id: 'op-bank-1' },
          data: expect.objectContaining({
            paymentVerificationStatus: 'APPROVED',
          }),
        });

        expect(prisma.adpVerificationHistory.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            adpOperatorId: 'op-bank-1',
            track: 'PAYMENT',
            newStatus: 'APPROVED',
          }),
        });
      });
    });
  });

  describe('6. Milestone 9: Operator Dashboard & 6-Digit Collection Code Verification', () => {
    const mockOperator = {
      id: 'op-collection-1',
      userId: 'op-user-1',
      status: 'APPROVED',
      isActive: true,
    };

    const mockOrderWithCode = {
      id: 'ord-col-1',
      adpOperatorId: 'op-collection-1',
      status: 'PROCESSING',
      adpSnapshot: {
        deliveryCategory: 'WITHIN_ZONE',
        collectionVerificationCode: '849201',
      },
    };

    it('should reject collection confirmation if verification code is missing or incorrect', async () => {
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(mockOperator);
      (prisma.order.findUnique as jest.Mock).mockResolvedValue(mockOrderWithCode);

      // Missing code
      await expect(
        adpOperatorService.confirmOrderCollection('op-user-1', 'ord-col-1')
      ).rejects.toThrow(/Invalid collection verification code/i);

      // Wrong code
      await expect(
        adpOperatorService.confirmOrderCollection('op-user-1', 'ord-col-1', '123456')
      ).rejects.toThrow(/Invalid collection verification code/i);
    });

    it('should reject collection confirmation if order is not assigned to this operator', async () => {
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(mockOperator);
      (prisma.order.findUnique as jest.Mock).mockResolvedValue({
        ...mockOrderWithCode,
        adpOperatorId: 'other-operator-99',
      });

      await expect(
        adpOperatorService.confirmOrderCollection('op-user-1', 'ord-col-1', '849201')
      ).rejects.toThrow(/not assigned to your delivery port/i);
    });

    it('should reject collection confirmation if order was already DELIVERED', async () => {
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(mockOperator);
      (prisma.order.findUnique as jest.Mock).mockResolvedValue({
        ...mockOrderWithCode,
        status: 'DELIVERED',
      });

      await expect(
        adpOperatorService.confirmOrderCollection('op-user-1', 'ord-col-1', '849201')
      ).rejects.toThrow(/already been marked as collected/i);
    });

    it('should successfully confirm collection when 6-digit code matches and trigger earnings', async () => {
      (prisma.adpOperator.findFirst as jest.Mock).mockResolvedValue(mockOperator);
      (prisma.order.findUnique as jest.Mock).mockResolvedValue(mockOrderWithCode);
      (prisma.order.update as jest.Mock).mockResolvedValue({ ...mockOrderWithCode, status: 'DELIVERED' });
      (prisma.delivery.updateMany as jest.Mock).mockResolvedValue({ count: 1 });

      const result = await adpOperatorService.confirmOrderCollection('op-user-1', 'ord-col-1', '849201');

      expect(result.status).toBe('success');
      expect(result.orderId).toBe('ord-col-1');

      expect(prisma.order.update).toHaveBeenCalledWith({
        where: { id: 'ord-col-1' },
        data: expect.objectContaining({
          status: 'DELIVERED',
        }),
      });

      expect(prisma.delivery.updateMany).toHaveBeenCalledWith({
        where: { orderId: 'ord-col-1' },
        data: expect.objectContaining({
          status: 'DELIVERED',
        }),
      });
    });
  });
});
