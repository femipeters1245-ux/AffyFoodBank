// frontend/src/components/ScrollToTopButton.tsx
import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useCart } from '../context/CartContext';

/**
 * Floating Scroll-to-Top button for customer-facing pages.
 * Automatically offsets above MobileBottomNav and PersistentBasketBar so it never covers checkout/nav controls.
 */
export const ScrollToTopButton: React.FC = () => {
  const { pathname } = useLocation();
  const { totalItems, isCartOpen } = useCart();
  const [visible, setVisible] = useState(false);

  // Exclude Operational Portal /admin screens
  const isAdminRoute = pathname.startsWith('/admin');

  useEffect(() => {
    if (isAdminRoute) {
      setVisible(false);
      return;
    }

    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        setVisible(window.scrollY > 300);
        ticking = false;
      });
    };

    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [isAdminRoute]);

  if (isAdminRoute || isCartOpen || !visible) {
    return null;
  }

  const handleScrollTop = () => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  };

  // Offset above MobileBottomNav (h-16 = 64px) and PersistentBasketBar (~72px) when basket has items
  const positionClasses =
    totalItems > 0
      ? 'bottom-[152px] right-4 md:bottom-24 md:right-6'
      : 'bottom-[84px] right-4 md:bottom-6 md:right-6';

  return (
    <button
      type="button"
      onClick={handleScrollTop}
      aria-label="Scroll to top"
      title="Scroll to top"
      className={`fixed ${positionClasses} z-30 min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-brand-600 hover:bg-brand-700 active:scale-95 text-white shadow-lg border border-brand-500/40 flex items-center justify-center transition-all focus:outline-none focus:ring-2 focus:ring-brand-400 focus:ring-offset-2`}
    >
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
      </svg>
    </button>
  );
};

/**
 * Scrolls window to top on route navigation.
 */
export const ScrollToTopOnRouteChange: React.FC = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
};
