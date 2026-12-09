// frontend/src/components/Navbar.tsx
import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { AffyLogo } from './AffyLogo';

// Lock icon badge shown on auth-required links for guests
const LockBadge: React.FC = () => (
  <span
    className="ml-1.5 inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-slate-200 text-slate-500"
    title="Sign in required"
    aria-label="Sign in required"
  >
    <svg className="w-2 h-2" fill="currentColor" viewBox="0 0 16 16">
      <path d="M8 1a3 3 0 0 0-3 3v1H3.5A1.5 1.5 0 0 0 2 6.5v7A1.5 1.5 0 0 0 3.5 15h9a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 12.5 5H11V4a3 3 0 0 0-3-3zm-2 4V4a2 2 0 1 1 4 0v1H6z"/>
    </svg>
  </span>
);

export const Navbar: React.FC = () => {
  const { user, isAuthenticated, logout } = useAuth();
  const { totalItems, setIsCartOpen } = useCart();
  const location = useLocation();
  const navigate = useNavigate();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const isActive = (path: string) => location.pathname === path;
  const isStaff =
    user?.role === 'Admin' ||
    user?.role === 'FinanceStaff' ||
    user?.role === 'SuperAdmin' ||
    user?.role === 'LogisticsStaff';

  // Close mobile menu on route change
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  // Close mobile menu on Escape key
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileMenuOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobileMenuOpen]);

  const handleLogout = async () => {
    setIsMobileMenuOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <nav className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-14 sm:h-16">
          {/* ─── Logo & Brand (Left) ─── */}
          <div className="flex items-center space-x-2">
            <Link to="/" className="flex items-center group py-1" aria-label="Affy FoodBank Home">
              {/* On mobile, use sm size; on desktop, md */}
              <span className="block sm:hidden">
                <AffyLogo variant="light" size="sm" className="group-hover:scale-[1.02] transition-transform duration-200" />
              </span>
              <span className="hidden sm:block">
                <AffyLogo variant="light" size="md" className="group-hover:scale-[1.03] transition-transform duration-200" />
              </span>
            </Link>
          </div>

          {/* ─── Desktop Nav Links ─── */}
          <div className="hidden md:flex items-center space-x-1">
            <Link
              to="/"
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                isActive('/')
                  ? 'bg-brand-50 text-brand-700 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              Marketplace
            </Link>
            <Link
              to="/packages"
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                isActive('/packages')
                  ? 'bg-brand-50 text-brand-700 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              Food Bundles
            </Link>
            {isAuthenticated && (
              <Link
                to="/orders"
                className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center ${
                  isActive('/orders')
                    ? 'bg-brand-50 text-brand-700 font-semibold'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                My Orders
              </Link>
            )}
            <Link
              to="/adp/apply"
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center ${
                isActive('/adp/apply') || isActive('/adp/status')
                  ? 'bg-brand-50 text-brand-700 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              📍 Delivery Port
            </Link>
            {(user?.role === 'Admin' || user?.role === 'FinanceStaff' || user?.role === 'SuperAdmin' || user?.role === 'LogisticsStaff') && (
              <Link
                to="/admin"
                className={`px-3 py-2 rounded-lg text-sm font-bold transition-colors ${
                  isActive('/admin')
                    ? 'bg-purple-900 text-white font-bold'
                    : 'text-purple-700 bg-purple-50 hover:bg-purple-100'
                }`}
              >
                ⚙️ Operations Portal
              </Link>
            )}
          </div>

          {/* ─── Controls: Cart, Desktop Auth & Mobile Menu Toggle ─── */}
          <div className="flex items-center space-x-1.5 sm:space-x-2.5">
            {/* Mobile quick Sign In pill when signed out */}
            {!isAuthenticated && (
              <Link
                to="/login"
                className="md:hidden inline-flex items-center justify-center min-h-[44px] px-3 text-xs font-bold text-brand-700 bg-brand-50 hover:bg-brand-100 border border-brand-200 rounded-xl transition-colors"
              >
                Login
              </Link>
            )}

            {/* Basket / Cart Button (Mobile header right & desktop) */}
            <button
              onClick={() => setIsCartOpen(true)}
              className="relative min-w-[44px] min-h-[44px] p-2 text-slate-700 hover:text-brand-700 hover:bg-brand-50 active:bg-brand-100 rounded-xl transition-all flex items-center justify-center space-x-1.5 border border-slate-200/90 shadow-2xs"
              title="View Basket / Cart"
              aria-label="Shopping Basket"
            >
              <svg className="w-5 h-5 text-brand-900" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"
                />
              </svg>
              {totalItems > 0 ? (
                <span className="bg-brand-600 text-white text-[11px] font-black px-1.5 py-0.5 rounded-full min-w-[20px] text-center shadow-xs">
                  {totalItems}
                </span>
              ) : (
                <span className="text-xs font-semibold text-slate-500 hidden sm:inline">Basket</span>
              )}
            </button>

            {/* Mobile Hamburger Menu Button */}
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen((prev) => !prev)}
              className="md:hidden inline-flex items-center justify-center min-w-[44px] min-h-[44px] p-2 text-slate-700 hover:text-brand-700 hover:bg-slate-100 active:bg-slate-200 rounded-xl border border-slate-200/90 transition-colors"
              aria-expanded={isMobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            >
              {isMobileMenuOpen ? (
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              ) : (
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              )}
            </button>

            {/* Desktop Auth Controls */}
            <div className="hidden md:flex items-center space-x-3">
              {isAuthenticated ? (
                <div className="flex items-center space-x-3">
                  {/* User profile & actions */}
                  <div className="flex items-center space-x-2">
                    <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-300 flex items-center justify-center text-xs font-bold text-slate-700 uppercase">
                      {user?.firstName ? user.firstName[0] : user?.email[0] ?? 'U'}
                    </div>
                    <span className="text-sm font-medium text-slate-700">
                      {user?.firstName ?? user?.email.split('@')[0]}
                    </span>
                    <button
                      onClick={handleLogout}
                      className="ml-2 text-xs text-slate-500 hover:text-rose-600 font-medium py-1 px-2 rounded hover:bg-rose-50 transition-colors"
                    >
                      Logout
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center space-x-2">
                  <Link
                    to="/login"
                    className="px-4 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    Sign In
                  </Link>
                  <Link
                    to="/register"
                    className="px-4 py-2 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg shadow-xs hover:shadow transition-all"
                  >
                    Create Account
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ─── Mobile Navigation Drawer ─── */}
      {isMobileMenuOpen && (
        <div id="mobile-nav-drawer" className="md:hidden fixed inset-x-0 top-14 sm:top-16 bottom-0 z-50">
          {/* Backdrop */}
          <div
            className="fixed inset-0 top-14 sm:top-16 bg-slate-900/40 backdrop-blur-xs"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />

          {/* Menu Panel */}
          <div className="relative bg-white border-b border-slate-200 shadow-xl max-h-[calc(100dvh-3.5rem)] overflow-y-auto px-4 py-4 space-y-4">
            {/* Signed-in User Header */}
            {isAuthenticated && (
              <div className="flex items-center space-x-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="w-10 h-10 rounded-full bg-brand-100 border border-brand-200 flex items-center justify-center text-sm font-bold text-brand-800 uppercase flex-shrink-0">
                  {user?.firstName ? user.firstName[0] : user?.email?.[0] ?? 'U'}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 truncate">
                    {user?.firstName ? `${user.firstName}${user.lastName ? ` ${user.lastName}` : ''}` : user?.email?.split('@')[0]}
                  </p>
                  {user?.email && (
                    <p className="text-xs text-slate-500 truncate">{user.email}</p>
                  )}
                </div>
              </div>
            )}

            {/* Navigation Links */}
            <div className="space-y-1">
              <Link
                to="/"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`flex items-center min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  isActive('/')
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Marketplace
              </Link>
              <Link
                to="/packages"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`flex items-center min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  isActive('/packages')
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Food Bundles
              </Link>
              {isAuthenticated && (
                <Link
                  to="/orders"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className={`flex items-center min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                    isActive('/orders')
                      ? 'bg-brand-50 text-brand-700'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  My Orders
                </Link>
              )}
              <Link
                to="/adp/apply"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`flex items-center min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  isActive('/adp/apply') || isActive('/adp/status') || isActive('/adp/dashboard')
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                📍 Delivery Port
              </Link>
              {isStaff && (
                <Link
                  to="/admin"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className={`flex items-center min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-bold transition-colors ${
                    isActive('/admin')
                      ? 'bg-purple-900 text-white'
                      : 'text-purple-700 bg-purple-50 hover:bg-purple-100'
                  }`}
                >
                  ⚙️ Operations Portal
                </Link>
              )}
            </div>

            {/* Auth Actions */}
            <div className="pt-3 border-t border-slate-200">
              {isAuthenticated ? (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full flex items-center justify-center min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 active:bg-rose-200 border border-rose-200/80 transition-colors"
                >
                  Logout
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <Link
                    to="/login"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="flex items-center justify-center min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 transition-colors"
                  >
                    Login
                  </Link>
                  <Link
                    to="/register"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="flex items-center justify-center min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-bold text-white bg-brand-600 hover:bg-brand-700 shadow-xs transition-colors"
                  >
                    Register
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </nav>
  );
};
