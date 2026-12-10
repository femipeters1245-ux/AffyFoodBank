// backend/src/services/auditLog.service.ts
import { v4 as uuidv4 } from 'uuid';
import prisma from '../prisma/client';
import { supabaseAdmin } from './supabase-admin.service';
import logger from '../utils/logger';

export interface AuditLogInput {
  actorId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  metadata?: unknown;
}

class AuditLogService {
  /**
   * Append an immutable audit log record (who, when, what, oldValue, newValue).
   * Tries Prisma first and falls back to Supabase Admin. Never throws to avoid
   * breaking primary operations if the AuditLog table is not yet migrated.
   */
  async record(input: AuditLogInput): Promise<void> {
    const id = uuidv4();
    const now = new Date();
    const payload = {
      id,
      actorId: input.actorId ?? null,
      actorEmail: input.actorEmail ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      oldValue: input.oldValue ?? null,
      newValue: input.newValue ?? null,
      metadata: input.metadata ?? null,
      createdAt: now.toISOString(),
    };

    try {
      await (prisma as any).auditLog.create({
        data: {
          id,
          actorId: payload.actorId,
          actorEmail: payload.actorEmail,
          actorRole: payload.actorRole,
          action: payload.action,
          entityType: payload.entityType,
          entityId: payload.entityId,
          oldValue: payload.oldValue as any,
          newValue: payload.newValue as any,
          metadata: payload.metadata as any,
          createdAt: now,
        },
      });
      return;
    } catch {
      // Fallback to Supabase Admin
    }

    if (supabaseAdmin) {
      try {
        const { error } = await supabaseAdmin.from('AuditLog').insert([payload]);
        if (error) {
          logger.warn('[AuditLogService] Supabase insert warning:', error.message);
        }
      } catch (err: any) {
        logger.warn('[AuditLogService] Failed to record audit log:', err?.message);
      }
    }
  }

  /**
   * List recent audit log entries (Admin-only, read-only).
   */
  async list(limit = 100, actionFilter?: string): Promise<any[]> {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
    try {
      const rows = await (prisma as any).auditLog.findMany({
        where: actionFilter ? { action: actionFilter } : undefined,
        orderBy: { createdAt: 'desc' },
        take: safeLimit,
      });
      if (rows && rows.length > 0) return rows;
    } catch {
      // Fallback to Supabase Admin
    }

    if (supabaseAdmin) {
      try {
        let query = supabaseAdmin
          .from('AuditLog')
          .select('*')
          .order('createdAt', { ascending: false })
          .limit(safeLimit);
        if (actionFilter) {
          query = query.eq('action', actionFilter);
        }
        const { data, error } = await query;
        if (!error && data) return data;
      } catch (err: any) {
        logger.warn('[AuditLogService] Supabase list warning:', err?.message);
      }
    }

    return [];
  }
}

export const auditLogService = new AuditLogService();
