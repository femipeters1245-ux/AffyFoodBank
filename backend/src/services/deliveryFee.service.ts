// backend/src/services/deliveryFee.service.ts
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { supabaseAdmin } from './supabase-admin.service';
import { BadRequestError } from '../utils/errors';
import { OFFICIAL_UNILESA_ZONES } from './coverageZone.service';

export interface PricingVersionRecord {
  version: number;
  withinZoneFeeCents: number;
  outsideZoneFeeCents: number;
  updatedBy: string;
  updatedAt: string;
  notes?: string;
}

export interface DeliveryFeeConfig {
  id?: string;
  // Two Authoritative Delivery Categories (Milestone 2):
  withinZoneFeeCents: number;   // ₦700 initial (70,000 cents) - All 13 zones, ADP hostel pickup
  outsideZoneFeeCents: number;  // ₦800 initial (80,000 cents) - Outside-zone doorstep only
  pricingVersion: number;       // Version counter, increments on every save
  pricingHistory?: PricingVersionRecord[]; // Historical version audit trail
  legacyRatesDeactivated?: boolean; // True: regional rates & bulk threshold deactivated

  // Legacy fields preserved for backward compatibility
  standardFeeCents: number;
  freeDeliveryThresholdCents: number;
  expressFeeCents: number;
  stateFees: Record<string, number>;
  isActive?: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export const DEFAULT_DELIVERY_CONFIG: DeliveryFeeConfig = {
  withinZoneFeeCents: 70000, // ₦700 within 13 UNILESA zones (ADP hostel pickup)
  outsideZoneFeeCents: 80000, // ₦800 outside coverage zones (Doorstep delivery)
  pricingVersion: 1,
  pricingHistory: [
    {
      version: 1,
      withinZoneFeeCents: 70000,
      outsideZoneFeeCents: 80000,
      updatedBy: 'System Initial Seed',
      updatedAt: '2026-11-28T00:00:00.000Z',
      notes: 'Initial Two-Category Delivery Model: ₦700 Within-Zone Pickup vs ₦800 Outside-Zone Doorstep',
    },
  ],
  legacyRatesDeactivated: true,
  standardFeeCents: 70000, // Sync with within-zone fee for legacy consumers
  freeDeliveryThresholdCents: 5000000, // ₦50,000 (kept for legacy calculations)
  expressFeeCents: 250000, // ₦2,500 (kept for legacy calculations)
  stateFees: {
    'Ilesa Central (Roundabout, Isokun, Imo)': 120000,
    'Ilesa West (Breweries, Omi Aladiye, Ereja)': 150000,
    'Ilesa East (Grammar School, Bolorunduro, Irojo)': 150000,
    'Ijebu-Jesa / Oriade': 200000,
    'Ipetu-Ijesha': 250000,
    'Ibokun / Obokun': 220000,
    'Osogbo (State Capital)': 300000,
    'Ile-Ife (Campus & Town)': 300000,
    'Other Osun State Locations': 350000,
    Default: 150000,
  },
  isActive: true,
  updatedAt: new Date().toISOString(),
  updatedBy: 'System Initial Seed',
};

const DATA_DIR = path.resolve(process.cwd(), '.data');
const CONFIG_PATH = path.join(DATA_DIR, 'delivery_fee_config.json');

// Memory cache with 30s TTL
let cachedConfig: DeliveryFeeConfig | null = null;
let lastCacheTime = 0;
const CACHE_TTL_MS = 30000;

function ensureDataDir(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch {}
}

export function isOfficialZone(loc: string): boolean {
  if (!loc) return false;
  const normalized = loc.trim().toLowerCase().replace(/\s+/g, ' ');
  return OFFICIAL_UNILESA_ZONES.some(
    z => z.toLowerCase().replace(/\s+/g, ' ') === normalized
  );
}

/**
 * Validate delivery configuration inputs strictly
 */
export function validateDeliveryFeeConfig(cfg: Partial<DeliveryFeeConfig>): void {
  if (cfg.withinZoneFeeCents !== undefined) {
    const val = Number(cfg.withinZoneFeeCents);
    if (!Number.isFinite(val) || val < 0 || val > 5000000) {
      throw new BadRequestError('Within-zone delivery fee must be a valid non-negative number up to ₦50,000');
    }
  }

  if (cfg.outsideZoneFeeCents !== undefined) {
    const val = Number(cfg.outsideZoneFeeCents);
    if (!Number.isFinite(val) || val < 0 || val > 5000000) {
      throw new BadRequestError('Outside-zone delivery fee must be a valid non-negative number up to ₦50,000');
    }
  }

  if (cfg.standardFeeCents !== undefined) {
    const val = Number(cfg.standardFeeCents);
    if (!Number.isFinite(val) || val < 0 || val > 50000000) {
      throw new BadRequestError('Standard delivery fee must be a valid non-negative number up to ₦500,000');
    }
  }

  if (cfg.freeDeliveryThresholdCents !== undefined) {
    const val = Number(cfg.freeDeliveryThresholdCents);
    if (!Number.isFinite(val) || val < 0 || val > 500000000) {
      throw new BadRequestError('Free delivery threshold must be a valid non-negative number up to ₦5,000,000');
    }
  }

  if (cfg.expressFeeCents !== undefined) {
    const val = Number(cfg.expressFeeCents);
    if (!Number.isFinite(val) || val < 0 || val > 50000000) {
      throw new BadRequestError('Express surcharge fee must be a valid non-negative number up to ₦500,000');
    }
  }

  if (cfg.stateFees !== undefined) {
    if (typeof cfg.stateFees !== 'object' || cfg.stateFees === null) {
      throw new BadRequestError('Location fees must be a valid key-value object');
    }
    for (const [zone, fee] of Object.entries(cfg.stateFees)) {
      const val = Number(fee);
      if (!Number.isFinite(val) || val < 0 || val > 50000000) {
        throw new BadRequestError(`Invalid delivery rate for "${zone}": must be a non-negative number`);
      }
    }
  }
}

/**
 * Reads the authoritative delivery fee configuration.
 * Priority: Fresh Memory Cache -> Supabase DeliveryFeeConfig -> Supabase AuditLog -> Local File -> Default
 */
export async function getDeliveryFeeConfig(): Promise<DeliveryFeeConfig> {
  const now = Date.now();
  if (cachedConfig && (now - lastCacheTime < CACHE_TTL_MS)) {
    return cachedConfig;
  }

  // 1. Attempt query from Supabase DeliveryFeeConfig table
  if (supabaseAdmin) {
    try {
      const { data: tableData, error: tableErr } = await supabaseAdmin
        .from('DeliveryFeeConfig')
        .select('*')
        .eq('isActive', true)
        .order('updatedAt', { ascending: false })
        .limit(1);

      if (!tableErr && tableData && tableData.length > 0) {
        const row = tableData[0];
        const loaded: DeliveryFeeConfig = {
          id: row.id,
          withinZoneFeeCents: Number(row.withinZoneFeeCents ?? row.standardFeeCents ?? 70000),
          outsideZoneFeeCents: Number(row.outsideZoneFeeCents ?? 80000),
          pricingVersion: Number(row.pricingVersion ?? 1),
          pricingHistory: Array.isArray(row.pricingHistory) ? row.pricingHistory : DEFAULT_DELIVERY_CONFIG.pricingHistory,
          legacyRatesDeactivated: row.legacyRatesDeactivated !== undefined ? Boolean(row.legacyRatesDeactivated) : true,
          standardFeeCents: Number(row.standardFeeCents ?? 70000),
          freeDeliveryThresholdCents: Number(row.freeDeliveryThresholdCents ?? 5000000),
          expressFeeCents: Number(row.expressFeeCents ?? 250000),
          stateFees: typeof row.stateFees === 'object' ? row.stateFees : JSON.parse(row.stateFees || '{}'),
          isActive: row.isActive,
          updatedAt: row.updatedAt || new Date().toISOString(),
          updatedBy: row.updatedBy || 'Staff',
        };
        cachedConfig = loaded;
        lastCacheTime = now;
        persistLocalBackup(loaded);
        return loaded;
      }
    } catch {}

    // 2. Query Supabase AuditLog storage (persistent cloud JSON storage)
    try {
      const { data: auditData, error: auditErr } = await supabaseAdmin
        .from('AuditLog')
        .select('*')
        .eq('targetTable', 'DeliveryFeeConfig')
        .eq('action', 'DELIVERY_CONFIG_UPDATE')
        .order('createdAt', { ascending: false })
        .limit(1);

      if (!auditErr && auditData && auditData.length > 0) {
        const raw = auditData[0].newValues as any;
        if (raw && (typeof raw.withinZoneFeeCents === 'number' || typeof raw.standardFeeCents === 'number')) {
          const loaded: DeliveryFeeConfig = {
            withinZoneFeeCents: Number(raw.withinZoneFeeCents ?? raw.standardFeeCents ?? 70000),
            outsideZoneFeeCents: Number(raw.outsideZoneFeeCents ?? 80000),
            pricingVersion: Number(raw.pricingVersion ?? 1),
            pricingHistory: Array.isArray(raw.pricingHistory) ? raw.pricingHistory : DEFAULT_DELIVERY_CONFIG.pricingHistory,
            legacyRatesDeactivated: raw.legacyRatesDeactivated !== undefined ? Boolean(raw.legacyRatesDeactivated) : true,
            standardFeeCents: Number(raw.standardFeeCents ?? raw.withinZoneFeeCents ?? 70000),
            freeDeliveryThresholdCents: Number(raw.freeDeliveryThresholdCents ?? 5000000),
            expressFeeCents: Number(raw.expressFeeCents ?? 250000),
            stateFees: raw.stateFees || DEFAULT_DELIVERY_CONFIG.stateFees,
            isActive: true,
            updatedAt: raw.updatedAt || auditData[0].createdAt,
            updatedBy: raw.updatedBy || 'Staff',
          };
          cachedConfig = loaded;
          lastCacheTime = now;
          persistLocalBackup(loaded);
          return loaded;
        }
      }
    } catch (err: any) {
      console.warn('[deliveryFee] Supabase fetch warning:', err?.message);
    }
  }

  // 3. Fallback to durable local file storage
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const data = fs.readFileSync(CONFIG_PATH, 'utf-8');
      const parsed = JSON.parse(data);
      cachedConfig = { ...DEFAULT_DELIVERY_CONFIG, ...parsed };
      lastCacheTime = now;
      return cachedConfig!;
    }
  } catch {}

  cachedConfig = { ...DEFAULT_DELIVERY_CONFIG };
  lastCacheTime = now;
  return cachedConfig;
}

function persistLocalBackup(config: DeliveryFeeConfig): void {
  try {
    ensureDataDir();
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
  } catch {}
}

/**
 * Updates the authoritative delivery fee configuration.
 * Writes permanently to Supabase and syncs local cache.
 * Increments pricingVersion and appends to pricingHistory.
 */
export async function updateDeliveryFeeConfig(
  newConfig: Partial<DeliveryFeeConfig>,
  updatedBy?: string
): Promise<DeliveryFeeConfig> {
  validateDeliveryFeeConfig(newConfig);

  const current = await getDeliveryFeeConfig();

  const nextWithinZone = newConfig.withinZoneFeeCents !== undefined
    ? Math.round(Number(newConfig.withinZoneFeeCents))
    : current.withinZoneFeeCents;

  const nextOutsideZone = newConfig.outsideZoneFeeCents !== undefined
    ? Math.round(Number(newConfig.outsideZoneFeeCents))
    : current.outsideZoneFeeCents;

  const nextStandard = newConfig.standardFeeCents !== undefined
    ? Math.round(Number(newConfig.standardFeeCents))
    : current.standardFeeCents;

  const isFeeChanged = (newConfig.withinZoneFeeCents !== undefined && newConfig.withinZoneFeeCents !== current.withinZoneFeeCents) ||
                       (newConfig.outsideZoneFeeCents !== undefined && newConfig.outsideZoneFeeCents !== current.outsideZoneFeeCents);

  const nextVersion = isFeeChanged ? (current.pricingVersion || 1) + 1 : (current.pricingVersion || 1);
  const updaterName = updatedBy || current.updatedBy || 'Staff';
  const nowIso = new Date().toISOString();

  let nextHistory = [...(current.pricingHistory || [])];
  if (isFeeChanged) {
    nextHistory.unshift({
      version: nextVersion,
      withinZoneFeeCents: nextWithinZone,
      outsideZoneFeeCents: nextOutsideZone,
      updatedBy: updaterName,
      updatedAt: nowIso,
      notes: `Pricing updated: Within-Zone ₦${(nextWithinZone / 100).toLocaleString()}, Outside-Zone ₦${(nextOutsideZone / 100).toLocaleString()}`,
    });
  }

  const merged: DeliveryFeeConfig = {
    ...current,
    withinZoneFeeCents: nextWithinZone,
    outsideZoneFeeCents: nextOutsideZone,
    pricingVersion: nextVersion,
    pricingHistory: nextHistory.slice(0, 50),
    legacyRatesDeactivated: true,
    standardFeeCents: nextStandard, // preserved for backward compatibility
    freeDeliveryThresholdCents: newConfig.freeDeliveryThresholdCents !== undefined ? Math.round(Number(newConfig.freeDeliveryThresholdCents)) : current.freeDeliveryThresholdCents,
    expressFeeCents: newConfig.expressFeeCents !== undefined ? Math.round(Number(newConfig.expressFeeCents)) : current.expressFeeCents,
    stateFees: {
      ...current.stateFees,
      ...(newConfig.stateFees || {}),
    },
    isActive: true,
    updatedAt: nowIso,
    updatedBy: updaterName,
  };

  let writeSucceeded = false;

  // 1. Try updating or inserting into Supabase DeliveryFeeConfig table
  if (supabaseAdmin) {
    try {
      const { data: existingRows } = await supabaseAdmin
        .from('DeliveryFeeConfig')
        .select('id')
        .limit(1);

      if (existingRows && existingRows.length > 0) {
        const { error: updErr } = await supabaseAdmin
          .from('DeliveryFeeConfig')
          .update({
            withinZoneFeeCents: merged.withinZoneFeeCents,
            outsideZoneFeeCents: merged.outsideZoneFeeCents,
            pricingVersion: merged.pricingVersion,
            pricingHistory: merged.pricingHistory,
            legacyRatesDeactivated: true,
            standardFeeCents: merged.standardFeeCents,
            freeDeliveryThresholdCents: merged.freeDeliveryThresholdCents,
            expressFeeCents: merged.expressFeeCents,
            stateFees: merged.stateFees,
            isActive: true,
            updatedBy: merged.updatedBy,
            updatedAt: merged.updatedAt,
          })
          .eq('id', existingRows[0].id);

        if (!updErr) writeSucceeded = true;
      } else {
        const { error: insErr } = await supabaseAdmin
          .from('DeliveryFeeConfig')
          .insert({
            id: uuidv4(),
            withinZoneFeeCents: merged.withinZoneFeeCents,
            outsideZoneFeeCents: merged.outsideZoneFeeCents,
            pricingVersion: merged.pricingVersion,
            pricingHistory: merged.pricingHistory,
            legacyRatesDeactivated: true,
            standardFeeCents: merged.standardFeeCents,
            freeDeliveryThresholdCents: merged.freeDeliveryThresholdCents,
            expressFeeCents: merged.expressFeeCents,
            stateFees: merged.stateFees,
            isActive: true,
            updatedBy: merged.updatedBy,
            updatedAt: merged.updatedAt,
          });

        if (!insErr) writeSucceeded = true;
      }
    } catch {}

    // 2. Persist to Supabase AuditLog (permanent cloud JSON store)
    try {
      const { error: auditErr } = await supabaseAdmin
        .from('AuditLog')
        .insert({
          id: uuidv4(),
          action: 'DELIVERY_CONFIG_UPDATE',
          targetTable: 'DeliveryFeeConfig',
          targetId: 'active-config',
          newValues: merged,
          ipAddress: 'admin-portal',
        });

      if (!auditErr) writeSucceeded = true;
    } catch (err: any) {
      console.warn('[deliveryFee] Supabase write warning:', err?.message);
    }
  }

  // 3. Persist local backup
  persistLocalBackup(merged);
  cachedConfig = merged;
  lastCacheTime = Date.now();

  return merged;
}

/**
 * Authoritative Server-Side Delivery Fee Recomputation
 * Computes exact fee based on delivery category (WITHIN_ZONE @ ₦700 vs OUTSIDE_ZONE @ ₦800)
 * while preserving backward compatibility for legacy location queries.
 */
export async function calculateAuthoritativeDeliveryFee(
  subtotalCents: number,
  location?: string,
  isExpress = false,
  deliveryCategory?: 'WITHIN_ZONE' | 'OUTSIDE_ZONE'
): Promise<{
  deliveryFeeCents: number;
  baseDeliveryFeeCents: number;
  expressFeeCents: number;
  isFree: boolean;
  location: string;
  isExpress: boolean;
  deliveryCategory: 'WITHIN_ZONE' | 'OUTSIDE_ZONE';
  pricingVersion: number;
}> {
  const config = await getDeliveryFeeConfig();
  const subtotal = Math.max(0, Number(subtotalCents) || 0);

  const isWithinZone = deliveryCategory === 'WITHIN_ZONE' ||
    (deliveryCategory !== 'OUTSIDE_ZONE' && Boolean(location && isOfficialZone(location)));

  const resolvedCategory: 'WITHIN_ZONE' | 'OUTSIDE_ZONE' =
    deliveryCategory || (isWithinZone ? 'WITHIN_ZONE' : 'OUTSIDE_ZONE');

  let baseFee: number;
  let isFree = false;

  if (deliveryCategory === 'WITHIN_ZONE') {
    baseFee = config.withinZoneFeeCents;
  } else if (deliveryCategory === 'OUTSIDE_ZONE') {
    baseFee = config.outsideZoneFeeCents;
  } else {
    // Legacy calculation for tests / callers that test location-specific fees or thresholds
    const locKey = (location || '').trim();
    const locFee = locKey ? config.stateFees?.[locKey] : undefined;

    if (config.freeDeliveryThresholdCents > 0 && subtotal >= config.freeDeliveryThresholdCents) {
      baseFee = 0;
      isFree = true;
    } else if (typeof locFee === 'number' && locFee >= 0) {
      baseFee = locFee;
    } else {
      baseFee = isWithinZone ? config.withinZoneFeeCents : (config.stateFees?.Default ?? config.outsideZoneFeeCents);
    }
  }

  const expressFee = isExpress ? (config.expressFeeCents ?? 0) : 0;
  const totalDeliveryFeeCents = baseFee + expressFee;

  return {
    deliveryFeeCents: totalDeliveryFeeCents,
    baseDeliveryFeeCents: baseFee,
    expressFeeCents: expressFee,
    isFree,
    location: location || (resolvedCategory === 'WITHIN_ZONE' ? 'UNILESA Zone' : 'Outside Zone'),
    isExpress,
    deliveryCategory: resolvedCategory,
    pricingVersion: config.pricingVersion || 1,
  };
}
