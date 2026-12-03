import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  apiFetch,
  formatVirtualCredits,
  type ResolvedNotificationItem,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { NotificationCardList } from './notifications/NotificationCardList';
import { JUSOOR_TRANSITION } from './ui/MotionPrimitives';

export function Navbar() {
  const { user, openAuthModal, locale, setLocale } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [navNotifications, setNavNotifications] = useState<
    ResolvedNotificationItem[]
  >([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifWarning, setNotifWarning] = useState<{
    message: string;
    fallbackUrl: string;
  } | null>(null);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);
  const isAr = locale === 'ar';

  const loadNavNotifications = useCallback(async () => {
    if (!user) {
      setNavNotifications([]);
      setUnreadCount(0);
      return;
    }
    try {
      const res = await apiFetch<{
        notifications: ResolvedNotificationItem[];
        unreadCount: number;
      }>('/api/notifications');
      setNavNotifications(res.notifications.slice(0, 8));
      setUnreadCount(res.unreadCount ?? 0);
    } catch {
      // ignore transient notification polling errors
    }
  }, [user]);

  useEffect(() => {
    void loadNavNotifications();
  }, [loadNavNotifications, location.pathname]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!notifOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (
        notifContainerRef.current &&
        !notifContainerRef.current.contains(e.target as Node)
      ) {
        setNotifOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [notifOpen]);

  const navItems = [
    { to: '/courses', label: isAr ? 'الدورات' : 'Courses' },
    {
      to: '/educational-stages',
      label: isAr ? 'المراحل التعليمية' : 'Educational Stages',
    },
    { to: '/tasks', label: isAr ? 'المهام' : 'Tasks' },
    { to: '/providers', label: isAr ? 'المعلّمون والحجوزات' : 'Tutors & Bookings' },
    { to: '/centers', label: isAr ? 'المراكز' : 'Centers' },
    { to: '/assistant', label: isAr ? 'المستشار' : 'Advisor' },
  ];

  const isAdmin = user?.roles?.includes('ADMIN');
  const isCenterManager = Boolean(
    user?.roles?.some((r) =>
      ['CENTER_OWNER', 'CENTER_STAFF', 'ADMIN'].includes(r)
    )
  );

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-[#DCE5F0] shadow-[0_1px_2px_rgba(16,42,67,0.03)]">
      <div className="container-xxl px-3 px-sm-4 h-16 flex items-center justify-between gap-2 lg:gap-6">
        {/* Zone 1: Brand Wordmark + Geometric Bridge Emblem */}
        <Link
          to="/"
          className="inline-flex items-center gap-2 font-display text-base sm:text-lg font-extrabold tracking-tight text-[#102A43] whitespace-nowrap shrink-0 group"
        >
          <span
            className="w-8 h-8 rounded-lg bg-[#102A43] text-white inline-flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105"
            aria-hidden="true"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M3 16C5.5 10.5 8.8 8 12 8C15.2 8 18.5 10.5 21 16"
                stroke="#20B8A6"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <path
                d="M4 17.5H20"
                stroke="#FFFFFF"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="12" cy="5.5" r="1.8" fill="#20B8A6" />
            </svg>
          </span>
          <span>جسور | JUSOOR</span>
        </Link>

        {/* Zone 2: Single-line navigation links */}
        <nav
          aria-label={isAr ? 'التنقل الرئيسي' : 'Main Navigation'}
          className="hidden lg:flex items-center gap-5 text-[15px] font-medium text-[#64748B]"
        >
          {navItems.map((item) => {
            const active =
              location.pathname === item.to ||
              location.pathname.startsWith(item.to + '/');
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`relative whitespace-nowrap shrink-0 py-2 transition-colors ${
                  active
                    ? 'text-[#102A43] font-bold'
                    : 'text-[#64748B] hover:text-[#102A43]'
                }`}
              >
                {item.label}
                {active && (
                  <motion.span
                    layoutId="jusoor-nav-indicator"
                    transition={JUSOOR_TRANSITION.standard}
                    className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#247BA0]"
                  />
                )}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action + Mobile Drawer Toggle */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {user ? (
            <div className="flex items-center gap-1.5 sm:gap-2">
              <div ref={notifContainerRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifWarning(null);
                    setNotifOpen((prev) => {
                      const next = !prev;
                      if (next) void loadNavNotifications();
                      return next;
                    });
                  }}
                  aria-label={isAr ? 'الإشعارات' : 'Notifications'}
                  aria-expanded={notifOpen}
                  data-testid="navbar-notifications-bell"
                  className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-lg border inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors ${
                    notifOpen
                      ? 'bg-[#EAF4F8] border-[#247BA0] text-[#102A43]'
                      : 'border-[#DCE5F0] text-[#102A43] hover:bg-[#EAF4F8] hover:border-[#C5D3E3]'
                  }`}
                >
                  <i className="bi bi-bell text-base" aria-hidden="true" />
                  <AnimatePresence>
                    {unreadCount > 0 && (
                      <motion.span
                        key={unreadCount}
                        data-testid="navbar-unread-badge"
                        initial={reduced ? false : { scale: 0.7, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={reduced ? undefined : { scale: 0.7, opacity: 0 }}
                        transition={JUSOOR_TRANSITION.fast}
                        className="absolute -top-1.5 -end-1.5 min-w-[22px] h-[22px] px-1 rounded-full bg-[#247BA0] text-white text-sm font-mono-num font-bold inline-flex items-center justify-center shadow-xs"
                      >
                        {unreadCount > 99 ? '99+' : unreadCount}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </button>

                <AnimatePresence>
                  {notifOpen && (
                    <motion.div
                      data-testid="navbar-notifications-dropdown"
                      role="dialog"
                      aria-label={isAr ? 'قائمة الإشعارات' : 'Notifications menu'}
                      initial={reduced ? false : { opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={reduced ? undefined : { opacity: 0, y: 4, scale: 0.98 }}
                      transition={JUSOOR_TRANSITION.fast}
                      className="absolute end-0 top-full mt-2 w-80 sm:w-96 max-w-[92vw] rounded-2xl bg-white border border-[#DCE5F0] shadow-xl z-50 overflow-hidden"
                    >
                      <div className="px-4 py-3 border-b border-[#DCE5F0] flex items-center justify-between gap-2 bg-[#F7F9FC]">
                        <span className="font-display text-base font-bold text-[#102A43]">
                          {isAr ? 'الإشعارات' : 'Notifications'}
                        </span>
                        <Link
                          to="/messages"
                          onClick={() => setNotifOpen(false)}
                          className="text-sm font-bold text-[#247BA0] hover:underline"
                        >
                          {isAr ? 'الرسائل والإشعارات' : 'All Messages'}
                        </Link>
                      </div>

                      <div className="p-3.5 max-h-[400px] overflow-y-auto space-y-2.5">
                        {notifWarning && (
                          <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-sm space-y-1.5">
                            <div className="font-semibold">{notifWarning.message}</div>
                            <button
                              type="button"
                              onClick={() => {
                                const dest = notifWarning.fallbackUrl;
                                setNotifWarning(null);
                                setNotifOpen(false);
                                navigate(dest);
                              }}
                              className="text-sm font-bold text-[#0F766E] hover:underline cursor-pointer"
                            >
                              الانتقال إلى الصفحة البديلة
                            </button>
                          </div>
                        )}

                        <NotificationCardList
                          compact
                          notifications={navNotifications}
                          onUpdated={loadNavNotifications}
                          onNavigate={(targetUrl) => {
                            setNotifOpen(false);
                            navigate(targetUrl);
                          }}
                          onUnavailable={(message, fallbackUrl) => {
                            setNotifWarning({ message, fallbackUrl });
                          }}
                        />
                      </div>

                      <div className="px-4 py-2.5 border-t border-[#EDF2F7] bg-[#F7F9FC] text-center">
                        <Link
                          to="/dashboard?section=notifications"
                          onClick={() => setNotifOpen(false)}
                          className="text-sm font-bold text-[#247BA0] hover:underline"
                        >
                          {isAr
                            ? 'عرض كل الإشعارات في لوحة التحكم'
                            : 'View all notifications'}
                        </Link>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {user.wallet && (
                <Link
                  to="/dashboard?section=wallet"
                  data-testid="navbar-wallet-balance"
                  title={isAr ? 'المحفظة الافتراضية التجريبية' : 'Virtual Wallet'}
                  className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EAF4F8] border border-[#C5D3E3] text-[#102A43] hover:bg-[#DCEAF3] hover:border-[#247BA0] text-sm font-mono-num font-bold whitespace-nowrap shrink-0 transition-colors"
                >
                  <i className="bi bi-wallet2 text-[#247BA0]" aria-hidden="true" />
                  <span>
                    {formatVirtualCredits(user.wallet.availableBalance, locale)}
                  </span>
                </Link>
              )}

              {isCenterManager && (
                <Link
                  to="/center-dashboard"
                  className="btn-jusoor-outline px-3 py-2 text-sm hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <i className="bi bi-building-gear text-[#247BA0]" aria-hidden="true" />
                  <span>{isAr ? 'إدارة المركز' : 'Center Panel'}</span>
                </Link>
              )}
              <Link
                to="/dashboard"
                className="btn-jusoor-primary px-3.5 sm:px-4 py-2 text-sm sm:text-[15px] inline-flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
              >
                <i className="bi bi-grid-1x2" aria-hidden="true" />
                <span>{isAr ? 'لوحة التحكم' : 'Dashboard'}</span>
              </Link>
            </div>
          ) : (
            <button
              type="button"
              onClick={openAuthModal}
              className="btn-jusoor-navy px-3.5 sm:px-4 py-2 text-sm sm:text-[15px] inline-flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <i className="bi bi-box-arrow-in-left" aria-hidden="true" />
              <span>{isAr ? 'تسجيل الدخول' : 'Sign In'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={
              mobileOpen
                ? isAr
                  ? 'إغلاق القائمة'
                  : 'Close menu'
                : isAr
                ? 'فتح القائمة'
                : 'Open menu'
            }
            aria-expanded={mobileOpen}
            className="lg:hidden w-9 h-9 sm:w-10 sm:h-10 rounded-lg border border-[#DCE5F0] text-[#102A43] hover:bg-[#EAF4F8] inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <i
              className={`bi ${mobileOpen ? 'bi-x-lg' : 'bi-list'} text-lg`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Responsive Mobile Navigation Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.nav
            aria-label={isAr ? 'القائمة الجانبية للجوال' : 'Mobile Navigation'}
            initial={reduced ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={reduced ? undefined : { opacity: 0, height: 0 }}
            transition={JUSOOR_TRANSITION.standard}
            className="lg:hidden border-t border-[#DCE5F0] bg-white px-3 py-3 shadow-md overflow-hidden"
          >
            <div className="flex flex-col gap-1">
              {navItems.map((item) => {
                const active =
                  location.pathname === item.to ||
                  location.pathname.startsWith(item.to + '/');
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={`py-2.5 px-3 rounded-lg text-[15px] font-semibold transition-colors ${
                      active
                        ? 'bg-[#EAF4F8] text-[#102A43] border border-[#C5D3E3]/70'
                        : 'text-[#172B4D] hover:bg-[#F7F9FC]'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}

              {user && (
                <div className="mt-2 pt-2 border-t border-[#EDF2F7] flex flex-col gap-1">
                  {user.wallet && (
                    <Link
                      to="/dashboard?section=wallet"
                      onClick={() => setMobileOpen(false)}
                      className="py-2.5 px-3 rounded-lg text-[15px] font-bold text-[#102A43] bg-[#EAF4F8] inline-flex items-center justify-between gap-2"
                    >
                      <span className="inline-flex items-center gap-2">
                        <i className="bi bi-wallet2 text-[#247BA0]" aria-hidden="true" />
                        <span>{isAr ? 'المحفظة الافتراضية' : 'Virtual Wallet'}</span>
                      </span>
                      <span className="font-mono-num text-sm">
                        {formatVirtualCredits(user.wallet.availableBalance, locale)}
                      </span>
                    </Link>
                  )}
                  {isCenterManager && (
                    <Link
                      to="/center-dashboard"
                      onClick={() => setMobileOpen(false)}
                      className="py-2.5 px-3 rounded-lg text-[15px] font-bold text-[#102A43] bg-[#EAF4F8]/60 hover:bg-[#EAF4F8] inline-flex items-center gap-2"
                    >
                      <i className="bi bi-building-gear text-[#247BA0]" aria-hidden="true" />
                      <span>{isAr ? 'لوحة إدارة المركز' : 'Center Dashboard'}</span>
                    </Link>
                  )}
                  <Link
                    to="/messages"
                    onClick={() => setMobileOpen(false)}
                    className="py-2.5 px-3 rounded-lg text-[15px] font-medium text-[#172B4D] hover:bg-[#F7F9FC] inline-flex items-center justify-between gap-2"
                  >
                    <span className="inline-flex items-center gap-2">
                      <i className="bi bi-chat-dots text-[#247BA0]" aria-hidden="true" />
                      <span>{isAr ? 'الرسائل والإشعارات' : 'Messages & Notifications'}</span>
                    </span>
                    {unreadCount > 0 && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#247BA0] text-white text-sm font-mono-num font-bold">
                        {unreadCount}
                      </span>
                    )}
                  </Link>
                  <Link
                    to="/profile"
                    onClick={() => setMobileOpen(false)}
                    className="py-2.5 px-3 rounded-lg text-[15px] font-medium text-[#172B4D] hover:bg-[#F7F9FC] inline-flex items-center gap-2"
                  >
                    <i className="bi bi-person-badge text-[#247BA0]" aria-hidden="true" />
                    <span>{isAr ? 'الملف المهني والسيرة الذاتية' : 'Profile & CV'}</span>
                  </Link>
                  {isAdmin && (
                    <Link
                      to="/admin"
                      onClick={() => setMobileOpen(false)}
                      className="py-2.5 px-3 rounded-lg text-[15px] font-medium text-[#102A43] hover:bg-[#F7F9FC] inline-flex items-center gap-2"
                    >
                      <i className="bi bi-shield-check text-[#0F766E]" aria-hidden="true" />
                      <span>{isAr ? 'إدارة المنصة' : 'Platform Admin'}</span>
                    </Link>
                  )}
                </div>
              )}

              <div className="mt-2 pt-2 border-t border-[#EDF2F7] flex items-center justify-between px-3 py-1.5">
                <span className="text-sm text-[#64748B]">
                  {isAr ? 'لغة الواجهة' : 'Interface Language'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setLocale(isAr ? 'en' : 'ar');
                    setMobileOpen(false);
                  }}
                  className="text-sm font-bold text-[#247BA0] hover:underline cursor-pointer"
                >
                  {isAr ? 'English (LTR)' : 'العربية (RTL)'}
                </button>
              </div>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
