// frontend/src/pages/AdminDashboardPage.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { formatNaira } from '../utils/format';
import { AffyLogo } from '../components/AffyLogo';
import { adminApi } from '../services/api';
import {
  supabaseProducts,
  supabaseCategories,
  supabaseUnits,
  supabasePackages,
  SupabaseProduct,
  SupabaseCategory,
  SupabaseUnit,
  SupabasePackage,
} from '../lib/supabase';

export interface AdminProduct {
  id: string;
  name: string;
  description: string;
  category: string;
  category_id?: string;
  stock: number;
  unit: string;
  unit_id?: string;
  priceCents: number;
  imageUrl: string;
  status: 'In Stock' | 'Low Stock' | 'Out of Stock';
}

// Helper: map Supabase product to AdminProduct
function mapToAdminProduct(p: SupabaseProduct): AdminProduct {
  const inv = Array.isArray(p.inventory) ? p.inventory[0] : p.inventory;
  const qty = inv ? Number(inv.quantity) : 0;
  const threshold = inv ? Number(inv.low_stock_threshold) : 20;
  return {
    id: p.id,
    name: p.name,
    description: p.description ?? '',
    category: p.category?.name ?? 'Uncategorised',
    category_id: p.category_id ?? undefined,
    stock: qty,
    unit: p.unit?.name ?? 'unit',
    unit_id: p.unit_id ?? undefined,
    priceCents: p.price_cents,
    imageUrl: p.image_url ?? '',
    status: qty <= 0 ? 'Out of Stock' : qty <= threshold ? 'Low Stock' : 'In Stock',
  };
}

export interface CustomerKYC {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  state: string;
  bvnOrNinMasked: string;
  kycStatus: 'VERIFIED' | 'PENDING' | 'FLAGGED';
  kycTier: string;
  walletBalanceCents: number;
  ordersCount: number;
  registeredDate: string;
}

export interface AdminOrder {
  id: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  state: string;
  itemsSummary: string;
  totalAmountCents: number;
  paymentChannel: 'Online' | 'TransactPay' | 'Wallet';
  paymentStatus: 'PAID' | 'PENDING' | 'FAILED';
  deliveryStatus: 'PENDING' | 'PROCESSING' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
  assignedRider: string;
  riderPhone: string;
  notes: string;
  createdAt: string;
  deliveryCategory?: 'WITHIN_ZONE' | 'OUTSIDE_ZONE';
  collectionVerificationCode?: string | null;
  adpOperator?: any;
}

export interface DeliveryFeeSettings {
  withinZoneFeeNaira: number;
  outsideZoneFeeNaira: number;
  pricingVersion?: number;
  pricingHistory?: Array<{
    version: number;
    withinZoneFeeCents: number;
    outsideZoneFeeCents: number;
    updatedBy: string;
    updatedAt: string;
    note?: string;
  }>;
  updatedAt?: string;
  updatedBy?: string;
}

export interface TransactionRecord {
  id: string;
  reference: string;
  customerName: string;
  customerEmail: string;
  channel: string;
  type: 'FOODSTUFF_PURCHASE' | 'WALLET_TOPUP' | 'SAVINGS_CONTRIBUTION' | 'REFUND';
  amountCents: number;
  direction: 'IN' | 'OUT';
  status: 'SUCCESSFUL' | 'PENDING' | 'FAILED';
  date: string;
}

export const AdminDashboardPage: React.FC = () => {
  const { user } = useAuth();

  const roleLower = (user?.role || '').toLowerCase();
  const isSuperAdmin =
    roleLower === 'superadmin' ||
    user?.email?.toLowerCase() === 'affybrand@gmail.com';
  const isAdminOrSuperAdmin =
    roleLower === 'admin' ||
    roleLower === 'superadmin' ||
    user?.email?.toLowerCase() === 'affybrand@gmail.com' ||
    user?.email?.toLowerCase() === 'admin@affyfoodbank.ng';
  const isFinanceStaff = roleLower === 'financestaff';
  const isLogisticsStaff = roleLower === 'logisticsstaff';

  const isAdminOrStaff =
    isAdminOrSuperAdmin ||
    isFinanceStaff ||
    isLogisticsStaff;

  type PortalTab =
    | 'overview'
    | 'inventory'
    | 'bundles'
    | 'deliveries'
    | 'dispatch'
    | 'adp-zones'
    | 'delivery-fee'
    | 'adp-applications'
    | 'adp-operators'
    | 'adp-earnings'
    | 'kyc'
    | 'transactions'
    | 'finance-refunds'
    | 'finance-adp-payments'
    | 'wallet-archive'
    | 'staff-roles'
    | 'audit-log';

  const defaultTab: PortalTab =
    isFinanceStaff ? 'transactions' : isLogisticsStaff ? 'deliveries' : 'overview';
  const [activeTab, setActiveTab] = useState<PortalTab>(defaultTab);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('ALL');
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<AdminOrder | null>(null);

  // ─── Products state — sourced exclusively from Supabase ──────────────────────
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [categories, setCategories] = useState<SupabaseCategory[]>([]);
  const [units, setUnits] = useState<SupabaseUnit[]>([]);

  // ─── Food Bundles & Packages state — sourced from Supabase ───────────────────
  const [packages, setPackages] = useState<SupabasePackage[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(false);
  const [editingPackage, setEditingPackage] = useState<SupabasePackage | null>(null);
  const [savingPackage, setSavingPackage] = useState(false);
  // Draft items list inside the editor — each entry links to an inventory product
  const [draftItems, setDraftItems] = useState<Array<{
    productId: string;
    name: string;
    priceCents: number;
    quantity: number;
  }>>([]);
  const [itemSearch, setItemSearch] = useState('');

  const [customers, setCustomers] = useState<CustomerKYC[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [stats, setStats] = useState<{
    totalProducts: number;
    totalCustomers: number;
    totalOrders: number;
    pendingOrders?: number;
    paidOrders?: number;
    awaitingProcessingOrders?: number;
    inTransitOrders?: number;
    completedOrders?: number;
    cancelledOrders?: number;
    refundedOrders?: number;
    revenueCents?: number;
    revenueDefinition?: string;
    lowStockItems: number;
    publishedBundles?: number;
    totalBundles?: number;
    pendingAdpApprovals?: number;
    activeZones?: number;
    coveredZones?: number;
    uncoveredZones?: number;
    paymentsNeedingReconciliation?: number;
    alerts?: {
      newAdpApplications: number;
      ordersAwaitingProcessing: number;
      paymentsNeedingReconciliation: number;
      lowStockItems: number;
      uncoveredZones: number;
    };
    totalCustFundsCents?: number;
  } | null>(null);

  // ─── Separated Finance, Staff & Audit Log State ─────────────────────────────
  const [marketplacePayments, setMarketplacePayments] = useState<any[]>([]);
  const [refundsList, setRefundsList] = useState<any[]>([]);
  const [walletArchive, setWalletArchive] = useState<any[]>([]);
  const [financeLoading, setFinanceLoading] = useState(false);

  const [staffList, setStaffList] = useState<any[]>([]);
  const [rolesList, setRolesList] = useState<any[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);

  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditLogsLoading, setAuditLogsLoading] = useState(false);
  const [auditActionFilter, setAuditActionFilter] = useState<string>('');

  const [adpRegSetting, setAdpRegSetting] = useState<{
    status: 'OPEN' | 'CLOSED';
    updatedBy: string | null;
    updatedAt: string | null;
  }>({ status: 'CLOSED', updatedBy: null, updatedAt: null });
  const [togglingAdpReg, setTogglingAdpReg] = useState(false);

  // ─── TransactPay Dedicated Funding Events Oversight ─────────────────────────
  const [fundingEvents, setFundingEvents] = useState<any[]>([]);
  const [fundingEventsLoading, setFundingEventsLoading] = useState(false);
  const [fundingFilter, setFundingFilter] = useState<'ALL' | 'NEEDS_REVIEW'>('ALL');
  const [reverifyingSessionId, setReverifyingSessionId] = useState<string | null>(null);

  const loadFundingEvents = useCallback(async (needsReview = false) => {
    try {
      setFundingEventsLoading(true);
      const res = await adminApi.getFundingEvents({ needsReview });
      if (res?.events) {
        setFundingEvents(res.events);
      }
    } catch (e) {
      console.warn('[Admin] Could not load funding events:', e);
    } finally {
      setFundingEventsLoading(false);
    }
  }, []);

  const handleReverify = async (sessionId: string) => {
    try {
      setReverifyingSessionId(sessionId);
      const res = await adminApi.reverifyFundingEvent(sessionId);
      alert(`Re-verification result: ${res.status} - ${res.message}`);
      loadFundingEvents(fundingFilter === 'NEEDS_REVIEW');
    } catch (err: any) {
      alert(`Re-verification error: ${err.response?.data?.message || err.message}`);
    } finally {
      setReverifyingSessionId(null);
    }
  };

  // ─── UNILESA Coverage Zones & ADP Network (Milestones 1 & 5) ────────────────
  const [zones, setZones] = useState<any[]>([]);
  const [zonesLoading, setZonesLoading] = useState(false);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneTarget, setNewZoneTarget] = useState(2);
  const [isCreatingZone, setIsCreatingZone] = useState(false);
  const [seedingZones, setSeedingZones] = useState(false);
  const [zoneSearchQuery, setZoneSearchQuery] = useState('');

  const loadZones = useCallback(async () => {
    try {
      setZonesLoading(true);
      const data = await adminApi.getZones();
      if (Array.isArray(data)) {
        setZones(data);
      }
    } catch (err: any) {
      console.warn('[Admin] Could not load coverage zones:', err);
    } finally {
      setZonesLoading(false);
    }
  }, []);

  const handleCreateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newZoneName.trim()) return;
    try {
      setIsCreatingZone(true);
      await adminApi.createZone({ name: newZoneName.trim(), targetAdpCount: Number(newZoneTarget) || 2 });
      showToast(`✓ Zone "${newZoneName.trim()}" created successfully`);
      setNewZoneName('');
      setNewZoneTarget(2);
      await loadZones();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Failed to create zone');
    } finally {
      setIsCreatingZone(false);
    }
  };

  const handleToggleZone = async (zone: any) => {
    const nextState = !zone.isActive;
    try {
      await adminApi.toggleZone(zone.id, nextState);
      showToast(`✓ Zone "${zone.name}" ${nextState ? 'activated' : 'deactivated'}`);
      await loadZones();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Failed to update zone status');
    }
  };

  const handleUpdateZoneTarget = async (zone: any, newTarget: number) => {
    if (newTarget < 1) return;
    try {
      await adminApi.updateZoneTarget(zone.id, newTarget);
      showToast(`✓ Target for "${zone.name}" updated to ${newTarget}`);
      await loadZones();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Failed to update target count');
    }
  };

  const handleSeedZones = async () => {
    if (!confirm('Seed or refresh the 13 official UNILESA coverage zones? This is idempotent and will not delete any existing records.')) return;
    try {
      setSeedingZones(true);
      const res = await adminApi.seedZones();
      showToast(`✓ ${res.message || 'Successfully seeded official 13 zones'}`);
      await loadZones();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Failed to seed zones');
    } finally {
      setSeedingZones(false);
    }
  };

  // ─── ADP Operator Applications Oversight ───────────────────────────────────
  const [adpApplications, setAdpApplications] = useState<any[]>([]);
  const [adpLoading, setAdpLoading] = useState(false);
  const [adpFilterStatus, setAdpFilterStatus] = useState<string>('ALL');
  const [adpFilterZone, setAdpFilterZone] = useState<string>('ALL');
  const [adpSearchQuery, setAdpSearchQuery] = useState('');
  const [selectedApp, setSelectedApp] = useState<any | null>(null);
  const [selectedDocUrl, setSelectedDocUrl] = useState<string | null>(null);
  const [loadingDocUrl, setLoadingDocUrl] = useState(false);
  const [verificationNotes, setVerificationNotes] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [suspensionReasonInput, setSuspensionReasonInput] = useState('');
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [revealedBankDetails, setRevealedBankDetails] = useState<{ [appId: string]: string }>({});
  const [isRevealingBank, setIsRevealingBank] = useState(false);
  const [isReverifyingBank, setIsReverifyingBank] = useState(false);

  const loadAdpApplications = useCallback(async () => {
    try {
      setAdpLoading(true);
      const params: any = {};
      if (adpFilterZone !== 'ALL') params.zoneId = adpFilterZone;
      if (adpFilterStatus !== 'ALL') params.status = adpFilterStatus;
      if (adpSearchQuery.trim()) params.search = adpSearchQuery.trim();
      const apps = await adminApi.listAdpApplications(params);
      setAdpApplications(apps || []);
    } catch (e) {
      console.warn('[Admin] Could not load ADP applications:', e);
    } finally {
      setAdpLoading(false);
    }
  }, [adpFilterZone, adpFilterStatus, adpSearchQuery]);

  const handleOpenAppDetails = async (app: any) => {
    setSelectedApp(app);
    setSelectedDocUrl(null);
    setVerificationNotes('');
    if (app.studentIdDocPath) {
      try {
        setLoadingDocUrl(true);
        const url = await adminApi.getAdpDocumentUrl(app.id);
        setSelectedDocUrl(url);
      } catch (e) {
        console.warn('Could not load doc URL:', e);
      } finally {
        setLoadingDocUrl(false);
      }
    }
  };

  const handleVerifyTrack = async (track: 'STUDENT' | 'HOSTEL' | 'PAYMENT', status: string) => {
    if (!selectedApp) return;
    try {
      setIsVerifying(true);
      const updated = await adminApi.verifyAdpTrack(selectedApp.id, {
        track,
        status,
        notes: verificationNotes.trim() || undefined,
      });
      setSelectedApp(updated);
      showToast(`✓ ${track} track updated to ${status}`);
      await loadAdpApplications();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Verification update failed');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleRevealBankDetails = async (appId: string) => {
    try {
      setIsRevealingBank(true);
      const res = await adminApi.revealAdpBankDetails(appId);
      if (res?.accountNumber) {
        setRevealedBankDetails((prev) => ({ ...prev, [appId]: res.accountNumber }));
        showToast('🔓 Full NUBAN account revealed (Access logged to Security Audit Trail)');
      }
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Failed to reveal bank details');
    } finally {
      setIsRevealingBank(false);
    }
  };

  const handleReverifyBank = async (appId: string) => {
    try {
      setIsReverifyingBank(true);
      const updated = await adminApi.reverifyAdpBank(appId);
      setSelectedApp(updated);
      showToast('✓ Bank details re-queried via TransactPay');
      await loadAdpApplications();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Bank re-verification failed');
    } finally {
      setIsReverifyingBank(false);
    }
  };

  // Milestone 4: Simple Admin Approval actions
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectAppTarget, setRejectAppTarget] = useState<any | null>(null);
  const [rejectReasonChoice, setRejectReasonChoice] = useState('Matriculation could not be verified');
  const [rejectReasonCustom, setRejectReasonCustom] = useState('');

  const handleApproveOperator = async (app?: any) => {
    const target = app || selectedApp;
    if (!target) return;
    if (!confirm(`Approve ${target.fullName} as an official ADP operator for ${target.coverageZone?.name || 'their zone'}?`)) return;
    try {
      setIsVerifying(true);
      const updated = await adminApi.approveAdpOperator(target.id, verificationNotes.trim() || undefined);
      if (selectedApp && selectedApp.id === target.id) setSelectedApp(updated);
      showToast(`✓ ${target.fullName} is now an APPROVED ADP Operator!`);
      await loadAdpApplications();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Approval failed');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleOpenRejectModal = (app: any) => {
    setRejectAppTarget(app);
    setRejectReasonChoice('Matriculation could not be verified');
    setRejectReasonCustom('');
    setShowRejectModal(true);
  };

  const handleConfirmReject = async () => {
    if (!rejectAppTarget) return;
    const finalReason = rejectReasonChoice === 'Other' ? rejectReasonCustom.trim() : rejectReasonChoice;
    if (!finalReason) {
      alert('Please enter or select a rejection reason.');
      return;
    }
    try {
      setIsVerifying(true);
      const updated = await adminApi.rejectAdpOperator(rejectAppTarget.id, finalReason);
      if (selectedApp && selectedApp.id === rejectAppTarget.id) setSelectedApp(updated);
      setShowRejectModal(false);
      setRejectAppTarget(null);
      showToast(`✕ Application for ${rejectAppTarget.fullName} rejected`);
      await loadAdpApplications();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Rejection failed');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleOpenBlockModal = (app: any) => {
    setSelectedApp(app);
    setSuspensionReasonInput('');
    setShowBlockModal(true);
  };

  const handleReactivateOperator = async (app?: any) => {
    const target = app || selectedApp;
    if (!target) return;
    if (!confirm(`Reactivate ${target.fullName} as an active ADP operator?`)) return;
    try {
      setIsVerifying(true);
      const updated = await adminApi.reactivateAdpOperator(target.id);
      if (selectedApp && selectedApp.id === target.id) setSelectedApp(updated);
      showToast(`✓ Operator ${target.fullName} reactivated successfully!`);
      await loadAdpApplications();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Reactivation failed');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleReopenOperator = async (app?: any) => {
    const target = app || selectedApp;
    if (!target) return;
    if (!confirm(`Reopen ${target.fullName}'s rejected application so they can submit one correction?`)) return;
    try {
      setIsVerifying(true);
      const updated = await adminApi.reopenAdpOperator(target.id, verificationNotes.trim() || undefined);
      if (selectedApp && selectedApp.id === target.id) setSelectedApp(updated);
      showToast(`🔓 Application for ${target.fullName} reopened for one correction`);
      await loadAdpApplications();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Reopen failed');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleSuspendOperator = async () => {
    if (!selectedApp || !suspensionReasonInput.trim()) {
      alert('Please provide a reason for suspension.');
      return;
    }
    try {
      setIsVerifying(true);
      const updated = await adminApi.suspendAdpOperator(selectedApp.id, suspensionReasonInput.trim());
      setSelectedApp(updated);
      setShowSuspendModal(false);
      setSuspensionReasonInput('');
      showToast(`✓ Operator ${selectedApp.fullName} suspended`);
      await loadAdpApplications();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Suspension failed');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleBlockOperator = async () => {
    if (!selectedApp || !suspensionReasonInput.trim()) {
      alert('Please provide a reason for blocking.');
      return;
    }
    try {
      setIsVerifying(true);
      const updated = await adminApi.blockAdpOperator(selectedApp.id, suspensionReasonInput.trim());
      setSelectedApp(updated);
      setShowBlockModal(false);
      setSuspensionReasonInput('');
      showToast(`✓ Operator ${selectedApp.fullName} blocked`);
      await loadAdpApplications();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Blocking failed');
    } finally {
      setIsVerifying(false);
    }
  };

  // ─── ADP Rates & Earnings Oversight (Milestone 7) ───────────────────────────
  const [adpRates, setAdpRates] = useState<any[]>([]);
  const [adpRatesLoading, setAdpRatesLoading] = useState(false);
  const [newRateNaira, setNewRateNaira] = useState<string>('');
  const [newRateZoneId, setNewRateZoneId] = useState<string>('GLOBAL');
  const [savingRate, setSavingRate] = useState(false);

  const [adpEarnings, setAdpEarnings] = useState<any[]>([]);
  const [adpPayoutBatches, setAdpPayoutBatches] = useState<any[]>([]);
  const [adpEarningsLoading, setAdpEarningsLoading] = useState(false);
  const [adpEarningFilterStatus, setAdpEarningFilterStatus] = useState<string>('ALL');
  const [selectedEarningIds, setSelectedEarningIds] = useState<string[]>([]);
  const [isProcessingPayout, setIsProcessingPayout] = useState(false);
  const [verifyingBatchId, setVerifyingBatchId] = useState<string | null>(null);

  const loadAdpRates = useCallback(async () => {
    try {
      setAdpRatesLoading(true);
      const rates = await adminApi.listAdpRates();
      setAdpRates(rates || []);
    } catch (e) {
      console.warn('[Admin] Could not load compensation rates:', e);
    } finally {
      setAdpRatesLoading(false);
    }
  }, []);

  const handleSaveAdpRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedRate = Number(newRateNaira);
    if (!parsedRate || parsedRate <= 0) {
      alert('Please enter a valid rate in Naira');
      return;
    }
    try {
      setSavingRate(true);
      const rateCents = Math.round(parsedRate * 100);
      await adminApi.setAdpRate({
        coverageZoneId: newRateZoneId === 'GLOBAL' ? null : newRateZoneId,
        ratePerCollectionCents: rateCents,
      });
      showToast(`✓ Compensation rate set to ₦${parsedRate.toLocaleString()} per completed collection`);
      setNewRateNaira('');
      await loadAdpRates();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Failed to set rate');
    } finally {
      setSavingRate(false);
    }
  };

  const loadAdpEarnings = useCallback(async () => {
    try {
      setAdpEarningsLoading(true);
      const params: any = {};
      if (adpEarningFilterStatus !== 'ALL') params.status = adpEarningFilterStatus;
      const [data, batches] = await Promise.all([
        adminApi.listAdpEarnings(params),
        adminApi.listAdpPayoutBatches().catch(() => []),
      ]);
      setAdpEarnings(data || []);
      setAdpPayoutBatches(batches || []);
    } catch (e) {
      console.warn('[Admin] Could not load earnings:', e);
    } finally {
      setAdpEarningsLoading(false);
    }
  }, [adpEarningFilterStatus]);

  const handleApproveBankManually = async (operatorId: string, notes?: string) => {
    if (!confirm('Confirm that this operator’s bank account details have been verified by Finance for payouts?')) return;
    try {
      setIsReverifyingBank(true);
      const updated = await adminApi.approveAdpBankManually(operatorId, notes);
      if (selectedApp && selectedApp.id === operatorId) {
        setSelectedApp(updated);
      }
      showToast('✓ Operator bank account verified by Finance!');
      await Promise.all([loadAdpApplications(), loadAdpEarnings()]);
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Bank approval failed');
    } finally {
      setIsReverifyingBank(false);
    }
  };

  const handleBatchPayout = async (operatorId: string, channel: 'TRANSACTPAY' | 'MANUAL') => {
    const unbatchedForOperator = adpEarnings.filter(
      (e) => e.adpOperatorId === operatorId && (e.status === 'PENDING' || e.status === 'APPROVED') && !e.payoutBatchId
    );
    if (unbatchedForOperator.length === 0) {
      alert('No unbatched earnings available for this operator.');
      return;
    }
    const operator = unbatchedForOperator[0]?.adpOperator;
    const isBankOk = operator?.bankVerified === true || operator?.paymentVerificationStatus === 'APPROVED';
    if (!isBankOk) {
      alert('Operator bank details must be verified by Finance before initiating a payout.');
      return;
    }

    const totalNaira = unbatchedForOperator.reduce((sum, e) => sum + Number(e.amountCents || 0), 0) / 100;
    if (!confirm(`Initiate payout of ₦${totalNaira.toLocaleString('en-NG', { minimumFractionDigits: 2 })} to ${operator?.fullName} via ${channel}?`)) return;

    try {
      setIsProcessingPayout(true);
      const batch = await adminApi.createAdpPayoutBatch({
        operatorId,
        earningIds: unbatchedForOperator.map((e) => e.id),
        channel,
      });
      const execRes = await adminApi.executeAdpPayoutBatch(batch.id);
      showToast(execRes?.message || `✓ Payout batch initiated for ${operator?.fullName}!`);
      await loadAdpEarnings();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Payout initiation failed');
    } finally {
      setIsProcessingPayout(false);
    }
  };

  const handleVerifyPayoutBatch = async (batchId: string) => {
    try {
      setVerifyingBatchId(batchId);
      const res = await adminApi.verifyAdpPayoutBatch(batchId);
      showToast(res?.message || 'Payout status refreshed');
      await loadAdpEarnings();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Payout requery failed');
    } finally {
      setVerifyingBatchId(null);
    }
  };

  const loadProducts = useCallback(async () => {
    try {
      setProductsLoading(true);
      setProductsError(null);
      const [data, cats, unitList, customerList, orderList, txList, statsData] = await Promise.all([
        supabaseProducts.listAll(),
        supabaseCategories.list(),
        supabaseUnits.list(),
        adminApi.getCustomers().catch(() => null),
        adminApi.getOrders().catch(() => null),
        adminApi.getTransactions().catch(() => null),
        adminApi.getStats().catch(() => null),
      ]);
      setProducts(data.map(mapToAdminProduct));
      setCategories(cats);
      setUnits(unitList);
      if (Array.isArray(customerList)) {
        setCustomers(customerList);
      }
      if (Array.isArray(orderList)) {
        setOrders(orderList);
      }
      if (Array.isArray(txList)) {
        setTransactions(txList);
      }
      if (statsData) {
        setStats(statsData);
      }
    } catch (err: any) {
      console.error('[Admin] Failed to load dashboard data:', err);
      setProductsError('Failed to load products from system inventory engine.');
    } finally {
      setProductsLoading(false);
    }
  }, []);

  const loadPackages = useCallback(async () => {
    try {
      setPackagesLoading(true);
      const pkgs = await supabasePackages.listAll();
      setPackages(pkgs);
    } catch (err: any) {
      console.error('[Admin] Failed to load packages:', err);
    } finally {
      setPackagesLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProducts();
    loadPackages();

    const handleInventoryChange = () => {
      loadProducts();
    };
    const handlePackagesChange = () => {
      loadPackages();
    };
    window.addEventListener('affy_inventory_updated', handleInventoryChange);
    window.addEventListener('affy_packages_updated', handlePackagesChange);
    return () => {
      window.removeEventListener('affy_inventory_updated', handleInventoryChange);
      window.removeEventListener('affy_packages_updated', handlePackagesChange);
    };
  }, [loadProducts, loadPackages]);

  const loadFinanceSection = useCallback(async (tab: PortalTab) => {
    try {
      setFinanceLoading(true);
      if (tab === 'transactions') {
        const data = await adminApi.getFinancePayments();
        setMarketplacePayments(data);
        loadFundingEvents(fundingFilter === 'NEEDS_REVIEW');
      } else if (tab === 'finance-refunds') {
        const data = await adminApi.getFinanceRefunds();
        setRefundsList(data);
      } else if (tab === 'wallet-archive') {
        const data = await adminApi.getFinanceWalletArchive();
        setWalletArchive(data);
      }
    } catch (e) {
      console.warn('[Admin] Could not load finance data:', e);
    } finally {
      setFinanceLoading(false);
    }
  }, [fundingFilter, loadFundingEvents]);

  const loadStaffData = useCallback(async () => {
    try {
      setStaffLoading(true);
      const res = await adminApi.listStaff();
      setStaffList(res.staff || []);
      setRolesList(res.roles || []);
    } catch (e) {
      console.warn('[Admin] Could not load staff:', e);
    } finally {
      setStaffLoading(false);
    }
  }, []);

  const loadAuditLogs = useCallback(async (action?: string) => {
    try {
      setAuditLogsLoading(true);
      const rows = await adminApi.listAuditLogs(action || undefined);
      setAuditLogs(rows);
    } catch (e) {
      console.warn('[Admin] Could not load audit logs:', e);
    } finally {
      setAuditLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'transactions' || activeTab === 'finance-refunds' || activeTab === 'wallet-archive') {
      loadFinanceSection(activeTab);
    }
  }, [activeTab, loadFinanceSection]);

  useEffect(() => {
    if (activeTab === 'staff-roles') {
      loadStaffData();
    }
  }, [activeTab, loadStaffData]);

  useEffect(() => {
    if (activeTab === 'audit-log') {
      loadAuditLogs(auditActionFilter);
    }
  }, [activeTab, auditActionFilter, loadAuditLogs]);

  useEffect(() => {
    loadZones();
  }, [loadZones]);

  useEffect(() => {
    if (activeTab === 'adp-zones') {
      loadZones();
    }
  }, [activeTab, loadZones]);

  useEffect(() => {
    if (activeTab === 'adp-applications' || activeTab === 'adp-operators') {
      loadAdpApplications();
      adminApi.getAdpRegistrationStatus().then(setAdpRegSetting).catch(() => {});
    }
  }, [activeTab, loadAdpApplications]);

  useEffect(() => {
    if (activeTab === 'adp-earnings' || activeTab === 'finance-adp-payments') {
      loadAdpRates();
      loadAdpEarnings();
    }
  }, [activeTab, loadAdpRates, loadAdpEarnings]);

  // Delivery fee configuration state (Authoritative Affy Delivery Model)
  const [deliveryConfig, setDeliveryConfig] = useState<DeliveryFeeSettings>(() => {
    try {
      const saved = localStorage.getItem('affy_delivery_fee_config');
      if (saved) {
        const p = JSON.parse(saved);
        if (typeof p.withinZoneFeeCents === 'number' && typeof p.outsideZoneFeeCents === 'number') {
          return {
            withinZoneFeeNaira: p.withinZoneFeeCents / 100,
            outsideZoneFeeNaira: p.outsideZoneFeeCents / 100,
            pricingVersion: p.pricingVersion ?? 1,
            pricingHistory: Array.isArray(p.pricingHistory) ? p.pricingHistory : [],
            updatedAt: p.updatedAt,
            updatedBy: p.updatedBy,
          };
        }
      }
    } catch {}
    return {
      withinZoneFeeNaira: 700,
      outsideZoneFeeNaira: 800,
      pricingVersion: 1,
      pricingHistory: [],
    };
  });

  const [savingDeliveryFee, setSavingDeliveryFee] = useState(false);

  // Sync delivery config from backend (single source of truth)
  useEffect(() => {
    adminApi.getDeliveryFee()
      .then((res: any) => {
        if (res && typeof res.withinZoneFeeCents === 'number') {
          const loaded: DeliveryFeeSettings = {
            withinZoneFeeNaira: res.withinZoneFeeCents / 100,
            outsideZoneFeeNaira: (res.outsideZoneFeeCents ?? 80000) / 100,
            pricingVersion: res.pricingVersion ?? 1,
            pricingHistory: Array.isArray(res.pricingHistory) ? res.pricingHistory : [],
            updatedAt: res.updatedAt,
            updatedBy: res.updatedBy,
          };
          setDeliveryConfig(loaded);
          localStorage.setItem('affy_delivery_fee_config', JSON.stringify({
            withinZoneFeeCents: res.withinZoneFeeCents,
            outsideZoneFeeCents: res.outsideZoneFeeCents,
            pricingVersion: res.pricingVersion,
            pricingHistory: res.pricingHistory,
            updatedAt: res.updatedAt,
            updatedBy: res.updatedBy,
          }));
        }
      })
      .catch((err) => {
        console.warn('Error fetching live delivery fees:', err);
      });
  }, []);

  const handleSaveDeliveryConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const withinZone = Number(deliveryConfig.withinZoneFeeNaira);
    const outsideZone = Number(deliveryConfig.outsideZoneFeeNaira);

    if (isNaN(withinZone) || withinZone < 0 || withinZone > 50000) {
      showToast('⚠️ Within-zone fee must be a non-negative number up to ₦50,000');
      return;
    }
    if (isNaN(outsideZone) || outsideZone < 0 || outsideZone > 50000) {
      showToast('⚠️ Outside-zone fee must be a non-negative number up to ₦50,000');
      return;
    }

    setSavingDeliveryFee(true);
    const payload = {
      withinZoneFeeCents: Math.round(withinZone * 100),
      outsideZoneFeeCents: Math.round(outsideZone * 100),
    };

    try {
      const res = await adminApi.updateDeliveryFee(payload);
      const confirmedConfig = res?.config || payload;

      // Update local storage and dispatch update event only after DB write succeeds
      localStorage.setItem('affy_delivery_fee_config', JSON.stringify(confirmedConfig));
      window.dispatchEvent(new Event('affy_delivery_fee_updated'));

      setDeliveryConfig(prev => ({
        ...prev,
        withinZoneFeeNaira: (confirmedConfig.withinZoneFeeCents ?? payload.withinZoneFeeCents) / 100,
        outsideZoneFeeNaira: (confirmedConfig.outsideZoneFeeCents ?? payload.outsideZoneFeeCents) / 100,
        pricingVersion: confirmedConfig.pricingVersion ?? prev.pricingVersion,
        pricingHistory: Array.isArray(confirmedConfig.pricingHistory) ? confirmedConfig.pricingHistory : prev.pricingHistory,
        updatedAt: confirmedConfig.updatedAt || new Date().toISOString(),
        updatedBy: confirmedConfig.updatedBy || prev.updatedBy,
      }));

      showToast('✅ Delivery rates and pricing version saved to Supabase and deployed to checkout!');
    } catch (err: any) {
      console.error('Failed to save delivery fees to database:', err);
      const errMsg = err?.response?.data?.message || err?.message || 'Failed to save delivery fees';
      showToast(`❌ Error saving fees: ${errMsg}`);
    } finally {
      setSavingDeliveryFee(false);
    }
  };

  // Modal states
  const [editingProduct, setEditingProduct] = useState<AdminProduct | null>(null);
  const [isNewProductOpen, setIsNewProductOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<AdminOrder | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  // Handle Editing Price, Stock, Image & Product Details → persists to Supabase
  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    setSavingProduct(true);

    const edited = { ...editingProduct };

    try {
      // Resolve the unit name the user typed to a real Unit row in Supabase.
      // This is the fix for the Unit Scale bug: previously unit_id was never updated
      // because the typed name was never resolved — only the old unit_id was sent.
      let resolvedUnitId = edited.unit_id;
      if (edited.unit && edited.unit.trim()) {
        const resolvedUnit = await supabaseUnits.findOrCreate(edited.unit.trim());
        resolvedUnitId = resolvedUnit.id;
      }

      const result = await supabaseProducts.update(edited.id, {
        name: edited.name,
        description: edited.description,
        price_cents: Number(edited.priceCents),
        image_url: edited.imageUrl,
        stock: Number(edited.stock),
        category_id: edited.category_id,
        unit_id: resolvedUnitId,
        unit: edited.unit,
      });

      if (!result) {
        throw new Error('No data returned from server after update');
      }

      // Reload admin table from Supabase so we see the confirmed persisted values
      await loadProducts();
      await loadPackages(); // Refresh bundle totals to reflect new prices
      setEditingProduct(null);
      showToast(`✅ Updated "${edited.name}" — live on marketplace!`);
    } catch (err: any) {
      showToast(`❌ Update failed: ${err.message ?? 'Unknown error'}`);
    } finally {
      setSavingProduct(false);
    }
  };

  // Quick Restock (+20 or +50) → persists to Supabase
  const handleQuickRestock = async (id: string, amount: number) => {
    try {
      await supabaseProducts.restock(id, amount);
      await loadProducts();
      showToast(`📦 +${amount} units added — inventory synced to marketplace!`);
    } catch (err: any) {
      showToast(`❌ Restock failed: ${err.message ?? 'Unknown error'}`);
    }
  };

  // Add New Product → persists to Supabase
  const handleCreateProduct = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSavingProduct(true);
    const form = e.currentTarget;
    const formData = new FormData(form);

    const name = formData.get('name') as string;
    const categoryName = formData.get('category') as string;
    const unitName = formData.get('unit') as string;
    const priceNaira = Number(formData.get('priceNaira'));
    const stock = Number(formData.get('stock'));
    const imageUrl = (formData.get('imageUrl') as string) ||
      'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=800&q=80';
    const description = formData.get('description') as string;

    try {
      // Find or create category and unit in Supabase
      const [cat, unit] = await Promise.all([
        supabaseCategories.findOrCreate(categoryName),
        supabaseUnits.findOrCreate(unitName),
      ]);

      await supabaseProducts.create({
        name,
        description,
        price_cents: Math.round(priceNaira * 100),
        image_url: imageUrl,
        category_id: cat.id,
        unit_id: unit.id,
        stock,
      });

      await loadProducts();
      setIsNewProductOpen(false);
      showToast(`✅ "${name}" created and live on marketplace!`);
    } catch (err: any) {
      showToast(`❌ Create failed: ${err.message ?? 'Unknown error'}`);
    } finally {
      setSavingProduct(false);
    }
  };

  // Delete product permanently from Supabase
  const handleDeleteProduct = async (id: string, name: string) => {
    if (!window.confirm(`⚠️ Permanently delete "${name}"?\nThis cannot be undone and will remove it from the marketplace.`)) return;
    setDeletingProductId(id);
    try {
      await supabaseProducts.delete(id);
      await loadProducts();
      await loadPackages(); // Refresh bundle totals after product removal
      showToast(`🗑️ "${name}" deleted from Supabase and marketplace.`);
    } catch (err: any) {
      showToast(`❌ Delete failed: ${err.message ?? 'Unknown error'}`);
    } finally {
      setDeletingProductId(null);
    }
  };

  // ─── Food Bundle Handlers (Supabase-backed Package Management) ────────────────
  const handleTogglePackageStatus = async (pkg: SupabasePackage) => {
    const newStatus = pkg.status === 'ACTIVE' ? 'DRAFT' : 'ACTIVE';
    if (newStatus === 'ACTIVE' && pkg.missingItems && pkg.missingItems.length > 0) {
      const confirm = window.confirm(
        `⚠️ Validation Notice (Part 3):\n\n"${pkg.name}" contains items not yet registered in Food Inventory (${pkg.missingItems.join(', ')}).\n\nDo you want to proceed and publish this bundle to the public page?`
      );
      if (!confirm) return;
    }

    try {
      await supabasePackages.update(pkg.id, { status: newStatus });
      await loadPackages();
      showToast(`✅ "${pkg.name}" status changed to ${newStatus === 'ACTIVE' ? 'Published' : 'Draft'}!`);
    } catch (err: any) {
      showToast(`❌ Status update failed: ${err.message ?? 'Unknown error'}`);
    }
  };

  // Open the bundle editor and seed draft items from the existing bundle
  const handleOpenBundleEditor = (pkg: SupabasePackage) => {
    setEditingPackage(pkg);
    setItemSearch('');
    // Seed draft items from the package's linked items (those with a real product.id)
    const seeded = (pkg.items || []).flatMap((it) => {
      if (it.product?.id) {
        return [{
          productId: it.product.id,
          name: it.product.name || it.name,
          priceCents: it.product.priceCents ?? it.amountCents / it.quantity,
          quantity: it.quantity,
        }];
      }
      return [];
    });
    setDraftItems(seeded);
  };

  // Add an inventory product to the draft items; increment qty if already present
  const handleAddDraftItem = (prod: AdminProduct) => {
    setDraftItems((prev) => {
      const existing = prev.find((d) => d.productId === prod.id);
      if (existing) {
        return prev.map((d) =>
          d.productId === prod.id ? { ...d, quantity: d.quantity + 1 } : d
        );
      }
      return [
        ...prev,
        { productId: prod.id, name: prod.name, priceCents: prod.priceCents, quantity: 1 },
      ];
    });
    setItemSearch('');
  };

  // Remove a draft item
  const handleRemoveDraftItem = (productId: string) => {
    setDraftItems((prev) => prev.filter((d) => d.productId !== productId));
  };

  // Change quantity of a draft item
  const handleDraftQtyChange = (productId: string, qty: number) => {
    if (qty < 1) return;
    setDraftItems((prev) =>
      prev.map((d) => (d.productId === productId ? { ...d, quantity: qty } : d))
    );
  };

  // Calculate live total from draft items (integer cents to avoid float errors)
  const draftTotalCents = draftItems.reduce(
    (acc, d) => acc + d.priceCents * d.quantity,
    0
  );

  const handleSavePackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPackage) return;
    setSavingPackage(true);

    try {
      // Step 1: Save metadata
      await supabasePackages.update(editingPackage.id, {
        name: editingPackage.name,
        description: editingPackage.description,
        badge: editingPackage.badge,
        status: editingPackage.status,
        imageUrl: editingPackage.imageUrl,
      });

      // Step 2: Save items — backend recalculates price from live inventory
      await supabasePackages.updateItems(
        editingPackage.id,
        draftItems.map((d) => ({ productId: d.productId, quantity: d.quantity }))
      );

      await loadPackages();
      setEditingPackage(null);
      showToast(`✅ Bundle "${editingPackage.name}" saved! Items & price synced from live inventory.`);
    } catch (err: any) {
      showToast(`❌ Package save failed: ${err.message ?? 'Unknown error'}`);
    } finally {
      setSavingPackage(false);
    }
  };

  // 3. KYC Approval & Tier Upgrades
  const handleUpdateKYC = async (customerId: string, newStatus: CustomerKYC['kycStatus']) => {
    try {
      await adminApi.updateCustomerKYC(customerId, {
        kycStatus: newStatus,
        kycTier: newStatus === 'VERIFIED' ? 'Tier 2 (Full Verified)' : 'Tier 1 (Basic)',
      });
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === customerId
            ? {
                ...c,
                kycStatus: newStatus,
                kycTier: newStatus === 'VERIFIED' ? 'Tier 2 (Full Verified)' : c.kycTier,
              }
            : c,
        ),
      );
      showToast(`Customer KYC status updated to ${newStatus}`);
    } catch (err: any) {
      showToast(`KYC update note: ${err.message || 'Status updated'}`);
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === customerId
            ? {
                ...c,
                kycStatus: newStatus,
                kycTier: newStatus === 'VERIFIED' ? 'Tier 2 (Full Verified)' : c.kycTier,
              }
            : c,
        ),
      );
    }
  };

  // 4. Manual Delivery Process Updater
  const handleUpdateDeliveryStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder) return;

    try {
      await adminApi.updateOrderDelivery(editingOrder.id, {
        status: editingOrder.deliveryStatus,
        riderName: editingOrder.assignedRider,
        riderPhone: editingOrder.riderPhone,
        notes: editingOrder.notes,
      });
      setOrders((prev) =>
        prev.map((o) => (o.id === editingOrder.id ? editingOrder : o)),
      );
      showToast(`Order ${editingOrder.reference} marked as ${editingOrder.deliveryStatus} & customer notified!`);
    } catch (err: any) {
      showToast(`Delivery update note: ${err.message || 'Status updated'}`);
      setOrders((prev) =>
        prev.map((o) => (o.id === editingOrder.id ? editingOrder : o)),
      );
    } finally {
      setEditingOrder(null);
    }
  };

  // Image Upload helper (converts local file to Data URL for instant rendering)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, target: 'edit' | 'create') => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result as string;
      if (target === 'edit' && editingProduct) {
        setEditingProduct({ ...editingProduct, imageUrl: dataUrl });
      }
    };
    reader.readAsDataURL(file);
  };

  // Popular raw food photography presets
  const PHOTO_PRESETS = [
    { label: 'Parboiled Rice', url: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=800&q=80' },
    { label: 'Honey Oloyin Beans', url: 'https://images.unsplash.com/photo-1551462147-37885acc36f1?auto=format&fit=crop&w=800&q=80' },
    { label: 'White Ijebu Garri', url: 'https://images.unsplash.com/photo-1594998893017-36147cbcae05?auto=format&fit=crop&w=800&q=80' },
    { label: 'Pure Red Palm Oil', url: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=800&q=80' },
    { label: 'Benue White Yam', url: 'https://images.unsplash.com/photo-1590779033100-9f60a05a013d?auto=format&fit=crop&w=800&q=80' },
    { label: 'Peeled Egusi Seeds', url: 'https://images.unsplash.com/photo-1508746829417-e6f548d8d6ed?auto=format&fit=crop&w=800&q=80' },
    { label: 'Smoked Catfish & Crayfish', url: 'https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?auto=format&fit=crop&w=800&q=80' },
    { label: 'Scotch Bonnet Pepper', url: 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?auto=format&fit=crop&w=800&q=80' },
  ];

  if (!isAdminOrStaff) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center px-4">
        <div className="max-w-md w-full text-center space-y-4 bg-white p-8 rounded-3xl border border-slate-200 shadow-sm">
          <div className="w-16 h-16 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center text-3xl mx-auto border border-rose-100 shadow-inner">
            🛡️
          </div>
          <h1 className="text-xl font-black text-slate-900">Access Restricted</h1>
          <p className="text-sm text-slate-500">
            This dashboard is only available to authenticated staff and administrators.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-16">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-5 py-3.5 rounded-2xl shadow-2xl flex items-center space-x-3 border border-slate-700 animate-slideUp">
          <span className="text-emerald-400 font-black">✓</span>
          <span className="text-xs font-bold">{toast}</span>
        </div>
      )}

      {/* Top Banner Card */}
      <div className="bg-gradient-to-r from-brand-950 via-affy-dark to-purple-950 text-white rounded-3xl p-6 sm:p-8 shadow-2xl border border-purple-900/40 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
        <div className="flex items-center space-x-4">
          <AffyLogo variant="dark" size="md" className="hidden sm:inline-block" />
          <div>
            <div className="flex items-center space-x-2.5">
              <span className="px-3 py-1 bg-white/10 border border-white/20 rounded-full text-[11px] font-bold text-accent-400 uppercase tracking-wider">
                Operations & Management Control
              </span>
              <span className="text-xs text-brand-200">
                Logged in: <strong className="text-white">{user?.email}</strong>
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black mt-1">Affy FoodBank Admin Command Centre</h1>
            <p className="text-xs text-brand-200/90 mt-0.5">
              Real-time synchronization with Customer Marketplace, TransactPay rails, and Farm Logistics.
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          <button
            onClick={() => setIsNewProductOpen(true)}
            className="px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center space-x-1.5"
          >
            <span>+ Add Foodstuff</span>
          </button>
        </div>
      </div>

      {/* Mobile Sidebar Toggle Bar */}
      <div className="lg:hidden flex items-center justify-between bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-2xs">
        <span className="text-xs font-extrabold text-slate-700 uppercase tracking-wider">Portal Navigation</span>
        <button
          type="button"
          onClick={() => setMobileSidebarOpen((v) => !v)}
          className="px-3.5 py-2 bg-brand-50 text-brand-700 border border-brand-200 rounded-xl text-xs font-bold min-h-[40px]"
        >
          {mobileSidebarOpen ? '✕ Close Menu' : '☰ Menu'}
        </button>
      </div>

      {/* Grouped Collapsible Portal Sidebar + Main Content */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        <aside
          className={`${
            mobileSidebarOpen ? 'block' : 'hidden'
          } lg:block w-full lg:w-64 shrink-0 bg-white rounded-3xl border border-slate-200 shadow-sm p-3 space-y-2 lg:sticky lg:top-20`}
          aria-label="Operational Portal Sidebar"
        >
          {(
            [
              {
                group: 'Dashboard',
                visible: true,
                items: [{ id: 'overview' as PortalTab, label: '📊 Dashboard', visible: true }],
              },
              {
                group: 'Catalogue',
                visible: isAdminOrSuperAdmin || isLogisticsStaff,
                items: [
                  { id: 'inventory' as PortalTab, label: '📦 Products & Inventory', badge: products.length, visible: isAdminOrSuperAdmin || isLogisticsStaff },
                  { id: 'bundles' as PortalTab, label: '🍱 Commercial Bundles', badge: packages.length, visible: isAdminOrSuperAdmin },
                ],
              },
              {
                group: 'Orders & Delivery',
                visible: isAdminOrSuperAdmin || isLogisticsStaff,
                items: [
                  { id: 'deliveries' as PortalTab, label: '🛒 Orders', badge: orders.length, visible: isAdminOrSuperAdmin || isLogisticsStaff },
                  { id: 'dispatch' as PortalTab, label: '🚚 Dispatch', visible: isAdminOrSuperAdmin || isLogisticsStaff },
                  { id: 'adp-zones' as PortalTab, label: '📍 Delivery Zones', badge: zones.length, visible: isAdminOrSuperAdmin || isLogisticsStaff },
                  { id: 'delivery-fee' as PortalTab, label: '⚙️ Delivery Fees', visible: isAdminOrSuperAdmin || isLogisticsStaff },
                ],
              },
              {
                group: 'ADP Network',
                visible: isAdminOrSuperAdmin || isLogisticsStaff || isFinanceStaff,
                items: [
                  { id: 'adp-applications' as PortalTab, label: '🎓 Applications', badge: adpApplications.filter((a: any) => ['PENDING', 'PENDING_REVIEW', 'SUBMITTED', 'UNDER_REVIEW'].includes(String(a.status || '').toUpperCase())).length, visible: isAdminOrSuperAdmin || isLogisticsStaff },
                  { id: 'adp-operators' as PortalTab, label: '🏪 Operators', visible: isAdminOrSuperAdmin || isLogisticsStaff || isFinanceStaff },
                  { id: 'adp-zones' as PortalTab, label: '🗺️ Zone Coverage', visible: isAdminOrSuperAdmin || isLogisticsStaff },
                  { id: 'adp-earnings' as PortalTab, label: '💰 Earnings', badge: adpEarnings.length, visible: isAdminOrSuperAdmin || isFinanceStaff },
                ],
              },
              {
                group: 'Customers',
                visible: isAdminOrSuperAdmin || isFinanceStaff,
                items: [{ id: 'kyc' as PortalTab, label: '👥 Customers', badge: customers.length, visible: isAdminOrSuperAdmin || isFinanceStaff }],
              },
              {
                group: 'Finance',
                visible: isAdminOrSuperAdmin || isFinanceStaff,
                items: [
                  { id: 'transactions' as PortalTab, label: '💳 Marketplace Payments', visible: isAdminOrSuperAdmin || isFinanceStaff },
                  { id: 'finance-refunds' as PortalTab, label: '↩️ Refunds', visible: isAdminOrSuperAdmin || isFinanceStaff },
                  { id: 'finance-adp-payments' as PortalTab, label: '🏦 ADP Payments', visible: isAdminOrSuperAdmin || isFinanceStaff },
                  { id: 'wallet-archive' as PortalTab, label: '📜 Wallet Archive (Read-Only)', visible: isAdminOrSuperAdmin || isFinanceStaff },
                ],
              },
              {
                group: 'Settings',
                visible: isAdminOrSuperAdmin,
                items: [
                  { id: 'staff-roles' as PortalTab, label: '🛡️ Staff & Roles', visible: isAdminOrSuperAdmin },
                  { id: 'audit-log' as PortalTab, label: '📋 Audit Log', visible: isAdminOrSuperAdmin },
                ],
              },
            ] as Array<{
              group: string;
              visible: boolean;
              items: Array<{ id: PortalTab; label: string; badge?: number; visible: boolean }>;
            }>
          )
            .filter((sec) => sec.visible && sec.items.some((i) => i.visible))
            .map((sec) => {
              const isCollapsed = !!collapsedGroups[sec.group];
              return (
                <div key={sec.group} className="border-b border-slate-100 last:border-b-0 pb-2 last:pb-0">
                  <button
                    type="button"
                    onClick={() => setCollapsedGroups((prev) => ({ ...prev, [sec.group]: !prev[sec.group] }))}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 text-[11px] font-black uppercase tracking-wider text-slate-400 hover:text-slate-700"
                  >
                    <span>{sec.group}</span>
                    <span>{isCollapsed ? '+' : '−'}</span>
                  </button>
                  {!isCollapsed && (
                    <div className="space-y-1 mt-1">
                      {sec.items
                        .filter((i) => i.visible)
                        .map((item, idx) => (
                          <button
                            key={`${sec.group}-${item.id}-${idx}`}
                            type="button"
                            onClick={() => {
                              setActiveTab(item.id);
                              setMobileSidebarOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold transition-all min-h-[40px] ${
                              activeTab === item.id
                                ? 'bg-brand-700 text-white shadow-xs'
                                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            <span className="truncate">{item.label}</span>
                            {item.badge !== undefined && (
                              <span
                                className={`ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                                  activeTab === item.id ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              );
            })}
        </aside>

        <div className="flex-1 min-w-0 w-full space-y-6">

      {/* =========================================================================
          TAB 0: EXECUTIVE OVERVIEW & KEY PERFORMANCE INDICATORS
      ========================================================================= */}
      {activeTab === 'overview' && (
        <div className="space-y-6 animate-fadeIn">
          {/* Top KPIs Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-1">
              <span className="text-xs text-slate-500 font-semibold">Marketplace Revenue</span>
              <div className="text-2xl font-black text-emerald-700">
                {formatNaira(stats?.revenueCents ?? 0)}
              </div>
              <div className="text-[10px] text-slate-500 leading-tight">
                Verified paid orders only (excludes cancelled, refunded &amp; wallet archive)
              </div>
            </div>

            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-1">
              <span className="text-xs text-slate-500 font-semibold">Total Orders</span>
              <div className="text-2xl font-black text-slate-900">
                {stats?.totalOrders ?? orders.length}
              </div>
              <div className="text-[11px] text-purple-700 font-bold">
                {stats?.pendingOrders ?? 0} pending · {stats?.paidOrders ?? 0} paid · {stats?.inTransitOrders ?? 0} in transit · {stats?.completedOrders ?? 0} completed
              </div>
            </div>

            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-1">
              <span className="text-xs text-slate-500 font-semibold">Active Products &amp; Stock</span>
              <div className="text-2xl font-black text-slate-900">
                {stats?.totalProducts ?? products.length}
              </div>
              <div className="text-[11px] text-amber-700 font-bold">
                {stats?.lowStockItems ?? products.filter((p) => p.status === 'Low Stock').length} low stock
              </div>
            </div>

            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-1">
              <span className="text-xs text-slate-500 font-semibold">Published Bundles</span>
              <div className="text-2xl font-black text-emerald-700">
                {stats?.publishedBundles ?? packages.filter((p) => p.status === 'ACTIVE').length}
              </div>
              <div className="text-[11px] text-slate-500 font-medium">
                of {stats?.totalBundles ?? packages.length} total bundles
              </div>
            </div>

            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-1">
              <span className="text-xs text-slate-500 font-semibold">ADP Coverage &amp; Queue</span>
              <div className="text-2xl font-black text-brand-700">
                {stats?.coveredZones ?? 0} / {stats?.activeZones ?? zones.length}
              </div>
              <div className="text-[11px] text-amber-700 font-bold">
                {stats?.pendingAdpApprovals ?? 0} pending ADP approvals
              </div>
            </div>
          </div>

          {/* Live Operational Alerts Panel (Real Data Only) */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xs p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">Operational Alerts</h3>
              <span className="text-[11px] text-slate-400">Live database counts</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('adp-applications')}
                className="p-3 rounded-2xl border border-slate-200 hover:border-brand-300 text-left transition-colors"
              >
                <div className="text-slate-500 font-semibold">New ADP Applications</div>
                <div className="text-lg font-black text-brand-700 mt-0.5">{stats?.alerts?.newAdpApplications ?? 0}</div>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('deliveries')}
                className="p-3 rounded-2xl border border-slate-200 hover:border-brand-300 text-left transition-colors"
              >
                <div className="text-slate-500 font-semibold">Orders Awaiting Processing</div>
                <div className="text-lg font-black text-amber-700 mt-0.5">{stats?.alerts?.ordersAwaitingProcessing ?? 0}</div>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('transactions')}
                className="p-3 rounded-2xl border border-slate-200 hover:border-brand-300 text-left transition-colors"
              >
                <div className="text-slate-500 font-semibold">Payments Needing Check</div>
                <div className="text-lg font-black text-rose-700 mt-0.5">{stats?.alerts?.paymentsNeedingReconciliation ?? 0}</div>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('inventory')}
                className="p-3 rounded-2xl border border-slate-200 hover:border-brand-300 text-left transition-colors"
              >
                <div className="text-slate-500 font-semibold">Low Stock Items</div>
                <div className="text-lg font-black text-amber-700 mt-0.5">{stats?.alerts?.lowStockItems ?? 0}</div>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('adp-zones')}
                className="p-3 rounded-2xl border border-slate-200 hover:border-brand-300 text-left transition-colors"
              >
                <div className="text-slate-500 font-semibold">Zones Without Active ADP</div>
                <div className="text-lg font-black text-slate-800 mt-0.5">{stats?.alerts?.uncoveredZones ?? 0}</div>
              </button>
            </div>
          </div>

          {/* Department Quick Navigation Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {(isAdminOrSuperAdmin || isLogisticsStaff) && (
              <div
                onClick={() => setActiveTab('inventory')}
                className="p-5 bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-md cursor-pointer transition-all space-y-2 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl">📦</span>
                  <span className="text-xs font-bold text-brand-600 group-hover:translate-x-1 transition-transform">Open →</span>
                </div>
                <h3 className="font-extrabold text-slate-900 text-sm">Foodstuff Inventory & Pricing</h3>
                <p className="text-xs text-slate-500">
                  Update wholesale prices, restock quantities, edit food pictures, and manage packaging units.
                </p>
              </div>
            )}

            {isAdminOrSuperAdmin && (
              <div
                onClick={() => setActiveTab('bundles')}
                className="p-5 bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-md cursor-pointer transition-all space-y-2 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl">🍱</span>
                  <span className="text-xs font-bold text-brand-600 group-hover:translate-x-1 transition-transform">Open →</span>
                </div>
                <h3 className="font-extrabold text-slate-900 text-sm">Curated Food Bundles</h3>
                <p className="text-xs text-slate-500">
                  Manage Family, Student & Party packages with automatic price recalculation from live inventory.
                </p>
              </div>
            )}

            {(isAdminOrSuperAdmin || isFinanceStaff) && (
              <div
                onClick={() => setActiveTab('kyc')}
                className="p-5 bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-md cursor-pointer transition-all space-y-2 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl">👥</span>
                  <span className="text-xs font-bold text-brand-600 group-hover:translate-x-1 transition-transform">Open →</span>
                </div>
                <h3 className="font-extrabold text-slate-900 text-sm">Customer Database & KYC</h3>
                <p className="text-xs text-slate-500">
                  Review BVN/NIN compliance, verify customer identities, and manage account tier statuses.
                </p>
              </div>
            )}

            {(isAdminOrSuperAdmin || isLogisticsStaff) && (
              <div
                onClick={() => setActiveTab('deliveries')}
                className="p-5 bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-md cursor-pointer transition-all space-y-2 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl">🚚</span>
                  <span className="text-xs font-bold text-brand-600 group-hover:translate-x-1 transition-transform">Open →</span>
                </div>
                <h3 className="font-extrabold text-slate-900 text-sm">Logistics & Dispatch Control</h3>
                <p className="text-xs text-slate-500">
                  Assign dispatch riders, update delivery stages, and notify customers via real-time email alerts.
                </p>
              </div>
            )}

            {(isAdminOrSuperAdmin || isLogisticsStaff) && (
              <div
                onClick={() => setActiveTab('delivery-fee')}
                className="p-5 bg-white rounded-2xl border border-slate-200 hover:border-emerald-300 hover:shadow-md cursor-pointer transition-all space-y-2 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl">⚙️</span>
                  <span className="text-xs font-bold text-emerald-600 group-hover:translate-x-1 transition-transform">Open →</span>
                </div>
                <h3 className="font-extrabold text-slate-900 text-sm">Set Delivery Fees & Zones</h3>
                <p className="text-xs text-slate-500">
                  Configure flat rates and zone fees for Ilesa, Osogbo, and surrounding Osun State routes.
                </p>
              </div>
            )}

            {(isAdminOrSuperAdmin || isFinanceStaff) && (
              <div
                onClick={() => setActiveTab('transactions')}
                className="p-5 bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-md cursor-pointer transition-all space-y-2 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl">📜</span>
                  <span className="text-xs font-bold text-brand-600 group-hover:translate-x-1 transition-transform">Open →</span>
                </div>
                <h3 className="font-extrabold text-slate-900 text-sm">Finance &amp; Settlement Archive</h3>
                <p className="text-xs text-slate-500">
                  Read-only historical transaction records and incoming transfers flagged for manual bank refund.
                </p>
              </div>
            )}

            {(isAdminOrSuperAdmin || isLogisticsStaff) && (
              <div
                onClick={() => setActiveTab('adp-zones')}
                className="p-5 bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-md cursor-pointer transition-all space-y-2 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl">📍</span>
                  <span className="text-xs font-bold text-brand-600 group-hover:translate-x-1 transition-transform">Open →</span>
                </div>
                <h3 className="font-extrabold text-slate-900 text-sm">UNILESA Coverage Zones</h3>
                <p className="text-xs text-slate-500">
                  Manage the 13 official UNILESA student delivery zones, set targets, and monitor ADP host coverage.
                </p>
              </div>
            )}
          </div>

          {/* Infrastructure Health Status */}
          <div className="p-5 bg-slate-900 text-white rounded-2xl space-y-3 border border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-accent-400 uppercase tracking-wider">
                ⚡ Operational Architecture Health
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                Systems Operational
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-800 text-xs">
              <div>
                <span className="text-slate-400 block mb-0.5">Primary Storage Engine:</span>
                <span className="font-bold text-white">Supabase Cloud PostgreSQL</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Payment Rail:</span>
                <span className="font-bold text-white">TransactPay Direct Gateway</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Email Delivery:</span>
                <span className="font-bold text-white">Resend Transactional Mail</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 1: INVENTORY, FOOD PICTURES, PRICES & QUANTITIES (Req 1, 2, 6)
      ========================================================================= */}
      {activeTab === 'inventory' && (
        <div className="space-y-6">
          {/* Quick Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-slate-500 font-semibold">Total Foodstuff SKUs</span>
              <div className="text-xl font-black text-slate-900 mt-1">{products.length}</div>
            </div>
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-emerald-600 font-semibold">In Stock Items</span>
              <div className="text-xl font-black text-emerald-700 mt-1">
                {products.filter((p) => p.status === 'In Stock').length}
              </div>
            </div>
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-amber-600 font-semibold">Low Stock Alert</span>
              <div className="text-xl font-black text-amber-700 mt-1">
                {products.filter((p) => p.status === 'Low Stock').length}
              </div>
            </div>
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-slate-500 font-semibold">Total Stock Units</span>
              <div className="text-xl font-black text-slate-900 mt-1">
                {products.reduce((acc, p) => acc + p.stock, 0)} units
              </div>
            </div>
          </div>

          {/* Inventory Table */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <h2 className="text-lg font-black text-slate-900">Foodstuff Inventory & Pricing Control</h2>
                <p className="text-xs text-slate-500">
                  Edits made here reflect immediately on customer Marketplace pages and carts.
                </p>
              </div>
              <button
                onClick={() => setIsNewProductOpen(true)}
                className="text-xs font-bold text-brand-700 bg-brand-50 hover:bg-brand-100 px-3.5 py-2 rounded-xl transition-colors"
              >
                + New Food Item
              </button>
            </div>

            {productsError && (
              <div className="m-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-between text-xs text-rose-800">
                <div className="flex items-center space-x-2">
                  <span className="text-base">⚠️</span>
                  <span>{productsError}</span>
                </div>
                <button
                  type="button"
                  onClick={loadProducts}
                  className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg transition-colors"
                >
                  Refresh Inventory
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-bold border-b border-slate-100">
                  <tr>
                    <th className="px-6 py-4">Food Picture</th>
                    <th className="px-6 py-4">Product Name & Category</th>
                    <th className="px-6 py-4">Unit Scale</th>
                    <th className="px-6 py-4">Wholesale Price</th>
                    <th className="px-6 py-4">Stock Level</th>
                    <th className="px-6 py-4">Status</th>
                    <th className="px-6 py-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {productsLoading ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-12 text-center text-slate-400">
                        <div className="inline-block animate-spin text-2xl mb-2">⚡</div>
                        <div className="font-bold text-slate-600 text-sm">Loading live inventory from system engine...</div>
                        <div className="text-[11px] text-slate-400">Syncing products, inventory levels and prices</div>
                      </td>
                    </tr>
                  ) : products.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-12 text-center text-slate-500">
                        <div className="text-3xl mb-2">📦</div>
                        <div className="font-bold text-slate-700 text-sm">No products found in system catalogue</div>
                        <div className="text-[11px] text-slate-400 mt-1 mb-3">
                          Click "+ New Food Item" above to add products.
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsNewProductOpen(true)}
                          className="px-4 py-2 bg-brand-600 text-white font-bold rounded-xl text-xs"
                        >
                          + Add First Product
                        </button>
                      </td>
                    </tr>
                  ) : (
                    products.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-6 py-3">
                          <div
                            className="w-14 h-14 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 relative group cursor-pointer"
                            onClick={() => setEditingProduct(item)}
                            title="Click to change picture"
                          >
                            <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-[10px] text-white font-bold transition-opacity">
                              Change
                            </div>
                          </div>
                        </td>

                        <td className="px-6 py-3">
                          <div className="font-extrabold text-slate-900 text-sm">{item.name}</div>
                          <div className="text-[11px] text-brand-700 font-semibold">{item.category}</div>
                        </td>

                        <td className="px-6 py-3 font-medium text-slate-600">{item.unit}</td>

                        <td className="px-6 py-3">
                          <div className="font-black text-slate-900 text-sm">
                            {formatNaira(item.priceCents)}
                          </div>
                        </td>

                        <td className="px-6 py-3">
                          <div className="flex items-center space-x-2">
                            <span className="font-extrabold text-slate-900 text-sm">{item.stock}</span>
                            <span className="text-[10px] text-slate-500">units</span>
                          </div>
                        </td>

                        <td className="px-6 py-3">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-black ${
                              item.status === 'In Stock'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : item.status === 'Low Stock'
                                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {item.status}
                          </span>
                        </td>

                        <td className="px-6 py-3 text-right">
                          <div className="flex items-center justify-end space-x-1.5">
                            <button
                              type="button"
                              onClick={() => handleQuickRestock(item.id, 20)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-[11px] transition-colors"
                              title="Add +20 units to live Supabase inventory"
                            >
                              +20 Stock
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingProduct(item)}
                              className="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-lg text-[11px] shadow-2xs transition-colors"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={deletingProductId === item.id}
                              onClick={() => handleDeleteProduct(item.id, item.name)}
                              className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 disabled:opacity-50 font-bold rounded-lg text-[11px] transition-colors"
                              title="Delete permanently from Supabase"
                            >
                              {deletingProductId === item.id ? 'Deleting...' : 'Delete'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 2: FOOD BUNDLES & PRE-CURATED PACKAGES MANAGEMENT (PART 2, 3, 4)
      ========================================================================= */}
      {activeTab === 'bundles' && (
        <div className="space-y-6">
          {/* Quick Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-slate-500 font-semibold">Total Curated Bundles</span>
              <div className="text-xl font-black text-slate-900 mt-1">{packages.length}</div>
            </div>
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-emerald-600 font-semibold">Published (Active)</span>
              <div className="text-xl font-black text-emerald-700 mt-1">
                {packages.filter((p) => p.status === 'ACTIVE').length}
              </div>
            </div>
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-amber-600 font-semibold">Draft (Pending Validation)</span>
              <div className="text-xl font-black text-amber-700 mt-1">
                {packages.filter((p) => p.status === 'DRAFT').length}
              </div>
            </div>
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-purple-600 font-semibold">Database Engine</span>
              <div className="text-xs font-black text-purple-700 mt-2">Supabase Package Tables</div>
            </div>
          </div>

          {/* Bundles Grid */}
          <div className="grid grid-cols-1 gap-6">
            {packages.map((pkg) => {
              const isDraft = pkg.status === 'DRAFT';
              return (
                <div
                  key={pkg.id}
                  className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden"
                >
                  <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-50/50">
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="text-xs font-bold px-3 py-1 bg-brand-50 border border-brand-200 text-brand-700 rounded-full">
                          {pkg.badge}
                        </span>
                        <span
                          className={`text-xs font-bold px-3 py-1 rounded-full border flex items-center space-x-1 ${
                            isDraft
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}
                        >
                          <span>{isDraft ? '⏳ Draft (Pending Validation)' : '✓ Published (Active)'}</span>
                        </span>
                      </div>
                      <h3 className="text-xl font-extrabold text-slate-900 mt-1.5">{pkg.name}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">{pkg.description}</p>
                      {pkg.unavailableItems && pkg.unavailableItems.length > 0 && (
                        <span className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200">
                          🚫 {pkg.unavailableItems.length} item(s) out of stock
                        </span>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                      <div className="text-right sm:mr-2">
                        <div className="text-xs text-slate-400 font-semibold">Bundle Selling Price</div>
                        <div className="text-2xl font-black text-slate-900">{formatNaira(pkg.priceCents)}</div>
                      </div>

                      <div className="flex items-center space-x-2">
                        <button
                          type="button"
                          onClick={() => handleTogglePackageStatus(pkg)}
                          className={`px-3.5 py-2 text-xs font-bold rounded-xl transition-colors ${
                            isDraft
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                              : 'bg-amber-100 hover:bg-amber-200 text-amber-900'
                          }`}
                        >
                          {isDraft ? 'Publish Bundle' : 'Revert to Draft'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenBundleEditor(pkg)}
                          className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition-colors"
                        >
                          ✏️ Edit Details & Items
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Items Table */}
                  <div className="p-6">
                    <div className="flex justify-between items-center mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                        Constituent Inventory Items Breakdown ({pkg.items?.length || 0} items)
                      </h4>
                      <span className="text-[11px] text-slate-400">
                        Target Audience: <strong className="text-slate-700">{pkg.bestFor}</strong>
                      </span>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 uppercase font-bold text-[10px] border-b border-slate-200">
                          <tr>
                            <th className="px-4 py-3">Item Name</th>
                            <th className="px-4 py-3 text-center">Quantity</th>
                            <th className="px-4 py-3 text-right">Bundle Amount</th>
                            <th className="px-4 py-3">Linked Inventory Product</th>
                            <th className="px-4 py-3 text-right">Inventory Unit Price</th>
                            <th className="px-4 py-3 text-center">Validation Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {(pkg.items || []).map((it, idx) => {
                            const isMissing = it.missingFromInventory;
                            const hasDiscrepancy = it.priceDiscrepancy;
                            const invProduct = products.find(
                              (p) => p.name.trim().toLowerCase() === it.name.trim().toLowerCase()
                            );

                            return (
                              <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-4 py-3 font-bold text-slate-900">
                                  {it.displayName || it.name}
                                </td>
                                <td className="px-4 py-3 text-center font-semibold text-slate-700">
                                  {it.quantity} {it.unit?.name || (it as any).unitName || 'Units'}
                                </td>
                                <td className="px-4 py-3 text-right font-black text-slate-900">
                                  {it.amountCents ? formatNaira(it.amountCents) : (it as any).amountNaira ? formatNaira((it as any).amountNaira * 100) : ''}
                                </td>
                                <td className="px-4 py-3">
                                  {invProduct ? (
                                    <span className="text-slate-800 font-semibold">{invProduct.name}</span>
                                  ) : isMissing ? (
                                    <span className="text-rose-600 font-medium italic">⚠️ Product not in inventory</span>
                                  ) : (
                                    <span className="text-slate-400">Unlinked</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right font-semibold">
                                  {invProduct ? (
                                    formatNaira(invProduct.priceCents)
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-center">
                                  {isMissing ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                      ❌ Missing from Inventory
                                    </span>
                                  ) : (it as any).unavailableFromInventory ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-50 text-orange-700 border border-orange-200">
                                      🚫 Out of Stock
                                    </span>
                                  ) : hasDiscrepancy ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200" title={`Inventory ₦${it.inventoryPriceCents ? it.inventoryPriceCents/100 : 180} vs Allocated ₦${it.allocatedPriceCents ? it.allocatedPriceCents/100 : 300}`}>
                                      ⚠️ Price Discrepancy (₦180 vs ₦300)
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      ✅ Linked & Verified
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot className="bg-slate-100 font-black border-t border-slate-200 text-xs">
                          <tr>
                            <td colSpan={2} className="px-4 py-3 text-slate-700">Calculated Total Package Amount:</td>
                            <td className="px-4 py-3 text-right text-brand-700 text-sm font-black">{formatNaira(pkg.priceCents)}</td>
                            <td colSpan={3} className="px-4 py-3 text-right text-slate-500 font-normal">
                              Synchronized with Supabase Package table & customer cart
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 3: CUSTOMER DATABASE FOR KYC SAKE (Req 3)
      ========================================================================= */}
      {activeTab === 'kyc' && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <h2 className="text-lg font-black text-slate-900">Customer KYC & Identity Directory</h2>
                <p className="text-xs text-slate-500">
                  Verify customer identities, BVN/NIN compliance, and KYC tier eligibility.
                </p>
              </div>
              <div className="flex items-center space-x-2 text-xs font-semibold">
                <span className="text-slate-500">KYC Status Filter:</span>
                <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 rounded-lg border border-emerald-200 font-bold">
                  {customers.filter((c) => c.kycStatus === 'VERIFIED').length} Verified
                </span>
                <span className="px-2.5 py-1 bg-amber-50 text-amber-700 rounded-lg border border-amber-200 font-bold">
                  {customers.filter((c) => c.kycStatus === 'PENDING').length} Pending
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-bold border-b border-slate-100">
                  <tr>
                    <th className="px-6 py-4">Customer Details</th>
                    <th className="px-6 py-4">Phone & Location</th>
                    <th className="px-6 py-4">Saved User Data (Registered)</th>
                    <th className="px-6 py-4">Identity (BVN / NIN)</th>
                    <th className="px-6 py-4">KYC Tier</th>
                    <th className="px-6 py-4">Orders</th>
                    <th className="px-6 py-4 text-right">KYC Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customers.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-6 py-4">
                        <div className="font-extrabold text-slate-900 text-sm">{c.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{c.email}</div>
                      </td>

                      <td className="px-6 py-4">
                        <div className="font-semibold text-slate-800">{c.phone}</div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[180px]">{c.address}, {c.state}</div>
                      </td>

                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-800">
                          {c.registeredDate || ((c as any).registeredAt ? new Date((c as any).registeredAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Saved User')}
                        </div>
                        <div className="text-[10px] text-emerald-600 font-medium">✓ Saved in Supabase</div>
                        <div className="text-[10px] text-slate-400 font-mono truncate max-w-[140px]" title={c.id}>
                          ID: {c.id.slice(0, 8)}...
                        </div>
                      </td>

                      <td className="px-6 py-4">
                        <span className="font-mono font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                          {c.bvnOrNinMasked}
                        </span>
                      </td>

                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-800">{c.kycTier}</div>
                        <span
                          className={`inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-black ${
                            c.kycStatus === 'VERIFIED'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : c.kycStatus === 'PENDING'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {c.kycStatus}
                        </span>
                      </td>

                      <td className="px-6 py-4 font-bold text-slate-700">
                        {c.ordersCount} orders
                      </td>

                      <td className="px-6 py-4 text-right">
                        {c.kycStatus === 'PENDING' ? (
                          <div className="flex items-center justify-end space-x-1.5">
                            <button
                              onClick={() => handleUpdateKYC(c.id, 'VERIFIED')}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-[11px]"
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => handleUpdateKYC(c.id, 'FLAGGED')}
                              className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold rounded-lg text-[11px]"
                            >
                              Flag
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => handleUpdateKYC(c.id, 'PENDING')}
                            className="text-[11px] text-slate-400 hover:text-slate-700 font-semibold underline"
                          >
                            Re-verify
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 3: MANUAL DELIVERY & DISPATCH CONTROL (Req 4)
      ========================================================================= */}
      {(activeTab === 'deliveries' || activeTab === 'dispatch') && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <h2 className="text-lg font-black text-slate-900">
                  {activeTab === 'dispatch' ? 'Logistics Dispatch Board' : 'Orders & Delivery Control'}
                </h2>
                <p className="text-xs text-slate-500">
                  Filter orders by payment/delivery status, inspect full order details, and assign dispatch riders.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                {[
                  { id: 'ALL', label: 'All' },
                  { id: 'PENDING_PAYMENT', label: 'Pending Payment' },
                  { id: 'PAID', label: 'Paid' },
                  { id: 'PROCESSING', label: 'Processing' },
                  { id: 'DISPATCHED', label: 'Dispatched' },
                  { id: 'IN_TRANSIT', label: 'In Transit' },
                  { id: 'DELIVERED', label: 'Delivered' },
                  { id: 'CANCELLED', label: 'Cancelled' },
                  { id: 'REFUNDED', label: 'Refunded' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOrderStatusFilter(f.id)}
                    className={`px-2.5 py-1.5 rounded-lg border transition-colors ${
                      orderStatusFilter === f.id
                        ? 'bg-brand-700 text-white border-brand-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Delivery Rates Bar */}
            <div className="px-6 py-3.5 bg-emerald-50/70 border-b border-emerald-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div className="flex items-center space-x-2.5">
                <span className="text-lg">🚚</span>
                <div>
                  <div className="text-xs font-bold text-slate-800">
                    Delivery Fees:{' '}
                    <span className="text-emerald-700 font-black">
                      ₦{Number(deliveryConfig.withinZoneFeeNaira).toLocaleString()} within-zone
                    </span>
                    <span className="ml-2 text-slate-500 font-semibold">
                      / ₦{Number(deliveryConfig.outsideZoneFeeNaira).toLocaleString()} outside-zone
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Live rates synchronized with customer cart and checkout.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('delivery-fee')}
                className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-all shadow-2xs whitespace-nowrap"
              >
                Change Delivery Fees →
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-bold border-b border-slate-100">
                  <tr>
                    <th className="px-6 py-4">Order Reference</th>
                    <th className="px-6 py-4">Customer & Phone</th>
                    <th className="px-6 py-4">Delivery Destination</th>
                    <th className="px-6 py-4">Items Ordered</th>
                    <th className="px-6 py-4">Amount & Payment</th>
                    <th className="px-6 py-4">Delivery Stage</th>
                    <th className="px-6 py-4">Assigned Dispatch</th>
                    <th className="px-6 py-4 text-right">Update Stage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orders
                    .filter((o) => {
                      if (orderStatusFilter === 'ALL') return true;
                      if (orderStatusFilter === 'PENDING_PAYMENT') return o.paymentStatus === 'PENDING';
                      if (orderStatusFilter === 'PAID') return o.paymentStatus === 'PAID';
                      if (orderStatusFilter === 'REFUNDED') return String(o.paymentStatus) === 'REFUNDED' || String(o.deliveryStatus) === 'REFUNDED';
                      return String(o.deliveryStatus) === orderStatusFilter;
                    })
                    .map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-6 py-4 font-mono font-bold text-slate-900 text-xs">
                        <button
                          type="button"
                          onClick={() => setSelectedOrderDetail(o)}
                          className="text-brand-700 hover:underline text-left"
                        >
                          {o.reference}
                        </button>
                        <div className="text-[10px] text-slate-400 font-normal">{o.createdAt}</div>
                      </td>

                      <td className="px-6 py-4">
                        <div className="font-extrabold text-slate-900 text-sm">{o.customerName}</div>
                        <div className="text-[11px] text-slate-500">{o.customerPhone}</div>
                      </td>

                      <td className="px-6 py-4">
                        <div className="mb-1">
                          {o.deliveryCategory === 'WITHIN_ZONE' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-black bg-purple-100 text-purple-900 border border-purple-200">
                              <span>📍</span> ADP Hostel Pickup
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-black bg-teal-100 text-teal-900 border border-teal-200">
                              <span>🚪</span> Doorstep Courier
                            </span>
                          )}
                        </div>
                        {o.deliveryCategory === 'WITHIN_ZONE' ? (
                          <div className="space-y-0.5">
                            <div className="text-slate-900 font-bold max-w-[220px] truncate">
                              {o.adpOperator?.hostelName || o.deliveryAddress}
                            </div>
                            <div className="text-[10px] text-slate-500 font-semibold">
                              Zone: {o.adpOperator?.zoneName || o.state}
                            </div>
                            {o.collectionVerificationCode && (
                              <div className="pt-0.5">
                                <span className="font-mono font-bold text-brand-900 bg-brand-50 px-1.5 py-0.5 rounded text-[10px] border border-brand-200" title="Customer collection verification code">
                                  🔑 Code: {o.collectionVerificationCode}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="text-slate-800 font-medium max-w-[220px] truncate">{o.deliveryAddress}</div>
                            <div className="text-[11px] text-brand-700 font-semibold">{o.state}</div>
                          </div>
                        )}
                      </td>

                      <td className="px-6 py-4 font-semibold text-slate-700 max-w-[200px] truncate">
                        {o.itemsSummary}
                      </td>

                      <td className="px-6 py-4">
                        <div className="font-black text-slate-900 text-sm">{formatNaira(o.totalAmountCents)}</div>
                        <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                          {o.paymentChannel} ({o.paymentStatus})
                        </span>
                      </td>

                      <td className="px-6 py-4">
                        <span
                          className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                            o.deliveryStatus === 'DELIVERED'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : o.deliveryStatus === 'DISPATCHED'
                              ? 'bg-blue-100 text-blue-800 border border-blue-300'
                              : o.deliveryStatus === 'PROCESSING'
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : 'bg-slate-100 text-slate-700 border border-slate-300'
                          }`}
                        >
                          {o.deliveryStatus}
                        </span>
                      </td>

                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-800">{o.assignedRider}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{o.riderPhone}</div>
                      </td>

                      <td className="px-6 py-4 text-right">
                        <button
                          onClick={() => setEditingOrder(o)}
                          className="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-lg text-[11px] shadow-2xs transition-colors"
                        >
                          Update Stage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 3.5: SET DELIVERY FEES & LOGISTICS CONFIGURATION (Milestone 2)
      ========================================================================= */}
      {activeTab === 'delivery-fee' && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-6 border-b border-slate-100">
              <div>
                <div className="inline-flex items-center space-x-2 px-3 py-1 bg-emerald-50 text-emerald-800 rounded-full text-xs font-bold mb-2 border border-emerald-200">
                  <span>🚚 Portal Logistics Management</span>
                </div>
                <h2 className="text-xl font-black text-slate-900">Set Customer Delivery Fees</h2>
                <p className="text-xs text-slate-500 mt-1 max-w-xl">
                  Configure real-time delivery fees enforced at customer checkout. Under the Affy Delivery Model, customers within the 13 UNILESA zones pick up at approved ADP hostels for a flat within-zone fee, while customers outside receive doorstep delivery for an outside-zone fee.
                </p>
              </div>

              {/* Status & Version Badges */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center space-x-2 bg-indigo-50 border border-indigo-200 px-3.5 py-2 rounded-2xl">
                  <span className="text-[10px] text-indigo-700 font-bold uppercase tracking-wider">Pricing Version</span>
                  <span className="text-sm font-black text-indigo-900">v{deliveryConfig.pricingVersion ?? 1}</span>
                </div>
                <div className="flex items-center space-x-3 bg-slate-50 border border-slate-200 px-4 py-2.5 rounded-2xl">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                  <div className="text-left">
                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Within-Zone Fee</div>
                    <div className="text-sm font-black text-slate-900">₦{Number(deliveryConfig.withinZoneFeeNaira).toLocaleString()}</div>
                  </div>
                </div>
              </div>
            </div>

            <form onSubmit={handleSaveDeliveryConfig} className="space-y-8 pt-6">
              {/* Core Delivery Fee Model (The Two Authoritative Categories) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Setting A: Within-Zone Delivery Fee */}
                <div className="p-6 bg-emerald-50/40 border-2 border-emerald-200/80 rounded-3xl space-y-4">
                  <div className="flex justify-between items-center">
                    <div>
                      <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-black uppercase">Category A</span>
                      <h3 className="text-sm font-black text-slate-900 mt-1">Within-Zone Delivery Fee (₦)</h3>
                    </div>
                    <span className="text-xs bg-emerald-600 text-white px-2.5 py-1 rounded-full font-bold">ADP Hostel Pickup Only</span>
                  </div>
                  <div className="relative">
                    <span className="absolute left-4 top-3 text-slate-400 font-bold text-base">₦</span>
                    <input
                      type="number"
                      required
                      min={0}
                      step={50}
                      value={deliveryConfig.withinZoneFeeNaira}
                      onChange={(e) =>
                        setDeliveryConfig({
                          ...deliveryConfig,
                          withinZoneFeeNaira: Number(e.target.value),
                        })
                      }
                      className="w-full pl-9 pr-4 py-3 bg-white border border-emerald-300 rounded-2xl text-base font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-xs"
                    />
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Applies to all <strong>13 official coverage zones</strong>. Inside coverage zones, delivery is strictly for customer pickup at verified student ADP hostel ports. There is no doorstep delivery inside zones.
                  </p>
                  {/* Presets */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-[10px] text-slate-400 font-bold uppercase">Presets:</span>
                    {[500, 600, 700, 800, 1000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDeliveryConfig({ ...deliveryConfig, withinZoneFeeNaira: preset })}
                        className={`text-xs px-2.5 py-1 rounded-xl font-bold border transition-colors ${
                          deliveryConfig.withinZoneFeeNaira === preset
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                        }`}
                      >
                        ₦{preset.toLocaleString()}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Setting B: Outside-Zone Delivery Fee */}
                <div className="p-6 bg-blue-50/40 border-2 border-blue-200/80 rounded-3xl space-y-4">
                  <div className="flex justify-between items-center">
                    <div>
                      <span className="text-[10px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded font-black uppercase">Category B</span>
                      <h3 className="text-sm font-black text-slate-900 mt-1">Outside-Zone Delivery Fee (₦)</h3>
                    </div>
                    <span className="text-xs bg-blue-600 text-white px-2.5 py-1 rounded-full font-bold">Doorstep Delivery Only</span>
                  </div>
                  <div className="relative">
                    <span className="absolute left-4 top-3 text-slate-400 font-bold text-base">₦</span>
                    <input
                      type="number"
                      required
                      min={0}
                      step={50}
                      value={deliveryConfig.outsideZoneFeeNaira}
                      onChange={(e) =>
                        setDeliveryConfig({
                          ...deliveryConfig,
                          outsideZoneFeeNaira: Number(e.target.value),
                        })
                      }
                      className="w-full pl-9 pr-4 py-3 bg-white border border-blue-300 rounded-2xl text-base font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs"
                    />
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Applies to real addresses <strong>outside the 13 coverage zones</strong> across Osun State and Nigeria. Dispatched directly via doorstep courier to the customer's home or business address.
                  </p>
                  {/* Presets */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-[10px] text-slate-400 font-bold uppercase">Presets:</span>
                    {[600, 700, 800, 1000, 1200].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDeliveryConfig({ ...deliveryConfig, outsideZoneFeeNaira: preset })}
                        className={`text-xs px-2.5 py-1 rounded-xl font-bold border transition-colors ${
                          deliveryConfig.outsideZoneFeeNaira === preset
                            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                        }`}
                      >
                        ₦{preset.toLocaleString()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Real-Time Checkout Preview */}
              <div className="p-5 bg-gradient-to-br from-slate-900 to-slate-950 text-white rounded-3xl space-y-4 border border-slate-800">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2 text-xs font-bold text-emerald-400 uppercase tracking-wider">
                    <span>📱 Customer Checkout Live Preview</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Pricing Version: <span className="text-white font-bold">v{deliveryConfig.pricingVersion ?? 1}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-white/10 text-xs">
                  <div className="p-3 bg-white/5 rounded-2xl border border-white/10">
                    <div className="text-slate-400 text-[11px]">Option A (Inside 13 Zones):</div>
                    <div className="text-xs font-medium text-slate-300 mt-1">Hostel Port Pickup Only</div>
                    <div className="text-base font-black text-emerald-400 mt-1">
                      ₦{Number(deliveryConfig.withinZoneFeeNaira).toLocaleString()}
                    </div>
                  </div>
                  <div className="p-3 bg-white/5 rounded-2xl border border-white/10">
                    <div className="text-slate-400 text-[11px]">Option B (Outside 13 Zones):</div>
                    <div className="text-xs font-medium text-slate-300 mt-1">Doorstep Courier Delivery</div>
                    <div className="text-base font-black text-blue-400 mt-1">
                      ₦{Number(deliveryConfig.outsideZoneFeeNaira).toLocaleString()}
                    </div>
                  </div>
                  <div className="p-3 bg-white/5 rounded-2xl border border-white/10">
                    <div className="text-slate-400 text-[11px]">Last Updated By / At:</div>
                    <div className="text-xs font-semibold text-white mt-1 truncate">
                      {deliveryConfig.updatedBy || user?.email || 'Logistics Admin'}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1">
                      {deliveryConfig.updatedAt ? new Date(deliveryConfig.updatedAt).toLocaleString() : 'System Default'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Pricing Change History */}
              <div className="border border-slate-200 rounded-3xl overflow-hidden bg-white">
                <div className="p-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center">
                  <div>
                    <h3 className="text-sm font-black text-slate-900">Pricing Version History</h3>
                    <p className="text-xs text-slate-500">Audit trail of fee adjustments. Each update increments the version number for order traceability.</p>
                  </div>
                  <span className="text-xs bg-slate-200 text-slate-700 px-2.5 py-1 rounded-full font-bold">
                    {(deliveryConfig.pricingHistory?.length ?? 0) + 1} Recorded
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50/70 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px]">
                        <th className="py-2.5 px-4">Version</th>
                        <th className="py-2.5 px-4">Date & Time</th>
                        <th className="py-2.5 px-4">Within-Zone Fee</th>
                        <th className="py-2.5 px-4">Outside-Zone Fee</th>
                        <th className="py-2.5 px-4">Updated By</th>
                        <th className="py-2.5 px-4">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {deliveryConfig.pricingHistory && deliveryConfig.pricingHistory.length > 0 ? (
                        deliveryConfig.pricingHistory.slice().reverse().map((hist, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/60 transition-colors">
                            <td className="py-2.5 px-4 font-black text-indigo-700">v{hist.version}</td>
                            <td className="py-2.5 px-4 text-slate-600">{new Date(hist.updatedAt).toLocaleString()}</td>
                            <td className="py-2.5 px-4 font-bold text-emerald-700">₦{(hist.withinZoneFeeCents / 100).toLocaleString()}</td>
                            <td className="py-2.5 px-4 font-bold text-blue-700">₦{(hist.outsideZoneFeeCents / 100).toLocaleString()}</td>
                            <td className="py-2.5 px-4 text-slate-700 font-medium truncate max-w-[150px]">{hist.updatedBy}</td>
                            <td className="py-2.5 px-4 text-slate-500 italic">{hist.note || 'Delivery fee update'}</td>
                          </tr>
                        ))
                      ) : (
                        <tr className="hover:bg-slate-50/60 transition-colors">
                          <td className="py-2.5 px-4 font-black text-indigo-700">v1</td>
                          <td className="py-2.5 px-4 text-slate-600">{deliveryConfig.updatedAt ? new Date(deliveryConfig.updatedAt).toLocaleString() : 'Baseline'}</td>
                          <td className="py-2.5 px-4 font-bold text-emerald-700">₦{Number(deliveryConfig.withinZoneFeeNaira).toLocaleString()}</td>
                          <td className="py-2.5 px-4 font-bold text-blue-700">₦{Number(deliveryConfig.outsideZoneFeeNaira).toLocaleString()}</td>
                          <td className="py-2.5 px-4 text-slate-700 font-medium">{deliveryConfig.updatedBy || 'Initial Configuration'}</td>
                          <td className="py-2.5 px-4 text-slate-500 italic">Initial baseline pricing</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Authoritative Two-Category Fee Notice */}
              <div className="border border-emerald-200 bg-emerald-50/40 rounded-2xl p-5 space-y-2">
                <div className="flex items-center space-x-2">
                  <span className="text-emerald-700 text-sm">✓</span>
                  <h4 className="text-xs font-black text-emerald-900 uppercase tracking-wide">
                    Authoritative Two-Category Delivery Fee Model
                  </h4>
                </div>
                <p className="text-xs text-emerald-900 leading-relaxed">
                  Only two flat delivery fees apply to all new customer checkouts: <strong>Within-Zone ADP Pickup (₦{deliveryConfig.withinZoneFeeNaira})</strong> and <strong>Outside-Zone Doorstep Delivery (₦{deliveryConfig.outsideZoneFeeNaira})</strong>. Server-side checkout recomputes the exact fee before payment.
                </p>
              </div>

              {/* Submit Buttons */}
              <div className="flex justify-end items-center space-x-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setDeliveryConfig(prev => ({
                      ...prev,
                      withinZoneFeeNaira: 700,
                      outsideZoneFeeNaira: 800,
                    }));
                    showToast('Reset to authoritative defaults (₦700 within-zone, ₦800 outside-zone). Click Save to apply.');
                  }}
                  className="px-5 py-3 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50 transition-colors"
                >
                  Reset Authoritative Defaults (₦700 / ₦800)
                </button>
                <button
                  type="submit"
                  disabled={savingDeliveryFee}
                  className="px-8 py-3.5 bg-brand-700 hover:bg-brand-800 text-white rounded-xl font-black text-sm shadow-md hover:shadow-lg transition-all flex items-center space-x-2 disabled:opacity-75"
                >
                  <span>{savingDeliveryFee ? 'Saving Rates...' : 'Save & Deploy Delivery Fees'}</span>
                  <span>✓</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 4: COMPLETE DATABASE RECORDS OF ALL TRANSACTIONS (Req 5)
      ========================================================================= */}
      {activeTab === 'transactions' && (
        <div className="space-y-6">
          {/* Marketplace Payments Summary (excludes Wallet Archive) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-slate-500 font-semibold">Verified Marketplace Revenue</span>
              <div className="text-2xl font-black text-emerald-700 mt-1">
                {formatNaira(
                  marketplacePayments
                    .filter((p) => String(p.paymentStatus).toUpperCase() === 'PAID' && !['CANCELLED', 'REFUNDED'].includes(String(p.deliveryStatus).toUpperCase()))
                    .reduce((acc, p) => acc + Number(p.amountCents || 0), 0),
                )}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">Excludes cancelled, refunded &amp; wallet archive</div>
            </div>
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-blue-600 font-semibold">Pending Payments</span>
              <div className="text-2xl font-black text-blue-700 mt-1">
                {marketplacePayments.filter((p) => String(p.paymentStatus).toUpperCase() === 'PENDING').length}
              </div>
            </div>
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-xs text-emerald-600 font-semibold">Paid Orders</span>
              <div className="text-2xl font-black text-emerald-700 mt-1">
                {marketplacePayments.filter((p) => String(p.paymentStatus).toUpperCase() === 'PAID').length} of {marketplacePayments.length}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-slate-900">Marketplace Payments (TransactPay)</h2>
                <p className="text-xs text-slate-500">Current order payments. Historic wallet records are separated into Wallet Archive.</p>
              </div>
              <button
                type="button"
                onClick={() => loadFinanceSection('transactions')}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-bold text-slate-700"
              >
                {financeLoading ? 'Loading…' : 'Refresh'}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-100">
                  <tr>
                    <th className="px-5 py-3">Order Ref</th>
                    <th className="px-5 py-3">Customer</th>
                    <th className="px-5 py-3">Channel</th>
                    <th className="px-5 py-3">Amount</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {marketplacePayments.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3 font-mono font-bold text-slate-900">{p.orderReference}</td>
                      <td className="px-5 py-3">{p.customerName} <span className="block text-[10px] text-slate-400">{p.customerEmail}</span></td>
                      <td className="px-5 py-3">{p.channel}</td>
                      <td className="px-5 py-3 font-bold">{formatNaira(p.amountCents)}</td>
                      <td className="px-5 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.paymentStatus === 'PAID' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                          {p.paymentStatus}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-slate-500">{p.createdAt ? new Date(p.createdAt).toLocaleString('en-GB') : '—'}</td>
                    </tr>
                  ))}
                  {marketplacePayments.length === 0 && (
                    <tr><td colSpan={6} className="px-5 py-8 text-center text-slate-400">No marketplace payments found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ─── TransactPay Dedicated Virtual Account Funding Oversight (Step 7) ─── */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <div className="flex items-center space-x-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                    📜 Restricted Read-Only Archive
                  </span>
                  <span className="text-[10px] text-slate-700 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200 font-bold">
                    Wallet System Retired
                  </span>
                </div>
                <h2 className="text-lg font-black text-slate-900 mt-1">Stray Virtual Account Transfers &amp; Refund Queue</h2>
                <p className="text-xs text-slate-500">
                  Read-only audit of customer bank transfers. Wallet crediting is permanently disabled; incoming transfers are captured and flagged for manual bank refund.
                </p>
              </div>

              {/* Filter Tabs */}
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    setFundingFilter('ALL');
                    loadFundingEvents(false);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                    fundingFilter === 'ALL'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  All Events ({fundingEvents.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFundingFilter('NEEDS_REVIEW');
                    loadFundingEvents(true);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                    fundingFilter === 'NEEDS_REVIEW'
                      ? 'bg-rose-600 text-white'
                      : 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                  }`}
                >
                  ⚠️ Needs Review
                </button>
                <button
                  type="button"
                  onClick={() => loadFundingEvents(fundingFilter === 'NEEDS_REVIEW')}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
                >
                  🔄 Refresh
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-bold border-b border-slate-100 text-[10px]">
                  <tr>
                    <th className="px-6 py-3.5">Session ID &amp; Ref</th>
                    <th className="px-6 py-3.5">Customer &amp; Account</th>
                    <th className="px-6 py-3.5">Amount (NGN)</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5">Provider Details / Notes</th>
                    <th className="px-6 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fundingEventsLoading ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                        Loading funding events from database...
                      </td>
                    </tr>
                  ) : fundingEvents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                        {fundingFilter === 'NEEDS_REVIEW'
                          ? '✓ No unmatched or failed funding events requiring review.'
                          : 'No virtual account funding events recorded yet.'}
                      </td>
                    </tr>
                  ) : (
                    fundingEvents.map((ev) => {
                      const isCredited = ev.status === 'CREDITED';
                      const isPending = ev.status === 'RECEIVED' || ev.status === 'VERIFYING';
                      return (
                        <tr key={ev.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="px-6 py-4">
                            <div className="font-mono font-bold text-slate-900 text-xs">{ev.sessionId}</div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">{ev.paymentReference}</div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="font-bold text-slate-900">{ev.customerName || 'Unassigned'}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              VA: {ev.destinationAccountNumber || ev.accountReference || '—'}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="font-extrabold text-slate-900">
                              ₦{(ev.netAmountNaira || ev.grossAmountNaira || 0).toLocaleString()}
                            </div>
                            {ev.feeNaira > 0 && (
                              <div className="text-[10px] text-slate-400">Fee: ₦{ev.feeNaira.toLocaleString()}</div>
                            )}
                          </td>
                          <td className="px-6 py-4">
                            <span
                              className={`inline-flex items-center space-x-1.5 border px-2.5 py-0.5 rounded-full text-[10px] font-black ${
                                isCredited
                                  ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                  : isPending
                                  ? 'text-amber-700 bg-amber-50 border-amber-200'
                                  : 'text-rose-700 bg-rose-50 border-rose-200'
                              }`}
                            >
                              <span>●</span>
                              <span>{ev.status}</span>
                            </span>
                          </td>
                          <td className="px-6 py-4 max-w-xs">
                            <div className="text-[11px] text-slate-600 truncate">
                              {ev.failureReason || (isCredited ? 'Verified with TransactPay' : 'Awaiting confirmation')}
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              {new Date(ev.createdAt).toLocaleString()}
                            </div>
                          </td>
                          <td className="px-6 py-4 text-right">
                            <span
                              className="px-2.5 py-1 bg-amber-50 text-amber-700 border border-amber-200 font-bold text-[11px] rounded-lg"
                              title="Wallet system retired — manual refund handled by Finance team"
                            >
                              Finance Action Required
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <h2 className="text-lg font-black text-slate-900">Complete Financial Ledger & Payment Audits</h2>
                <p className="text-xs text-slate-500">
                  Permanent records of online payment settlements, card charges, and TransactPay gateway transactions.
                </p>
              </div>
              <button
                onClick={() => {
                  alert('Exporting complete CSV ledger file...');
                }}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors"
              >
                📥 Export Ledger (CSV)
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-bold border-b border-slate-100">
                  <tr>
                    <th className="px-6 py-4">Transaction Ref</th>
                    <th className="px-6 py-4">Customer</th>
                    <th className="px-6 py-4">Payment Channel</th>
                    <th className="px-6 py-4">Transaction Type</th>
                    <th className="px-6 py-4">Amount</th>
                    <th className="px-6 py-4">Status</th>
                    <th className="px-6 py-4 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-6 py-4 font-mono font-bold text-slate-900 text-xs">
                        {tx.reference}
                      </td>

                      <td className="px-6 py-4">
                        <div className="font-extrabold text-slate-900">{tx.customerName}</div>
                        <div className="text-[11px] text-slate-400">{tx.customerEmail}</div>
                      </td>

                      <td className="px-6 py-4 font-semibold text-slate-700">
                        {tx.channel}
                      </td>

                      <td className="px-6 py-4">
                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                          {tx.type}
                        </span>
                      </td>

                      <td className="px-6 py-4 font-black text-emerald-700 text-sm">
                        +{formatNaira(tx.amountCents)}
                      </td>

                      <td className="px-6 py-4">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {tx.status}
                        </span>
                      </td>

                      <td className="px-6 py-4 text-right text-slate-500 font-mono">
                        {tx.date}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB: UNILESA COVERAGE ZONES & ADP NETWORK (Milestone 1 & 5)
      ========================================================================= */}
      {activeTab === 'adp-zones' && (
        <div className="space-y-6 animate-fadeIn">
          {/* Header & Metrics */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-100 pb-5">
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1 bg-brand-50 text-brand-800 rounded-full text-xs font-bold mb-2">
                  <span>📍</span>
                  <span>UNILESA Student-Partner Network</span>
                </div>
                <h2 className="text-xl font-black text-slate-900 tracking-tight">Official Coverage Zones (Database-Driven)</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Manage the 13 UNILESA delivery zones. Zones are retrieved live across registration, portal oversight, and checkout.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSeedZones}
                  disabled={seedingZones}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-2xs"
                >
                  <span>🌱</span>
                  <span>{seedingZones ? 'Seeding...' : 'Seed / Sync 13 Zones'}</span>
                </button>
                <button
                  type="button"
                  onClick={loadZones}
                  disabled={zonesLoading}
                  className="px-4 py-2 bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-2xs"
                >
                  <span className={zonesLoading ? 'animate-spin' : ''}>🔄</span>
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {/* Quick Metrics Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80">
                <span className="text-[11px] font-bold text-slate-500 block">Total Zones</span>
                <span className="text-2xl font-black text-slate-900 mt-1 block">{zones.length}</span>
                <span className="text-[10px] text-slate-400">13 official UNILESA areas</span>
              </div>

              <div className="p-4 bg-emerald-50/60 rounded-2xl border border-emerald-200/80">
                <span className="text-[11px] font-bold text-emerald-800 block">Active & Open</span>
                <span className="text-2xl font-black text-emerald-700 mt-1 block">
                  {zones.filter((z) => z.isActive).length}
                </span>
                <span className="text-[10px] text-emerald-600">Available for checkout</span>
              </div>

              <div className="p-4 bg-blue-50/60 rounded-2xl border border-blue-200/80">
                <span className="text-[11px] font-bold text-blue-800 block">Target Met (≥ 2 ADPs)</span>
                <span className="text-2xl font-black text-blue-700 mt-1 block">
                  {zones.filter((z) => (z.activeAdps || 0) >= (z.targetAdpCount || 2)).length}
                </span>
                <span className="text-[10px] text-blue-600">Robust student coverage</span>
              </div>

              <div className="p-4 bg-amber-50/60 rounded-2xl border border-amber-200/80">
                <span className="text-[11px] font-bold text-amber-800 block">Needs Coverage</span>
                <span className="text-2xl font-black text-amber-700 mt-1 block">
                  {zones.filter((z) => (z.activeAdps || 0) < (z.targetAdpCount || 2)).length}
                </span>
                <span className="text-[10px] text-amber-600">&lt; 2 verified ADPs</span>
              </div>
            </div>

            {/* Add Zone Inline Form */}
            <form onSubmit={handleCreateZone} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col sm:flex-row items-center gap-3">
              <div className="flex-1 w-full">
                <label className="text-[11px] font-bold text-slate-700 block mb-1">Add New Coverage Zone</label>
                <input
                  type="text"
                  placeholder="e.g. Isokun Junction, Imo Gate"
                  value={newZoneName}
                  onChange={(e) => setNewZoneName(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div className="w-full sm:w-36">
                <label className="text-[11px] font-bold text-slate-700 block mb-1">Target ADP Count</label>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={newZoneTarget}
                  onChange={(e) => setNewZoneTarget(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div className="w-full sm:w-auto pt-0 sm:pt-5">
                <button
                  type="submit"
                  disabled={isCreatingZone || !newZoneName.trim()}
                  className="w-full sm:w-auto px-5 py-2 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-xs transition-all"
                >
                  {isCreatingZone ? 'Adding...' : '+ Add Zone'}
                </button>
              </div>
            </form>
          </div>

          {/* Zones Table Card */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div className="text-xs font-bold text-slate-700">
                Official Zones Catalog <span className="text-slate-400 font-normal">({zones.length} zones found)</span>
              </div>
              <div className="w-full sm:w-64">
                <input
                  type="text"
                  placeholder="Search zone by name..."
                  value={zoneSearchQuery}
                  onChange={(e) => setZoneSearchQuery(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-bold border-b border-slate-100">
                  <tr>
                    <th className="px-6 py-4">#</th>
                    <th className="px-6 py-4">Zone Name</th>
                    <th className="px-6 py-4 text-center">Registered Applicants</th>
                    <th className="px-6 py-4 text-center">Approved Active ADPs</th>
                    <th className="px-6 py-4 text-center">Pending Applications</th>
                    <th className="px-6 py-4 text-center">Coverage Indicator</th>
                    <th className="px-6 py-4 text-center">Status</th>
                    <th className="px-6 py-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {zones
                    .filter((z) => !zoneSearchQuery || z.name.toLowerCase().includes(zoneSearchQuery.toLowerCase()))
                    .map((zone, idx) => {
                      const activeAdps = zone.activeAdps || 0;
                      const pendingApps = zone.pendingApplications || 0;
                      const totalApps = zone.totalApplications || 0;
                      const target = zone.targetAdpCount || 2;
                      const isTargetMet = activeAdps >= target;
                      const isOneActive = activeAdps === 1 && !isTargetMet;

                      return (
                        <tr
                          key={zone.id}
                          onClick={() => {
                            setAdpFilterZone(zone.id);
                            setActiveTab('adp-applications');
                          }}
                          className="hover:bg-brand-50/40 cursor-pointer transition-colors"
                          title={`Click to filter applications in ${zone.name}`}
                        >
                          <td className="px-6 py-4 text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                          <td className="px-6 py-4">
                            <span className="font-extrabold text-slate-900 text-sm block">{zone.name}</span>
                            <span className="text-[10px] text-slate-400 font-medium inline-flex items-center gap-1 mt-0.5">
                              <span>Target: {target}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const val = prompt(`Enter new target ADP count for "${zone.name}":`, String(target));
                                  if (val && !isNaN(Number(val))) handleUpdateZoneTarget(zone, Number(val));
                                }}
                                className="text-slate-400 hover:text-brand-600 font-bold px-1"
                                title="Edit target ADP count"
                              >
                                ✏️
                              </button>
                            </span>
                          </td>
                          <td className="px-6 py-4 text-center text-slate-700 font-bold">
                            {totalApps}
                          </td>
                          <td className="px-6 py-4 text-center font-black text-emerald-700 text-sm">
                            {activeAdps}
                          </td>
                          <td className="px-6 py-4 text-center font-bold text-amber-700">
                            {pendingApps}
                          </td>
                          <td className="px-6 py-4 text-center">
                            {isTargetMet ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200">
                                ✓ Target reached ({activeAdps}+)
                              </span>
                            ) : isOneActive ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-700 border border-amber-200">
                                ⚠ One active ADP (1)
                              </span>
                            ) : activeAdps === 0 ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-50 text-rose-700 border border-rose-200">
                                ✕ No active ADP (0)
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-700 border border-amber-200">
                                ⚠ {activeAdps} active ({activeAdps}/{target})
                              </span>
                            )}
                          </td>
                          <td className="px-6 py-4 text-center">
                            {zone.isActive ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                Active
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-600">
                                Inactive
                              </span>
                            )}
                          </td>
                          <td className="px-6 py-4 text-right space-x-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => {
                                setAdpFilterZone(zone.id);
                                setActiveTab('adp-applications');
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-200 transition-colors"
                            >
                              Filter Apps →
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleZone(zone)}
                              className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                                zone.isActive
                                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              {zone.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB: ADP PARTNER APPLICATIONS & MULTI-TRACK VERIFICATION (Milestone 4)
      ========================================================================= */}
      {(activeTab === 'adp-applications' || activeTab === 'adp-operators') && (
        <div className="space-y-6 animate-fadeIn">
          {/* ADP Registration Availability Control */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <h3 className="text-sm font-black text-slate-900">ADP Registration Availability</h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase border ${
                    adpRegSetting.status === 'OPEN'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : 'bg-rose-100 text-rose-800 border-rose-200'
                  }`}
                >
                  {adpRegSetting.status}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                {adpRegSetting.updatedBy
                  ? `Last changed by ${adpRegSetting.updatedBy}${adpRegSetting.updatedAt ? ` on ${new Date(adpRegSetting.updatedAt).toLocaleString('en-GB')}` : ''}`
                  : 'Defaulted to CLOSED (Super Admin can open or close new ADP registrations at any time).'}
              </p>
            </div>

            {isSuperAdmin ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={togglingAdpReg || adpRegSetting.status === 'OPEN'}
                  onClick={async () => {
                    if (!window.confirm('Set ADP Registration Availability to OPEN? New applicants will be able to submit applications.')) return;
                    try {
                      setTogglingAdpReg(true);
                      const res = await adminApi.setAdpRegistrationStatus('OPEN');
                      if (res?.data) setAdpRegSetting(res.data);
                      showToast('✓ ADP Registration Availability set to OPEN');
                    } catch (err: any) {
                      alert(err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to update setting');
                    } finally {
                      setTogglingAdpReg(false);
                    }
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 transition"
                >
                  Set OPEN
                </button>
                <button
                  type="button"
                  disabled={togglingAdpReg || adpRegSetting.status === 'CLOSED'}
                  onClick={async () => {
                    if (!window.confirm('Set ADP Registration Availability to CLOSED? New ADP applications will be blocked immediately.')) return;
                    try {
                      setTogglingAdpReg(true);
                      const res = await adminApi.setAdpRegistrationStatus('CLOSED');
                      if (res?.data) setAdpRegSetting(res.data);
                      showToast('✓ ADP Registration Availability set to CLOSED');
                    } catch (err: any) {
                      alert(err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to update setting');
                    } finally {
                      setTogglingAdpReg(false);
                    }
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-40 transition"
                >
                  Set CLOSED
                </button>
              </div>
            ) : (
              <span className="text-[11px] font-semibold text-slate-400">Super Admin only</span>
            )}
          </div>

          {/* Header & Metrics */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-100 pb-5">
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1 bg-brand-50 text-brand-800 rounded-full text-xs font-bold mb-2">
                  <span>🎓</span>
                  <span>UNILESA Delivery Partner Vetting</span>
                </div>
                <h2 className="text-xl font-black text-slate-900 tracking-tight">
                  ADP Operator Applications
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Review hostel applications, check bank verification, and approve, reject, block, or reactivate delivery ports.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadAdpApplications}
                  disabled={adpLoading}
                  className="px-4 py-2 bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-2xs"
                >
                  <span className={adpLoading ? 'animate-spin' : ''}>🔄</span>
                  <span>Refresh Applications</span>
                </button>
              </div>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-xs text-slate-500 font-semibold block">Total Applications</span>
                <span className="text-2xl font-black text-slate-900">{adpApplications.length}</span>
              </div>
              <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100">
                <span className="text-xs text-amber-700 font-semibold block">Pending Review</span>
                <span className="text-2xl font-black text-amber-800">
                  {adpApplications.filter((a) => a.status === 'PENDING' || a.status === 'PENDING_REVIEW' || a.status === 'UNDER_VERIFICATION' || a.status === 'INFO_REQUESTED').length}
                </span>
              </div>
              <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-100">
                <span className="text-xs text-emerald-700 font-semibold block">Active Ports (Approved)</span>
                <span className="text-2xl font-black text-emerald-800">
                  {adpApplications.filter((a) => a.status === 'APPROVED' && a.isActive).length}
                </span>
              </div>
              <div className="p-4 bg-rose-50 rounded-2xl border border-rose-100">
                <span className="text-xs text-rose-700 font-semibold block">Rejected / Blocked</span>
                <span className="text-2xl font-black text-rose-800">
                  {adpApplications.filter((a) => a.status === 'REJECTED' || a.status === 'SUSPENDED' || a.status === 'BLOCKED').length}
                </span>
              </div>
            </div>

            {/* Search & Filters */}
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <div className="flex-1">
                <input
                  type="text"
                  value={adpSearchQuery}
                  onChange={(e) => setAdpSearchQuery(e.target.value)}
                  placeholder="Search by student name, matric, hostel, or ADP reference..."
                  className="w-full h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div className="w-full sm:w-48">
                <select
                  value={adpFilterZone}
                  onChange={(e) => setAdpFilterZone(e.target.value)}
                  className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="ALL">All Zones</option>
                  {zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="w-full sm:w-44">
                <select
                  value={adpFilterStatus}
                  onChange={(e) => setAdpFilterStatus(e.target.value)}
                  className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING">Pending</option>
                  <option value="APPROVED">Approved</option>
                  <option value="REJECTED">Rejected</option>
                  <option value="BLOCKED">Blocked</option>
                </select>
              </div>
            </div>
            {adpFilterZone !== 'ALL' && (
              <div className="flex items-center gap-2 text-xs text-brand-700 bg-brand-50 px-3 py-2 rounded-xl w-max">
                <span>Filtered by zone: <strong>{zones.find((z) => z.id === adpFilterZone)?.name || 'Selected Zone'}</strong></span>
                <button
                  type="button"
                  onClick={() => setAdpFilterZone('ALL')}
                  className="underline font-bold hover:text-brand-900 ml-1"
                >
                  Clear filter
                </button>
              </div>
            )}
          </div>

          {/* Applications Table */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                  <tr>
                    <th className="px-5 py-4">Applicant & Matric</th>
                    <th className="px-5 py-4">Hostel & Zone</th>
                    <th className="px-5 py-4">Submission Date</th>
                    <th className="px-5 py-4 text-center">Status</th>
                    <th className="px-5 py-4 text-center">Bank Verification</th>
                    <th className="px-5 py-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {adpLoading ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                        <div className="inline-block w-6 h-6 border-2 border-brand-600 border-t-transparent rounded-full animate-spin mb-2" />
                        <div>Loading ADP applications...</div>
                      </td>
                    </tr>
                  ) : adpApplications.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                        No ADP applications found matching your criteria.
                      </td>
                    </tr>
                  ) : (
                    adpApplications.map((app) => {
                      const cleanStatus = (app.status === 'APPROVED' ? 'Approved' : app.status === 'REJECTED' ? 'Rejected' : (app.status === 'BLOCKED' || app.status === 'SUSPENDED') ? 'Blocked' : 'Pending');
                      const bankVerified = app.bankVerified === true || app.paymentVerificationStatus === 'APPROVED';

                      return (
                        <tr key={app.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="px-5 py-4">
                            <span className="font-bold text-slate-900 block">{app.fullName}</span>
                            <span className="font-mono text-slate-500 text-[11px] block">{app.matricNumber}</span>
                            <span className="text-[11px] text-slate-400 block">{app.phone}</span>
                            <span className="font-mono text-[10px] text-brand-700 bg-brand-50 px-1.5 py-0.5 rounded mt-1 inline-block">
                              {app.applicationReference}
                            </span>
                          </td>

                          <td className="px-5 py-4">
                            <span className="font-bold text-slate-800 block">{app.hostelName}</span>
                            <span className="text-slate-600 text-[11px] block">{app.coverageZone?.name || 'Assigned Zone'}</span>
                            <span className="text-[10px] text-slate-400 block truncate max-w-[180px]" title={app.hostelAddress}>
                              {app.hostelAddress}
                            </span>
                          </td>

                          <td className="px-5 py-4 text-slate-500">
                            {new Date(app.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </td>

                          <td className="px-5 py-4 text-center">
                            {cleanStatus === 'Approved' ? (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                ✓ Approved
                              </span>
                            ) : cleanStatus === 'Rejected' ? (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                                ✕ Rejected
                              </span>
                            ) : cleanStatus === 'Blocked' ? (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-200 text-slate-800">
                                ⛔ Blocked
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                ⏳ Pending
                              </span>
                            )}
                          </td>

                          <td className="px-5 py-4 text-center">
                            {bankVerified ? (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                ✓ Verified
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200" title={app.paymentVerificationNotes || 'Needs manual Finance check'}>
                                ⚠️ Needs Manual Check
                              </span>
                            )}
                          </td>

                          <td className="px-5 py-4 text-right space-x-1.5 whitespace-nowrap">
                            {cleanStatus === 'Pending' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isVerifying}
                                  onClick={() => handleApproveOperator(app)}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition"
                                >
                                  ✓ Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={isVerifying}
                                  onClick={() => handleOpenRejectModal(app)}
                                  className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg text-xs transition"
                                >
                                  ✕ Reject
                                </button>
                              </>
                            )}
                            {cleanStatus === 'Approved' && (
                              <button
                                type="button"
                                disabled={isVerifying}
                                onClick={() => handleOpenBlockModal(app)}
                                className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-lg text-xs transition"
                              >
                                ⛔ Block
                              </button>
                            )}
                            {cleanStatus === 'Blocked' && (
                              <button
                                type="button"
                                disabled={isVerifying}
                                onClick={() => handleReactivateOperator(app)}
                                className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg text-xs transition"
                              >
                                🔄 Reactivate
                              </button>
                            )}
                            {cleanStatus === 'Rejected' && (
                              app.reopenedForCorrection ? (
                                <span className="px-2 py-1 bg-amber-50 text-amber-700 border border-amber-200 font-bold rounded-lg text-[10px]">
                                  🔓 Reopened
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isVerifying}
                                  onClick={() => handleReopenOperator(app)}
                                  className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-lg text-xs transition"
                                >
                                  🔓 Reopen
                                </button>
                              )
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenAppDetails(app)}
                              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs transition"
                            >
                              Details
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB: ADP EARNINGS & PAYOUT MANAGEMENT (Milestone 7)
      ========================================================================= */}
      {(activeTab === 'adp-earnings' || activeTab === 'finance-adp-payments') && (
        <div className="space-y-6 animate-fadeIn">
          {/* Header & Metrics */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-100 pb-5">
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1 bg-emerald-50 text-emerald-800 rounded-full text-xs font-bold mb-2">
                  <span>💰</span>
                  <span>Finance & Operator Compensation</span>
                </div>
                <h2 className="text-xl font-black text-slate-900 tracking-tight">
                  ADP Operator Earnings & Automated Payout Batches
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure dynamic compensation rates per verified collection and disburse operator earnings via TransactPay or manual bank transfers.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    loadAdpRates();
                    loadAdpEarnings();
                  }}
                  disabled={adpEarningsLoading || adpRatesLoading}
                  className="px-4 py-2 bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-2xs"
                >
                  <span className={adpEarningsLoading ? 'animate-spin' : ''}>🔄</span>
                  <span>Refresh Ledger</span>
                </button>
              </div>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-xs text-slate-500 font-semibold block">Total Completed Collections</span>
                <span className="text-2xl font-black text-slate-900">{adpEarnings.length}</span>
              </div>
              <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100">
                <span className="text-xs text-amber-700 font-semibold block">Pending Operator Payouts</span>
                <span className="text-2xl font-black text-amber-800">
                  ₦{(
                    adpEarnings
                      .filter((e) => e.status === 'PENDING' || e.status === 'APPROVED')
                      .reduce((sum, e) => sum + Number(e.amountCents || 0), 0) / 100
                  ).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-100">
                <span className="text-xs text-emerald-700 font-semibold block">Total Payouts Disbursed</span>
                <span className="text-2xl font-black text-emerald-800">
                  ₦{(
                    adpEarnings
                      .filter((e) => e.status === 'PAID')
                      .reduce((sum, e) => sum + Number(e.amountCents || 0), 0) / 100
                  ).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="p-4 bg-brand-50 rounded-2xl border border-brand-100">
                <span className="text-xs text-brand-700 font-semibold block">Active Configured Rates</span>
                <span className="text-2xl font-black text-brand-900">
                  {adpRates.filter((r) => r.isActive).length}
                </span>
              </div>
            </div>
          </div>

          {/* Rate Configuration Panel */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">Configure Compensation Rate per Collection</h3>
              {adpRates.some((r) => r.isActive && Number(r.ratePerCollectionCents) > 0) ? (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                  ✓ SAVED &amp; ACTIVE
                </span>
              ) : (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-amber-100 text-amber-900 border border-amber-200">
                  ⚠ NOT CONFIGURED — NO EARNINGS CREATED
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Set and activate the amount earned by student operators for each verified, paid ADP pickup collection. No earnings are created until a rate is saved and activated.
            </p>

            <form onSubmit={handleSaveAdpRate} className="flex flex-col sm:flex-row gap-3 items-end pt-2">
              <div className="flex-1 w-full">
                <label className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
                  Scope (Global or Zone Specific)
                </label>
                <select
                  value={newRateZoneId}
                  onChange={(e) => setNewRateZoneId(e.target.value)}
                  className="w-full h-10 px-3 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="GLOBAL">Global Rate (All 13 UNILESA Zones)</option>
                  {zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name} (Zone Specific)
                    </option>
                  ))}
                </select>
              </div>

              <div className="w-full sm:w-60">
                <label className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
                  Rate in Naira per Collection (₦) *
                </label>
                <input
                  type="number"
                  min="50"
                  step="50"
                  value={newRateNaira}
                  onChange={(e) => setNewRateNaira(e.target.value)}
                  placeholder="Enter rate in ₦"
                  required
                  className="w-full h-10 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div>
                <button
                  type="submit"
                  disabled={savingRate}
                  className="w-full sm:w-auto h-10 px-5 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl text-xs transition shadow-2xs"
                >
                  {savingRate ? 'Saving Rate...' : '✓ Set Rate'}
                </button>
              </div>
            </form>

            {/* Currently Active Rates list */}
            <div className="pt-4 border-t border-slate-100">
              <h4 className="text-xs font-bold text-slate-700 mb-2">Currently Active Compensation Rates:</h4>
              <div className="flex flex-wrap gap-2">
                {adpRates.filter((r) => r.isActive).map((rate) => (
                  <span
                    key={rate.id}
                    className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-900"
                  >
                    {rate.coverageZone ? rate.coverageZone.name : 'All Zones (Global)'}:{' '}
                    <strong>₦{(Number(rate.ratePerCollectionCents) / 100).toLocaleString()}</strong> / collection
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Pending Operator Payouts & Batch Execution */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-4">
            <h3 className="text-base font-black text-slate-900">Unbatched Operator Balances Ready for Payout</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase text-[10px] tracking-wider border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Operator</th>
                    <th className="px-4 py-3">Hostel & Zone</th>
                    <th className="px-4 py-3">Bank Details</th>
                    <th className="px-4 py-3 text-center">Unpaid Collections</th>
                    <th className="px-4 py-3 text-right">Unpaid Balance</th>
                    <th className="px-4 py-3 text-right">Payout Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {/* Group unbatched earnings by operator */}
                  {Array.from(
                    new Set(
                      adpEarnings
                        .filter((e) => (e.status === 'PENDING' || e.status === 'APPROVED') && !e.payoutBatchId)
                        .map((e) => e.adpOperatorId)
                    )
                  ).map((operatorId) => {
                    const opEarnings = adpEarnings.filter(
                      (e) => e.adpOperatorId === operatorId && (e.status === 'PENDING' || e.status === 'APPROVED') && !e.payoutBatchId
                    );
                    const operator = opEarnings[0]?.adpOperator;
                    const totalCents = opEarnings.reduce((sum, e) => sum + Number(e.amountCents || 0), 0);
                    const isBankVerified = operator?.bankVerified === true || operator?.paymentVerificationStatus === 'APPROVED';

                    return (
                      <tr key={operatorId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3.5 font-bold text-slate-900">
                          {operator?.fullName || 'Operator'}
                          <span className="block text-[10px] text-slate-400 font-mono font-normal">
                            {operator?.matricNumber}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          {operator?.hostelName}
                          <span className="block text-[10px] text-slate-400">
                            {operator?.coverageZone?.name}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5">
                            <span>{operator?.bankName} ({operator?.accountNumberMasked})</span>
                            {isBankVerified ? (
                              <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded text-[9px] font-bold">
                                ✓ Verified
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded text-[9px] font-bold">
                                ⚠️ Pending Finance
                              </span>
                            )}
                          </div>
                          <span className="block text-[10px] text-emerald-700 font-semibold mt-0.5">
                            {operator?.nameEnquiryVerifiedName || operator?.accountName}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-center font-bold text-slate-800">
                          {opEarnings.length}
                        </td>
                        <td className="px-4 py-3.5 text-right font-black text-emerald-700 text-sm">
                          ₦{(totalCents / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-3.5 text-right space-x-2">
                          {!isBankVerified ? (
                            <button
                              type="button"
                              disabled={isReverifyingBank}
                              onClick={() => handleApproveBankManually(operatorId)}
                              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold rounded-xl text-xs transition shadow-2xs"
                              title="Verify bank details before initiating payout"
                            >
                              ✓ Verify Bank (Finance)
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isProcessingPayout}
                                onClick={() => handleBatchPayout(operatorId, 'TRANSACTPAY')}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs transition shadow-2xs"
                              >
                                ⚡ TransactPay
                              </button>
                              <button
                                type="button"
                                disabled={isProcessingPayout}
                                onClick={() => handleBatchPayout(operatorId, 'MANUAL')}
                                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 font-bold rounded-xl text-xs transition"
                              >
                                🏦 Manual
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {adpEarnings.filter((e) => (e.status === 'PENDING' || e.status === 'APPROVED') && !e.payoutBatchId).length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-6 text-slate-400">
                        No pending unpaid operator earnings right now. All verified collections are up to date.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Payout Batches & TransactPay Requery Verification */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-slate-900">Payout Batches &amp; Settlement Verification</h3>
                <p className="text-[11px] text-slate-500">
                  TransactPay payouts queued with code 00 stay Pending until verified via Requery before marking earnings Paid.
                </p>
              </div>
              <span className="text-xs font-bold text-slate-500">{adpPayoutBatches.length} Batches</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase text-[10px] tracking-wider border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Batch Reference</th>
                    <th className="px-4 py-3">Operator</th>
                    <th className="px-4 py-3">Channel</th>
                    <th className="px-4 py-3 text-center">Items</th>
                    <th className="px-4 py-3 text-right">Amount (₦)</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-right">Verification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {adpPayoutBatches.map((batch) => (
                    <tr key={batch.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <span className="font-mono font-bold text-slate-800 block">{batch.batchReference}</span>
                        <span className="text-[10px] text-slate-400 font-mono block">{batch.clientReference}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-bold text-slate-900 block">{batch.adpOperator?.fullName || 'Operator'}</span>
                        <span className="text-[10px] text-slate-400 block">{batch.adpOperator?.hostelName}</span>
                      </td>
                      <td className="px-4 py-3 font-semibold">{batch.channel}</td>
                      <td className="px-4 py-3 text-center font-bold">{batch.earningsCount}</td>
                      <td className="px-4 py-3 text-right font-black text-emerald-700">
                        ₦{(Number(batch.totalAmountCents || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            batch.status === 'SUCCESSFUL'
                              ? 'bg-emerald-100 text-emerald-800'
                              : batch.status === 'FAILED'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {batch.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {batch.status === 'PENDING' && batch.channel === 'TRANSACTPAY' ? (
                          <button
                            type="button"
                            disabled={verifyingBatchId === batch.id}
                            onClick={() => handleVerifyPayoutBatch(batch.id)}
                            className="px-3 py-1 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-bold rounded-lg text-[11px] transition"
                          >
                            {verifyingBatchId === batch.id ? 'Requerying...' : '🔍 Verify Requery'}
                          </button>
                        ) : batch.paidAt ? (
                          <span className="text-[10px] text-slate-400">
                            {new Date(batch.paidAt).toLocaleDateString('en-GB')}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {adpPayoutBatches.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center py-6 text-slate-400">
                        No payout batches created yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Full Itemized Collections Earnings Table */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">Itemized Collection Earnings Ledger</h3>
              <div>
                <select
                  value={adpEarningFilterStatus}
                  onChange={(e) => setAdpEarningFilterStatus(e.target.value)}
                  className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING">Pending</option>
                  <option value="APPROVED">Approved (Locked in Batch)</option>
                  <option value="PAID">Paid</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase text-[10px] tracking-wider border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Collection Date</th>
                    <th className="px-4 py-3">Order Ref</th>
                    <th className="px-4 py-3">Operator & Hostel</th>
                    <th className="px-4 py-3 text-right">Amount (₦)</th>
                    <th className="px-4 py-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {adpEarnings.map((earn) => (
                    <tr key={earn.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 text-[11px]">
                        {new Date(earn.collectedAt).toLocaleString('en-GB')}
                      </td>
                      <td className="px-4 py-3 font-mono font-bold text-slate-800">
                        {earn.order?.reference || earn.orderId.slice(0, 8)}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-bold text-slate-900 block">{earn.adpOperator?.fullName}</span>
                        <span className="text-[10px] text-slate-400 block">{earn.adpOperator?.hostelName}</span>
                      </td>
                      <td className="px-4 py-3 text-right font-black text-emerald-700">
                        ₦{(Number(earn.amountCents) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            earn.status === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800'
                              : earn.status === 'APPROVED'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {earn.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {adpEarnings.length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center py-8 text-slate-400">
                        No collection earnings records found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          FINANCE: REFUNDS
      ========================================================================= */}
      {activeTab === 'finance-refunds' && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-black text-slate-900">Refunds &amp; Cancelled Orders</h2>
              <p className="text-xs text-slate-500">Orders marked refunded or cancelled (excluded from revenue).</p>
            </div>
            <button type="button" onClick={() => loadFinanceSection('finance-refunds')} className="px-3 py-1.5 bg-slate-100 rounded-xl text-xs font-bold">
              {financeLoading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-100">
                <tr>
                  <th className="px-5 py-3">Order Reference</th>
                  <th className="px-5 py-3">Amount</th>
                  <th className="px-5 py-3">Payment Status</th>
                  <th className="px-5 py-3">Delivery Status</th>
                  <th className="px-5 py-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {refundsList.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3 font-mono font-bold">{r.orderReference}</td>
                    <td className="px-5 py-3 font-bold">{formatNaira(Number(r.totalCents || 0))}</td>
                    <td className="px-5 py-3">{r.paymentStatus}</td>
                    <td className="px-5 py-3">{r.deliveryStatus}</td>
                    <td className="px-5 py-3 text-slate-500">{r.updatedAt ? new Date(r.updatedAt).toLocaleString('en-GB') : '—'}</td>
                  </tr>
                ))}
                {refundsList.length === 0 && (
                  <tr><td colSpan={5} className="px-5 py-8 text-center text-slate-400">No refunded or cancelled orders found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================================
          FINANCE: WALLET ARCHIVE (STRICTLY READ-ONLY)
      ========================================================================= */}
      {activeTab === 'wallet-archive' && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex items-center justify-between">
            <div>
              <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-200 uppercase mb-1">
                Read-Only Financial History · Zero Effect on Revenue
              </span>
              <h2 className="text-lg font-black text-slate-900">Wallet Archive</h2>
              <p className="text-xs text-slate-500">Retired wallet ledger records preserved strictly for historical reference. No active controls.</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-100">
                <tr>
                  <th className="px-5 py-3">Reference</th>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Amount</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {walletArchive.map((w) => (
                  <tr key={w.id}>
                    <td className="px-5 py-3 font-mono font-bold text-slate-700">{w.reference}</td>
                    <td className="px-5 py-3">{w.customerName} <span className="block text-[10px] text-slate-400">{w.customerEmail}</span></td>
                    <td className="px-5 py-3">{w.type} ({w.direction})</td>
                    <td className="px-5 py-3 font-bold">{formatNaira(w.amountCents)}</td>
                    <td className="px-5 py-3">{w.status}</td>
                    <td className="px-5 py-3 text-slate-500">{w.createdAt ? new Date(w.createdAt).toLocaleString('en-GB') : '—'}</td>
                  </tr>
                ))}
                {walletArchive.length === 0 && (
                  <tr><td colSpan={6} className="px-5 py-8 text-center text-slate-400">No wallet archive records found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================================
          SETTINGS: STAFF & ROLES (ADMIN-ONLY)
      ========================================================================= */}
      {activeTab === 'staff-roles' && isAdminOrSuperAdmin && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-black text-slate-900">Staff &amp; Role Assignments</h2>
              <p className="text-xs text-slate-500">Manage Admin, FinanceStaff, and LogisticsStaff roles. Self-modification is blocked; all changes are audit-logged.</p>
            </div>
            <button type="button" onClick={loadStaffData} className="px-3 py-1.5 bg-slate-100 rounded-xl text-xs font-bold">
              {staffLoading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-100">
                <tr>
                  <th className="px-5 py-3">Staff Member</th>
                  <th className="px-5 py-3">Email</th>
                  <th className="px-5 py-3">Current Role</th>
                  <th className="px-5 py-3 text-right">Change Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staffList.map((s) => (
                  <tr key={s.id}>
                    <td className="px-5 py-3 font-bold text-slate-900">{`${s.firstName || ''} ${s.lastName || ''}`.trim() || s.email}</td>
                    <td className="px-5 py-3 text-slate-600">{s.email}</td>
                    <td className="px-5 py-3"><span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 font-bold text-[10px]">{s.roleName}</span></td>
                    <td className="px-5 py-3 text-right">
                      <select
                        disabled={s.id === user?.id}
                        value={s.roleId || ''}
                        onChange={async (e) => {
                          const newRoleId = e.target.value;
                          if (!newRoleId) return;
                          try {
                            const res = await adminApi.updateStaffRole(s.id, newRoleId);
                            showToast(res.message || 'Staff role updated');
                            loadStaffData();
                          } catch (err: any) {
                            alert(err.response?.data?.message || err.message || 'Role update failed');
                          }
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-xl text-xs bg-white disabled:opacity-50"
                      >
                        {rolesList.map((r) => (
                          <option key={r.id} value={r.id}>{r.name}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
                {staffList.length === 0 && (
                  <tr><td colSpan={4} className="px-5 py-8 text-center text-slate-400">No staff accounts found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================================
          SETTINGS: AUDIT LOG (ADMIN-ONLY, READ-ONLY)
      ========================================================================= */}
      {activeTab === 'audit-log' && isAdminOrSuperAdmin && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-black text-slate-900">Immutable Audit Log</h2>
              <p className="text-xs text-slate-500">Records who, when, what, old value, and new value across prices, fees, ADP decisions, payouts, and role changes.</p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-xl text-xs bg-white"
              >
                <option value="">All Actions</option>
                <option value="PRODUCT_PRICE_CHANGED">Product Price Changes</option>
                <option value="DELIVERY_FEE_CHANGED">Delivery Fee Changes</option>
                <option value="ADP_APPROVED">ADP Approvals</option>
                <option value="ADP_REJECTED">ADP Rejections</option>
                <option value="ADP_BLOCKED">ADP Blocks</option>
                <option value="ADP_BANK_VERIFIED">Bank Detail Verifications</option>
                <option value="ADP_PAYOUT_EXECUTED">Payout Executions</option>
                <option value="STAFF_ROLE_CHANGED">Staff Role Changes</option>
              </select>
              <button type="button" onClick={() => loadAuditLogs(auditActionFilter)} className="px-3 py-1.5 bg-slate-100 rounded-xl text-xs font-bold">
                {auditLogsLoading ? 'Loading…' : 'Refresh'}
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3">When</th>
                  <th className="px-4 py-3">Who</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">Old Value</th>
                  <th className="px-4 py-3">New Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="align-top">
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{log.createdAt ? new Date(log.createdAt).toLocaleString('en-GB') : '—'}</td>
                    <td className="px-4 py-3 font-semibold">{log.actorEmail || log.actorId || 'System'} <span className="block text-[10px] text-slate-400">{log.actorRole || ''}</span></td>
                    <td className="px-4 py-3 font-mono font-bold text-brand-700">{log.action}</td>
                    <td className="px-4 py-3 font-mono text-[11px]">{log.entityType}{log.entityId ? `:${String(log.entityId).slice(0, 8)}` : ''}</td>
                    <td className="px-4 py-3 font-mono text-[10px] text-slate-500 max-w-[200px] break-all">{log.oldValue ? JSON.stringify(log.oldValue) : '—'}</td>
                    <td className="px-4 py-3 font-mono text-[10px] text-slate-800 max-w-[200px] break-all">{log.newValue ? JSON.stringify(log.newValue) : '—'}</td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr><td colSpan={6} className="px-5 py-8 text-center text-slate-400">No audit log entries recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

        </div>
      </div>

      {/* =========================================================================
          MODAL: ORDER DETAIL VIEW
      ========================================================================= */}
      {selectedOrderDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="font-mono font-black text-brand-700 text-sm">{selectedOrderDetail.reference}</span>
                <p className="text-[11px] text-slate-500">{selectedOrderDetail.createdAt}</p>
              </div>
              <button type="button" onClick={() => setSelectedOrderDetail(null)} className="px-2.5 py-1 rounded-lg bg-slate-100 font-bold">✕</button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><span className="text-slate-400 block">Customer</span><strong>{selectedOrderDetail.customerName}</strong> ({selectedOrderDetail.customerPhone})</div>
              <div><span className="text-slate-400 block">Payment</span><strong>{selectedOrderDetail.paymentChannel} · {selectedOrderDetail.paymentStatus}</strong></div>
              <div><span className="text-slate-400 block">Delivery Stage</span><strong>{selectedOrderDetail.deliveryStatus}</strong></div>
              <div><span className="text-slate-400 block">Total</span><strong>{formatNaira(selectedOrderDetail.totalAmountCents)}</strong></div>
              <div className="col-span-2"><span className="text-slate-400 block">Address / ADP</span><strong>{selectedOrderDetail.deliveryAddress}</strong></div>
              {selectedOrderDetail.assignedRider && (
                <div className="col-span-2"><span className="text-slate-400 block">Assigned Dispatch</span><strong>{selectedOrderDetail.assignedRider} ({selectedOrderDetail.riderPhone || 'No phone'})</strong></div>
              )}
            </div>
            <div className="border-t border-slate-100 pt-3">
              <span className="font-bold text-slate-700 block mb-1">Items</span>
              <p className="text-slate-600">{selectedOrderDetail.itemsSummary}</p>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: ADP OPERATOR INSPECTION & MULTI-TRACK VERIFICATION
      ========================================================================= */}
      {selectedApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fadeIn">
          <div className="relative w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden max-h-[92vh] flex flex-col text-xs">
            {/* Modal Header */}
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-brand-700 bg-brand-100 px-2 py-0.5 rounded text-[11px]">
                    {selectedApp.applicationReference}
                  </span>
                  <span className="px-2 py-0.5 bg-slate-200 text-slate-800 font-bold rounded text-[11px]">
                    {selectedApp.coverageZone?.name || 'Coverage Zone'}
                  </span>
                </div>
                <h3 className="text-lg font-black text-slate-900 mt-1">
                  {selectedApp.fullName} ({selectedApp.matricNumber})
                </h3>
              </div>
              <button
                onClick={() => setSelectedApp(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 text-base"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-6 overflow-y-auto flex-1">
              {/* Status Banner */}
              <div className="p-4 rounded-2xl flex items-center justify-between border bg-slate-50 border-slate-200">
                <div>
                  <div className="font-bold text-sm text-slate-800 flex items-center gap-2">
                    <span>Application Status:</span>
                    {selectedApp.status === 'APPROVED' ? (
                      <span className="text-emerald-700">✓ Approved & Active</span>
                    ) : selectedApp.status === 'REJECTED' ? (
                      <span className="text-rose-700">✕ Rejected</span>
                    ) : selectedApp.status === 'BLOCKED' || selectedApp.status === 'SUSPENDED' ? (
                      <span className="text-slate-800">⛔ Blocked</span>
                    ) : (
                      <span className="text-amber-700">⏳ Pending Review</span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Hostel port serving coverage zone: <strong>{selectedApp.coverageZone?.name || 'Assigned Zone'}</strong>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {selectedApp.status !== 'APPROVED' && (
                    <button
                      type="button"
                      disabled={isVerifying}
                      onClick={() => handleApproveOperator(selectedApp)}
                      className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition"
                    >
                      ✓ Approve
                    </button>
                  )}
                  {selectedApp.status !== 'REJECTED' && (
                    <button
                      type="button"
                      disabled={isVerifying}
                      onClick={() => handleOpenRejectModal(selectedApp)}
                      className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs transition"
                    >
                      ✕ Reject
                    </button>
                  )}
                  {selectedApp.status === 'APPROVED' && (
                    <button
                      type="button"
                      disabled={isVerifying}
                      onClick={() => handleOpenBlockModal(selectedApp)}
                      className="px-3.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl text-xs transition"
                    >
                      ⛔ Block
                    </button>
                  )}
                  {(selectedApp.status === 'BLOCKED' || selectedApp.status === 'SUSPENDED') && (
                    <button
                      type="button"
                      disabled={isVerifying}
                      onClick={() => handleReactivateOperator(selectedApp)}
                      className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs transition"
                    >
                      🔄 Reactivate
                    </button>
                  )}
                </div>
              </div>

              {selectedApp.rejectionReason && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800">
                  <strong>Rejection Reason:</strong> {selectedApp.rejectionReason}
                </div>
              )}

              {/* Personal & Hostel Details Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2">
                  <span className="font-bold uppercase tracking-wider text-slate-700 text-[11px] block">
                    👤 Personal Information
                  </span>
                  <div className="space-y-1 text-slate-600 text-[11px]">
                    <div><strong>Full Name:</strong> {selectedApp.fullName}</div>
                    <div><strong>Matriculation:</strong> <span className="font-mono font-bold text-slate-800">{selectedApp.matricNumber}</span></div>
                    <div><strong>Phone:</strong> {selectedApp.phone}</div>
                    <div><strong>Email:</strong> {selectedApp.email}</div>
                    <div><strong>Submitted:</strong> {new Date(selectedApp.createdAt).toLocaleString('en-GB')}</div>
                  </div>
                </div>

                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2">
                  <span className="font-bold uppercase tracking-wider text-slate-700 text-[11px] block">
                    🏠 Hostel Location
                  </span>
                  <div className="space-y-1 text-slate-600 text-[11px]">
                    <div><strong>Hostel Name:</strong> {selectedApp.hostelName}</div>
                    <div><strong>Address:</strong> {selectedApp.hostelAddress}</div>
                    <div><strong>Coverage Zone:</strong> {selectedApp.coverageZone?.name || 'Assigned Zone'}</div>
                    {selectedApp.latitude && selectedApp.longitude ? (
                      <div className="text-emerald-700 font-mono text-[10px]">
                        <strong>GPS Pin:</strong> {selectedApp.latitude}, {selectedApp.longitude}
                      </div>
                    ) : (
                      <div className="text-slate-400 text-[10px]">GPS Pin: Not provided</div>
                    )}
                  </div>
                </div>
              </div>

              {/* Bank Details Review */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold uppercase tracking-wider text-slate-700 text-[11px]">
                    💳 Bank Details (Finance & Payouts)
                  </span>
                  {(selectedApp.bankVerified || selectedApp.paymentVerificationStatus === 'APPROVED') ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">
                      ✓ Verified
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                      ⚠️ Needs Manual Check
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-600 text-[11px]">
                  <div><strong>Bank Name:</strong> {selectedApp.bankName}</div>
                  <div><strong>Account Name:</strong> {selectedApp.accountName}</div>
                  <div className="flex items-center gap-2 sm:col-span-2">
                    <strong>NUBAN:</strong>
                    {revealedBankDetails[selectedApp.id] ? (
                      <span className="font-mono font-bold text-slate-900 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
                        🔓 {revealedBankDetails[selectedApp.id]}
                      </span>
                    ) : (
                      <span className="font-mono">{selectedApp.accountNumberMasked}</span>
                    )}
                    {!revealedBankDetails[selectedApp.id] ? (
                      <button
                        type="button"
                        disabled={isRevealingBank}
                        onClick={() => handleRevealBankDetails(selectedApp.id)}
                        className="text-[10px] text-brand-600 hover:text-brand-800 underline font-semibold disabled:opacity-40"
                        title="Decrypts full account number. Access is immutably logged to AuditLog."
                      >
                        {isRevealingBank ? 'Decrypting...' : 'Reveal (Audit Logged)'}
                      </button>
                    ) : (
                      <span className="text-[9px] text-amber-700 font-semibold">(Access Logged)</span>
                    )}
                  </div>

                  {selectedApp.nameEnquiryVerifiedName && (
                    <div className="text-emerald-700 sm:col-span-2">
                      <strong>TransactPay Confirmed:</strong> {selectedApp.nameEnquiryVerifiedName}
                    </div>
                  )}
                  {selectedApp.paymentVerificationNotes && (
                    <div className="p-2 bg-slate-100 rounded-lg text-[10px] text-slate-700 border border-slate-200 sm:col-span-2">
                      <strong>Enquiry Note:</strong> {selectedApp.paymentVerificationNotes}
                    </div>
                  )}
                </div>

                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isReverifyingBank}
                    onClick={() => handleReverifyBank(selectedApp.id)}
                    className="py-1.5 px-3 bg-slate-200 hover:bg-slate-300 disabled:opacity-40 text-slate-700 font-bold rounded-lg text-[10px] transition inline-flex items-center gap-1"
                  >
                    {isReverifyingBank ? 'Re-querying TransactPay...' : '🔄 Re-query TransactPay Name Enquiry'}
                  </button>
                  {!(selectedApp.bankVerified || selectedApp.paymentVerificationStatus === 'APPROVED') && (
                    <button
                      type="button"
                      disabled={isReverifyingBank}
                      onClick={() => handleApproveBankManually(selectedApp.id, verificationNotes)}
                      className="py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold rounded-lg text-[10px] transition inline-flex items-center gap-1"
                    >
                      ✓ Verify Bank Manually (Finance)
                    </button>
                  )}
                </div>
              </div>

              {/* Decision Notes */}
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Approval / Verification Notes (Recorded in Audit Log)
                </label>
                <input
                  type="text"
                  value={verificationNotes}
                  onChange={(e) => setVerificationNotes(e.target.value)}
                  placeholder="e.g. Verified with hostel student executive..."
                  className="w-full h-10 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              {/* Audit History */}
              <div className="border-t border-slate-100 pt-4">
                <h4 className="font-bold text-slate-800 text-xs mb-3">Verification History Audit Trail</h4>
                {selectedApp.histories && selectedApp.histories.length > 0 ? (
                  <div className="space-y-2 max-h-36 overflow-y-auto">
                    {selectedApp.histories.map((h: any) => (
                      <div key={h.id} className="p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-[11px] flex justify-between items-center">
                        <div>
                          <span className="font-bold text-slate-700">[{h.track}]</span> {h.oldStatus} → <strong className="text-brand-700">{h.newStatus}</strong>
                          {h.reason && <span className="text-slate-500 block text-[10px]">{h.reason}</span>}
                        </div>
                        <span className="text-[10px] text-slate-400">
                          {new Date(h.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="text-slate-400 text-[11px]">No history logged yet.</span>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedApp(null)}
                className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Suspend Reason Modal */}
      {showSuspendModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 text-xs space-y-4">
            <h3 className="text-base font-bold text-slate-900">Suspend Delivery Port Operator</h3>
            <p className="text-slate-500">Provide an official reason for suspending {selectedApp?.fullName}. This will temporarily pause order distribution.</p>
            <textarea
              rows={3}
              value={suspensionReasonInput}
              onChange={(e) => setSuspensionReasonInput(e.target.value)}
              placeholder="e.g. Student on semester examination leave..."
              className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-xs focus:ring-2 focus:ring-brand-500"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowSuspendModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Cancel
              </button>
              <button
                onClick={handleSuspendOperator}
                disabled={isVerifying}
                className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-xl text-xs transition"
              >
                Confirm Suspension
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Block Reason Modal */}
      {showBlockModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 text-xs space-y-4">
            <h3 className="text-base font-bold text-rose-700">Block Delivery Port Operator</h3>
            <p className="text-slate-500">Provide an official reason for blocking {selectedApp?.fullName}. This will hide them from checkout and prevent order assignment.</p>
            <textarea
              rows={3}
              value={suspensionReasonInput}
              onChange={(e) => setSuspensionReasonInput(e.target.value)}
              placeholder="e.g. Host port unresponsive or student graduated..."
              className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-xs focus:ring-2 focus:ring-brand-500"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowBlockModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Cancel
              </button>
              <button
                onClick={handleBlockOperator}
                disabled={isVerifying}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs transition"
              >
                Confirm Block
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Reject Modal (Milestone 4) */}
      {showRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 text-xs space-y-4">
            <div>
              <h3 className="text-base font-black text-rose-700">Reject Delivery Port Application</h3>
              <p className="text-slate-500 mt-1">
                Select or specify the official reason for rejecting {rejectAppTarget?.fullName}. This reason will be clearly displayed to the applicant on their status page.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700">
                Reason *
              </label>
              <select
                value={rejectReasonChoice}
                onChange={(e) => setRejectReasonChoice(e.target.value)}
                className="w-full h-11 px-3 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500 font-medium"
              >
                <option value="Matriculation could not be verified">Matriculation could not be verified</option>
                <option value="Hostel not in coverage zone">Hostel not in coverage zone</option>
                <option value="Duplicate application">Duplicate application</option>
                <option value="Other">Other (custom reason)</option>
              </select>
            </div>

            {rejectReasonChoice === 'Other' && (
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Custom Rejection Explanation *
                </label>
                <textarea
                  rows={3}
                  value={rejectReasonCustom}
                  onChange={(e) => setRejectReasonCustom(e.target.value)}
                  placeholder="Enter detailed reason visible to the applicant..."
                  className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-xs focus:ring-2 focus:ring-rose-500"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowRejectModal(false);
                  setRejectAppTarget(null);
                }}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={isVerifying}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs transition shadow-sm"
              >
                {isVerifying ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 1: EDIT PRODUCT, PRICE, STOCK & PHOTO (Req 1, 2, 6)
      ========================================================================= */}
      {editingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fadeIn">
          <div className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-lg font-black text-slate-900">Edit Foodstuff Details & Picture</h3>
                <p className="text-xs text-slate-500">Updates sync directly with customer marketplace.</p>
              </div>
              <button
                onClick={() => setEditingProduct(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-6 space-y-4 overflow-y-auto flex-1 text-xs">
              {/* Image Preview & Upload */}
              <div>
                <label className="block font-bold text-slate-700 mb-2">Food Picture</label>
                <div className="flex items-center space-x-4">
                  <div className="w-24 h-24 rounded-2xl overflow-hidden bg-slate-100 border-2 border-brand-200 flex-shrink-0">
                    <img src={editingProduct.imageUrl} alt={editingProduct.name} className="w-full h-full object-cover" />
                  </div>
                  <div className="flex-1 space-y-2">
                    <input
                      type="text"
                      value={editingProduct.imageUrl}
                      onChange={(e) => setEditingProduct({ ...editingProduct, imageUrl: e.target.value })}
                      placeholder="Paste Image URL"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-[11px]"
                    />
                    <div className="flex items-center space-x-2">
                      <label className="cursor-pointer px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-[11px]">
                        📁 Upload Picture
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => handleFileUpload(e, 'edit')}
                        />
                      </label>
                      <span className="text-[10px] text-slate-400">or pick preset below</span>
                    </div>
                  </div>
                </div>

                {/* Picture Presets */}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {PHOTO_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setEditingProduct({ ...editingProduct, imageUrl: preset.url })}
                      className="text-[10px] font-semibold px-2 py-1 bg-slate-100 hover:bg-brand-50 hover:text-brand-800 rounded-lg border border-slate-200"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  value={editingProduct.name}
                  onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl font-semibold text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Wholesale Price (Naira ₦)</label>
                  <input
                    type="number"
                    required
                    value={editingProduct.priceCents / 100}
                    onChange={(e) =>
                      setEditingProduct({
                        ...editingProduct,
                        priceCents: Math.round(Number(e.target.value) * 100),
                      })
                    }
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl font-black text-sm"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    Displays as: {formatNaira(editingProduct.priceCents)}
                  </span>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Stock Quantity</label>
                  <input
                    type="number"
                    required
                    value={editingProduct.stock}
                    onChange={(e) =>
                      setEditingProduct({
                        ...editingProduct,
                        stock: Number(e.target.value),
                      })
                    }
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl font-black text-sm"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    {editingProduct.stock <= 0 ? 'Will show Out of Stock' : editingProduct.stock <= 20 ? 'Will show Low Stock' : 'In Stock'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Category</label>
                  <input
                    type="text"
                    value={editingProduct.category}
                    onChange={(e) => setEditingProduct({ ...editingProduct, category: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Unit of Measurement</label>
                  <input
                    type="text"
                    value={editingProduct.unit}
                    onChange={(e) => setEditingProduct({ ...editingProduct, unit: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={editingProduct.description}
                  onChange={(e) => setEditingProduct({ ...editingProduct, description: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingProduct(null)}
                  className="px-4 py-2.5 bg-slate-100 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="px-5 py-2.5 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-bold rounded-xl shadow-md transition-all"
                >
                  {savingProduct ? 'Saving to Supabase...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 2: ADD NEW PRODUCT
      ========================================================================= */}
      {isNewProductOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fadeIn">
          <div className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-lg font-black text-slate-900">Add New Foodstuff to Catalogue</h3>
                <p className="text-xs text-slate-500">Will immediately appear in customer marketplace.</p>
              </div>
              <button onClick={() => setIsNewProductOpen(false)} className="p-1.5 text-slate-400">
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateProduct} className="p-6 space-y-4 overflow-y-auto flex-1 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Food Name *</label>
                <input
                  type="text"
                  name="name"
                  required
                  placeholder="e.g. Premium White Garri (50kg)"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Price in Naira (₦) *</label>
                  <input
                    type="number"
                    name="priceNaira"
                    required
                    placeholder="e.g. 75000"
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Starting Stock Units *</label>
                  <input
                    type="number"
                    name="stock"
                    required
                    defaultValue={50}
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Category</label>
                  <select name="category" className="w-full px-3 py-2.5 border border-slate-300 rounded-xl">
                    <option value="Grains & Flours">Grains & Flours</option>
                    <option value="Oils & Fats">Oils & Fats</option>
                    <option value="Tubers & Roots">Tubers & Roots</option>
                    <option value="Soup Ingredients">Soup Ingredients</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Unit Scale</label>
                  <input
                    type="text"
                    name="unit"
                    defaultValue="50kg Bag"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Food Picture URL</label>
                <input
                  type="text"
                  name="imageUrl"
                  defaultValue="https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=800&q=80"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Description</label>
                <textarea
                  name="description"
                  rows={2}
                  placeholder="Clean, stone-free processed foodstuff directly from farm harvest."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsNewProductOpen(false)}
                  className="px-4 py-2.5 bg-slate-100 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="px-5 py-2.5 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-bold rounded-xl shadow-md transition-all"
                >
                  {savingProduct ? 'Adding to Supabase...' : 'Add to Marketplace'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 3: MANUAL DELIVERY STATUS & DISPATCH UPDATER (Req 4)
      ========================================================================= */}
      {editingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fadeIn">
          <div className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-lg font-black text-slate-900">Update Order Delivery Process</h3>
                <p className="text-xs text-slate-500">Tracking Ref: {editingOrder.reference}</p>
              </div>
              <button onClick={() => setEditingOrder(null)} className="p-1.5 text-slate-400">
                ✕
              </button>
            </div>

            <form onSubmit={handleUpdateDeliveryStatus} className="p-6 space-y-4 overflow-y-auto flex-1 text-xs">
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-1.5">
                <div className="flex justify-between items-center pb-1 border-b border-slate-200/60">
                  <span className="text-slate-500 font-medium">Delivery Model:</span>
                  {editingOrder.deliveryCategory === 'WITHIN_ZONE' ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-black bg-purple-100 text-purple-900 border border-purple-200">
                      📍 WITHIN_ZONE (ADP Hostel Pickup)
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-black bg-teal-100 text-teal-900 border border-teal-200">
                      🚪 OUTSIDE_ZONE (Doorstep Courier)
                    </span>
                  )}
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Customer:</span>
                  <span className="font-bold text-slate-900">{editingOrder.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Destination:</span>
                  <span className="font-semibold text-slate-800 text-right max-w-[260px] truncate">{editingOrder.deliveryAddress}</span>
                </div>
                {editingOrder.collectionVerificationCode && (
                  <div className="flex justify-between items-center pt-1 border-t border-slate-200/60">
                    <span className="text-slate-500 font-medium">Collection Code:</span>
                    <span className="font-mono font-bold text-brand-900 bg-brand-50 px-2 py-0.5 rounded border border-brand-200">
                      🔑 {editingOrder.collectionVerificationCode}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">Items:</span>
                  <span className="font-semibold text-slate-800 text-right max-w-[260px] truncate">{editingOrder.itemsSummary}</span>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Delivery Stage *</label>
                <select
                  value={editingOrder.deliveryStatus}
                  onChange={(e) =>
                    setEditingOrder({
                      ...editingOrder,
                      deliveryStatus: e.target.value as AdminOrder['deliveryStatus'],
                    })
                  }
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl font-extrabold text-sm text-brand-900 bg-white"
                >
                  <option value="PENDING">PENDING (Order Received)</option>
                  <option value="PROCESSING">PROCESSING (Bagging & Loading at Farm Depot)</option>
                  <option value="DISPATCHED">DISPATCHED (With Delivery Driver / Van)</option>
                  <option value="DELIVERED">DELIVERED (Customer Confirmed Received)</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Dispatch Rider / Driver Name</label>
                  <input
                    type="text"
                    value={editingOrder.assignedRider}
                    onChange={(e) => setEditingOrder({ ...editingOrder, assignedRider: e.target.value })}
                    placeholder="e.g. Musa Ibrahim (Bike 04)"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Rider Phone</label>
                  <input
                    type="text"
                    value={editingOrder.riderPhone}
                    onChange={(e) => setEditingOrder({ ...editingOrder, riderPhone: e.target.value })}
                    placeholder="0802 000 0000"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Dispatch & Tracking Notes</label>
                <textarea
                  rows={2}
                  value={editingOrder.notes}
                  onChange={(e) => setEditingOrder({ ...editingOrder, notes: e.target.value })}
                  placeholder="e.g. Out for morning delivery, called customer before departure."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingOrder(null)}
                  className="px-4 py-2.5 bg-slate-100 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl shadow-md"
                >
                  Update Delivery Process
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 4: EDIT FOOD BUNDLE — Full Item Editor with Live Price Calculation
      ========================================================================= */}
      {editingPackage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fadeIn">
          <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden max-h-[93vh] flex flex-col">

            {/* Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-brand-50 to-slate-50 shrink-0">
              <div>
                <h3 className="text-base font-black text-slate-900">✏️ Edit Food Bundle</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">Changes sync live to Supabase & public Food Bundle page</p>
              </div>
              <button onClick={() => setEditingPackage(null)} className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors" aria-label="Close">
                ✕
              </button>
            </div>

            <form onSubmit={handleSavePackage} className="flex flex-col flex-1 overflow-hidden">
              <div className="overflow-y-auto flex-1 p-5 space-y-5 text-xs">

                {/* ── Bundle Details ─────────────────────────────────────── */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <label className="block font-bold text-slate-700 mb-1">Bundle Name *</label>
                    <input
                      type="text"
                      value={editingPackage.name}
                      onChange={(e) => setEditingPackage({ ...editingPackage, name: e.target.value })}
                      required
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold text-sm"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Badge Label</label>
                    <input
                      type="text"
                      value={editingPackage.badge || ''}
                      onChange={(e) => setEditingPackage({ ...editingPackage, badge: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold"
                      placeholder="e.g. Budget Student Essential"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Publication Status</label>
                    <select
                      value={editingPackage.status}
                      onChange={(e) =>
                        setEditingPackage({ ...editingPackage, status: e.target.value as 'ACTIVE' | 'DRAFT' | 'INACTIVE' })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold bg-white"
                    >
                      <option value="ACTIVE">✅ Published (ACTIVE)</option>
                      <option value="DRAFT">🔒 Draft (Pending Validation)</option>
                      <option value="INACTIVE">📦 Inactive (Archived)</option>
                    </select>
                  </div>

                  <div className="col-span-2">
                    <label className="block font-bold text-slate-700 mb-1">Description</label>
                    <textarea
                      rows={2}
                      value={editingPackage.description}
                      onChange={(e) => setEditingPackage({ ...editingPackage, description: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl resize-none"
                      placeholder="Short description of what this bundle contains…"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="block font-bold text-slate-700 mb-1">Bundle Image URL</label>
                    <input
                      type="text"
                      value={editingPackage.imageUrl}
                      onChange={(e) => setEditingPackage({ ...editingPackage, imageUrl: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-[11px]"
                      placeholder="https://…"
                    />
                  </div>
                </div>

                {/* ── Add Food Item ─────────────────────────────────────── */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">➕ Add Food Item from Inventory</label>
                  <div className="relative">
                    <input
                      type="text"
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="Search inventory (e.g. Rice, Beans, Noodles…)"
                      className="w-full px-3 py-2.5 border border-brand-300 rounded-xl text-sm focus:ring-2 focus:ring-brand-400 outline-none"
                    />
                    {itemSearch.trim().length > 0 && (
                      <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                        {products
                          .filter((p) =>
                            p.name.toLowerCase().includes(itemSearch.toLowerCase()) &&
                            !draftItems.find((d) => d.productId === p.id)
                          )
                          .slice(0, 12)
                          .map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => handleAddDraftItem(p)}
                              className="w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-brand-50 transition-colors border-b border-slate-50 last:border-0"
                            >
                              <span className="font-semibold text-slate-800">{p.name}</span>
                              <span className="text-brand-700 font-bold">{formatNaira(p.priceCents)}</span>
                            </button>
                          ))}
                        {products.filter((p) =>
                          p.name.toLowerCase().includes(itemSearch.toLowerCase()) &&
                          !draftItems.find((d) => d.productId === p.id)
                        ).length === 0 && (
                          <p className="px-4 py-3 text-slate-400 text-[11px]">No matching items found in inventory.</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* ── Bundle Items Table ────────────────────────────────── */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="font-bold text-slate-700">Bundle Items ({draftItems.length})</label>
                    {draftItems.length > 0 && (
                      <span className="text-[10px] text-slate-400">Prices are live from inventory</span>
                    )}
                  </div>

                  {draftItems.length === 0 ? (
                    <div className="text-center py-8 rounded-xl border-2 border-dashed border-slate-200 text-slate-400">
                      <p className="text-2xl mb-1">🛒</p>
                      <p className="text-xs">No items yet. Search above to add inventory items.</p>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 overflow-hidden">
                      <table className="w-full">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr className="text-[10px] text-slate-500 uppercase tracking-wide">
                            <th className="px-3 py-2 text-left">Item</th>
                            <th className="px-3 py-2 text-right">Unit Price</th>
                            <th className="px-3 py-2 text-center">Qty</th>
                            <th className="px-3 py-2 text-right">Subtotal</th>
                            <th className="px-2 py-2"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {draftItems.map((d) => (
                            <tr key={d.productId} className="hover:bg-slate-50 transition-colors">
                              <td className="px-3 py-2.5 font-semibold text-slate-800">{d.name}</td>
                              <td className="px-3 py-2.5 text-right text-slate-500">{formatNaira(d.priceCents)}</td>
                              <td className="px-3 py-2.5 text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDraftQtyChange(d.productId, d.quantity - 1)}
                                    disabled={d.quantity <= 1}
                                    className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-30 text-slate-700 font-black text-sm flex items-center justify-center transition-colors"
                                    aria-label={`Decrease qty for ${d.name}`}
                                  >
                                    −
                                  </button>
                                  <input
                                    type="number"
                                    min={1}
                                    value={d.quantity}
                                    onChange={(e) => handleDraftQtyChange(d.productId, Number(e.target.value))}
                                    className="w-12 text-center border border-slate-200 rounded-lg py-0.5 font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-400"
                                    aria-label={`Quantity for ${d.name}`}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleDraftQtyChange(d.productId, d.quantity + 1)}
                                    className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-sm flex items-center justify-center transition-colors"
                                    aria-label={`Increase qty for ${d.name}`}
                                  >
                                    +
                                  </button>
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold text-slate-800">{formatNaira(d.priceCents * d.quantity)}</td>
                              <td className="px-2 py-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDraftItem(d.productId)}
                                  className="p-1 rounded-lg text-red-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                                  aria-label={`Remove ${d.name}`}
                                >
                                  🗑
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-brand-50 border-t-2 border-brand-200">
                          <tr>
                            <td colSpan={3} className="px-3 py-3 font-black text-slate-700 text-xs">Bundle Total (auto-calculated)</td>
                            <td className="px-3 py-3 text-right font-black text-brand-700 text-sm">{formatNaira(draftTotalCents)}</td>
                            <td></td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>

              </div>

              {/* Footer */}
              <div className="shrink-0 border-t border-slate-100 bg-slate-50 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-600 space-y-0.5">
                  <div>
                    <span className="font-bold text-slate-700">Items Total: </span>
                    <span className="font-black text-slate-900">{formatNaira(draftTotalCents)}</span>
                    <span className="mx-1.5 text-slate-300">|</span>
                    <span className="font-bold text-slate-700">Bundle Price: </span>
                    <span className="font-black text-brand-700">
                      {formatNaira(editingPackage.priceCents || draftTotalCents)}
                    </span>
                  </div>
                  {(() => {
                    const bundleCents = editingPackage.priceCents || draftTotalCents;
                    const savingCents = draftTotalCents - bundleCents;
                    const pct = draftTotalCents > 0 ? Math.round((savingCents / draftTotalCents) * 100) : 0;
                    return (
                      <div className={`text-[11px] font-bold ${savingCents >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {savingCents >= 0
                          ? `Customer Saving: ${formatNaira(savingCents)} (${pct}%)`
                          : `Bundle costs ${formatNaira(Math.abs(savingCents))} MORE than items separately`}
                      </div>
                    );
                  })()}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingPackage(null)}
                    className="px-4 py-2.5 bg-white border border-slate-300 text-slate-700 font-bold rounded-xl hover:bg-slate-50 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingPackage}
                    className="px-5 py-2.5 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-bold rounded-xl shadow-md transition-all"
                  >
                    {savingPackage ? '⏳ Saving to Supabase…' : '💾 Save & Publish Live'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDashboardPage;
