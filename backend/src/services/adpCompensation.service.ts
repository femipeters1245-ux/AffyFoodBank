// backend/src/services/adpCompensation.service.ts
import crypto from 'crypto';
import prisma from '../prisma/client';
import { supabaseAdmin } from './supabase-admin.service';
import { decryptSensitiveData } from './encryption.service';
import { transactPayService } from './transactpay.service';
import logger from '../utils/logger';
import { BadRequestError, NotFoundError } from '../utils/errors';

export interface SetRateInput {
  coverageZoneId?: string | null;
  ratePerCollectionCents: number;
  createdBy?: string;
}

export class AdpCompensationService {
  /**
   * Resolves the active compensation rate for an ADP zone.
   * Priority:
   * 1. Zone-specific active rate
   * 2. Global fallback rate (where coverageZoneId is null)
   * 3. Default fallback 0 if no rate is configured in the database yet.
   */
  async getActiveRateForZone(coverageZoneId?: string | null): Promise<number> {
    try {
      // 1. Check zone specific
      if (coverageZoneId) {
        const zoneRate = await prisma.adpCompensationRate.findFirst({
          where: { coverageZoneId, isActive: true },
          orderBy: { effectiveFrom: 'desc' },
        });
        if (zoneRate) return Number(zoneRate.ratePerCollectionCents);
      }

      // 2. Check global default
      const globalRate = await prisma.adpCompensationRate.findFirst({
        where: { coverageZoneId: null, isActive: true },
        orderBy: { effectiveFrom: 'desc' },
      });
      if (globalRate) return Number(globalRate.ratePerCollectionCents);

      return 0;
    } catch {
      if (supabaseAdmin) {
        if (coverageZoneId) {
          const { data } = await supabaseAdmin
            .from('AdpCompensationRate')
            .select('ratePerCollectionCents')
            .eq('coverageZoneId', coverageZoneId)
            .eq('isActive', true)
            .order('effectiveFrom', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (data) return Number(data.ratePerCollectionCents);
        }

        const { data: globalData } = await supabaseAdmin
          .from('AdpCompensationRate')
          .select('ratePerCollectionCents')
          .is('coverageZoneId', null)
          .eq('isActive', true)
          .order('effectiveFrom', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (globalData) return Number(globalData.ratePerCollectionCents);
      }
      return 0;
    }
  }

  /**
   * Configure compensation rate (Admin / Finance)
   */
  async setCompensationRate(input: SetRateInput) {
    if (input.ratePerCollectionCents <= 0) {
      throw new BadRequestError('Compensation rate must be greater than zero');
    }

    const data = {
      coverageZoneId: input.coverageZoneId || null,
      ratePerCollectionCents: BigInt(input.ratePerCollectionCents),
      isActive: true,
      effectiveFrom: new Date(),
      createdBy: input.createdBy || null,
    };

    try {
      // Deactivate older rates for this zone/global
      await prisma.adpCompensationRate.updateMany({
        where: {
          coverageZoneId: input.coverageZoneId || null,
          isActive: true,
        },
        data: { isActive: false },
      });

      const created = await prisma.adpCompensationRate.create({
        data,
      });
      return created;
    } catch (err: any) {
      logger.warn('[AdpCompensationService] Prisma setRate failed, fallback to Supabase:', err.message);
      if (!supabaseAdmin) throw new Error('Database service unavailable');

      let deactQuery = supabaseAdmin
        .from('AdpCompensationRate')
        .update({ isActive: false })
        .eq('isActive', true);

      if (input.coverageZoneId) {
        deactQuery = deactQuery.eq('coverageZoneId', input.coverageZoneId);
      } else {
        deactQuery = deactQuery.is('coverageZoneId', null);
      }
      await deactQuery;

      const { data: inserted, error } = await supabaseAdmin
        .from('AdpCompensationRate')
        .insert([{
          coverageZoneId: input.coverageZoneId || null,
          ratePerCollectionCents: input.ratePerCollectionCents,
          isActive: true,
          effectiveFrom: new Date().toISOString(),
          createdBy: input.createdBy || null,
        }])
        .select()
        .single();

      if (error) throw new Error(error.message);
      return inserted;
    }
  }

  /**
   * List all configured compensation rates
   */
  async listCompensationRates() {
    try {
      const rates = await prisma.adpCompensationRate.findMany({
        include: { coverageZone: true },
        orderBy: { effectiveFrom: 'desc' },
      });
      return rates;
    } catch {
      if (!supabaseAdmin) return [];
      const { data } = await supabaseAdmin
        .from('AdpCompensationRate')
        .select('*, coverageZone:CoverageZone(*)')
        .order('effectiveFrom', { ascending: false });
      return data || [];
    }
  }

  /**
   * Generates an AdpEarning record atomically when an order is collected.
   * Guaranteed 1 earning per order by unique constraint on orderId.
   */
  async recordOrderCollectionEarning(orderId: string) {
    let order: any = null;
    try {
      order = await prisma.order.findUnique({
        where: { id: orderId },
        include: { adpOperator: true },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('Order')
          .select('*, adpOperator:AdpOperator(*)')
          .eq('id', orderId)
          .single();
        order = data;
      }
    }

    if (!order || !order.adpOperatorId) {
      return null; // Not an ADP assigned order
    }

    // Only eligible paid, ADP pickup orders may generate an earning
    const effectivePaymentStatus = String(order.paymentStatus ?? order.status ?? '').toUpperCase();
    if (effectivePaymentStatus !== 'PAID') {
      return null;
    }
    if (String(order.deliveryCategory || '').toUpperCase() === 'OUTSIDE_ZONES_DOORSTEP') {
      return null;
    }

    // Check if earning already generated for this order (idempotent)
    let existingEarning: any = null;
    try {
      existingEarning = await prisma.adpEarning.findUnique({
        where: { orderId },
      });
    } catch {
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpEarning')
          .select('id')
          .eq('orderId', orderId)
          .maybeSingle();
        existingEarning = data;
      }
    }

    if (existingEarning) {
      return existingEarning; // Already recorded
    }

    const operator = order.adpOperator;
    const rateCents = await this.getActiveRateForZone(operator?.coverageZoneId);

    // Do not create an earning until an admin has saved and activated a rate (> 0)
    if (!rateCents || rateCents <= 0) {
      logger.info(`[AdpCompensationService] No active compensation rate configured; skipping earning for order ${orderId}`);
      return null;
    }

    const earningRecord = {
      orderId,
      adpOperatorId: order.adpOperatorId,
      amountCents: BigInt(rateCents),
      rateUsedCents: BigInt(rateCents),
      coverageZoneId: operator?.coverageZoneId || null,
      status: 'PENDING',
      collectedAt: new Date(),
    };

    try {
      const created = await prisma.adpEarning.create({
        data: earningRecord,
      });
      return created;
    } catch (err: any) {
      logger.warn('[AdpCompensationService] Prisma earning create failed, trying Supabase:', err.message);
      if (!supabaseAdmin) throw new Error('Database service unavailable');
      const { data, error } = await supabaseAdmin
        .from('AdpEarning')
        .insert([{
          orderId,
          adpOperatorId: order.adpOperatorId,
          amountCents: rateCents,
          rateUsedCents: rateCents,
          coverageZoneId: operator?.coverageZoneId || null,
          status: 'PENDING',
          collectedAt: new Date().toISOString(),
        }])
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }
  }

  /**
   * List earnings with optional filters for Finance review
   */
  async listEarnings(filters?: { operatorId?: string; status?: string }) {
    try {
      const where: any = {};
      if (filters?.operatorId) where.adpOperatorId = filters.operatorId;
      if (filters?.status) where.status = filters.status;

      const records = await prisma.adpEarning.findMany({
        where,
        include: {
          adpOperator: {
            include: { coverageZone: true },
          },
          order: true,
        },
        orderBy: { collectedAt: 'desc' },
      });
      return records;
    } catch {
      if (!supabaseAdmin) return [];
      let query = supabaseAdmin
        .from('AdpEarning')
        .select('*, adpOperator:AdpOperator(*, coverageZone:CoverageZone(*)), order:Order(*)')
        .order('collectedAt', { ascending: false });

      if (filters?.operatorId) query = query.eq('adpOperatorId', filters.operatorId);
      if (filters?.status) query = query.eq('status', filters.status);

      const { data } = await query;
      return data || [];
    }
  }

  /**
   * Creates a Payout Batch for an operator's approved/pending earnings.
   * Atomically locks the earnings to this batch to prevent double-payouts.
   * Enforces Finance bank verification gate before payouts can be created.
   */
  async createPayoutBatch(params: {
    operatorId: string;
    earningIds: string[];
    channel?: 'TRANSACTPAY' | 'MANUAL';
    officerUserId: string;
  }) {
    if (!params.earningIds || params.earningIds.length === 0) {
      throw new BadRequestError('Must select at least one earning to create a payout batch');
    }

    let operator: any = null;
    let useSupabase = false;
    try {
      operator = await prisma.adpOperator.findUnique({
        where: { id: params.operatorId },
      });
    } catch {
      useSupabase = true;
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpOperator')
          .select('*')
          .eq('id', params.operatorId)
          .maybeSingle();
        operator = data;
      }
    }

    if (!operator) throw new NotFoundError('Operator not found');

    // Enforce Finance bank verification gate before payout
    const bankExplicitlyUnverified = operator.bankVerified === false;
    const paymentPending =
      operator.paymentVerificationStatus &&
      operator.paymentVerificationStatus !== 'APPROVED' &&
      operator.bankVerified !== true;

    if (bankExplicitlyUnverified && operator.paymentVerificationStatus !== 'APPROVED') {
      throw new BadRequestError(
        'Bank details must be verified by Finance before initiating a payout for this operator.'
      );
    }
    if (paymentPending) {
      throw new BadRequestError(
        'Bank details require manual Finance verification before payout can be executed.'
      );
    }

    let earnings: any[] = [];
    if (!useSupabase) {
      try {
        earnings = await prisma.adpEarning.findMany({
          where: {
            id: { in: params.earningIds },
            adpOperatorId: params.operatorId,
            status: { in: ['PENDING', 'APPROVED'] },
            payoutBatchId: null, // Must not be already in an active batch
          },
        });
      } catch {
        useSupabase = true;
      }
    }

    if (useSupabase && supabaseAdmin) {
      const { data } = await supabaseAdmin
        .from('AdpEarning')
        .select('*')
        .in('id', params.earningIds)
        .eq('adpOperatorId', params.operatorId)
        .in('status', ['PENDING', 'APPROVED'])
        .is('payoutBatchId', null);
      earnings = data || [];
    }

    if (earnings.length === 0) {
      throw new BadRequestError('No eligible unbatched earnings found for this operator');
    }

    const totalAmountCents = earnings.reduce(
      (sum, e) => sum + Number(e.amountCents || 0),
      0
    );

    const batchReference = `BATCH-ADP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const clientReference = `PAY-ADP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    let batch: any = null;
    if (!useSupabase) {
      try {
        batch = await prisma.adpPayoutBatch.create({
          data: {
            batchReference,
            clientReference,
            adpOperatorId: params.operatorId,
            totalAmountCents: BigInt(totalAmountCents),
            earningsCount: earnings.length,
            status: 'PENDING',
            channel: params.channel || 'TRANSACTPAY',
            processedBy: params.officerUserId,
          },
        });

        await prisma.adpEarning.updateMany({
          where: { id: { in: earnings.map((e) => e.id) } },
          data: {
            payoutBatchId: batch.id,
            status: 'APPROVED',
          },
        });
      } catch {
        useSupabase = true;
      }
    }

    if (useSupabase && supabaseAdmin) {
      const { data: createdBatch, error: batchErr } = await supabaseAdmin
        .from('AdpPayoutBatch')
        .insert([
          {
            batchReference,
            clientReference,
            adpOperatorId: params.operatorId,
            totalAmountCents,
            earningsCount: earnings.length,
            status: 'PENDING',
            channel: params.channel || 'TRANSACTPAY',
            processedBy: params.officerUserId,
          },
        ])
        .select()
        .single();

      if (batchErr || !createdBatch) {
        throw new Error(batchErr?.message || 'Failed to create payout batch');
      }
      batch = createdBatch;

      await supabaseAdmin
        .from('AdpEarning')
        .update({
          payoutBatchId: batch.id,
          status: 'APPROVED',
        })
        .in('id', earnings.map((e) => e.id));
    }

    return batch;
  }

  /**
   * Lists payout batches for Finance monitoring and requery verification.
   */
  async listPayoutBatches() {
    try {
      const batches = await prisma.adpPayoutBatch.findMany({
        include: {
          adpOperator: {
            include: { coverageZone: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return batches;
    } catch {
      if (!supabaseAdmin) return [];
      const { data } = await supabaseAdmin
        .from('AdpPayoutBatch')
        .select('*, adpOperator:AdpOperator(*, coverageZone:CoverageZone(*))')
        .order('createdAt', { ascending: false })
        .limit(50);
      return data || [];
    }
  }

  /**
   * Executes payout via TransactPay or marks manual payout complete.
   * Core rule: Response '00' queues the payout; it is verified before marking PAID.
   */
  async executePayoutBatch(batchId: string, _officerUserId: string) {
    let batch: any = null;
    let useSupabase = false;
    try {
      batch = await prisma.adpPayoutBatch.findUnique({
        where: { id: batchId },
        include: { adpOperator: true },
      });
    } catch {
      useSupabase = true;
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpPayoutBatch')
          .select('*, adpOperator:AdpOperator(*)')
          .eq('id', batchId)
          .maybeSingle();
        batch = data;
      }
    }

    if (!batch) throw new NotFoundError('Payout batch not found');
    if (batch.status === 'SUCCESSFUL') {
      throw new BadRequestError('This payout batch is already completed');
    }

    const operator = batch.adpOperator;
    const amountNaira = Number(batch.totalAmountCents) / 100;

    const updateBatchAndEarnings = async (batchData: any, earningStatus?: string) => {
      if (!useSupabase) {
        try {
          await prisma.adpPayoutBatch.update({
            where: { id: batchId },
            data: batchData,
          });
          if (earningStatus) {
            await prisma.adpEarning.updateMany({
              where: { payoutBatchId: batchId },
              data: { status: earningStatus },
            });
          }
          return;
        } catch {
          useSupabase = true;
        }
      }
      if (useSupabase && supabaseAdmin) {
        const cleanData = { ...batchData };
        if (cleanData.paidAt instanceof Date) cleanData.paidAt = cleanData.paidAt.toISOString();
        await supabaseAdmin.from('AdpPayoutBatch').update(cleanData).eq('id', batchId);
        if (earningStatus) {
          await supabaseAdmin
            .from('AdpEarning')
            .update({ status: earningStatus })
            .eq('payoutBatchId', batchId);
        }
      }
    };

    if (batch.channel === 'MANUAL') {
      await updateBatchAndEarnings(
        { status: 'SUCCESSFUL', paidAt: new Date() },
        'PAID'
      );

      return {
        status: 'success',
        message: 'Manual payout confirmed successfully',
        batchStatus: 'SUCCESSFUL',
      };
    }

    // Automated TransactPay Payout
    const decryptedAccount = decryptSensitiveData(operator.accountNumberEncrypted);

    try {
      const tpRes = await transactPayService.initiatePayout({
        clientReference: batch.clientReference || `PAY-${batch.id.slice(0, 8)}`,
        accountNumber: decryptedAccount,
        bankCode: operator.bankCode,
        amountNaira,
        description: `Affy Delivery Port Collection Earnings: ${operator.hostelName}`,
        accountName: operator.accountName,
      });

      const ref = tpRes.providerReference || tpRes.batchReference || tpRes.clientReference;
      const isInstantSuccess = tpRes.status === 'SUCCESSFUL';

      await updateBatchAndEarnings(
        {
          paymentReference: ref,
          status: isInstantSuccess ? 'SUCCESSFUL' : 'PENDING',
          paidAt: isInstantSuccess ? new Date() : null,
        },
        isInstantSuccess ? 'PAID' : undefined
      );

      return {
        status: 'success',
        message: isInstantSuccess
          ? `Payout completed via TransactPay (Ref: ${ref})`
          : `Payout queued with TransactPay (Ref: ${ref}). Run Verify Requery to confirm settlement.`,
        batchStatus: isInstantSuccess ? 'SUCCESSFUL' : 'PENDING',
      };
    } catch (err: any) {
      logger.error('[AdpCompensationService] TransactPay payout error:', err);
      await updateBatchAndEarnings({ status: 'FAILED' }, 'APPROVED');

      // Also unlock payoutBatchId on failed earnings so they can be retried
      if (!useSupabase) {
        try {
          await prisma.adpEarning.updateMany({
            where: { payoutBatchId: batchId },
            data: { payoutBatchId: null },
          });
        } catch {}
      } else if (supabaseAdmin) {
        await supabaseAdmin
          .from('AdpEarning')
          .update({ payoutBatchId: null })
          .eq('payoutBatchId', batchId);
      }

      throw new BadRequestError(`TransactPay payout failed: ${err.message || 'Payment provider error'}`);
    }
  }

  /**
   * Verifies a pending TransactPay payout batch via live requery API before marking PAID.
   */
  async verifyPayoutBatch(batchId: string) {
    let batch: any = null;
    let useSupabase = false;
    try {
      batch = await prisma.adpPayoutBatch.findUnique({
        where: { id: batchId },
      });
    } catch {
      useSupabase = true;
      if (supabaseAdmin) {
        const { data } = await supabaseAdmin
          .from('AdpPayoutBatch')
          .select('*')
          .eq('id', batchId)
          .maybeSingle();
        batch = data;
      }
    }

    if (!batch) throw new NotFoundError('Payout batch not found');
    if (batch.status === 'SUCCESSFUL') {
      return { status: 'success', message: 'Batch is already verified and marked PAID', batchStatus: 'SUCCESSFUL' };
    }
    if (!batch.clientReference) {
      throw new BadRequestError('Batch lacks clientReference required for TransactPay requery');
    }

    const requeryRes = await transactPayService.requeryPayout(batch.clientReference);
    const now = new Date();

    const applyResult = async (batchStatus: string, earningStatus?: string, clearBatchId = false) => {
      if (!useSupabase) {
        try {
          await prisma.adpPayoutBatch.update({
            where: { id: batchId },
            data: {
              status: batchStatus,
              paidAt: batchStatus === 'SUCCESSFUL' ? now : null,
              paymentReference: requeryRes.providerReference || batch.paymentReference,
            },
          });
          if (earningStatus) {
            await prisma.adpEarning.updateMany({
              where: { payoutBatchId: batchId },
              data: {
                status: earningStatus,
                ...(clearBatchId ? { payoutBatchId: null } : {}),
              },
            });
          }
          return;
        } catch {
          useSupabase = true;
        }
      }

      if (useSupabase && supabaseAdmin) {
        await supabaseAdmin
          .from('AdpPayoutBatch')
          .update({
            status: batchStatus,
            paidAt: batchStatus === 'SUCCESSFUL' ? now.toISOString() : null,
            paymentReference: requeryRes.providerReference || batch.paymentReference,
          })
          .eq('id', batchId);

        if (earningStatus) {
          await supabaseAdmin
            .from('AdpEarning')
            .update({
              status: earningStatus,
              ...(clearBatchId ? { payoutBatchId: null } : {}),
            })
            .eq('payoutBatchId', batchId);
        }
      }
    };

    if (requeryRes.status === 'SUCCESSFUL') {
      await applyResult('SUCCESSFUL', 'PAID');
      return {
        status: 'success',
        message: 'TransactPay settlement confirmed! Earnings marked PAID.',
        batchStatus: 'SUCCESSFUL',
        requery: requeryRes,
      };
    }

    if (requeryRes.status === 'FAILED' || requeryRes.status === 'REVERSED') {
      await applyResult('FAILED', 'APPROVED', true);
      return {
        status: 'error',
        message: `TransactPay reported payout ${requeryRes.status}: ${requeryRes.responseMessage}. Earnings unlocked for retry.`,
        batchStatus: 'FAILED',
        requery: requeryRes,
      };
    }

    return {
      status: 'pending',
      message: `Payout is still processing at TransactPay (${requeryRes.responseMessage || 'PENDING'}). Please requery again shortly.`,
      batchStatus: 'PENDING',
      requery: requeryRes,
    };
  }
}

export const adpCompensationService = new AdpCompensationService();
