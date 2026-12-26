// frontend/src/pages/AdpApplicationPage.tsx
import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { zonesApi, adpApi, AdpApplicationPayload } from '../services/api';
import { useAuth } from '../context/AuthContext';

interface ZoneItem {
  id: string;
  name: string;
}

interface BankItem {
  code: string;
  name: string;
}

export const AdpApplicationPage: React.FC = () => {
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();

  // Status check before showing form (no flash of registration form)
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [registrationStatus, setRegistrationStatus] = useState<'OPEN' | 'CLOSED'>('CLOSED');
  const [isReopenedApp, setIsReopenedApp] = useState(false);
  const [reopenedNotice, setReopenedNotice] = useState<string | null>(null);
  const submittingRef = useRef(false);

  // Zones & Banks data
  const [zones, setZones] = useState<ZoneItem[]>([]);
  const [banks, setBanks] = useState<BankItem[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);

  // Group A: Personal Information
  const [fullName, setFullName] = useState(
    user?.firstName ? `${user.firstName} ${user.lastName || ''}`.trim() : ''
  );
  const [matricNumber, setMatricNumber] = useState('');
  const [phone, setPhone] = useState(user?.phone || '');
  const [email, setEmail] = useState(user?.email || '');

  // Group B: Hostel Information
  const [hostelName, setHostelName] = useState('');
  const [hostelAddress, setHostelAddress] = useState('');
  const [coverageZoneId, setCoverageZoneId] = useState('');
  const [zoneSearch, setZoneSearch] = useState('');
  const [isZoneDropdownOpen, setIsZoneDropdownOpen] = useState(false);

  // Optional Geolocation (free browser API)
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [geoLocating, setGeoLocating] = useState(false);
  const [geoSuccess, setGeoSuccess] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  // Group C: Bank Details
  const [bankCode, setBankCode] = useState('058'); // Default GTBank
  const [bankName, setBankName] = useState('Guaranty Trust Bank');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [verifiedName, setVerifiedName] = useState<string | null>(null);
  const [verifyingBank, setVerifyingBank] = useState(false);
  const [bankVerifyError, setBankVerifyError] = useState<string | null>(null);

  // Form State
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submissionSuccess, setSubmissionSuccess] = useState<any | null>(null);

  // Check existing ADP application status + global registration availability BEFORE rendering form
  useEffect(() => {
    let cancelled = false;
    async function checkMyStatus() {
      try {
        setCheckingStatus(true);
        const availabilityPromise = adpApi.getRegistrationStatus();
        const myStatusPromise = isAuthenticated ? adpApi.getMyStatus().catch(() => null) : Promise.resolve(null);

        const [availability, statusRes] = await Promise.all([availabilityPromise, myStatusPromise]);
        if (cancelled) return;

        setRegistrationStatus(availability === 'OPEN' ? 'OPEN' : 'CLOSED');

        if (statusRes?.state === 'APPROVED_ACTIVE') {
          navigate('/adp/dashboard', { replace: true });
          return;
        }
        if (statusRes?.state === 'PENDING' || statusRes?.state === 'BLOCKED') {
          navigate('/adp/status', { replace: true });
          return;
        }
        if (statusRes?.state === 'REJECTED') {
          if (!statusRes.canResubmit) {
            navigate('/adp/status', { replace: true });
            return;
          }
          setIsReopenedApp(true);
          // Reopened by admin for one correction: pre-fill non-sensitive fields
          const app = statusRes.application;
          if (app) {
            if (app.fullName) setFullName(app.fullName);
            if (app.matricNumber) setMatricNumber(app.matricNumber);
            if (app.hostelName) setHostelName(app.hostelName);
            if (app.hostelAddress) setHostelAddress(app.hostelAddress);
            if (app.coverageZoneId) setCoverageZoneId(app.coverageZoneId);
            setReopenedNotice(
              app.rejectionReason
                ? `Your application was reopened by an administrator for correction. Previous remarks: "${app.rejectionReason}"`
                : 'Your application was reopened by an administrator for one correction.'
            );
          }
        }
      } catch (err) {
        console.warn('Could not check existing ADP status:', err);
        if (!cancelled) setRegistrationStatus('CLOSED');
      } finally {
        if (!cancelled) setCheckingStatus(false);
      }
    }
    checkMyStatus();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, navigate]);

  // Load Zones & Banks
  useEffect(() => {
    async function loadData() {
      try {
        setLoadingInitial(true);
        const [zonesRes, banksRes] = await Promise.all([
          zonesApi.getActiveZones(),
          adpApi.getBanks(),
        ]);
        setZones(zonesRes || []);
        if (zonesRes && zonesRes.length > 0) {
          setCoverageZoneId(zonesRes[0].id);
        }
        setBanks(banksRes || []);
        if (banksRes && banksRes.length > 0) {
          const defaultBank = banksRes.find((b: any) => b.code === '058') || banksRes[0];
          setBankCode(defaultBank.code);
          setBankName(defaultBank.name);
        }
      } catch (err: any) {
        console.error('Failed to load zones or banks:', err);
      } finally {
        setLoadingInitial(false);
      }
    }
    loadData();
  }, []);

  // Sync user info if available
  useEffect(() => {
    if (user) {
      if (!fullName && (user.firstName || user.lastName)) {
        setFullName(`${user.firstName || ''} ${user.lastName || ''}`.trim());
      }
      if (!email && user.email) {
        setEmail(user.email);
      }
      if (!phone && user.phone) {
        setPhone(user.phone);
      }
    }
  }, [user]);

  // Handle Bank Selection
  const handleBankChange = (code: string) => {
    setBankCode(code);
    const found = banks.find((b) => b.code === code);
    if (found) setBankName(found.name);
    setVerifiedName(null);
    setBankVerifyError(null);
  };

  // Verify Bank Account
  const handleVerifyBank = async () => {
    if (!accountNumber || accountNumber.trim().length !== 10) {
      setBankVerifyError('Please enter a valid 10-digit NUBAN account number');
      return;
    }
    try {
      setVerifyingBank(true);
      setBankVerifyError(null);
      const res = await adpApi.verifyBank(accountNumber.trim(), bankCode);
      if (res?.accountName) {
        setVerifiedName(res.accountName);
        if (!accountName) setAccountName(res.accountName);
      } else {
        setBankVerifyError('Could not verify account name. Please double-check details.');
      }
    } catch (err: any) {
      setBankVerifyError(err.response?.data?.message || err.message || 'Name enquiry failed');
      setVerifiedName(null);
    } finally {
      setVerifyingBank(false);
    }
  };

  // Detect GPS Location (Free Browser API)
  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      setGeoError('Geolocation is not supported by your browser.');
      return;
    }
    setGeoLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude);
        setLongitude(pos.coords.longitude);
        setGeoLocating(false);
        setGeoSuccess(true);
      },
      (err) => {
        console.warn('Geolocation notice:', err.message);
        setGeoError('Could not detect location. You can still submit with your address.');
        setGeoLocating(false);
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  };

  // Submit Application
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    // Group A Validation
    if (!fullName.trim()) {
      setFormError('Full name is required.');
      return;
    }
    const cleanMatric = matricNumber.trim().toUpperCase().replace(/\s+/g, '');
    if (!cleanMatric) {
      setFormError('Matriculation number is compulsory.');
      return;
    }
    const cleanPhone = phone.trim().replace(/\s+/g, '');
    if (!cleanPhone) {
      setFormError('Phone number is required.');
      return;
    }
    if (!/^(\+?234|0)[789][01]\d{8}$/.test(cleanPhone)) {
      setFormError('Please enter a valid Nigerian mobile phone number (e.g. 08012345678).');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }

    // Group B Validation
    if (!hostelName.trim()) {
      setFormError('Hostel name is required.');
      return;
    }
    if (!hostelAddress.trim()) {
      setFormError('Hostel address or location description is required.');
      return;
    }
    if (!coverageZoneId) {
      setFormError('Please select one of the 13 approved coverage zones.');
      return;
    }

    // Group C Validation
    const cleanAccount = accountNumber.trim();
    if (!cleanAccount || cleanAccount.length !== 10 || !/^\d{10}$/.test(cleanAccount)) {
      setFormError('A valid 10-digit NUBAN bank account number is required.');
      return;
    }
    if (!accountName.trim() && !verifiedName) {
      setFormError('Account holder name is required.');
      return;
    }

    if (submittingRef.current) return;

    try {
      submittingRef.current = true;
      setSubmitting(true);
      const payload: AdpApplicationPayload = {
        fullName: fullName.trim(),
        matricNumber: cleanMatric,
        phone: cleanPhone,
        email: cleanEmail,
        hostelName: hostelName.trim(),
        hostelAddress: hostelAddress.trim(),
        coverageZoneId,
        latitude: latitude !== null ? latitude : undefined,
        longitude: longitude !== null ? longitude : undefined,
        bankName,
        bankCode,
        accountNumber: cleanAccount,
        accountName: (accountName.trim() || verifiedName || fullName.trim()),
      };

      await adpApi.submitApplication(payload);
      // Immediately route to the status page (single source of truth)
      navigate('/adp/status', { replace: true });
    } catch (err: any) {
      if (err?.response?.status === 409 && err?.response?.data?.status === 'existing') {
        navigate('/adp/status', { replace: true });
        return;
      }
      setFormError(
        err.response?.data?.message || err.message || 'Application submission failed. Please try again.'
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (checkingStatus) {
    return (
      <div className="max-w-xl mx-auto py-16 px-4 text-center">
        <div className="bg-white rounded-3xl p-8 shadow-sm border border-slate-200 flex flex-col items-center space-y-4">
          <div className="w-10 h-10 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
          <p className="text-sm font-medium text-slate-600">Checking your Delivery Port application status...</p>
        </div>
      </div>
    );
  }

  if (registrationStatus !== 'OPEN' && !isReopenedApp) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 text-center">
        <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-8 sm:p-10 space-y-4">
          <div className="w-16 h-16 bg-amber-50 text-amber-600 border border-amber-200 rounded-full flex items-center justify-center mx-auto text-2xl">
            📍
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight uppercase">
            ADP REGISTRATION TEMPORARILY CLOSED
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed max-w-md mx-auto">
            Thank you for your interest in becoming an Affy&apos;s Delivery Port partner. Our registration process is temporarily closed. Please check back later for updates.
          </p>
          <div className="pt-2">
            <Link
              to="/"
              className="inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-sm rounded-xl transition"
            >
              Back to Marketplace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 text-center">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8">
          <div className="w-16 h-16 bg-brand-50 text-brand-600 rounded-full flex items-center justify-center mx-auto mb-4 text-2xl font-bold">
            🎓
          </div>
          <h2 className="text-2xl font-bold text-slate-800 mb-2">Sign in to Apply as an ADP Partner</h2>
          <p className="text-slate-600 mb-6">
            Affy&apos;s Delivery Port (ADP) operators are verified student-partners at UNILESA. Please sign in or register an account before applying.
          </p>
          <div className="flex justify-center gap-4">
            <Link
              to="/login"
              className="px-6 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-medium rounded-xl transition shadow-sm"
            >
              Sign In
            </Link>
            <Link
              to="/register"
              className="px-6 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium rounded-xl transition"
            >
              Create Account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (submissionSuccess) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4">
        <div className="bg-white rounded-3xl shadow-sm border border-emerald-100 p-8 sm:p-10 text-center">
          <div className="w-20 h-20 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-6 text-3xl">
            ✓
          </div>
          <span className="inline-block px-3 py-1 bg-emerald-100 text-emerald-800 text-xs font-semibold rounded-full uppercase tracking-wider mb-3">
            Application Received
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mb-3">
            Application Submitted Successfully!
          </h1>
          <p className="text-slate-600 mb-6 text-sm max-w-md mx-auto">
            Your delivery port application is now pending review. Save your reference code for tracking:
          </p>

          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 mb-6 inline-block w-full max-w-sm">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
              Application Reference
            </span>
            <span className="text-2xl font-mono font-bold text-brand-700">
              {submissionSuccess.applicationReference || 'PENDING'}
            </span>
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 mb-8 text-left text-xs text-emerald-900 space-y-1.5">
            <div className="font-bold flex items-center gap-1.5">
              <span>📋</span> What happens next?
            </div>
            <div>• An admin officer will review your matriculation number and hostel location.</div>
            <div>• Once approved, your operator dashboard will activate automatically on this account.</div>
          </div>

          <div className="flex flex-col sm:flex-row justify-center gap-3">
            <Link
              to="/adp/status"
              className="px-6 py-3 bg-brand-600 hover:bg-brand-700 text-white font-bold rounded-xl shadow-sm transition text-center"
            >
              View Application Status
            </Link>
            <Link
              to="/"
              className="px-6 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition text-center"
            >
              Return to Marketplace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const selectedZone = zones.find((z) => z.id === coverageZoneId);
  const filteredZones = zones.filter((z) =>
    z.name.toLowerCase().includes(zoneSearch.toLowerCase())
  );

  return (
    <div className="max-w-2xl mx-auto py-8 px-4 sm:px-6">
      <div className="mb-8 text-center sm:text-left">
        <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
          Register as an Affy&apos;s Delivery Port (ADP)
        </h1>
        <p className="text-slate-600 mt-2 text-sm leading-relaxed">
          Earn per order delivered by hosting a pickup point at your hostel. Students in your hostel pick up from you. No startup cost, no deliveries.
        </p>
      </div>

      {reopenedNotice && (
        <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3 text-amber-900 text-sm">
          <span className="text-lg">🔓</span>
          <div className="flex-1 font-medium">{reopenedNotice}</div>
        </div>
      )}

      {formError && (
        <div className="mb-6 p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-rose-800 text-sm">
          <span className="text-lg">⚠️</span>
          <div className="flex-1 font-medium">{formError}</div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* GROUP A: Personal Information */}
        <div className="bg-white rounded-3xl p-6 sm:p-7 shadow-sm border border-slate-200">
          <h2 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-100 text-brand-700 text-xs flex items-center justify-center font-bold">A</span>
            Personal Information
          </h2>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                Full Name *
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Babatunde Adekunle"
                required
                className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                Matriculation Number *
              </label>
              <input
                type="text"
                value={matricNumber}
                onChange={(e) => setMatricNumber(e.target.value)}
                placeholder="e.g. CSC/2022/1045"
                required
                className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 uppercase font-mono"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                  Phone Number *
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="08012345678"
                  required
                  className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                  Email Address *
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@unilesa.edu.ng"
                  required
                  className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
            </div>
          </div>
        </div>

        {/* GROUP B: Hostel Information */}
        <div className="bg-white rounded-3xl p-6 sm:p-7 shadow-sm border border-slate-200">
          <h2 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-100 text-brand-700 text-xs flex items-center justify-center font-bold">B</span>
            Hostel Information
          </h2>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                Hostel Name *
              </label>
              <input
                type="text"
                value={hostelName}
                onChange={(e) => setHostelName(e.target.value)}
                placeholder="e.g. University Male Hostel Block A, or Peace Lodge"
                required
                className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                Hostel Address or Location Description *
              </label>
              <textarea
                value={hostelAddress}
                onChange={(e) => setHostelAddress(e.target.value)}
                placeholder="e.g. Room 204, Block A, UNILESA Campus — opposite University Health Centre"
                rows={2}
                required
                className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            {/* Coverage Zone: Searchable Dropdown */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                ADP Coverage Zone (13 UNILESA Zones) *
              </label>

              {loadingInitial ? (
                <div className="h-11 bg-slate-100 rounded-xl animate-pulse" />
              ) : (
                <div className="relative">
                  <div
                    onClick={() => setIsZoneDropdownOpen(!isZoneDropdownOpen)}
                    className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm flex items-center justify-between cursor-pointer hover:border-slate-400"
                  >
                    <span className="font-medium text-slate-800">
                      {selectedZone ? selectedZone.name : 'Select a zone...'}
                    </span>
                    <span className="text-slate-400 text-xs">▼</span>
                  </div>

                  {isZoneDropdownOpen && (
                    <div className="absolute z-20 top-12 left-0 right-0 bg-white border border-slate-200 rounded-2xl shadow-lg p-2 max-h-60 overflow-y-auto">
                      <input
                        type="text"
                        value={zoneSearch}
                        onChange={(e) => setZoneSearch(e.target.value)}
                        placeholder="Search zones (e.g. Campus Gate, NNPC)..."
                        className="w-full h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg text-xs mb-1.5 focus:outline-none focus:ring-1 focus:ring-brand-500"
                        autoFocus
                      />
                      <div className="space-y-0.5">
                        {filteredZones.map((zone) => (
                          <div
                            key={zone.id}
                            onClick={() => {
                              setCoverageZoneId(zone.id);
                              setIsZoneDropdownOpen(false);
                              setZoneSearch('');
                            }}
                            className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition flex items-center justify-between ${
                              zone.id === coverageZoneId
                                ? 'bg-brand-50 text-brand-700 font-bold'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <span>{zone.name}</span>
                            {zone.id === coverageZoneId && <span>✓</span>}
                          </div>
                        ))}
                        {filteredZones.length === 0 && (
                          <div className="px-3 py-2 text-xs text-slate-400 text-center">
                            No zone matching &quot;{zoneSearch}&quot;
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Optional Geolocation / GPS Pin */}
            <div className="pt-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold text-slate-700 block">Hostel GPS Pin</span>
                  <span className="text-[11px] text-slate-400">Optional · Helps drivers pinpoint your exact location</span>
                </div>
                <button
                  type="button"
                  disabled={geoLocating}
                  onClick={handleDetectLocation}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 rounded-xl text-xs font-medium transition inline-flex items-center gap-1.5"
                >
                  {geoLocating ? (
                    <>
                      <div className="w-3 h-3 border-2 border-slate-600 border-t-transparent rounded-full animate-spin" />
                      <span>Detecting...</span>
                    </>
                  ) : geoSuccess ? (
                    <span className="text-emerald-600 font-bold">✓ Location Set</span>
                  ) : (
                    <>
                      <span>📍</span>
                      <span>Use My Location</span>
                    </>
                  )}
                </button>
              </div>
              {geoError && <p className="text-[11px] text-amber-600 mt-1">{geoError}</p>}
              {geoSuccess && latitude && longitude && (
                <p className="text-[11px] text-slate-400 mt-1 font-mono">
                  Coordinates: {latitude.toFixed(5)}, {longitude.toFixed(5)}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* GROUP C: Bank Details */}
        <div className="bg-white rounded-3xl p-6 sm:p-7 shadow-sm border border-slate-200">
          <h2 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-100 text-brand-700 text-xs flex items-center justify-center font-bold">C</span>
            Bank Details (Compensation Payouts)
          </h2>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                Bank Name *
              </label>
              <select
                value={bankCode}
                onChange={(e) => handleBankChange(e.target.value)}
                required
                className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                {banks.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                Account Number (10-Digit NUBAN) *
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={10}
                  value={accountNumber}
                  onChange={(e) => {
                    const clean = e.target.value.replace(/\D/g, '').slice(0, 10);
                    setAccountNumber(clean);
                    setVerifiedName(null);
                    setBankVerifyError(null);
                  }}
                  placeholder="0123456789"
                  required
                  className="flex-1 h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 font-mono tracking-wider"
                />
                <button
                  type="button"
                  disabled={verifyingBank || accountNumber.length !== 10}
                  onClick={handleVerifyBank}
                  className="px-4 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 font-bold text-xs rounded-xl transition"
                >
                  {verifyingBank ? 'Checking...' : 'Verify'}
                </button>
              </div>
              {bankVerifyError && <p className="text-xs text-rose-600 mt-1.5">{bankVerifyError}</p>}
              {verifiedName && (
                <div className="mt-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-1.5 font-medium">
                  <span>✓</span> Verified Beneficiary: <strong>{verifiedName}</strong>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                Account Holder Name *
              </label>
              <input
                type="text"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                placeholder="As it appears on your bank account"
                required
                className="w-full h-11 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
          </div>
        </div>

        {/* NDPA Privacy Notice */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-[11px] text-slate-600 leading-relaxed">
          <p>
            <strong>Data Protection Notice:</strong> In compliance with the Nigeria Data Protection Act (NDPA 2023), your personal, hostel, and banking credentials are collected solely for delivery port partner vetting, order assignment, and automated compensation disbursements. Sensitive bank details are encrypted at rest with AES-256-GCM. Records are securely retained in compliance with statutory financial retention guidelines.
          </p>
        </div>

        {/* Primary Submit Button */}
        <div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-4 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-bold text-base rounded-2xl shadow-md transition flex items-center justify-center gap-2"
          >
            {submitting ? (
              <>
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Submitting Application...</span>
              </>
            ) : (
              <span>SUBMIT ADP APPLICATION</span>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
