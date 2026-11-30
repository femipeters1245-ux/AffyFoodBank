// frontend/src/pages/AdpApplicationStatusPage.tsx
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { adpApi } from '../services/api';
import { useAuth } from '../context/AuthContext';

interface AdpAppRecord {
  id: string;
  applicationReference: string;
  fullName: string;
  matricNumber: string;
  phone: string;
  email: string;
  hostelName: string;
  hostelAddress: string;
  accountNumberMasked: string;
  bankName: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'BLOCKED' | string;
  rejectionReason?: string;
  coverageZone?: {
    name: string;
  };
  createdAt: string;
}

export const AdpApplicationStatusPage: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const [applications, setApplications] = useState<AdpAppRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchApps() {
      if (!isAuthenticated) return;
      try {
        setLoading(true);
        const data = await adpApi.getMyApplications();
        setApplications(data || []);
      } catch (err) {
        console.error('Failed to load applications:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchApps();
  }, [isAuthenticated]);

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

  // Normalize legacy statuses into the 4 clean statuses
  const getNormalizedStatus = (rawStatus: string): 'PENDING' | 'APPROVED' | 'REJECTED' | 'BLOCKED' => {
    switch (rawStatus) {
      case 'APPROVED':
        return 'APPROVED';
      case 'REJECTED':
        return 'REJECTED';
      case 'BLOCKED':
      case 'SUSPENDED':
        return 'BLOCKED';
      case 'PENDING':
      case 'PENDING_REVIEW':
      case 'UNDER_VERIFICATION':
      case 'INFO_REQUESTED':
      case 'MANUAL_REVIEW':
      default:
        return 'PENDING';
    }
  };

  const renderStatusBadge = (status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'BLOCKED') => {
    switch (status) {
      case 'APPROVED':
        return (
          <span className="px-3.5 py-1 bg-emerald-100 text-emerald-800 rounded-full text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5">
            <span>✓</span> Approved
          </span>
        );
      case 'PENDING':
        return (
          <span className="px-3.5 py-1 bg-amber-100 text-amber-800 rounded-full text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5">
            <span>⏳</span> Pending
          </span>
        );
      case 'REJECTED':
        return (
          <span className="px-3.5 py-1 bg-rose-100 text-rose-800 rounded-full text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5">
            <span>✕</span> Rejected
          </span>
        );
      case 'BLOCKED':
        return (
          <span className="px-3.5 py-1 bg-slate-200 text-slate-800 rounded-full text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5">
            <span>⛔</span> Blocked
          </span>
        );
    }
  };

  return (
    <div className="max-w-3xl mx-auto py-8 px-4 sm:px-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Delivery Port Application Status
          </h1>
          <p className="text-slate-600 mt-1 text-sm">
            Track the status of your hostel delivery port application.
          </p>
        </div>
        <div>
          <Link
            to="/adp/apply"
            className="px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white font-medium text-xs sm:text-sm rounded-xl transition shadow-sm inline-flex items-center gap-1.5"
          >
            <span>+</span> Apply for Another Hostel
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((i) => (
            <div key={i} className="h-44 bg-white rounded-3xl p-6 border border-slate-200 animate-pulse" />
          ))}
        </div>
      ) : applications.length === 0 ? (
        <div className="bg-white rounded-3xl p-10 text-center border border-slate-200 shadow-sm">
          <div className="w-16 h-16 bg-brand-50 text-brand-600 rounded-full flex items-center justify-center mx-auto mb-4 text-2xl font-bold">
            📍
          </div>
          <h3 className="text-xl font-bold text-slate-800 mb-2">No Applications Found</h3>
          <p className="text-slate-600 text-sm max-w-md mx-auto mb-6">
            You have not submitted an Affy&apos;s Delivery Port application yet. Join the student delivery network to host a pickup port at your hostel and earn per delivered order.
          </p>
          <Link
            to="/adp/apply"
            className="px-6 py-3 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl transition shadow-sm inline-block"
          >
            Register Your Hostel
          </Link>
        </div>
      ) : (
        <div className="space-y-6">
          {applications.map((app) => {
            const cleanStatus = getNormalizedStatus(app.status);

            return (
              <div
                key={app.id}
                className="bg-white rounded-3xl p-6 sm:p-8 shadow-sm border border-slate-200"
              >
                {/* Header: Reference + Status Badge */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100">
                  <div>
                    <span className="text-xs font-mono font-bold text-brand-700 bg-brand-50 px-2.5 py-1 rounded-lg">
                      {app.applicationReference}
                    </span>
                    <h2 className="text-xl font-bold text-slate-800 mt-2">
                      {app.hostelName}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Submitted on {new Date(app.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </p>
                  </div>
                  <div>{renderStatusBadge(cleanStatus)}</div>
                </div>

                {/* Status-specific Callouts & Actions */}
                <div className="my-5">
                  {cleanStatus === 'PENDING' && (
                    <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-amber-900 text-sm">
                      <div className="font-bold flex items-center gap-1.5 mb-1">
                        <span>⏳</span> Application Under Review
                      </div>
                      <p className="text-xs text-amber-800 leading-relaxed">
                        Your application is being reviewed by the AffyFoodBank team. An admin officer will verify your matriculation number and hostel coverage zone.
                      </p>
                    </div>
                  )}

                  {cleanStatus === 'APPROVED' && (
                    <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-950">
                      <div className="font-bold text-base flex items-center gap-1.5 mb-1.5">
                        <span>🎉</span> Congratulations! Your Application is Approved!
                      </div>
                      <p className="text-xs text-emerald-800 leading-relaxed mb-4">
                        Your hostel pickup port is active. You can now access your operator dashboard to manage incoming orders, verify student collections with 6-digit codes, and track your earnings.
                      </p>
                      <Link
                        to="/adp/dashboard"
                        className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl shadow-sm transition"
                      >
                        <span>Open Operator Dashboard</span>
                        <span>→</span>
                      </Link>
                    </div>
                  )}

                  {cleanStatus === 'REJECTED' && (
                    <div className="p-5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-950">
                      <div className="font-bold text-base flex items-center gap-1.5 mb-1.5">
                        <span>✕</span> Application Rejected
                      </div>
                      <div className="text-xs text-rose-800 leading-relaxed mb-4 space-y-1">
                        <p>
                          <strong>Reason from Admin:</strong> {app.rejectionReason || 'The application details could not be verified by the admin team.'}
                        </p>
                        <p>
                          If you have updated details, a different hostel location, or corrections, you are welcome to re-apply.
                        </p>
                      </div>
                      <Link
                        to="/adp/apply"
                        className="inline-flex items-center gap-2 px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm rounded-xl shadow-sm transition"
                      >
                        <span>Submit New Application</span>
                        <span>→</span>
                      </Link>
                    </div>
                  )}

                  {cleanStatus === 'BLOCKED' && (
                    <div className="p-5 bg-slate-100 border border-slate-300 rounded-2xl text-slate-800">
                      <div className="font-bold text-base flex items-center gap-1.5 mb-1.5 text-slate-900">
                        <span>⛔</span> Delivery Port Blocked
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        This delivery port account has been blocked from accepting orders. Please contact AffyFoodBank support at{' '}
                        <a href="mailto:support@affyfoodbank.ng" className="text-brand-600 font-semibold underline">
                          support@affyfoodbank.ng
                        </a>{' '}
                        if you have questions or require assistance.
                      </p>
                    </div>
                  )}
                </div>

                {/* Summary of Submitted Details */}
                <div className="pt-4 border-t border-slate-100">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
                    Submitted Application Details
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 bg-slate-50 rounded-xl">
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">Applicant Name</span>
                      <span className="font-semibold text-slate-800">{app.fullName}</span>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-xl">
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">Matriculation Number</span>
                      <span className="font-mono font-semibold text-slate-800">{app.matricNumber}</span>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-xl">
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">Coverage Zone</span>
                      <span className="font-semibold text-slate-800">{app.coverageZone?.name || 'Assigned Zone'}</span>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-xl">
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">Hostel Address</span>
                      <span className="font-semibold text-slate-800 truncate block">{app.hostelAddress}</span>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-xl sm:col-span-2">
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">Payout Bank Account</span>
                      <span className="font-semibold text-slate-800">
                        {app.bankName} • {app.accountNumberMasked}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
