// frontend/src/pages/PaymentReturnPage.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { paymentsApi } from '../services/api';
import { useCart } from '../context/CartContext';
import { formatNaira } from '../utils/format';

export const PaymentReturnPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { clearCart } = useCart();
  const ref = searchParams.get('ref') || searchParams.get('reference') || '';

  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusData, setStatusData] = useState<{
    reference: string;
    orderId: string;
    orderReference: string | null;
    paymentStatus: 'PENDING' | 'SUCCESSFUL' | 'FAILED' | 'CANCELLED' | 'FLAGGED_FOR_REVIEW';
    orderStatus: string;
    verified: boolean;
    amountCents: number;
    providerReference: string | null;
    channel: string | null;
    verifiedAt: string | null;
    message: string;
  } | null>(null);

  const checkStatus = useCallback(
    async (isManual = false) => {
      if (!ref) {
        setError('Missing payment reference.');
        setLoading(false);
        return;
      }
      try {
        if (isManual) setChecking(true);
        const res = await paymentsApi.getPaymentStatus(ref);
        setStatusData(res);
        setError(null);
        if (res?.verified && res?.paymentStatus === 'SUCCESSFUL') {
          clearCart();
        }
      } catch (err: any) {
        setError(
          err.response?.data?.error ||
            err.response?.data?.message ||
            err.message ||
            'Could not verify payment status.',
        );
      } finally {
        setLoading(false);
        setChecking(false);
      }
    },
    [ref, clearCart],
  );

  useEffect(() => {
    checkStatus(false);
  }, [checkStatus]);

  // Light bounded poll while PENDING (max 6 checks = ~30s)
  useEffect(() => {
    if (!statusData || statusData.paymentStatus !== 'PENDING') return;
    let count = 0;
    const timer = window.setInterval(() => {
      count += 1;
      if (count > 6) {
        window.clearInterval(timer);
        return;
      }
      checkStatus(false);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [statusData?.paymentStatus, checkStatus]);

  const handleRetry = async () => {
    if (!statusData?.orderId) return;
    try {
      setRetrying(true);
      setError(null);
      const res = await paymentsApi.retryOrderPayment(statusData.orderId);
      if (res?.checkoutUrl) {
        window.location.href = res.checkoutUrl;
      } else {
        setError('Could not obtain a TransactPay checkout URL.');
      }
    } catch (err: any) {
      setError(
        err.response?.data?.error ||
          err.response?.data?.message ||
          err.message ||
          'Payment retry failed.',
      );
    } finally {
      setRetrying(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-lg mx-auto py-16 px-4 text-center">
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm space-y-4">
          <div className="w-12 h-12 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin mx-auto" />
          <h1 className="text-lg font-black text-slate-900">Confirming your payment...</h1>
          <p className="text-xs text-slate-500">
            Please wait while our server verifies your transaction with TransactPay.
          </p>
        </div>
      </div>
    );
  }

  const pStatus = statusData?.paymentStatus;

  return (
    <div className="max-w-lg mx-auto py-12 px-4">
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm text-center space-y-5">
        {error ? (
          <>
            <div className="w-16 h-16 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto text-2xl font-bold">
              !
            </div>
            <h1 className="text-xl font-black text-slate-900">Unable to Check Payment</h1>
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">{error}</p>
            <button
              type="button"
              onClick={() => checkStatus(true)}
              disabled={checking}
              className="min-h-[44px] px-6 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm rounded-xl"
            >
              {checking ? 'Checking…' : 'Check Status'}
            </button>
          </>
        ) : pStatus === 'SUCCESSFUL' && statusData?.verified ? (
          <>
            <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto text-2xl font-bold">
              ✓
            </div>
            <h1 className="text-xl font-black text-emerald-800">Payment Successful</h1>
            <p className="text-xs text-slate-600">
              Your payment of <strong>{formatNaira(statusData.amountCents)}</strong> has been verified by TransactPay.
            </p>
            <div className="bg-slate-50 rounded-2xl p-4 text-left text-xs space-y-1.5 border border-slate-200">
              <div><span className="text-slate-400">Order Ref:</span> <strong className="font-mono">{statusData.orderReference || statusData.orderId}</strong></div>
              <div><span className="text-slate-400">Payment Ref:</span> <strong className="font-mono">{statusData.reference}</strong></div>
              {statusData.providerReference && (
                <div><span className="text-slate-400">Provider Ref:</span> <strong className="font-mono">{statusData.providerReference}</strong></div>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
              <Link
                to="/orders"
                className="min-h-[44px] inline-flex items-center justify-center px-6 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm rounded-xl"
              >
                View My Orders
              </Link>
              <Link
                to="/"
                className="min-h-[44px] inline-flex items-center justify-center px-6 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm rounded-xl"
              >
                Back to Marketplace
              </Link>
            </div>
          </>
        ) : pStatus === 'FAILED' || pStatus === 'CANCELLED' ? (
          <>
            <div className="w-16 h-16 rounded-full bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mx-auto text-2xl font-bold">
              ✕
            </div>
            <h1 className="text-xl font-black text-slate-900">
              {pStatus === 'CANCELLED' ? 'Payment Cancelled' : 'Payment Failed'}
            </h1>
            <p className="text-xs text-slate-600">{statusData?.message}</p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
              <button
                type="button"
                onClick={handleRetry}
                disabled={retrying}
                className="min-h-[44px] px-6 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm rounded-xl disabled:opacity-50"
              >
                {retrying ? 'Redirecting…' : 'Retry Payment'}
              </button>
              <Link
                to="/"
                className="min-h-[44px] inline-flex items-center justify-center px-6 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm rounded-xl"
              >
                Back to Marketplace
              </Link>
            </div>
          </>
        ) : (
          <>
            <div className="w-16 h-16 rounded-full bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center mx-auto text-2xl font-bold">
              ⏳
            </div>
            <h1 className="text-xl font-black text-slate-900">
              {pStatus === 'FLAGGED_FOR_REVIEW' ? 'Payment Under Review' : 'Payment Pending'}
            </h1>
            <p className="text-xs text-slate-600">
              {statusData?.message || 'We are confirming your payment with TransactPay.'}
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
              <button
                type="button"
                onClick={() => checkStatus(true)}
                disabled={checking}
                className="min-h-[44px] px-6 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm rounded-xl disabled:opacity-50"
              >
                {checking ? 'Checking…' : 'Check Status'}
              </button>
              <Link
                to="/orders"
                className="min-h-[44px] inline-flex items-center justify-center px-6 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm rounded-xl"
              >
                My Orders
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
