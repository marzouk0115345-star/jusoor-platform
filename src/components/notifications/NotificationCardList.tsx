import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getNotificationVisualMeta,
  markAllNotificationsRead,
  resolveNotificationDestination,
  type ResolvedNotificationItem,
} from '../../lib/api';

interface NotificationCardListProps {
  notifications: ResolvedNotificationItem[];
  compact?: boolean;
  onUpdated?: () => void | Promise<void>;
  onNavigate?: (targetUrl: string) => void;
  onUnavailable?: (reason: string, fallbackUrl: string) => void;
}

export function NotificationCardList({
  notifications,
  compact = false,
  onUpdated,
  onNavigate,
  onUnavailable,
}: NotificationCardListProps) {
  const navigate = useNavigate();
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [localError, setLocalError] = useState<{
    message: string;
    fallbackUrl?: string;
  } | null>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const handleOpenNotification = async (notif: ResolvedNotificationItem) => {
    setLocalError(null);
    setOpeningId(notif.id);
    try {
      const res = await resolveNotificationDestination(notif.id, true);
      const resolved = res.notification;
      if (onUpdated) {
        await onUpdated();
      }
      if (resolved.available === false) {
        const msg =
          resolved.unavailableReason ||
          'العنصر المرتبط بهذا الإشعار لم يعد متاحاً.';
        const fallback = resolved.fallbackUrl || '/dashboard';
        if (onUnavailable) {
          onUnavailable(msg, fallback);
        } else {
          setLocalError({ message: msg, fallbackUrl: fallback });
        }
        return;
      }

      const dest = resolved.targetUrl || notif.targetUrl || notif.linkUrl || '/dashboard';
      if (onNavigate) {
        onNavigate(dest);
      } else {
        navigate(dest);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'تعذر فتح الإشعار.';
      if (onUnavailable) {
        onUnavailable(msg, '/dashboard');
      } else {
        setLocalError({ message: msg, fallbackUrl: '/dashboard' });
      }
    } finally {
      setOpeningId(null);
    }
  };

  const handleMarkAll = async () => {
    setMarkingAll(true);
    setLocalError(null);
    try {
      await markAllNotificationsRead();
      if (onUpdated) {
        await onUpdated();
      }
    } catch {
      setLocalError({ message: 'تعذر تحديث حالة الإشعارات.' });
    } finally {
      setMarkingAll(false);
    }
  };

  if (notifications.length === 0) {
    return (
      <p className="text-xs text-[#64748B] m-0 py-2">
        لا توجد إشعارات حالياً.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      {unreadCount > 0 && (
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold text-[#0F766E]">
            {unreadCount} إشعارات غير مقروءة
          </span>
          <button
            type="button"
            disabled={markingAll}
            onClick={() => void handleMarkAll()}
            className="text-[#247BA0] font-bold hover:underline cursor-pointer disabled:opacity-50"
          >
            {markingAll ? 'جارٍ التحديث...' : 'تحديد الكل كمقروء'}
          </button>
        </div>
      )}

      {localError && (
        <div
          role="alert"
          className="p-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-xs space-y-1.5"
        >
          <div className="font-semibold">{localError.message}</div>
          {localError.fallbackUrl && (
            <button
              type="button"
              onClick={() => {
                const url = localError.fallbackUrl!;
                setLocalError(null);
                if (onNavigate) onNavigate(url);
                else navigate(url);
              }}
              className="text-[11px] font-bold text-[#0F766E] hover:underline cursor-pointer"
            >
              الانتقال إلى الصفحة البديلة
            </button>
          )}
        </div>
      )}

      <div className="space-y-2">
        {notifications.map((n) => {
          const meta = getNotificationVisualMeta(n.type);
          const isOpening = openingId === n.id;

          return (
            <button
              key={n.id}
              type="button"
              disabled={isOpening}
              onClick={() => void handleOpenNotification(n)}
              data-testid={`notification-card-${n.id}`}
              className={`w-full text-start rounded-xl border transition-all cursor-pointer flex items-start gap-2.5 ${
                compact ? 'p-2.5' : 'p-3'
              } ${
                n.isRead
                  ? 'bg-white border-[#DCE5F0] hover:bg-[#F8FBFF]'
                  : 'bg-[#F0FDFA] border-[#99E2D8] hover:bg-[#E6FFFA] shadow-xs'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg border ${meta.bgClass} ${meta.borderClass} flex items-center justify-center shrink-0 mt-0.5`}
              >
                <i
                  className={`bi ${meta.iconClass} ${meta.colorClass} text-sm`}
                  aria-hidden="true"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${meta.bgClass} ${meta.borderClass} ${meta.colorClass}`}
                  >
                    {meta.badgeTextAr}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!n.isRead && (
                      <span
                        aria-label="غير مقروء"
                        className="w-2 h-2 rounded-full bg-[#20B8A6] inline-block"
                      />
                    )}
                    <span className="text-[10px] text-[#64748B] font-mono-num">
                      {new Date(n.createdAt).toLocaleDateString('ar-EG', {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </div>
                </div>

                <div
                  className={`text-xs leading-snug ${
                    n.isRead
                      ? 'font-semibold text-[#1E293B]'
                      : 'font-extrabold text-[#102A43]'
                  }`}
                >
                  {n.title}
                </div>

                <p className="text-[11px] text-[#475569] leading-relaxed m-0 line-clamp-2">
                  {n.body}
                </p>

                {(n.senderName || n.entityLabel) && (
                  <div className="text-[10px] text-[#64748B] truncate pt-0.5">
                    {n.senderName ? `من: ${n.senderName}` : ''}
                    {n.senderName && n.entityLabel ? ' · ' : ''}
                    {n.entityLabel || ''}
                  </div>
                )}

                {n.available === false && (
                  <div className="text-[10px] font-semibold text-[#B45309]">
                    العنصر المرتبط غير متاح حالياً
                  </div>
                )}
              </div>

              <i
                className={`bi ${
                  isOpening ? 'bi-hourglass-split' : 'bi-chevron-left'
                } text-xs text-[#64748B] shrink-0 mt-1`}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
