import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  apiFetch,
  deleteEmptyMessage,
  extractSafeUrlsFromText,
  TASK_STATUS_LABELS_AR,
  tokenizeMessageTextWithLinks,
  uploadMessageAttachmentWithProgress,
  type ConversationItem,
  type MessageAttachmentItem,
  type MessageItem,
  type ResolvedNotificationItem,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { PageHeader } from '../components/ui/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { StateBanner } from '../components/ui/StateBanner';
import {
  ChatImageLightboxModal,
  ProtectedChatAttachmentCard,
} from '../components/messaging/ProtectedChatMedia';
import {
  createStagedMessageFiles,
  MessageComposer,
  type StagedMessageFile,
} from '../components/messaging/MessageComposer';
import { NotificationCardList } from '../components/notifications/NotificationCardList';
import { JUSOOR_TRANSITION } from '../components/ui/MotionPrimitives';

export function MessagesPage() {
  const { conversationId: routeConvId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const { user, openAuthModal, locale } = useAuth();
  const { showToast } = useToast();
  const reducedMotion = useReducedMotion();
  const isAr = locale === 'ar';

  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(() => {
    const parsed = Number(routeConvId);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  });
  const [activeConvDetail, setActiveConvDetail] =
    useState<ConversationItem | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [notifications, setNotifications] = useState<ResolvedNotificationItem[]>([]);

  const [body, setBody] = useState('');
  const [stagedFiles, setStagedFiles] = useState<StagedMessageFile[]>([]);
  const [pendingRetryMessageId, setPendingRetryMessageId] = useState<number | null>(
    null
  );
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [notifAlert, setNotifAlert] = useState<{
    message: string;
    fallbackUrl?: string;
  } | null>(null);

  const [lightbox, setLightbox] = useState<{
    attachment: MessageAttachmentItem;
    objectUrl: string;
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const stagedFilesRef = useRef<StagedMessageFile[]>([]);
  stagedFilesRef.current = stagedFiles;

  // Cleanup staged image ObjectURLs on unmount
  useEffect(() => {
    return () => {
      for (const item of stagedFilesRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  // Sync activeConvId with URL :conversationId param
  useEffect(() => {
    const parsed = Number(routeConvId);
    if (routeConvId && Number.isInteger(parsed) && parsed > 0) {
      setActiveConvId(parsed);
    }
  }, [routeConvId]);

  const loadConversations = useCallback(async () => {
    if (!user) return;
    try {
      const [cRes, nRes] = await Promise.all([
        apiFetch<{ conversations: ConversationItem[] }>('/api/conversations'),
        apiFetch<{ notifications: ResolvedNotificationItem[] }>(
          '/api/notifications'
        ),
      ]);
      setConversations(cRes.conversations);
      setNotifications(nRes.notifications);

      const urlConvId = Number(routeConvId);
      if (Number.isInteger(urlConvId) && urlConvId > 0) {
        setActiveConvId(urlConvId);
      } else if (cRes.conversations.length > 0) {
        setActiveConvId((prev) => prev ?? cRes.conversations[0].id);
      }
    } catch {
      // ignore transient list failure
    }
  }, [user, routeConvId]);

  const loadMessages = useCallback(async (convId: number) => {
    setThreadError(null);
    try {
      const res = await apiFetch<{
        conversation: ConversationItem;
        messages: MessageItem[];
      }>(`/api/conversations/${convId}/messages`);
      setActiveConvDetail(res.conversation);
      setMessages(res.messages);
    } catch (err) {
      setActiveConvDetail(null);
      setMessages([]);
      setThreadError(
        err instanceof Error ? err.message : 'تعذر تحميل رسائل هذه المحادثة.'
      );
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations, user?.id]);

  useEffect(() => {
    if (activeConvId && user) {
      void loadMessages(activeConvId);
    } else {
      setActiveConvDetail(null);
      setMessages([]);
    }
  }, [activeConvId, user, loadMessages]);

  useEffect(() => {
    if (messages.length > 0 && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, activeConvId]);

  const clearStagedList = () => {
    setStagedFiles((prev) => {
      for (const f of prev) {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      }
      return [];
    });
  };

  const handleSelectConversation = (convId: number) => {
    clearStagedList();
    setPendingRetryMessageId(null);
    setComposerError(null);
    setActiveConvId(convId);
    navigate(`/messages/${convId}`);
  };

  const handleAddFiles = (incoming: File[]) => {
    setComposerError(null);
    const { accepted, errors } = createStagedMessageFiles(incoming, stagedFiles);
    if (accepted.length > 0) {
      setStagedFiles((prev) => [...prev, ...accepted]);
    }
    if (errors.length > 0) {
      setComposerError(errors.join(' — '));
    }
  };

  const handleRemoveStagedFile = async (id: string) => {
    const target = stagedFiles.find((s) => s.id === id);
    if (target?.previewUrl) {
      URL.revokeObjectURL(target.previewUrl);
    }
    const nextList = stagedFiles.filter((s) => s.id !== id);
    setStagedFiles(nextList);

    // If user removes all failed staged items after an attachment-only message failed cleanly, clean up the empty DB message
    if (nextList.length === 0 && pendingRetryMessageId && activeConvId) {
      try {
        await deleteEmptyMessage(activeConvId, pendingRetryMessageId);
      } catch {
        // ignore if message already had body or uploaded attachments
      }
      setPendingRetryMessageId(null);
    }
  };

  const uploadStagedBatch = async (
    convId: number,
    messageId: number,
    filesToUpload: StagedMessageFile[]
  ): Promise<{ allSucceeded: boolean; uploadedCount: number; errors: string[] }> => {
    let uploadedCount = 0;
    const errors: string[] = [];

    for (const item of filesToUpload) {
      setStagedFiles((prev) =>
        prev.map((s) =>
          s.id === item.id ? { ...s, status: 'UPLOADING', progress: 0, errorMessage: null } : s
        )
      );

      try {
        await uploadMessageAttachmentWithProgress(
          convId,
          messageId,
          item.file,
          (pct) => {
            setStagedFiles((prev) =>
              prev.map((s) =>
                s.id === item.id ? { ...s, progress: pct } : s
              )
            );
          }
        );
        uploadedCount += 1;
        setStagedFiles((prev) =>
          prev.map((s) =>
            s.id === item.id ? { ...s, status: 'UPLOADED', progress: 100 } : s
          )
        );
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : `تعذر رفع "${item.file.name}".`;
        errors.push(`${item.file.name}: ${msg}`);
        setStagedFiles((prev) =>
          prev.map((s) =>
            s.id === item.id
              ? { ...s, status: 'FAILED', errorMessage: msg }
              : s
          )
        );
      }
    }

    return {
      allSucceeded: errors.length === 0,
      uploadedCount,
      errors,
    };
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConvId) return;
    const trimmed = body.trim();
    const pendingFiles = stagedFiles.filter((f) => f.status !== 'UPLOADED');
    if (!trimmed && pendingFiles.length === 0) return;

    setSending(true);
    setComposerError(null);
    try {
      let targetMsgId = pendingRetryMessageId;
      if (!targetMsgId) {
        const res = await apiFetch<{ message: MessageItem }>(
          `/api/conversations/${activeConvId}/messages`,
          {
            method: 'POST',
            body: JSON.stringify({
              body: trimmed,
              hasAttachments: pendingFiles.length > 0,
            }),
          }
        );
        targetMsgId = res.message.id;
      }

      if (pendingFiles.length > 0) {
        const uploadOutcome = await uploadStagedBatch(
          activeConvId,
          targetMsgId,
          pendingFiles
        );

        if (!uploadOutcome.allSucceeded) {
          if (!trimmed && uploadOutcome.uploadedCount === 0) {
            // Attachment-only message failed completely -> rollback empty DB message so failed files stay staged for clean resend
            try {
              await deleteEmptyMessage(activeConvId, targetMsgId);
              setPendingRetryMessageId(null);
            } catch {
              setPendingRetryMessageId(targetMsgId);
            }
          } else {
            // Text or partial attachments succeeded -> keep failed files attached to this messageId for retry
            setBody('');
            setPendingRetryMessageId(targetMsgId);
            setStagedFiles((prev) => {
              for (const item of prev) {
                if (item.status === 'UPLOADED' && item.previewUrl) {
                  URL.revokeObjectURL(item.previewUrl);
                }
              }
              return prev.filter((item) => item.status !== 'UPLOADED');
            });
            await loadMessages(activeConvId);
            await loadConversations();
          }
          setComposerError(uploadOutcome.errors.join(' — '));
          return;
        }
      }

      setBody('');
      setPendingRetryMessageId(null);
      clearStagedList();
      await loadMessages(activeConvId);
      await loadConversations();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إرسال الرسالة.';
      setComposerError(msg);
      showToast('error', msg);
    } finally {
      setSending(false);
    }
  };

  const handleRetryFailed = async () => {
    if (!activeConvId) return;
    const failedItems = stagedFiles.filter((f) => f.status === 'FAILED');
    if (failedItems.length === 0) return;

    setSending(true);
    setComposerError(null);
    try {
      let targetMsgId = pendingRetryMessageId;
      if (!targetMsgId) {
        const res = await apiFetch<{ message: MessageItem }>(
          `/api/conversations/${activeConvId}/messages`,
          {
            method: 'POST',
            body: JSON.stringify({
              body: body.trim(),
              hasAttachments: true,
            }),
          }
        );
        targetMsgId = res.message.id;
      }

      const uploadOutcome = await uploadStagedBatch(
        activeConvId,
        targetMsgId,
        failedItems
      );
      if (!uploadOutcome.allSucceeded) {
        setPendingRetryMessageId(targetMsgId);
        setComposerError(uploadOutcome.errors.join(' — '));
        return;
      }

      setBody('');
      setPendingRetryMessageId(null);
      clearStagedList();
      await loadMessages(activeConvId);
      await loadConversations();
    } catch (err) {
      setComposerError(
        err instanceof Error ? err.message : 'تعذر إعادة رفع المرفقات.'
      );
    } finally {
      setSending(false);
    }
  };

  if (!user) {
    return (
      <div>
        <PageHeader
          title={isAr ? 'الرسائل والإشعارات' : 'Messages & Notifications'}
          subtitle={
            isAr
              ? 'سجّل الدخول للتواصل مع المعلّمين والمرشدين ومتابعة إشعاراتك.'
              : 'Sign in to message instructors and view your notifications.'
          }
        />
        <div className="container-xxl px-3 px-sm-4 py-5">
          <EmptyState
            icon="bi-chat-dots"
            title={isAr ? 'سجّل الدخول للمراسلة' : 'Sign in to view messages'}
            description={
              isAr
                ? 'المحادثات المباشرة محمية ومقيّدة بأطراف كل جلسة أو مهمة تعليمية.'
                : 'Direct messaging is secured to enrolled participants.'
            }
            action={
              <button
                type="button"
                onClick={openAuthModal}
                className="btn-jusoor-primary px-5 py-2.5 text-sm cursor-pointer"
              >
                {isAr ? 'تسجيل الدخول' : 'Sign In'}
              </button>
            }
          />
        </div>
      </div>
    );
  }

  const headerConv =
    activeConvDetail || conversations.find((c) => c.id === activeConvId) || null;

  return (
    <div>
      <PageHeader
        kicker={isAr ? 'التواصل المباشر' : 'Direct Messaging'}
        title={isAr ? 'الرسائل والإشعارات' : 'Messages & Notifications'}
        subtitle={
          isAr
            ? 'المراسلات محفوظة في قاعدة البيانات ومقيّدة بأعضاء كل محادثة فقط مع دعم الملفات والصور والفيديو والروابط.'
            : 'Messages are persisted securely with protected files, images, videos, and safe links.'
        }
      />

      <div className="container-xxl px-3 px-sm-4 py-4 py-md-5 space-y-4">
        {notifAlert && (
          <StateBanner
            variant="warning"
            message={notifAlert.message}
            onDismiss={() => setNotifAlert(null)}
          />
        )}

        <div className="row g-4">
          {/* Conversations List */}
          <div className="col-12 col-lg-3">
            <div className="jusoor-card p-3.5 space-y-3 h-full">
              <h2 className="jusoor-card-title flex items-center gap-2 pb-2.5 border-b border-[#DCE5F0] m-0">
                <i className="bi bi-chat-left-text text-[#247BA0]" aria-hidden="true" />
                <span>المحادثات ({conversations.length})</span>
              </h2>
              {conversations.length === 0 ? (
                <p className="text-sm text-[#64748B] py-4 m-0">
                  لا توجد محادثات بعد. يمكنك بدء محادثة مباشرة من أي مهمة أو حجز جلسة.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {conversations.map((conv) => {
                    const isActive = activeConvId === conv.id;
                    const unread = conv.unreadCount ?? 0;
                    const lastAtts = conv.lastMessage?.attachmentsCount ?? 0;
                    const previewText =
                      conv.lastMessage?.body?.trim() ||
                      (lastAtts === 1
                        ? 'أرسل مرفقاً'
                        : lastAtts === 2
                        ? 'أرسل مرفقين'
                        : lastAtts > 2
                        ? `أرسل ${lastAtts} مرفقات`
                        : '');

                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => handleSelectConversation(conv.id)}
                        data-testid={`conversation-list-item-${conv.id}`}
                        className={`w-full text-start p-3 rounded-xl transition-colors cursor-pointer border ${
                          isActive
                            ? 'bg-[#E8F8F5] border-[#99E2D8]'
                            : 'bg-transparent border-transparent hover:bg-[#F5F8FC]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[15px] font-bold text-[#102A43] truncate">
                            {conv.subject}
                          </div>
                          {unread > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-[#0F766E] text-white text-sm font-mono-num font-bold shrink-0">
                              {unread}
                            </span>
                          )}
                        </div>
                        <div className="text-sm text-[#64748B] truncate mt-0.5">
                          {conv.members.map((m) => m.fullName).join(' · ')}
                        </div>
                        {previewText && (
                          <div className="text-sm text-[#475569] truncate mt-1">
                            {previewText}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Message Thread */}
          <div className="col-12 col-lg-6">
            <div className="jusoor-card p-3.5 p-sm-4 flex flex-col justify-between min-h-[540px] h-full">
              {headerConv ? (
                <div className="pb-3 mb-3 border-b border-[#DCE5F0] flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="jusoor-card-title m-0 truncate">
                      {headerConv.subject}
                    </h2>
                    <div className="text-sm text-[#64748B] truncate">
                      الأطراف:{' '}
                      {headerConv.members.map((m) => m.fullName).join(' · ')}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {headerConv.taskId && (
                      <Link
                        to={`/tasks/${headerConv.taskId}`}
                        className="btn-jusoor-outline px-3 py-1.5 text-[15px] inline-flex items-center gap-1.5"
                      >
                        <i className="bi bi-briefcase text-[#0F766E]" aria-hidden="true" />
                        <span>
                          المهمة
                          {headerConv.taskStatus
                            ? ` (${TASK_STATUS_LABELS_AR[headerConv.taskStatus] || headerConv.taskStatus})`
                            : ''}
                        </span>
                      </Link>
                    )}
                    {headerConv.bookingId && (
                      <Link
                        to={`/providers?focus=bookings&bookingId=${headerConv.bookingId}`}
                        className="btn-jusoor-outline px-3 py-1.5 text-[15px] inline-flex items-center gap-1.5"
                      >
                        <i className="bi bi-calendar-check text-[#247BA0]" aria-hidden="true" />
                        <span>تفاصيل الحجز</span>
                      </Link>
                    )}
                  </div>
                </div>
              ) : null}

              {threadError ? (
                <div className="py-8">
                  <StateBanner variant="error" message={threadError} />
                </div>
              ) : (
                <motion.div
                  key={activeConvId ?? 'none'}
                  initial={reducedMotion ? false : { opacity: 0.4 }}
                  animate={{ opacity: 1 }}
                  transition={JUSOOR_TRANSITION.fast}
                  data-testid="messages-thread-container"
                  className="space-y-3 overflow-y-auto max-h-[420px] flex-1 pe-1"
                >
                    {!activeConvId ? (
                      <div className="py-16 text-center space-y-2">
                        <i
                          className="bi bi-chat-square-dots text-2xl text-[#64748B]"
                          aria-hidden="true"
                        />
                        <p className="text-[15px] text-[#64748B] m-0">
                          اختر محادثة لعرض الرسائل
                        </p>
                      </div>
                    ) : messages.length === 0 ? (
                      <div className="py-16 text-center space-y-2">
                        <i
                          className="bi bi-chat-dots text-2xl text-[#0F766E]"
                          aria-hidden="true"
                        />
                        <p className="text-[15px] text-[#64748B] m-0">
                          المحادثة جاهزة. أرسل رسالتك الأولى أو أرفق ملفات وصوراً الآن.
                        </p>
                      </div>
                    ) : (
                      messages.map((m) => {
                        const mine = m.senderUserId === user.id;
                        const tokens = tokenizeMessageTextWithLinks(m.body);
                        const linkPreviews = extractSafeUrlsFromText(m.body).slice(0, 2);
                        const atts = m.attachments || [];

                        return (
                          <div
                            key={m.id}
                            data-testid={`chat-message-${m.id}`}
                            className={`p-3.5 rounded-2xl text-[15px] max-w-[88%] space-y-2 ${
                              mine
                                ? 'bg-[#102A43] text-white ms-auto'
                                : 'bg-[#EAF4F8] text-[#172B4D] me-auto'
                            }`}
                          >
                          <div className="flex items-center justify-between gap-3">
                            <span
                              className={`text-sm font-semibold ${
                                mine ? 'text-[#A7F3D0]' : 'text-[#64748B]'
                              }`}
                            >
                              {m.senderName}
                            </span>
                            <span
                              className={`text-sm font-mono-num ${
                                mine ? 'text-white/80' : 'text-[#64748B]'
                              }`}
                            >
                              {new Date(m.createdAt).toLocaleTimeString('ar-EG', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>

                          {m.body.trim().length > 0 && (
                            <p className="leading-relaxed whitespace-pre-wrap break-words m-0">
                              {tokens.map((tok, idx) =>
                                tok.type === 'link' && tok.href ? (
                                  <a
                                    key={`${m.id}-tok-${idx}`}
                                    href={tok.href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`underline font-semibold break-all ${
                                      mine
                                        ? 'text-[#5EEAD4] hover:text-white'
                                        : 'text-[#0F766E] hover:text-[#102A43]'
                                    }`}
                                  >
                                    {tok.content}
                                  </a>
                                ) : (
                                  <React.Fragment key={`${m.id}-tok-${idx}`}>
                                    {tok.content}
                                  </React.Fragment>
                                )
                              )}
                            </p>
                          )}

                          {linkPreviews.length > 0 && (
                            <div className="space-y-1.5 pt-1">
                              {linkPreviews.map((lp) => (
                                <a
                                  key={lp.url}
                                  href={lp.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  data-testid="chat-link-preview-card"
                                  className="block rounded-xl border border-[#DCE5F0] bg-white text-[#102A43] px-3 py-2 hover:bg-[#F8FBFF] transition-colors"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-sm font-bold text-[#0F766E] inline-flex items-center gap-1.5 truncate">
                                      <i className="bi bi-link-45deg text-base" aria-hidden="true" />
                                      <span>{lp.domain}</span>
                                    </span>
                                    <i
                                      className="bi bi-box-arrow-up-left text-sm text-[#64748B] shrink-0"
                                      aria-hidden="true"
                                    />
                                  </div>
                                  <div className="text-sm text-[#64748B] truncate font-mono-num">
                                    {lp.url}
                                  </div>
                                </a>
                              ))}
                            </div>
                          )}

                          {atts.length > 0 && (
                            <div className="space-y-2 pt-1">
                              {atts.map((att) => (
                                <ProtectedChatAttachmentCard
                                  key={att.id}
                                  attachment={att}
                                  isMine={mine}
                                  onOpenImageLightbox={(attachment, objectUrl) =>
                                    setLightbox({ attachment, objectUrl })
                                  }
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </motion.div>
              )}

              {activeConvId && !threadError && (
                <MessageComposer
                  sending={sending}
                  body={body}
                  onBodyChange={setBody}
                  stagedFiles={stagedFiles}
                  onAddFiles={handleAddFiles}
                  onRemoveStagedFile={(id) => void handleRemoveStagedFile(id)}
                  onRetryFailed={() => void handleRetryFailed()}
                  onSubmit={(e) => void handleSend(e)}
                  composerError={composerError}
                  onDismissError={() => setComposerError(null)}
                />
              )}
            </div>
          </div>

          {/* Notifications Panel */}
          <div className="col-12 col-lg-3">
            <div className="jusoor-card p-3.5 space-y-3 h-full">
              <h2 className="jusoor-card-title flex items-center gap-2 pb-2.5 border-b border-[#DCE5F0] m-0">
                <i className="bi bi-bell text-[#247BA0]" aria-hidden="true" />
                <span>الإشعارات ({notifications.length})</span>
              </h2>
              <NotificationCardList
                compact
                notifications={notifications}
                onUpdated={loadConversations}
                onUnavailable={(message, fallbackUrl) =>
                  setNotifAlert({ message, fallbackUrl })
                }
              />
            </div>
          </div>
        </div>
      </div>

      {lightbox && (
        <ChatImageLightboxModal
          attachment={lightbox.attachment}
          objectUrl={lightbox.objectUrl}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
