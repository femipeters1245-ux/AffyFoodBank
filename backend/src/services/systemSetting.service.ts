// backend/src/services/systemSetting.service.ts
import { supabaseAdmin } from './supabase-admin.service';
import { auditLogService } from './auditLog.service';
import { BadRequestError } from '../utils/errors';
import logger from '../utils/logger';

export type AdpRegistrationStatus = 'OPEN' | 'CLOSED';

const ADP_REG_KEY = 'adp_registration_status';

class SystemSettingService {
  /**
   * Reads `adp_registration_status` from SystemSetting.
   * Fails closed ('CLOSED') if missing, unreadable, or invalid.
   */
  async getAdpRegistrationStatus(): Promise<AdpRegistrationStatus> {
    if (!supabaseAdmin) {
      return 'CLOSED';
    }
    try {
      const { data, error } = await supabaseAdmin
        .from('SystemSetting')
        .select('value')
        .eq('key', ADP_REG_KEY)
        .maybeSingle();

      if (error || !data) {
        return 'CLOSED';
      }
      return String(data.value).toUpperCase() === 'OPEN' ? 'OPEN' : 'CLOSED';
    } catch (err: any) {
      logger.warn('[SystemSettingService] Failed to read adp_registration_status (failing closed):', err?.message);
      return 'CLOSED';
    }
  }

  /**
   * Returns full metadata for the Operational Portal.
   * Fails closed ('CLOSED') if unreadable.
   */
  async getAdpRegistrationDetails(): Promise<{
    status: AdpRegistrationStatus;
    updatedBy: string | null;
    updatedAt: string | null;
  }> {
    if (!supabaseAdmin) {
      return { status: 'CLOSED', updatedBy: null, updatedAt: null };
    }
    try {
      const { data, error } = await supabaseAdmin
        .from('SystemSetting')
        .select('value, updatedBy, updatedAt')
        .eq('key', ADP_REG_KEY)
        .maybeSingle();

      if (error || !data) {
        return { status: 'CLOSED', updatedBy: null, updatedAt: null };
      }

      return {
        status: String(data.value).toUpperCase() === 'OPEN' ? 'OPEN' : 'CLOSED',
        updatedBy: data.updatedBy ?? null,
        updatedAt: data.updatedAt ?? null,
      };
    } catch (err: any) {
      logger.warn('[SystemSettingService] Failed to read setting details (failing closed):', err?.message);
      return { status: 'CLOSED', updatedBy: null, updatedAt: null };
    }
  }

  /**
   * Updates `adp_registration_status` (Super Admin only, enforced in route)
   * and writes an immutable entry to AuditLog.
   */
  async setAdpRegistrationStatus(
    newStatus: string,
    actor: { id?: string | null; email?: string | null; role?: string | null },
  ): Promise<{ status: AdpRegistrationStatus; updatedBy: string; updatedAt: string }> {
    const normalized = String(newStatus || '').trim().toUpperCase();
    if (normalized !== 'OPEN' && normalized !== 'CLOSED') {
      throw new BadRequestError("Status must be 'OPEN' or 'CLOSED'");
    }

    if (!supabaseAdmin) {
      throw new BadRequestError('Database service unavailable');
    }

    const oldStatus = await this.getAdpRegistrationStatus();
    const updatedBy = actor.email || actor.id || 'SuperAdmin';
    const updatedAt = new Date().toISOString();

    const { error } = await supabaseAdmin
      .from('SystemSetting')
      .upsert(
        {
          key: ADP_REG_KEY,
          value: normalized,
          updatedBy,
          updatedAt,
        },
        { onConflict: 'key' },
      );

    if (error) {
      throw new BadRequestError(error.message || 'Failed to update ADP registration status');
    }

    await auditLogService.record({
      actorId: actor.id ?? null,
      actorEmail: actor.email ?? null,
      actorRole: actor.role ?? null,
      action: 'ADP_REGISTRATION_AVAILABILITY_CHANGED',
      entityType: 'SystemSetting',
      entityId: ADP_REG_KEY,
      oldValue: { status: oldStatus },
      newValue: { status: normalized },
    });

    return {
      status: normalized as AdpRegistrationStatus,
      updatedBy,
      updatedAt,
    };
  }
}

export const systemSettingService = new SystemSettingService();
