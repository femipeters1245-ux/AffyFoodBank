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
   * Append an immutable audit log record (who, when, what, oldValues, newValues).
   * Maps to the Prisma AuditLog model (`userId`, `action`, `targetTable`, `targetId`, `oldValues`, `newValues`).
   */
  async record(input: AuditLogInput): Promise<void> {
    const id = uuidv4();
    const now = new Date();
    const enrichedNewValues = {
      ...(typeof input.newValue === 'object' && input.newValue !== null ? (input.newValue as Record<string, unknown>) : { value: input.newValue ?? null }),
      ...(input.actorEmail ? { _actorEmail: input.actorEmail } : {}),
      ...(input.actorRole ? { _actorRole: input.actorRole } : {}),
      ...(input.metadata ? { _metadata: input.metadata } : {}),
    };

    const payload = {
      id,
      userId: input.actorId ?? null,
      action: input.action,
      targetTable: input.entityType,
      targetId: input.entityId ?? null,
      oldValues: input.oldValue ?? null,
      newValues: enrichedNewValues,
      createdAt: now.toISOString(),
    };

    try {
      await prisma.auditLog.create({
        data: {
          id,
          userId: payload.userId,
          action: payload.action,
          targetTable: payload.targetTable,
          targetId: payload.targetId,
          oldValues: payload.oldValues as any,
          newValues: payload.newValues as any,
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
    const formatRow = (r: any) => ({
      id: r.id,
      createdAt: r.createdAt,
      actorId: r.userId ?? null,
      actorEmail: r.newValues?._actorEmail ?? r.user?.email ?? null,
      actorRole: r.newValues?._actorRole ?? null,
      action: r.action,
      entityType: r.targetTable ?? 'System',
      entityId: r.targetId ?? null,
      oldValue: r.oldValues ?? null,
      newValue: r.newValues ?? null,
    });

    try {
      const rows = await prisma.auditLog.findMany({
        where: actionFilter ? { action: actionFilter } : undefined,
        include: { user: { select: { email: true } } },
        orderBy: { createdAt: 'desc' },
        take: safeLimit,
      });
      if (rows && rows.length > 0) return rows.map(formatRow);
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
        if (!error && data) return data.map(formatRow);
      } catch (err: any) {
        logger.warn('[AuditLogService] Supabase list warning:', err?.message);
      }
    }

    return [];
  }
}

export const auditLogService = new AuditLogService();
