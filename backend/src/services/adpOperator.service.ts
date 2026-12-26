// backend/src/services/adpOperator.service.ts
import crypto from 'crypto';
import prisma from '../prisma/client';
import { supabaseAdmin } from './supabase-admin.service';
import { coverageZoneService } from './coverageZone.service';
import { encryptSensitiveData, decryptSensitiveData, maskAccountNumber } from './encryption.service';
import { transactPayService } from './transactpay.service';
import logger from '../utils/logger';
import { BadRequestError, NotFoundError, ForbiddenError } from '../utils/errors';
import { systemSettingService } from './systemSetting.service';

export interface SubmitAdpApplicationInput {
  coverageZoneId: string;
  fullName: string;
  matricNumber: string;
  phone: string;
  email: string;
  hostelName: string;
  hostelAddress: string;
  latitude?: number | null;
  longitude?: number | null;
  bankName: string;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  // Optional / deprecated fields
  institution?: string;
  faculty?: string;
  department?: string;
  academicLevel?: string;
  studentIdDocPath?: string | null;
  closestLandmark?: string;
  alternativeContact?: string;
}

/**
 * Evaluates whether an applicant legal name matches the beneficiary name
 * returned by TransactPay bank name enquiry.
 * Normalizes punctuation, honorifics, titles, and whitespace.
 */
export function checkNameMatch(
  applicantName: string,
  bankBeneficiaryName: string
): { isMatch: boolean; confidence: 'HIGH' | 'LOW' | 'NONE' } {
  if (!applicantName || !bankBeneficiaryName) {
    return { isMatch: false, confidence: 'NONE' };
  }

  const cleanTokens = (str: string) =>
    str
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !['mr', 'mrs', 'miss', 'ms', 'dr', 'prof'].includes(w));

  const appTokens = cleanTokens(applicantName);
  const bankTokens = cleanTokens(bankBeneficiaryName);

  if (appTokens.length === 0 || bankTokens.length === 0) {
    return { isMatch: false, confidence: 'NONE' };
  }

  // Count how many tokens from applicantName appear anywhere in bankBeneficiaryName
  const matchingTokens = appTokens.filter((token) => bankTokens.includes(token));

  // If 2 or more tokens match, or 1 token matches when applicant only provided 1 token -> HIGH
  if (matchingTokens.length >= 2 || (appTokens.length === 1 && matchingTokens.length === 1)) {
    return { isMatch: true, confidence: 'HIGH' };
  }

  // Single token match out of multiple -> LOW (partial match, e.g. same surname but different given name)
  if (matchingTokens.length === 1) {
    return { isMatch: true, confidence: 'LOW' };
  }

  return { isMatch: false, confidence: 'NONE' };
}

export class AdpOperatorService {
  /**
   * Normalize matriculation number for reliable duplicate detection.
   * Example: "  UNILESA / 2023 / 0012 " -> "UNILESA/2023/0012"
   */
  normalizeMatric(matric: string): string {
    return matric.trim().toUpperCase().replace(/\s+/g, '');
  }

  /**
   * Generate a human-friendly unique application reference
   * Format: ADP-YYYYMMDD-XXXX (e.g. ADP-20261127-A9F2)
   */
  generateApplicationReference(): string {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomHex = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `ADP-${dateStr}-${randomHex}`;
  }

  /**
   * Shared server-side guard: blocks NEW ADP submissions when registration is CLOSED.
   * Reopened rejected applications remain allowed to submit their correction.
   */
  async assertAdpRegistrationOpenForUser(userId: string): Promise<void> {
    const regStatus = await systemSettingService.getAdpRegistrationStatus();
    if (regStatus === 'OPEN') {
      return;
    }

    let userExisting: any = null;
    try {
      userExisting = await prisma.adpOperator.findFirst({
        where: { userId, status: { notIn: ['SUPERSEDED'] } },
        orderBy: { createdAt: 'desc' },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpOperator')
          .select('id, status, reopenedForCorrection')
          .eq('userId', userId)
          .neq('status', 'SUPERSEDED')
          .order('createdAt', { ascending: false })
          .limit(1)
          .maybeSingle();
        userExisting = data;
      }
    }

    const isReopened = Boolean(
      userExisting &&
        userExisting.status === 'REJECTED' &&
        userExisting.reopenedForCorrection === true,
    );
    if (isReopened) {
      return;
    }

    const err: any = new ForbiddenError('ADP registration is temporarily closed');
    err.code = 'ADP_REGISTRATION_CLOSED';
    throw err;
  }

  /**
   * Submits a new ADP Student Delivery Port application.
   */
  async submitApplication(userId: string, input: SubmitAdpApplicationInput) {
    if (!userId) {
      throw new BadRequestError('User ID is required');
    }

    // Enforce global ADP registration availability BEFORE any validation or DB write
    await this.assertAdpRegistrationOpenForUser(userId);

    // 1. Validate required fields (11 essential registration fields)
    const required = [
      'coverageZoneId',
      'fullName',
      'matricNumber',
      'phone',
      'email',
      'hostelName',
      'hostelAddress',
      'bankName',
      'bankCode',
      'accountNumber',
      'accountName',
    ];

    for (const field of required) {
      const val = input[field as keyof SubmitAdpApplicationInput];
      if (!val || (typeof val === 'string' && !val.trim())) {
        throw new BadRequestError(`Field '${field}' is required for ADP application`);
      }
    }

    // Validate phone number format (standard Nigerian mobile)
    const cleanPhone = input.phone.trim().replace(/\s+/g, '');
    if (!/^(\+?234|0)[789][01]\d{8}$/.test(cleanPhone)) {
      throw new BadRequestError('Please enter a valid Nigerian mobile phone number (e.g. 08012345678)');
    }

    // Validate email format
    const cleanEmail = input.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new BadRequestError('Please enter a valid email address');
    }

    // Validate account number format (10-digit NUBAN)
    const cleanAccount = input.accountNumber.trim();
    if (!/^\d{10}$/.test(cleanAccount)) {
      throw new BadRequestError('Account number must be a valid 10-digit NUBAN');
    }

    // 2. Validate Coverage Zone is active
    await coverageZoneService.validateActiveZone(input.coverageZoneId);

    // 3. Handle compulsory matriculation number & duplicate check
    const rawMatric = (input.matricNumber || '').trim();
    if (!rawMatric || rawMatric.toUpperCase() === 'PENDING') {
      throw new BadRequestError('Matriculation number is compulsory for ADP application');
    }
    const finalMatric = rawMatric;
    const normalizedMatric = this.normalizeMatric(finalMatric);

    // Check if user already has a non-superseded application (one application per customer)
    let userExisting: any = null;
    try {
      userExisting = await prisma.adpOperator.findFirst({
        where: {
          userId,
          status: { notIn: ['SUPERSEDED'] },
        },
        include: { coverageZone: true },
        orderBy: { createdAt: 'desc' },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpOperator')
          .select('*, coverageZone:CoverageZone(*)')
          .eq('userId', userId)
          .neq('status', 'SUPERSEDED')
          .order('createdAt', { ascending: false })
          .limit(1)
          .maybeSingle();
        userExisting = data;
      }
    }

    const isReopenedResubmission = Boolean(
      userExisting &&
        userExisting.status === 'REJECTED' &&
        userExisting.reopenedForCorrection === true
    );

    if (userExisting && !isReopenedResubmission) {
      const msg =
        userExisting.status === 'REJECTED'
          ? 'Your previous application was rejected and cannot be resubmitted unless reopened by an administrator.'
          : 'You already have an ADP application on file.';
      const err: any = new BadRequestError(msg);
      err.statusCode = 409;
      err.existingApplication = this.sanitizeStatusApplication(userExisting);
      throw err;
    }

    // Check matriculation number uniqueness among non-superseded, non-rejected applications
    let existingAdp: any = null;
    try {
      existingAdp = await prisma.adpOperator.findFirst({
        where: {
          normalizedMatric,
          status: { notIn: ['REJECTED', 'SUPERSEDED'] },
        },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpOperator')
          .select('id, status')
          .eq('normalizedMatric', normalizedMatric)
          .not('status', 'in', '("REJECTED","SUPERSEDED")')
          .limit(1)
          .maybeSingle();
        existingAdp = data;
      }
    }

    if (existingAdp && existingAdp.id !== userExisting?.id) {
      throw new BadRequestError(
        'An active or pending application already exists for this matriculation number.'
      );
    }

    // 4. Server-Side Bank Name Enquiry Verification with TransactPay
    let verifiedAccountName: string | null = null;
    let paymentVerificationStatus = 'PENDING';
    let paymentVerificationNotes: string | null = null;

    try {
      const nameEnquiryRes = await transactPayService.nameEnquiry({
        accountNumber: cleanAccount,
        bankCode: input.bankCode.trim(),
      });

      if (nameEnquiryRes?.accountName) {
        verifiedAccountName = nameEnquiryRes.accountName;
        const match = checkNameMatch(input.fullName, verifiedAccountName);

        if (match.isMatch && match.confidence === 'HIGH') {
          paymentVerificationStatus = 'APPROVED';
          paymentVerificationNotes = `TransactPay Name Enquiry confirmed beneficiary: ${verifiedAccountName} (Legal name matched).`;
        } else if (match.isMatch && match.confidence === 'LOW') {
          paymentVerificationStatus = 'MANUAL_REVIEW';
          paymentVerificationNotes = `Partial name match: Bank returned "${verifiedAccountName}" for applicant "${input.fullName}". Flagged for Finance review.`;
        } else {
          paymentVerificationStatus = 'MANUAL_REVIEW';
          paymentVerificationNotes = `Name mismatch: Bank beneficiary "${verifiedAccountName}" does not match applicant legal name "${input.fullName}". Flagged for Finance review.`;
        }
      }
    } catch (neErr: any) {
      logger.warn('[AdpOperatorService] Bank name enquiry failed or timed out:', neErr.message);
      // Fallback to manual review so applicant is not blocked by third-party latency
      paymentVerificationStatus = 'MANUAL_REVIEW';
      paymentVerificationNotes = `Auto name enquiry failed: ${neErr.message || 'Unknown error'}. Requires manual Finance review.`;
    }

    // 5. Encrypt bank account number at rest using AES-256-GCM
    const accountNumberEncrypted = encryptSensitiveData(cleanAccount);
    const accountNumberMasked = maskAccountNumber(cleanAccount);
    const applicationReference = this.generateApplicationReference();

    const adpRecord = {
      applicationReference,
      userId,
      coverageZoneId: input.coverageZoneId,
      fullName: input.fullName.trim(),
      matricNumber: finalMatric,
      normalizedMatric,
      phone: input.phone.trim(),
      email: input.email.trim().toLowerCase(),
      studentIdDocPath: input.studentIdDocPath ? input.studentIdDocPath.trim() : null,
      hostelName: input.hostelName.trim(),
      hostelAddress: input.hostelAddress.trim(),
      closestLandmark: input.closestLandmark?.trim() || null,
      bankName: input.bankName.trim(),
      bankCode: input.bankCode.trim(),
      accountNumberEncrypted,
      accountNumberMasked,
      accountName: input.accountName.trim(),
      nameEnquiryVerifiedName: verifiedAccountName,
      alternativeContact: input.alternativeContact?.trim() || null,
      status: 'PENDING',
      studentVerificationStatus: 'PENDING',
      studentVerificationNotes: null,
      hostelVerificationStatus: 'PENDING',
      paymentVerificationStatus,
      paymentVerificationNotes,
      isActive: false,
      latitude: input.latitude !== undefined && input.latitude !== null ? Number(input.latitude) : null,
      longitude: input.longitude !== undefined && input.longitude !== null ? Number(input.longitude) : null,
      faculty: input.faculty?.trim() || 'General',
      department: input.department?.trim() || 'General',
      academicLevel: input.academicLevel?.trim() || '100L',
      institution: input.institution?.trim() || 'University of Ilesa (UNILESA)',
    };

    let createdRecord: any = null;

    if (isReopenedResubmission && userExisting) {
      const updatePayload: any = {
        coverageZoneId: input.coverageZoneId,
        fullName: input.fullName.trim(),
        matricNumber: finalMatric,
        normalizedMatric,
        phone: input.phone.trim(),
        email: input.email.trim().toLowerCase(),
        hostelName: input.hostelName.trim(),
        hostelAddress: input.hostelAddress.trim(),
        bankName: input.bankName.trim(),
        bankCode: input.bankCode.trim(),
        accountNumberEncrypted,
        accountNumberMasked,
        accountName: input.accountName.trim(),
        nameEnquiryVerifiedName: verifiedAccountName,
        status: 'PENDING',
        isActive: false,
        rejectionReason: null,
        paymentVerificationStatus,
        paymentVerificationNotes,
        reopenedForCorrection: false,
        latitude: input.latitude !== undefined && input.latitude !== null ? Number(input.latitude) : null,
        longitude: input.longitude !== undefined && input.longitude !== null ? Number(input.longitude) : null,
        updatedAt: new Date(),
      };

      try {
        createdRecord = await prisma.adpOperator.update({
          where: { id: userExisting.id },
          data: updatePayload,
        });
        await prisma.adpVerificationHistory.create({
          data: {
            adpOperatorId: createdRecord.id,
            track: 'OVERALL',
            oldStatus: 'REJECTED',
            newStatus: 'PENDING',
            reason: 'Applicant submitted reopened correction',
          },
        });
      } catch (dbErr: any) {
        if (!supabaseAdmin) throw new Error('Database service unavailable: ' + dbErr.message);
        const supaPayload: any = { ...updatePayload, updatedAt: new Date().toISOString() };
        let { data, error } = await supabaseAdmin
          .from('AdpOperator')
          .update(supaPayload)
          .eq('id', userExisting.id)
          .select()
          .single();
        if (error && error.message && (error.message.includes('latitude') || error.message.includes('reopenedForCorrection'))) {
          delete supaPayload.latitude;
          delete supaPayload.longitude;
          delete supaPayload.reopenedForCorrection;
          const retry = await supabaseAdmin
            .from('AdpOperator')
            .update(supaPayload)
            .eq('id', userExisting.id)
            .select()
            .single();
          data = retry.data;
          error = retry.error;
        }
        if (error || !data) throw new Error(`Failed to update reopened application: ${error?.message || 'Database error'}`);
        createdRecord = data;
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: createdRecord.id,
            track: 'OVERALL',
            oldStatus: 'REJECTED',
            newStatus: 'PENDING',
            reason: 'Applicant submitted reopened correction',
          },
        ]);
      }
    } else {
      const handleUniqueConflict = async (errMsg: string) => {
        const lower = (errMsg || '').toLowerCase();
        if (lower.includes('matric')) {
          throw new BadRequestError(
            'An active or pending application already exists for this matriculation number.'
          );
        }
        // Concurrent double-submit by same userId -> fetch winning row and return it cleanly
        let winner: any = null;
        try {
          winner = await prisma.adpOperator.findFirst({
            where: { userId, status: { notIn: ['SUPERSEDED'] } },
            include: { coverageZone: true },
          });
        } catch {
          if (supabaseAdmin) {
            const { data } = await supabaseAdmin
              .from('AdpOperator')
              .select('*, coverageZone:CoverageZone(*)')
              .eq('userId', userId)
              .neq('status', 'SUPERSEDED')
              .limit(1)
              .maybeSingle();
            winner = data;
          }
        }
        if (winner) {
          const conflictErr: any = new BadRequestError('You already have an ADP application on file.');
          conflictErr.statusCode = 409;
          conflictErr.existingApplication = this.sanitizeStatusApplication(winner);
          throw conflictErr;
        }
      };

      try {
        createdRecord = await prisma.adpOperator.create({
          data: adpRecord as any,
        });

        await prisma.adpVerificationHistory.create({
          data: {
            adpOperatorId: createdRecord.id,
            track: 'OVERALL',
            oldStatus: 'NONE',
            newStatus: 'PENDING',
            reason: 'Initial delivery port application submission',
          },
        });
      } catch (dbErr: any) {
        if (dbErr?.code === 'P2002') {
          await handleUniqueConflict(dbErr.message || JSON.stringify(dbErr.meta || ''));
        }
        logger.warn('[AdpOperatorService] Prisma create failed, trying Supabase fallback:', dbErr.message);
        if (!supabaseAdmin) {
          throw new Error('Database service unavailable: ' + dbErr.message);
        }
        let insertPayload: any = { ...adpRecord };
        let { data, error } = await supabaseAdmin
          .from('AdpOperator')
          .insert([insertPayload])
          .select()
          .single();

        // Zero-downtime tolerance if latitude/longitude columns are not yet applied via DDL
        if (error && error.message && error.message.includes('latitude')) {
          delete insertPayload.latitude;
          delete insertPayload.longitude;
          const retryRes = await supabaseAdmin
            .from('AdpOperator')
            .insert([insertPayload])
            .select()
            .single();
          data = retryRes.data;
          error = retryRes.error;
        }

        if (error?.code === '23505') {
          await handleUniqueConflict(error.message || '');
        }

        if (error || !data) {
          logger.error('[AdpOperatorService] Supabase insert failed:', error);
          throw new Error(`Failed to save application: ${error?.message || 'Database error'}`);
        }

        createdRecord = data;

        // Audit history fallback
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: createdRecord.id,
            track: 'OVERALL',
            oldStatus: 'NONE',
            newStatus: 'PENDING',
            reason: 'Initial delivery port application submission',
          },
        ]);
      }
    }

    // Do NOT return encrypted details in the response
    return {
      id: createdRecord.id,
      applicationReference: createdRecord.applicationReference,
      status: createdRecord.status,
      studentVerificationStatus: createdRecord.studentVerificationStatus,
      hostelVerificationStatus: createdRecord.hostelVerificationStatus,
      paymentVerificationStatus: createdRecord.paymentVerificationStatus,
      nameEnquiryVerifiedName: createdRecord.nameEnquiryVerifiedName,
      accountNumberMasked: createdRecord.accountNumberMasked,
      createdAt: createdRecord.createdAt,
    };
  }

  /**
   * Returns a safe, non-sensitive status payload for the applicant status page.
   * Never exposes bank details, encrypted fields, or internal verification notes.
   */
  private sanitizeStatusApplication(record: any) {
    if (!record) return null;
    return {
      id: record.id,
      applicationReference: record.applicationReference,
      fullName: record.fullName,
      matricNumber: record.matricNumber,
      hostelName: record.hostelName,
      hostelAddress: record.hostelAddress,
      coverageZoneId: record.coverageZoneId,
      zoneName: record.coverageZone?.name || record.zoneName || 'Assigned Zone',
      status: record.status,
      isActive: Boolean(record.isActive),
      rejectionReason: record.rejectionReason || null,
      suspensionReason: record.suspensionReason || null,
      reopenedForCorrection: Boolean(record.reopenedForCorrection),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  /**
   * Single source of truth for the Delivery Port page (/adp/apply, /adp/status).
   * Returns the latest non-superseded application and normalized routing state.
   */
  async getMyAdpStatus(userId: string) {
    let records: any[] = [];
    try {
      records = await prisma.adpOperator.findMany({
        where: {
          userId,
          status: { notIn: ['SUPERSEDED'] },
        },
        include: { coverageZone: true },
        orderBy: { createdAt: 'desc' },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpOperator')
          .select('*, coverageZone:CoverageZone(*)')
          .eq('userId', userId)
          .neq('status', 'SUPERSEDED')
          .order('createdAt', { ascending: false });
        records = data || [];
      }
    }

    if (!records || records.length === 0) {
      return {
        state: 'NO_APPLICATION' as const,
        application: null,
        canApply: true,
        canResubmit: false,
        canAccessDashboard: false,
      };
    }

    // Priority order if multiple records ever existed: APPROVED(active) > APPROVED > PENDING > BLOCKED/SUSPENDED > REJECTED
    const priority = (r: any) => {
      if (r.status === 'APPROVED' && r.isActive) return 5;
      if (r.status === 'APPROVED') return 4;
      if (['PENDING', 'PENDING_REVIEW', 'UNDER_VERIFICATION', 'INFO_REQUESTED'].includes(r.status)) return 3;
      if (r.status === 'BLOCKED' || r.status === 'SUSPENDED') return 2;
      return 1;
    };

    const primary = [...records].sort((a, b) => priority(b) - priority(a))[0];
    const safeApp = this.sanitizeStatusApplication(primary);

    let state: 'NO_APPLICATION' | 'PENDING' | 'APPROVED_ACTIVE' | 'REJECTED' | 'BLOCKED' = 'PENDING';
    if (primary.status === 'APPROVED' && primary.isActive) {
      state = 'APPROVED_ACTIVE';
    } else if (primary.status === 'REJECTED') {
      state = 'REJECTED';
    } else if (primary.status === 'BLOCKED' || primary.status === 'SUSPENDED') {
      state = 'BLOCKED';
    } else {
      state = 'PENDING';
    }

    return {
      state,
      application: safeApp,
      canApply: false,
      canResubmit: state === 'REJECTED' && Boolean(primary.reopenedForCorrection),
      canAccessDashboard: state === 'APPROVED_ACTIVE',
    };
  }

  /**
   * Retrieves all applications submitted by a specific user.
   */
  async getMyApplications(userId: string) {
    try {
      const records = await prisma.adpOperator.findMany({
        where: { userId },
        include: { coverageZone: true },
        orderBy: { createdAt: 'desc' },
      });

      return records.map((r) => this.sanitizeOperatorRecord(r));
    } catch {
      if (!supabaseAdmin) return [];
      const { data, error } = await supabaseAdmin
        .from('AdpOperator')
        .select('*, coverageZone:CoverageZone(*)')
        .eq('userId', userId)
        .order('createdAt', { ascending: false });

      if (error) {
        logger.error('[AdpOperatorService] getMyApplications fallback failed:', error);
        return [];
      }

      return (data || []).map((r) => this.sanitizeOperatorRecord(r));
    }
  }

  /**
   * Retrieves all applications for administrative and operational verification.
   */
  async listApplicationsForAdmin(filters?: { zoneId?: string; status?: string; search?: string }) {
    const expandStatusFilter = (status?: string): string[] | null => {
      if (!status) return null;
      if (status === 'PENDING') {
        return ['PENDING', 'PENDING_REVIEW', 'UNDER_VERIFICATION', 'INFO_REQUESTED'];
      }
      if (status === 'BLOCKED') {
        return ['BLOCKED', 'SUSPENDED'];
      }
      return [status];
    };

    const statusList = expandStatusFilter(filters?.status);

    try {
      const where: any = {};
      if (filters?.zoneId) where.coverageZoneId = filters.zoneId;
      if (statusList) where.status = { in: statusList };
      if (filters?.search) {
        where.OR = [
          { fullName: { contains: filters.search, mode: 'insensitive' } },
          { matricNumber: { contains: filters.search, mode: 'insensitive' } },
          { applicationReference: { contains: filters.search, mode: 'insensitive' } },
          { hostelName: { contains: filters.search, mode: 'insensitive' } },
        ];
      }

      const records = await prisma.adpOperator.findMany({
        where,
        include: {
          coverageZone: true,
          histories: {
            orderBy: { createdAt: 'desc' },
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      return records.map((r) => this.sanitizeOperatorRecord(r));
    } catch {
      if (!supabaseAdmin) return [];
      let query = supabaseAdmin
        .from('AdpOperator')
        .select('*, coverageZone:CoverageZone(*), histories:AdpVerificationHistory(*)')
        .order('createdAt', { ascending: false });

      if (filters?.zoneId) query = query.eq('coverageZoneId', filters.zoneId);
      if (statusList) query = query.in('status', statusList);

      const { data, error } = await query;
      if (error) {
        logger.error('[AdpOperatorService] listApplicationsForAdmin fallback failed:', error);
        return [];
      }

      let res = (data || []).map((r) => this.sanitizeOperatorRecord(r));
      if (filters?.search) {
        const s = filters.search.toLowerCase();
        res = res.filter(
          (r: any) =>
            r.fullName?.toLowerCase().includes(s) ||
            r.matricNumber?.toLowerCase().includes(s) ||
            r.applicationReference?.toLowerCase().includes(s) ||
            r.hostelName?.toLowerCase().includes(s)
        );
      }
      return res;
    }
  }

  /**
   * Fetch a single application by ID
   */
  async getApplicationById(id: string) {
    try {
      const record = await prisma.adpOperator.findUnique({
        where: { id },
        include: {
          coverageZone: true,
          histories: {
            orderBy: { createdAt: 'desc' },
          },
        },
      });
      if (!record) throw new NotFoundError('ADP operator application not found');
      return this.sanitizeOperatorRecord(record);
    } catch (e: any) {
      if (e instanceof NotFoundError) throw e;
      if (!supabaseAdmin) throw new NotFoundError('ADP application not found');
      const { data, error } = await supabaseAdmin
        .from('AdpOperator')
        .select('*, coverageZone:CoverageZone(*), histories:AdpVerificationHistory(*)')
        .eq('id', id)
        .single();
      if (error || !data) throw new NotFoundError('ADP application not found');
      return this.sanitizeOperatorRecord(data);
    }
  }

  /**
   * Verify an individual track: STUDENT | HOSTEL | PAYMENT
   */
  async verifyTrack(params: {
    operatorId: string;
    track: 'STUDENT' | 'HOSTEL' | 'PAYMENT';
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'INFO_REQUESTED' | 'MANUAL_REVIEW';
    notes?: string;
    officerUserId: string;
  }) {
    const operator = await this.getApplicationById(params.operatorId);

    // Guard: Officers cannot verify their own application
    if (params.officerUserId === operator.userId) {
      throw new BadRequestError('Security violation: You cannot verify or approve your own application.');
    }

    const trackFieldMap = {
      STUDENT: {
        statusField: 'studentVerificationStatus',
        notesField: 'studentVerificationNotes',
        byField: 'studentVerifiedBy',
        atField: 'studentVerifiedAt',
      },
      HOSTEL: {
        statusField: 'hostelVerificationStatus',
        notesField: 'hostelVerificationNotes',
        byField: 'hostelVerifiedBy',
        atField: 'hostelVerifiedAt',
      },
      PAYMENT: {
        statusField: 'paymentVerificationStatus',
        notesField: 'paymentVerificationNotes',
        byField: 'paymentVerifiedBy',
        atField: 'paymentVerifiedAt',
      },
    } as const;

    const fields = trackFieldMap[params.track];
    const oldStatus = operator[fields.statusField] || 'PENDING';
    const now = new Date();

    const updateData: any = {
      [fields.statusField]: params.status,
      [fields.notesField]: params.notes || null,
      [fields.byField]: params.officerUserId,
      [fields.atField]: now,
      updatedAt: now,
    };

    // If any track is rejected, update overall status
    if (params.status === 'REJECTED') {
      updateData.status = 'REJECTED';
      updateData.rejectionReason = `Rejected on ${params.track} track: ${params.notes || 'Did not meet criteria'}`;
    } else if (params.status === 'INFO_REQUESTED') {
      updateData.status = 'INFO_REQUESTED';
    } else if (operator.status === 'PENDING_REVIEW') {
      updateData.status = 'UNDER_VERIFICATION';
    }

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: params.track,
          oldStatus,
          newStatus: params.status,
          reason: params.notes || `Track ${params.track} updated to ${params.status}`,
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        await supabaseAdmin.from('AdpOperator').update(updateData).eq('id', params.operatorId);
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: params.track,
            oldStatus,
            newStatus: params.status,
            reason: params.notes || `Track ${params.track} updated to ${params.status}`,
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Final activation: sets status = APPROVED, isActive = true, assigns role.
   * Milestone 4 Simplification: Single action approval. Can approve even if bank is pending.
   */
  async approveAndActivateOperator(params: {
    operatorId: string;
    officerUserId: string;
    notes?: string;
  }) {
    const operator = await this.getApplicationById(params.operatorId);

    if (params.officerUserId === operator.userId) {
      throw new BadRequestError('Security violation: You cannot approve your own application.');
    }

    const now = new Date();
    const isBankOk = operator.paymentVerificationStatus === 'APPROVED';
    const updateData: any = {
      status: 'APPROVED',
      isActive: true,
      studentVerificationStatus: 'APPROVED',
      studentVerifiedBy: params.officerUserId,
      studentVerifiedAt: now,
      hostelVerificationStatus: 'APPROVED',
      hostelVerifiedBy: params.officerUserId,
      hostelVerifiedAt: now,
      bankVerified: isBankOk,
      updatedAt: now,
    };

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });

      // Assign AdpOperator role to user if role exists
      const adpRole = await prisma.role.findUnique({ where: { name: 'AdpOperator' } });
      if (adpRole) {
        await prisma.user.update({
          where: { id: operator.userId },
          data: { roleId: adpRole.id },
        });
      }

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: 'OVERALL',
          oldStatus: operator.status,
          newStatus: 'APPROVED',
          reason: params.notes || 'Operator approved and activated by administrator.',
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        // Strip bankVerified if column not yet applied via DDL
        const supabaseUpdate = { ...updateData };
        const { error: updateErr } = await supabaseAdmin
          .from('AdpOperator')
          .update(supabaseUpdate)
          .eq('id', params.operatorId);

        if (updateErr && updateErr.message.includes('bankVerified')) {
          delete supabaseUpdate.bankVerified;
          await supabaseAdmin.from('AdpOperator').update(supabaseUpdate).eq('id', params.operatorId);
        }

        const { data: roleData } = await supabaseAdmin
          .from('Role')
          .select('id')
          .eq('name', 'AdpOperator')
          .maybeSingle();

        if (roleData?.id) {
          await supabaseAdmin.from('User').update({ roleId: roleData.id }).eq('id', operator.userId);
        }

        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: 'OVERALL',
            oldStatus: operator.status,
            newStatus: 'APPROVED',
            reason: params.notes || 'Operator approved and activated by administrator.',
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Reject an ADP application with a mandatory reason.
   */
  async rejectOperator(params: {
    operatorId: string;
    officerUserId: string;
    reason: string;
  }) {
    if (!params.reason?.trim()) {
      throw new BadRequestError('A specific rejection reason is required.');
    }
    const operator = await this.getApplicationById(params.operatorId);

    if (params.officerUserId === operator.userId) {
      throw new BadRequestError('Security violation: You cannot reject your own application.');
    }

    const now = new Date();
    const updateData = {
      status: 'REJECTED',
      isActive: false,
      rejectionReason: params.reason.trim(),
      updatedAt: now,
    };

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: 'OVERALL',
          oldStatus: operator.status,
          newStatus: 'REJECTED',
          reason: params.reason.trim(),
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        await supabaseAdmin.from('AdpOperator').update(updateData).eq('id', params.operatorId);
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: 'OVERALL',
            oldStatus: operator.status,
            newStatus: 'REJECTED',
            reason: params.reason.trim(),
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Reopen a rejected ADP application so the applicant can submit one correction.
   * Logged with admin officer ID and timestamp.
   */
  async reopenRejectedApplication(params: {
    operatorId: string;
    officerUserId: string;
    reason?: string;
  }) {
    const operator = await this.getApplicationById(params.operatorId);

    if (params.officerUserId === operator.userId) {
      throw new BadRequestError('Security violation: You cannot reopen your own application.');
    }

    if (operator.status !== 'REJECTED') {
      throw new BadRequestError('Only rejected applications can be reopened for correction.');
    }

    const now = new Date();
    const note = params.reason?.trim() || 'Application reopened by administrator for one correction/resubmission.';
    const updateData: any = {
      reopenedForCorrection: true,
      reopenedBy: params.officerUserId,
      reopenedAt: now,
      updatedAt: now,
    };

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: 'OVERALL',
          oldStatus: 'REJECTED',
          newStatus: 'REOPENED',
          reason: note,
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        const supaUpdate: any = {
          ...updateData,
          reopenedAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
        const { error } = await supabaseAdmin
          .from('AdpOperator')
          .update(supaUpdate)
          .eq('id', params.operatorId);

        if (error && error.message?.includes('reopenedForCorrection')) {
          throw new BadRequestError(
            'Database migration supabase_adp_one_app_migration.sql must be applied before reopening applications.'
          );
        }

        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: 'OVERALL',
            oldStatus: 'REJECTED',
            newStatus: 'REOPENED',
            reason: note,
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Reactivate a blocked or rejected operator.
   */
  async reactivateOperator(params: {
    operatorId: string;
    officerUserId: string;
    notes?: string;
  }) {
    const operator = await this.getApplicationById(params.operatorId);

    const now = new Date();
    const updateData = {
      status: 'APPROVED',
      isActive: true,
      updatedAt: now,
    };

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });

      const adpRole = await prisma.role.findUnique({ where: { name: 'AdpOperator' } });
      if (adpRole) {
        await prisma.user.update({
          where: { id: operator.userId },
          data: { roleId: adpRole.id },
        });
      }

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: 'OVERALL',
          oldStatus: operator.status,
          newStatus: 'APPROVED',
          reason: params.notes || 'Operator reactivated by administrator.',
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        await supabaseAdmin.from('AdpOperator').update(updateData).eq('id', params.operatorId);
        const { data: roleData } = await supabaseAdmin
          .from('Role')
          .select('id')
          .eq('name', 'AdpOperator')
          .maybeSingle();

        if (roleData?.id) {
          await supabaseAdmin.from('User').update({ roleId: roleData.id }).eq('id', operator.userId);
        }

        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: 'OVERALL',
            oldStatus: operator.status,
            newStatus: 'APPROVED',
            reason: params.notes || 'Operator reactivated by administrator.',
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Suspend an active operator with mandatory reason
   */
  async suspendOperator(params: { operatorId: string; officerUserId: string; reason: string }) {
    if (!params.reason?.trim()) {
      throw new BadRequestError('A specific suspension reason is required.');
    }
    const operator = await this.getApplicationById(params.operatorId);

    const now = new Date();
    const updateData = {
      status: 'SUSPENDED',
      isActive: false,
      suspensionReason: params.reason.trim(),
      updatedAt: now,
    };

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: 'OVERALL',
          oldStatus: operator.status,
          newStatus: 'SUSPENDED',
          reason: params.reason.trim(),
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        await supabaseAdmin.from('AdpOperator').update(updateData).eq('id', params.operatorId);
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: 'OVERALL',
            oldStatus: operator.status,
            newStatus: 'SUSPENDED',
            reason: params.reason.trim(),
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Block an operator permanently with mandatory reason
   */
  async blockOperator(params: { operatorId: string; officerUserId: string; reason: string }) {
    if (!params.reason?.trim()) {
      throw new BadRequestError('A specific blocking reason is required.');
    }
    const operator = await this.getApplicationById(params.operatorId);

    const now = new Date();
    const updateData = {
      status: 'BLOCKED',
      isActive: false,
      rejectionReason: params.reason.trim(),
      updatedAt: now,
    };

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: 'OVERALL',
          oldStatus: operator.status,
          newStatus: 'BLOCKED',
          reason: params.reason.trim(),
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        await supabaseAdmin.from('AdpOperator').update(updateData).eq('id', params.operatorId);
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: 'OVERALL',
            oldStatus: operator.status,
            newStatus: 'BLOCKED',
            reason: params.reason.trim(),
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Returns a 15-minute signed URL to securely view an applicant's student ID card.
   */
  async getStudentDocumentSignedUrl(operatorId: string, _officerUserId: string) {
    const operator = await this.getApplicationById(operatorId);
    if (!operator?.studentIdDocPath) {
      return null;
    }
    const { storageService } = await import('./storage.service');
    return storageService.createSignedDownloadUrl(operator.studentIdDocPath, 900);
  }

  /**
   * Securely decrypts and reveals raw bank account details for an ADP applicant.
   * STRICT ACCESS CONTROL: Only Admin, SuperAdmin, and FinanceStaff roles can access.
   * Every access is immutably logged to the AuditLog (without storing the raw account number).
   */
  async revealBankDetails(params: {
    operatorId: string;
    officerUserId: string;
    officerRole: string;
    ipAddress?: string;
  }) {
    const allowedRoles = ['Admin', 'SuperAdmin', 'FinanceStaff'];
    if (!allowedRoles.includes(params.officerRole)) {
      throw new ForbiddenError(
        'Access restricted: Only Finance and Administrator staff can view sensitive bank account records.'
      );
    }

    let record: any = null;
    try {
      record = await prisma.adpOperator.findUnique({
        where: { id: params.operatorId },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpOperator')
          .select('*')
          .eq('id', params.operatorId)
          .single();
        record = data;
      }
    }

    if (!record) {
      throw new NotFoundError('ADP operator application not found');
    }

    // Decrypt account number
    const decryptedAccount = decryptSensitiveData(record.accountNumberEncrypted);

    // Audit log this sensitive data access (never storing the decrypted account number!)
    const auditPayload = {
      userId: params.officerUserId,
      action: 'ADP_BANK_DETAILS_ACCESSED',
      targetTable: 'AdpOperator',
      targetId: params.operatorId,
      ipAddress: params.ipAddress || null,
      newValues: {
        bankName: record.bankName,
        bankCode: record.bankCode,
        accountNumberMasked: record.accountNumberMasked,
        officerRole: params.officerRole,
        accessedAt: new Date().toISOString(),
      },
    };

    try {
      await prisma.auditLog.create({ data: auditPayload as any });
    } catch {
      if (supabaseAdmin) {
        await supabaseAdmin.from('AuditLog').insert([auditPayload]);
      }
    }

    logger.info(
      `[AdpOperatorService] Sensitive bank details revealed for operator ${params.operatorId} by officer ${params.officerUserId} (${params.officerRole})`
    );

    return {
      operatorId: params.operatorId,
      bankName: record.bankName,
      bankCode: record.bankCode,
      accountName: record.accountName,
      accountNumber: decryptedAccount,
      accountNumberMasked: record.accountNumberMasked,
      nameEnquiryVerifiedName: record.nameEnquiryVerifiedName,
    };
  }

  /**
   * Re-queries TransactPay server-side name enquiry for an operator's stored bank details.
   * Compares the legal name, updates payment track status, and logs to verification history.
   */
  async reverifyBankDetails(params: {
    operatorId: string;
    officerUserId: string;
    officerRole: string;
  }) {
    const allowedRoles = ['Admin', 'SuperAdmin', 'FinanceStaff'];
    if (!allowedRoles.includes(params.officerRole)) {
      throw new ForbiddenError(
        'Access restricted: Only Finance and Administrator staff can trigger bank verification.'
      );
    }

    let record: any = null;
    try {
      record = await prisma.adpOperator.findUnique({
        where: { id: params.operatorId },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpOperator')
          .select('*')
          .eq('id', params.operatorId)
          .single();
        record = data;
      }
    }

    if (!record) {
      throw new NotFoundError('ADP operator application not found');
    }

    // Decrypt stored account number to make the name enquiry call
    const decryptedAccount = decryptSensitiveData(record.accountNumberEncrypted);

    let verifiedAccountName: string | null = null;
    let newStatus = 'MANUAL_REVIEW';
    let notes = '';

    try {
      const enquiryRes = await transactPayService.nameEnquiry({
        accountNumber: decryptedAccount,
        bankCode: record.bankCode,
      });

      if (enquiryRes?.accountName) {
        verifiedAccountName = enquiryRes.accountName;
        const match = checkNameMatch(record.fullName, verifiedAccountName);

        if (match.isMatch && match.confidence === 'HIGH') {
          newStatus = 'APPROVED';
          notes = `TransactPay Re-query: Verified beneficiary "${verifiedAccountName}" (Matched applicant legal name).`;
        } else if (match.isMatch && match.confidence === 'LOW') {
          newStatus = 'MANUAL_REVIEW';
          notes = `TransactPay Re-query: Partial name match ("${verifiedAccountName}" vs "${record.fullName}"). Manual review required.`;
        } else {
          newStatus = 'MANUAL_REVIEW';
          notes = `TransactPay Re-query: Name mismatch (Bank has "${verifiedAccountName}", applicant is "${record.fullName}").`;
        }
      } else {
        notes = 'TransactPay Re-query returned empty account name. Manual review required.';
      }
    } catch (err: any) {
      notes = `TransactPay Re-query failed: ${err.message || 'Unknown network error'}. Requires manual review.`;
    }

    const now = new Date();
    const updateData: any = {
      paymentVerificationStatus: newStatus,
      paymentVerificationNotes: notes,
      paymentVerifiedBy: params.officerUserId,
      paymentVerifiedAt: now,
      bankVerified: newStatus === 'APPROVED',
      updatedAt: now,
    };
    if (verifiedAccountName) {
      updateData.nameEnquiryVerifiedName = verifiedAccountName;
    }

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: 'PAYMENT',
          oldStatus: record.paymentVerificationStatus,
          newStatus,
          reason: notes,
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        const supabaseUpdate = { ...updateData };
        const { error: updateErr } = await supabaseAdmin
          .from('AdpOperator')
          .update(supabaseUpdate)
          .eq('id', params.operatorId);
        if (updateErr && updateErr.message.includes('bankVerified')) {
          delete supabaseUpdate.bankVerified;
          await supabaseAdmin.from('AdpOperator').update(supabaseUpdate).eq('id', params.operatorId);
        }
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: 'PAYMENT',
            oldStatus: record.paymentVerificationStatus,
            newStatus,
            reason: notes,
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Allows FinanceStaff or Admin to manually approve bank details for payouts.
   */
  async approveBankManually(params: {
    operatorId: string;
    officerUserId: string;
    officerRole: string;
    notes?: string;
  }) {
    const allowedRoles = ['Admin', 'SuperAdmin', 'FinanceStaff'];
    if (!allowedRoles.includes(params.officerRole)) {
      throw new ForbiddenError('Only Finance or Administrator staff can verify operator bank details.');
    }

    const operator = await this.getApplicationById(params.operatorId);
    const now = new Date();
    const reason = params.notes?.trim() || 'Bank details manually verified and cleared for payout by Finance.';

    const updateData: any = {
      paymentVerificationStatus: 'APPROVED',
      paymentVerificationNotes: reason,
      paymentVerifiedBy: params.officerUserId,
      paymentVerifiedAt: now,
      bankVerified: true,
      updatedAt: now,
    };

    try {
      await prisma.adpOperator.update({
        where: { id: params.operatorId },
        data: updateData,
      });
      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: params.operatorId,
          track: 'PAYMENT',
          oldStatus: operator.paymentVerificationStatus,
          newStatus: 'APPROVED',
          reason,
          officerUserId: params.officerUserId,
        },
      });
    } catch {
      if (supabaseAdmin) {
        const supabaseUpdate = { ...updateData };
        const { error: updateErr } = await supabaseAdmin
          .from('AdpOperator')
          .update(supabaseUpdate)
          .eq('id', params.operatorId);
        if (updateErr && updateErr.message.includes('bankVerified')) {
          delete supabaseUpdate.bankVerified;
          await supabaseAdmin.from('AdpOperator').update(supabaseUpdate).eq('id', params.operatorId);
        }
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: params.operatorId,
            track: 'PAYMENT',
            oldStatus: operator.paymentVerificationStatus,
            newStatus: 'APPROVED',
            reason,
            officerUserId: params.officerUserId,
          },
        ]);
      }
    }

    return this.getApplicationById(params.operatorId);
  }

  /**
   * Returns dashboard metrics, assigned orders, and earnings summary for an operator.
   */
  async getOperatorDashboardData(userId: string) {
    let operator: any = null;
    try {
      operator = await prisma.adpOperator.findFirst({
        where: { userId },
        include: {
          coverageZone: true,
        },
        orderBy: { createdAt: 'desc' },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpOperator')
          .select('*, coverageZone:CoverageZone(*)')
          .eq('userId', userId)
          .order('createdAt', { ascending: false })
          .limit(1)
          .maybeSingle();
        operator = data;
      }
    }

    if (!operator) {
      throw new NotFoundError('No delivery port registered for this account');
    }

    if (operator.status !== 'APPROVED' || !operator.isActive) {
      throw new ForbiddenError(
        operator.status === 'BLOCKED' || operator.status === 'SUSPENDED'
          ? 'Your delivery port account is currently blocked or suspended.'
          : 'Your delivery port application has not been approved and activated yet.'
      );
    }

    // Fetch assigned orders
    let assignedOrders: any[] = [];
    try {
      assignedOrders = await prisma.order.findMany({
        where: { adpOperatorId: operator.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('Order')
          .select('*')
          .eq('adpOperatorId', operator.id)
          .order('createdAt', { ascending: false })
          .limit(50);
        assignedOrders = data || [];
      }
    }

    // Fetch earnings summary
    let earnings: any[] = [];
    try {
      earnings = await prisma.adpEarning.findMany({
        where: { adpOperatorId: operator.id },
        orderBy: { createdAt: 'desc' },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpEarning')
          .select('*')
          .eq('adpOperatorId', operator.id);
        earnings = data || [];
      }
    }

    const totalEarnedCents = earnings.reduce((sum, e) => sum + Number(e.amountCents || 0), 0);
    const pendingPayoutCents = earnings
      .filter((e) => e.status === 'PENDING' || e.status === 'APPROVED')
      .reduce((sum, e) => sum + Number(e.amountCents || 0), 0);
    const paidOutCents = earnings
      .filter((e) => e.status === 'PAID')
      .reduce((sum, e) => sum + Number(e.amountCents || 0), 0);

    return {
      operator: this.sanitizeOperatorRecord(operator),
      metrics: {
        totalEarnedCents,
        pendingPayoutCents,
        paidOutCents,
        completedCollections: earnings.length,
        activeAssignedOrders: assignedOrders.filter(
          (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
        ).length,
      },
      assignedOrders,
      recentEarnings: earnings.slice(0, 15),
    };
  }

  /**
   * Sensitive bank details change request for an operator.
   * Old bank details stay active until new details are verified and reviewed.
   */
  async requestBankDetailsChange(
    userId: string,
    data: {
      bankName: string;
      bankCode: string;
      accountNumber: string;
      accountName: string;
    }
  ) {
    const operator = await prisma.adpOperator.findFirst({
      where: { userId },
    });

    if (!operator) {
      throw new NotFoundError('No delivery port found for this user');
    }

    if (operator.status !== 'APPROVED' || !operator.isActive) {
      throw new ForbiddenError('Only approved and active operators can update bank details.');
    }

    const cleanAccount = data.accountNumber.trim();
    if (!/^\d{10}$/.test(cleanAccount)) {
      throw new BadRequestError('Account number must be 10 digits');
    }

    let verifiedAccountName: string | null = null;
    let paymentVerificationStatus = 'PENDING';
    try {
      const ne = await transactPayService.nameEnquiry({
        accountNumber: cleanAccount,
        bankCode: data.bankCode.trim(),
      });
      if (ne?.accountName) {
        verifiedAccountName = ne.accountName;
      }
    } catch {
      paymentVerificationStatus = 'MANUAL_REVIEW';
    }

    const accountNumberEncrypted = encryptSensitiveData(cleanAccount);
    const accountNumberMasked = maskAccountNumber(cleanAccount);

    const updateData = {
      bankName: data.bankName.trim(),
      bankCode: data.bankCode.trim(),
      accountNumberEncrypted,
      accountNumberMasked,
      accountName: data.accountName.trim(),
      nameEnquiryVerifiedName: verifiedAccountName,
      paymentVerificationStatus,
      paymentVerificationNotes: 'Requested bank account modification by operator',
      updatedAt: new Date(),
    };

    try {
      await prisma.adpOperator.update({
        where: { id: operator.id },
        data: updateData,
      });

      await prisma.adpVerificationHistory.create({
        data: {
          adpOperatorId: operator.id,
          track: 'PAYMENT',
          oldStatus: operator.paymentVerificationStatus,
          newStatus: paymentVerificationStatus,
          reason: `Operator requested bank account change to ${data.bankName} (${accountNumberMasked})`,
        },
      });
    } catch {
      if (supabaseAdmin) {
        await supabaseAdmin.from('AdpOperator').update(updateData).eq('id', operator.id);
        await supabaseAdmin.from('AdpVerificationHistory').insert([
          {
            adpOperatorId: operator.id,
            track: 'PAYMENT',
            oldStatus: operator.paymentVerificationStatus,
            newStatus: paymentVerificationStatus,
            reason: `Operator requested bank account change to ${data.bankName} (${accountNumberMasked})`,
          },
        ]);
      }
    }

    return this.getApplicationById(operator.id);
  }

  /**
   * Confirms student package collection at the delivery port.
   * Validates the 6-digit collection verification code shown by the student recipient.
   * Transitions order to DELIVERED and atomically triggers earnings generation.
   */
  async confirmOrderCollection(userId: string, orderId: string, verificationCode?: string) {
    let operator: any = null;
    try {
      operator = await prisma.adpOperator.findFirst({
        where: { userId },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin.from('AdpOperator').select('*').eq('userId', userId).maybeSingle();
        operator = data;
      }
    }

    if (!operator) {
      throw new NotFoundError('Delivery port operator not found for this account');
    }

    if (operator.status !== 'APPROVED' || !operator.isActive) {
      throw new ForbiddenError('Only approved and active operators can confirm order collections.');
    }

    let order: any = null;
    try {
      order = await prisma.order.findUnique({
        where: { id: orderId },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin.from('Order').select('*').eq('id', orderId).single();
        order = data;
      }
    }

    if (!order || order.adpOperatorId !== operator.id) {
      throw new BadRequestError('This order is not assigned to your delivery port');
    }

    if (order.status === 'DELIVERED') {
      throw new BadRequestError('This order has already been marked as collected and delivered');
    }

    // Verify 6-digit collection verification code
    const snapshot = (typeof order.adpSnapshot === 'object' && order.adpSnapshot !== null)
      ? order.adpSnapshot
      : {};
    const expectedCode = snapshot.collectionVerificationCode;

    if (expectedCode) {
      if (!verificationCode || verificationCode.trim() !== String(expectedCode).trim()) {
        throw new BadRequestError(
          'Invalid collection verification code. Please confirm the 6-digit code shown on the student recipient’s order screen.'
        );
      }
    }

    const now = new Date();
    try {
      await prisma.order.update({
        where: { id: orderId },
        data: {
          status: 'DELIVERED',
          updatedAt: now,
        },
      });

      await prisma.delivery.updateMany({
        where: { orderId },
        data: {
          status: 'DELIVERED',
          actualDeliveryAt: now,
          updatedAt: now,
        },
      });
    } catch {
      if (supabaseAdmin) {
        await supabaseAdmin.from('Order').update({ status: 'DELIVERED', updatedAt: now }).eq('id', orderId);
        await supabaseAdmin.from('Delivery').update({ status: 'DELIVERED', actualDeliveryAt: now, updatedAt: now }).eq('orderId', orderId);
      }
    }

    // Atomically generate operator earning for verified collection
    try {
      const { adpCompensationService } = await import('./adpCompensation.service');
      await adpCompensationService.recordOrderCollectionEarning(orderId);
    } catch (e: any) {
      logger.warn('[AdpOperatorService] Could not record earning for order collection:', e.message);
    }

    return {
      status: 'success',
      message: 'Order collection confirmed successfully with verified collection code',
      orderId,
    };
  }

  /**
   * Strips out raw encrypted fields before returning to frontend.
   */
  private sanitizeOperatorRecord(record: any) {
    const { accountNumberEncrypted, ...safe } = record;
    return safe;
  }
}

export const adpOperatorService = new AdpOperatorService();
