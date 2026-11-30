import React, { useState, useEffect } from 'react';
import { X, Star } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useSettings } from '@core/context/SettingsContext';

const DEFAULT_PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.zoogno.app&pcampaignid=web_share';
const STORAGE_KEY = 'zoogno_mobile_app_banner_dismissed_at';
const DISMISS_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
const BANNER_HEIGHT_PX = '54px';

const checkIsMobileDevice = () => {
  if (typeof window === 'undefined') return false;
  const isNarrow = window.innerWidth < 1024;
  const isMobileUA = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
  return isNarrow || isMobileUA;
};

const checkIsDismissed = () => {
  if (typeof window === 'undefined') return false;
  try {
    const dismissedAt = localStorage.getItem(STORAGE_KEY);
    if (dismissedAt) {
      const timeDiff = Date.now() - Number(dismissedAt);
      if (timeDiff < DISMISS_DURATION_MS) {
        return true;
      }
    }
  } catch {
    // Ignore storage read error
  }
  return false;
};

const MobileAppBanner = () => {
  const { settings } = useSettings() || {};
  const appName = settings?.appName || 'Zoogno';
  const logoUrl = settings?.logoUrl;
  const playStoreLink = settings?.playStoreLink || DEFAULT_PLAY_STORE_URL;

  const [isVisible, setIsVisible] = useState(() => {
    return checkIsMobileDevice() && !checkIsDismissed();
  });

  // Sync CSS variable --app-banner-height with root document element
  useEffect(() => {
    if (isVisible) {
      document.documentElement.style.setProperty('--app-banner-height', BANNER_HEIGHT_PX);
    } else {
      document.documentElement.style.setProperty('--app-banner-height', '0px');
    }

    return () => {
      document.documentElement.style.setProperty('--app-banner-height', '0px');
    };
  }, [isVisible]);

  // Handle window resizing (hide on desktop)
  useEffect(() => {
    const handleResize = () => {
      if (!checkIsMobileDevice()) {
        setIsVisible(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleDismiss = (e) => {
    e.stopPropagation();
    e.preventDefault();
    setIsVisible(false);
    try {
      localStorage.setItem(STORAGE_KEY, Date.now().toString());
    } catch {
      // Ignore storage errors
    }
  };

  const handleOpenApp = () => {
    // Direct redirect to Play Store URL
    window.location.href = playStoreLink;
  };

  if (!isVisible) return null;

  return (
    <AnimatePresence>
      <motion.aside
        initial={{ y: -60, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: -60, opacity: 0 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
        aria-label={`Open in ${appName} App`}
        className="fixed top-0 left-0 right-0 z-[300] w-full h-[54px] bg-white border-b border-slate-200/80 shadow-xs px-3 py-2 flex items-center justify-between gap-2.5 md:hidden select-none"
      >
        {/* Left: Close button */}
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss app banner"
          className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 active:scale-90 transition-all shrink-0 cursor-pointer"
        >
          <X size={16} />
        </button>

        {/* Center: App Icon & Details (Clickable Link to Play Store) */}
        <a
          href={playStoreLink}
          onClick={handleOpenApp}
          className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer no-underline text-inherit"
        >
          {/* App Icon (Admin Panel Logo) */}
          <div className="w-9 h-9 rounded-xl overflow-hidden bg-white ring-1 ring-slate-200/80 shadow-xs shrink-0 flex items-center justify-center p-0.5">
            <img
              src={logoUrl || '/zoognologo.jpeg'}
              alt={`${appName} App`}
              className="w-full h-full object-contain"
              onError={(e) => {
                const target = e.currentTarget;
                if (!target.src.includes('zoognologo.jpeg')) {
                  target.src = '/zoognologo.jpeg';
                }
              }}
            />
          </div>

          {/* Titles */}
          <div className="flex flex-col min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-black text-slate-900 tracking-tight">
                {appName} App
              </span>
              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-500 bg-amber-50 px-1 py-0.2 rounded">
                <Star size={9} className="fill-amber-400 text-amber-400" />
                <span>4.8</span>
              </span>
            </div>
            <p className="text-[11px] font-medium text-slate-500 truncate mt-0.5">
              Order faster with live tracking
            </p>
          </div>
        </a>

        {/* Right: Open in App CTA button (Clickable Link to Play Store) */}
        <a
          href={playStoreLink}
          onClick={handleOpenApp}
          className="shrink-0 px-3.5 py-1.5 rounded-full bg-primary hover:bg-[#0b721b] text-white text-xs font-black tracking-wide shadow-sm active:scale-95 transition-all flex items-center gap-1 no-underline cursor-pointer"
        >
          <span>USE APP</span>
        </a>
      </motion.aside>
    </AnimatePresence>
  );
};

export default MobileAppBanner;
