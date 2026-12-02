// frontend/src/pages/AdpApplicationStatusPage.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { adpApi } from '../services/api';
import { useAuth } from '../context/AuthContext';

interface AdpStatusApplication {
  id: string;
  applicationReference: string;
  fullName: string;
  matricNumber: string;
  hostelName: string;
  hostelAddress: string;
  coverageZoneId: string;
  zoneName: string;
  status: string;
  isActive: boolean;
  rejectionReason?: string | null;
  suspensionReason?: string | null;
  reopenedForCorrection?: boolean;
  createdAt: string;
  updatedAt?: string;
}

interface AdpMyStatusResponse {
  state: 'NO_APPLICATION' | 'PENDING' | 'APPROVED_ACTIVE' | 'REJECTED' | 'BLOCKED';
  application: AdpStatusApplication | null;
  canApply: boolean;
  canResubmit: boolean;
  canAccessDashboard: boolean;
}

export const AdpApplicationStatusPage: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [statusData, setStatusData] = useState<AdpMyStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchStatus = useCallback(
    async (showSpinner = false) => {
      if (!isAuthenticated) return;
      try {
        if (showSpinner) setLoading(true);
        setError(null);
        const data: AdpMyStatusResponse = await adpApi.getMyStatus();

        if (data?.state === 'APPROVED_ACTIVE') {
          navigate('/adp/dashboard', { replace: true });
          return;
        }
        if (data?.state === 'NO_APPLICATION') {
          navigate('/adp/apply', { replace: true });
          return;
        }

        setStatusData(data);
      } catch (err: any) {
        console.error('Failed to load ADP status:', err);
        setError(err?.response?.data?.message || err?.message || 'Could not verify application status.');
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [isAuthenticated, navigate]
  );

  useEffect(() => {
    fetchStatus(true);
  }, [fetchStatus]);

  // Phase 4: Automatic approval detection (20s poll while visible + refetch on focus/visibility)
  useEffect(() => {
    if (!isAuthenticated || statusData?.state !== 'PENDING') return;

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        fetchStatus(false);
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchStatus(false);
      }
    }, 20000);

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [isAuthenticated, statusData?.state, fetchStatus]);

  if (!isAuthenticated) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 text-center">
        <div className="bg-white rounded-3xl p-8 shadow-sm border border-slate-200">
          <h2 className="text-xl font-bold text-slate-800 mb-2">Please Sign In</h2>
          <p className="text-slate-600 mb-6 text-sm">
            Sign in to check the status of your ADP delivery port application.
          </p>
          <Link
            to="/login"
            className="px-6 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-medium rounded-xl transition inline-block"
          >
            Sign In
          </Link>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto py-16 px-4 text-center">
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm flex flex-col items-center space-y-4">
          <div className="w-10 h-10 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
          <p className="text-sm font-medium text-slate-600">Loading your Delivery Port application status...</p>
        </div>
      </div>
    );
  }

  if (error && !statusData) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 text-center">
        <div className="bg-white rounded-3xl p-8 border border-rose-200 shadow-sm space-y-4">
          <p className="text-sm font-medium text-rose-700">{error}</p>
          <button
            type="button"
            onClick={() => fetchStatus(true)}
            className="px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs rounded-xl transition"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  const app = statusData?.application;
  const state = statusData?.state;

  if (!app || !state) {
    return null;
  }

  const submittedDate = new Date(app.createdAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return (
    <div className="max-w-2xl mx-auto py-8 px-4 sm:px-6">
      <div className="bg-white rounded-3xl p-6 sm:p-8 shadow-sm border border-slate-200 space-y-6">
        {/* PENDING STATE */}
        {state === 'PENDING' && (
          <>
            <div className="text-center space-y-3 pb-6 border-b border-slate-100">
              <div className="w-16 h-16 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-2xl font-bold">
                ✓
              </div>
              <span className="inline-block px-3.5 py-1 bg-amber-100 text-amber-800 rounded-full text-xs font-bold uppercase tracking-wider">
                ⏳ Pending
              </span>
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                APPLICATION SUCCESSFULLY SUBMITTED
              </h1>
              <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
                Thank you for registering your hostel as an Affy&apos;s Delivery Port. Your application has been received and is awaiting administrative review.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Application Reference</span>
                <span className="font-mono font-bold text-brand-700 text-sm">{app.applicationReference}</span>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Current Status</span>
                <span className="font-bold text-amber-700">Pending Review</span>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Applicant Name</span>
                <span className="font-semibold text-slate-800">{app.fullName}</span>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Registered Hostel</span>
                <span className="font-semibold text-slate-800">{app.hostelName}</span>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Selected ADP Zone</span>
                <span className="font-semibold text-slate-800">{app.zoneName}</span>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Date Submitted</span>
                <span className="font-semibold text-slate-800">{submittedDate}</span>
              </div>
            </div>

            <div className="p-4 bg-brand-50/70 border border-brand-100 rounded-2xl text-xs text-brand-900 flex items-center justify-between gap-3">
              <span>This page checks automatically for approval and will open your dashboard as soon as an admin approves your port.</span>
              <Link
                to="/"
                className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 font-bold rounded-xl border border-slate-200 transition whitespace-nowrap"
              >
                Marketplace
              </Link>
            </div>
          </>
        )}

        {/* REJECTED STATE */}
        {state === 'REJECTED' && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100">
              <div>
                <span className="text-xs font-mono font-bold text-brand-700 bg-brand-50 px-2.5 py-1 rounded-lg">
                  {app.applicationReference}
                </span>
                <h1 className="text-xl font-black text-slate-900 mt-2">{app.hostelName}</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  {app.zoneName} • Submitted {submittedDate}
                </p>
              </div>
              <span className="px-3.5 py-1 bg-rose-100 text-rose-800 rounded-full text-xs font-bold uppercase tracking-wider w-max">
                ✕ Rejected
              </span>
            </div>

            <div className="p-5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-950 space-y-2">
              <div className="font-bold text-base">Application Not Approved</div>
              <p className="text-xs text-rose-800 leading-relaxed">
                <strong>Administrator Remarks:</strong>{' '}
                {app.rejectionReason || 'Your application details could not be verified by the admin team.'}
              </p>
              {statusData?.canResubmit ? (
                <div className="pt-3">
                  <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3 mb-3">
                    An administrator has reopened your application for one correction.
                  </p>
                  <Link
                    to="/adp/apply"
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm rounded-xl shadow-sm transition"
                  >
                    <span>Edit &amp; Resubmit Application</span>
                    <span>→</span>
                  </Link>
                </div>
              ) : (
                <p className="text-xs text-rose-700 pt-1">
                  Resubmission is locked unless an administrator reopens your application. Please contact{' '}
                  <a href="mailto:support@affyfoodbank.ng" className="underline font-semibold">
                    support@affyfoodbank.ng
                  </a>{' '}
                  if you need assistance.
                </p>
              )}
            </div>
          </>
        )}

        {/* BLOCKED / SUSPENDED STATE */}
        {state === 'BLOCKED' && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100">
              <div>
                <span className="text-xs font-mono font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg">
                  {app.applicationReference}
                </span>
                <h1 className="text-xl font-black text-slate-900 mt-2">{app.hostelName}</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  {app.zoneName} • Submitted {submittedDate}
                </p>
              </div>
              <span className="px-3.5 py-1 bg-slate-200 text-slate-800 rounded-full text-xs font-bold uppercase tracking-wider w-max">
                ⛔ {app.status === 'SUSPENDED' ? 'Suspended' : 'Blocked'}
              </span>
            </div>

            <div className="p-5 bg-slate-100 border border-slate-300 rounded-2xl text-slate-800 space-y-2">
              <div className="font-bold text-base text-slate-900">
                Delivery Port Account {app.status === 'SUSPENDED' ? 'Suspended' : 'Blocked'}
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">
                This delivery port account is currently disabled and cannot access the operator dashboard or receive orders. Your historical records remain preserved.
              </p>
              {(app.suspensionReason || app.rejectionReason) && (
                <p className="text-xs text-slate-700">
                  <strong>Reason:</strong> {app.suspensionReason || app.rejectionReason}
                </p>
              )}
              <p className="text-xs text-slate-600 pt-1">
                Contact{' '}
                <a href="mailto:support@affyfoodbank.ng" className="text-brand-600 font-semibold underline">
                  support@affyfoodbank.ng
                </a>{' '}
                for account review.
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
