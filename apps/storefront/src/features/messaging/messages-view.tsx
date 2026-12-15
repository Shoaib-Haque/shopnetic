'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { io, type Socket } from 'socket.io-client';
import { fetchRealtimeTicket, keepTicketFresh, ticketAuth } from '@shopnetic/http-client';
import {
  ArrowLeft,
  BellOff,
  Bell,
  FileText,
  Flag,
  Lock,
  MessageSquare,
  Paperclip,
  Send,
  X,
} from 'lucide-react';
import {
  formatMoney,
  mergeLatestMessages,
  mergeThreadPages,
  MESSAGE_ATTACHMENT_MAX_BYTES_CONTRACT,
  MESSAGE_BODY_MAX,
  MESSAGE_MAX_ATTACHMENTS,
  systemLineKey,
  type MessageView,
  type ThreadListItem,
} from '@shopnetic/contracts';
import { Button, Spinner, StatusBadge, Surface, notify, useChatScroll } from '@shopnetic/ui';
import {
  MessagingClientError,
  listBuyerMessages,
  listBuyerThreads,
  markBuyerThreadRead,
  requestBuyerMessageUploadUrl,
  sendBuyerMessage,
  toggleBuyerThreadMute,
  uploadFileToSignedUrl,
} from './messaging-api';
import { ReportMessagePanel } from './report-message-panel';
import { SystemLine } from './system-line';

const THREAD_POLL_MS = 15_000;
const LIST_POLL_MS = 60_000;
const TYPING_DISPLAY_MS = 5000;
const TYPING_EMIT_THROTTLE_MS = 2500;

interface Draft {
  body: string;
  files: File[];
}
const EMPTY_DRAFT: Draft = { body: '', files: [] };

function dedupeMessages(items: MessageView[]): MessageView[] {
  const seen = new Set<string>();
  const out: MessageView[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

export interface MessagesViewProps {
  locale: string;
  initialThreadId?: string | undefined;
}

export function MessagesView({ locale, initialThreadId }: MessagesViewProps) {
  const t = useTranslations('orders.messages');
  const [threads, setThreads] = useState<ThreadListItem[]>([]);
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const [threadsCursor, setThreadsCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const listRequestRef = useRef(0);
  const listPendingRef = useRef(true);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const urlThreadId = useSearchParams()?.get('threadId') ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(initialThreadId ?? urlThreadId);
  const [activeThread, setActiveThread] = useState<ThreadListItem | null>(null);
  const [messages, setMessages] = useState<MessageView[]>([]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [msgLoading, setMsgLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [msgError, setMsgError] = useState<string | null>(null);
  const [olderError, setOlderError] = useState<string | null>(null);

  // One draft per conversation: text written to one person must never go to another.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const { body, files } = (selectedId ? drafts[selectedId] : undefined) ?? EMPTY_DRAFT;
  const updateDraft = useCallback((threadId: string | null, change: (d: Draft) => Draft) => {
    if (!threadId) return;
    setDrafts((prev) => ({ ...prev, [threadId]: change(prev[threadId] ?? EMPTY_DRAFT) }));
  }, []);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [muting, setMuting] = useState(false);
  const sendInFlightRef = useRef(false);
  /** Files already stored by a send that failed, so trying again does not upload them twice. */
  const uploadedRef = useRef(new WeakMap<File, string>());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [otherTyping, setOtherTyping] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const typingClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingEmitRef = useRef<number>(0);
  const [reportingMsgId, setReportingMsgId] = useState<string | null>(null);
  const chatScroll = useChatScroll({
    conversationId: selectedId,
    firstId: msgLoading ? null : (messages[0]?.id ?? null),
    lastId: msgLoading ? null : (messages.at(-1)?.id ?? null),
    lastIsMine: messages.at(-1)?.senderKind === 'buyer',
  });

  /** The address keeps the open conversation, so reload, Back and bell links all work. */
  function selectThread(threadId: string | null) {
    setSelectedId(threadId);
    const url = new URL(window.location.href);
    if (threadId) url.searchParams.set('threadId', threadId);
    else url.searchParams.delete('threadId');
    window.history.pushState(null, '', url);
  }

  const lastUrlThreadIdRef = useRef(urlThreadId);
  useEffect(() => {
    if (lastUrlThreadIdRef.current === urlThreadId) return;
    lastUrlThreadIdRef.current = urlThreadId;
    setSelectedId(urlThreadId);
  }, [urlThreadId]);

  const errorMessageFor = useCallback(
    (err: unknown): string => {
      if (err instanceof MessagingClientError) {
        if (err.isOffline) return t('errors.offline');
        switch (err.code) {
          case 'MESSAGING_RESTRICTED':
            return t('errors.restricted');
          case 'THREAD_LOCKED':
            return t('errors.locked');
          case 'BLOCKED':
            return t('errors.blocked');
          case 'PRE_SALE_LIMIT':
            return t('errors.preSaleLimit');
          case 'CONTACT_DETAILS_NOT_ALLOWED':
            return t('errors.contactDetails');
          case 'RATE_LIMITED':
            return t('errors.rateLimited');
          case 'MEDIA_FILE_TOO_LARGE':
            return t('errors.fileTooLarge');
          case 'MEDIA_TYPE_INVALID':
            return t('errors.invalidFileType');
          case 'NOT_FOUND':
            return t('errors.notFound');
          case 'MEDIA_CONTENT_PROHIBITED':
            return t('errors.fileProhibited');
          case 'VALIDATION_ERROR':
            return t('errors.validation');
          default:
            return t('errors.generic');
        }
      }
      return t('errors.generic');
    },
    [t],
  );

  const loadThreads = useCallback(
    async (silent = false) => {
      const request = ++listRequestRef.current;
      if (!silent) {
        listPendingRef.current = true;
        setListLoading(true);
        setListError(null);
      }
      try {
        const res = await listBuyerThreads();
        if (request !== listRequestRef.current) return;
        if (listPendingRef.current) {
          setThreads(res.items);
          setThreadsCursor(res.nextCursor);
        } else {
          const merged = mergeThreadPages(threadsRef.current, res.items);
          setThreads(merged.threads);
          if (!merged.keptMore) setThreadsCursor(res.nextCursor);
        }
        setListError(null);
      } catch (err) {
        if (request !== listRequestRef.current) return;
        if (listPendingRef.current) setListError(errorMessageFor(err));
      }
      listPendingRef.current = false;
      setListLoading(false);
    },
    [errorMessageFor],
  );

  async function handleLoadMoreThreads() {
    const cursor = threadsCursor;
    if (!cursor || loadingMore) return;
    const request = listRequestRef.current;
    setLoadingMore(true);
    try {
      const res = await listBuyerThreads({ cursor });
      // The list was loaded again in the meantime: this page may belong to another tab or search.
      if (request !== listRequestRef.current) return;
      setThreads((prev) => {
        const known = new Set(prev.map((item) => item.id));
        return [...prev, ...res.items.filter((item) => !known.has(item.id))];
      });
      setThreadsCursor(res.nextCursor);
    } catch (err) {
      notify.error(errorMessageFor(err));
    } finally {
      setLoadingMore(false);
    }
  }

  const loadMessages = useCallback(
    async (threadId: string, silent = false) => {
      if (!silent) {
        setMsgLoading(true);
        setMsgError(null);
        setOlderError(null);
        setMessages([]);
        messagesRef.current = [];
        setNextCursor(null);
      }
      try {
        const res = await listBuyerMessages(threadId);
        // Another conversation was opened while this one was loading.
        if (selectedIdRef.current !== threadId) return;
        // API returns newest first; UI displays oldest->newest (newest at bottom)
        const merged = mergeLatestMessages(messagesRef.current, [...res.items].reverse());
        setMessages(merged.messages);
        if (!merged.keptOlder) setNextCursor(res.nextCursor);
        if (res.thread) {
          setActiveThread(res.thread);
        }
        setMsgError(null);
        setMsgLoading(false);
        const newest = res.items[0];
        // "Seen" must mean seen: a conversation open in a background tab is read when it is shown.
        if (
          newest &&
          (res.thread?.unreadCount ?? 0) > 0 &&
          document.visibilityState === 'visible'
        ) {
          await markBuyerThreadRead(threadId, newest.id).catch(() => {});
          setThreads((prev) =>
            prev.map((item) => (item.id === threadId ? { ...item, unreadCount: 0 } : item)),
          );
          window.dispatchEvent(new CustomEvent('shopnetic:messages-updated'));
        }
      } catch (err) {
        if (!silent && selectedIdRef.current === threadId) {
          setMsgError(errorMessageFor(err));
        }
      } finally {
        if (!silent && selectedIdRef.current === threadId) {
          setMsgLoading(false);
        }
      }
    },
    [errorMessageFor],
  );

  const loadThreadsRef = useRef(loadThreads);
  loadThreadsRef.current = loadThreads;
  const loadMessagesRef = useRef(loadMessages);
  loadMessagesRef.current = loadMessages;

  useEffect(() => {
    void loadThreads(false);
  }, [loadThreads]);

  useEffect(() => {
    if (!selectedId) {
      setActiveThread(null);
      setMessages([]);
      setOtherTyping(false);
      return;
    }
    setOtherTyping(false);
    setReportingMsgId(null);
    setSendError(null);
    // Never the name of the conversation before this one.
    setActiveThread(threadsRef.current.find((item) => item.id === selectedId) ?? null);
    void loadMessages(selectedId, false);
  }, [selectedId, loadMessages]);

  // MS-T11/T12/T14: live socket for /buyer; polling stops on connect and resumes on disconnect
  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;
    let stopRenew: (() => void) | null = null;
    const getTicket = () => fetchRealtimeTicket('/api/notifications/socket-token');

    void (async () => {
      try {
        const first = await getTicket();
        if (!first || cancelled) return;
        socket = io(`${first.realtimeUrl}/buyer`, {
          auth: ticketAuth(getTicket),
          transports: ['websocket', 'polling'],
        });
        socketRef.current = socket;
        stopRenew = keepTicketFresh(socket, getTicket, first.renewWithin);

        socket.on('connect', () => {
          if (cancelled) return;
          setSocketConnected(true);
          void loadThreadsRef.current(true);
          if (selectedIdRef.current) {
            void loadMessagesRef.current(selectedIdRef.current, true);
          }
        });

        socket.on('disconnect', () => {
          if (!cancelled) setSocketConnected(false);
        });

        socket.on('message.new', (raw: unknown) => {
          if (cancelled || typeof raw !== 'object' || raw === null) return;
          const tId = 'threadId' in raw && typeof raw.threadId === 'string' ? raw.threadId : '';
          void loadThreadsRef.current(true);
          if (tId && tId === selectedIdRef.current) {
            void loadMessagesRef.current(tId, true);
          }
          window.dispatchEvent(new CustomEvent('shopnetic:messages-updated'));
        });

        socket.on('message.read', (raw: unknown) => {
          if (cancelled || typeof raw !== 'object' || raw === null) return;
          const tId = 'threadId' in raw && typeof raw.threadId === 'string' ? raw.threadId : '';
          const readId =
            'lastReadMessageId' in raw && typeof raw.lastReadMessageId === 'string'
              ? raw.lastReadMessageId
              : '';
          if (!tId || !readId) return;
          setThreads((prev) =>
            prev.map((item) =>
              item.id === tId &&
              (!item.otherPartyLastReadMessageId || readId > item.otherPartyLastReadMessageId)
                ? { ...item, otherPartyLastReadMessageId: readId }
                : item,
            ),
          );
          setActiveThread((prev) =>
            prev &&
            prev.id === tId &&
            (!prev.otherPartyLastReadMessageId || readId > prev.otherPartyLastReadMessageId)
              ? { ...prev, otherPartyLastReadMessageId: readId }
              : prev,
          );
        });

        socket.on('message.typing', (raw: unknown) => {
          if (cancelled || typeof raw !== 'object' || raw === null) return;
          const tId = 'threadId' in raw && typeof raw.threadId === 'string' ? raw.threadId : '';
          if (!tId || tId !== selectedIdRef.current) return;
          setOtherTyping(true);
          if (typingClearTimerRef.current) clearTimeout(typingClearTimerRef.current);
          typingClearTimerRef.current = setTimeout(() => {
            typingClearTimerRef.current = null;
            setOtherTyping(false);
          }, TYPING_DISPLAY_MS);
        });
      } catch {
        // Polling fallback remains active when realtime gateway is unavailable.
      }
    })();

    return () => {
      cancelled = true;
      if (typingClearTimerRef.current) clearTimeout(typingClearTimerRef.current);
      stopRenew?.();
      socket?.disconnect();
      socketRef.current = null;
      setSocketConnected(false);
    };
  }, []);

  // Catches up, and marks as read, when the reader comes back to this tab.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && selectedIdRef.current) {
        void loadMessagesRef.current(selectedIdRef.current, true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // MS-T14 polling: active when socket is disconnected; paused on connect or hidden tab
  useEffect(() => {
    if (socketConnected) return;
    const listTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadThreads(true);
      }
    }, LIST_POLL_MS);

    const threadTimer = selectedId
      ? setInterval(() => {
          if (document.visibilityState === 'visible') {
            void loadMessages(selectedId, true);
          }
        }, THREAD_POLL_MS)
      : null;

    return () => {
      clearInterval(listTimer);
      if (threadTimer) clearInterval(threadTimer);
    };
  }, [socketConnected, selectedId, loadThreads, loadMessages]);

  async function handleLoadOlder() {
    if (!selectedId || !nextCursor || loadingOlder) return;
    const threadId = selectedId;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const res = await listBuyerMessages(threadId, nextCursor);
      if (selectedIdRef.current !== threadId) return;
      setMessages((prev) => dedupeMessages([...[...res.items].reverse(), ...prev]));
      setNextCursor(res.nextCursor);
    } catch (err) {
      if (selectedIdRef.current === threadId) setOlderError(errorMessageFor(err));
    } finally {
      setLoadingOlder(false);
    }
  }

  function handleFilePick(picked: FileList | null) {
    if (!picked) return;
    setSendError(null);
    const next = [...files];
    for (const file of Array.from(picked)) {
      if (next.length >= MESSAGE_MAX_ATTACHMENTS) {
        setSendError(t('errors.tooManyFiles'));
        break;
      }
      if (!ALLOWED_MIME.has(file.type)) {
        setSendError(t('errors.invalidFileType'));
        continue;
      }
      if (file.size > MESSAGE_ATTACHMENT_MAX_BYTES_CONTRACT) {
        setSendError(t('errors.fileTooLarge'));
        continue;
      }
      next.push(file);
    }
    updateDraft(selectedId, (d) => ({ ...d, files: next }));
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleSend() {
    if (!selectedId || sendInFlightRef.current) return;
    const trimmed = body.trim();
    if (!trimmed && files.length === 0) return;
    if (trimmed.length > MESSAGE_BODY_MAX) {
      setSendError(t('errors.tooLong'));
      return;
    }

    const threadId = selectedId;
    sendInFlightRef.current = true;
    setSending(true);
    setSendError(null);

    try {
      const uploadedKeys: string[] = [];
      for (const file of files) {
        const done = uploadedRef.current.get(file);
        if (done) {
          uploadedKeys.push(done);
          continue;
        }
        const { uploadUrl, fileKey } = await requestBuyerMessageUploadUrl(
          threadId,
          file.name,
          file.type || 'application/octet-stream',
        );
        await uploadFileToSignedUrl(uploadUrl, file);
        uploadedRef.current.set(file, fileKey);
        uploadedKeys.push(fileKey);
      }

      const created = await sendBuyerMessage(threadId, {
        ...(trimmed ? { body: trimmed } : {}),
        ...(uploadedKeys.length > 0 ? { attachmentKeys: uploadedKeys } : {}),
      });

      updateDraft(threadId, () => EMPTY_DRAFT);
      if (selectedIdRef.current === threadId) {
        setMessages((prev) => dedupeMessages([...prev, created]));
      }
      const listed = threadsRef.current.find((item) => item.id === threadId);
      if (listed) {
        setThreads((prev) => [
          {
            ...listed,
            lastMessageAt: created.createdAt,
            lastMessagePreview: created.body,
            lastMessageSystemKind: null,
            lastMessageContent: created.body ? null : 'attachment',
          },
          ...prev.filter((item) => item.id !== threadId),
        ]);
      } else {
        void loadThreads(true);
      }
    } catch (err) {
      // Keep typed text and chosen files on any failure
      if (selectedIdRef.current === threadId) setSendError(errorMessageFor(err));
    } finally {
      sendInFlightRef.current = false;
      setSending(false);
    }
  }

  async function handleToggleMute() {
    if (!selectedId || muting) return;
    setMuting(true);
    try {
      const res = await toggleBuyerThreadMute(selectedId);
      setActiveThread((prev) => (prev ? { ...prev, buyerMuted: res.buyerMuted } : prev));
      setThreads((prev) =>
        prev.map((item) =>
          item.id === selectedId ? { ...item, buyerMuted: res.buyerMuted } : item,
        ),
      );
    } catch (err) {
      setSendError(errorMessageFor(err));
    } finally {
      setMuting(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-3 py-6 sm:px-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-h2 font-bold text-foreground">{t('title')}</h1>
        <Link
          href={`/${locale}/account/orders`}
          className="inline-flex min-h-11 items-center text-body-sm font-medium text-primary hover:underline"
        >
          {t('backToOrders')}
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        {/* Thread list (hidden on mobile when a thread is open) */}
        <div
          className={`md:col-span-4 ${selectedId ? 'hidden md:block' : 'block'}`}
          data-testid="buyer-thread-list"
        >
          <Surface variant="raised" className="divide-y divide-border overflow-hidden">
            {listLoading ? (
              <div className="space-y-3 p-4" data-testid="thread-list-skeleton">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded bg-muted" />
                ))}
              </div>
            ) : listError ? (
              <div className="space-y-3 p-4 text-center" data-testid="thread-list-error">
                <p className="text-body-sm text-destructive">{listError}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => void loadThreads(false)}
                >
                  {t('retry')}
                </Button>
              </div>
            ) : threads.length === 0 ? (
              <div className="space-y-2 p-6 text-center" data-testid="thread-list-empty">
                <MessageSquare
                  className="mx-auto h-8 w-8 text-muted-foreground"
                  aria-hidden="true"
                />
                <p className="text-body-sm font-medium text-foreground">{t('emptyTitle')}</p>
                <p className="text-caption text-muted-foreground">{t('emptyBody')}</p>
              </div>
            ) : (
              threads.map((thread) => {
                const isSelected = thread.id === selectedId;
                return (
                  <button
                    key={thread.id}
                    type="button"
                    aria-current={thread.id === selectedId ? 'true' : undefined}
                    onClick={() => selectThread(thread.id)}
                    className={`flex min-h-11 w-full flex-col gap-1 p-4 text-left transition-colors hover:bg-muted/50 ${
                      isSelected ? 'bg-muted/60' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-foreground">
                        {thread.otherPartyName}
                      </span>
                      {thread.unreadCount > 0 ? (
                        <StatusBadge tone="warning">{thread.unreadCount}</StatusBadge>
                      ) : null}
                    </div>
                    {thread.orderNumber ? (
                      <span className="text-caption text-muted-foreground">
                        {t('orderLabel', { number: thread.orderNumber })}
                      </span>
                    ) : null}
                    {thread.lastMessagePreview ||
                    thread.lastMessageSystemKind ||
                    thread.lastMessageContent ? (
                      <p className="truncate text-caption text-muted-foreground">
                        {thread.lastMessagePreview ??
                          (thread.lastMessageContent
                            ? t(`previewContent.${thread.lastMessageContent}`)
                            : t(`systemLines.${systemLineKey(thread.lastMessageSystemKind)}`))}
                      </p>
                    ) : null}
                  </button>
                );
              })
            )}
            {!listLoading && !listError && threadsCursor ? (
              <div className="flex justify-center p-3">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMoreThreads()}
                >
                  {loadingMore ? <Spinner className="mr-2 h-4 w-4" /> : null}
                  {t('loadMoreThreads')}
                </Button>
              </div>
            ) : null}
          </Surface>
        </div>

        {/* Thread view */}
        <div
          className={`md:col-span-8 ${selectedId ? 'block' : 'hidden md:block'}`}
          data-testid="buyer-thread-view"
        >
          {!selectedId ? (
            <Surface
              variant="raised"
              className="flex min-h-80 items-center justify-center p-8 text-center"
            >
              <p className="text-body-sm text-muted-foreground">{t('selectThread')}</p>
            </Surface>
          ) : (
            <Surface
              variant="raised"
              className="flex h-[calc(100dvh-14rem)] max-h-[52rem] min-h-[26rem] flex-col overflow-hidden md:h-[calc(100dvh-12rem)]"
            >
              {/* Header + order card */}
              <div className="flex items-center justify-between gap-2 border-b border-border p-3 sm:p-4">
                <div className="flex min-w-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 min-w-11 px-2 md:hidden"
                    aria-label={t('back')}
                    onClick={() => selectThread(null)}
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </Button>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {activeThread?.otherPartyName ??
                        (msgError ? t('unavailableThread') : t('loadingThread'))}
                    </p>
                    {activeThread?.orderNumber ? (
                      <Link
                        href={`/${locale}/account/orders/${encodeURIComponent(activeThread.orderNumber)}`}
                        className="text-caption font-medium text-primary hover:underline"
                      >
                        {t('orderLabel', { number: activeThread.orderNumber })}
                      </Link>
                    ) : null}
                  </div>
                </div>
                {activeThread ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={muting}
                    onClick={() => void handleToggleMute()}
                  >
                    {activeThread?.buyerMuted ? (
                      <>
                        <Bell className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        {t('unmute')}
                      </>
                    ) : (
                      <>
                        <BellOff className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        {t('mute')}
                      </>
                    )}
                  </Button>
                ) : null}
              </div>

              {/* Messages */}
              <div
                ref={chatScroll.ref}
                role="log"
                aria-label={t('messagesLabel')}
                tabIndex={0}
                className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:p-4"
                onLoadCapture={chatScroll.onLoadCapture}
                onScroll={(e) => {
                  chatScroll.onScroll();
                  if (
                    e.currentTarget.scrollTop <= 24 &&
                    nextCursor &&
                    !olderError &&
                    !loadingOlder &&
                    !msgLoading
                  ) {
                    void handleLoadOlder();
                  }
                }}
              >
                {msgLoading ? (
                  <div className="space-y-3" data-testid="messages-skeleton">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-12 w-2/3 animate-pulse rounded bg-muted" />
                    ))}
                  </div>
                ) : msgError ? (
                  <div className="space-y-2 py-6 text-center">
                    <p className="text-body-sm text-destructive">{msgError}</p>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      onClick={() => void loadMessages(selectedId, false)}
                    >
                      {t('retry')}
                    </Button>
                  </div>
                ) : (
                  <>
                    {olderError ? (
                      <p className="text-center text-body-sm text-destructive" role="alert">
                        {olderError}
                      </p>
                    ) : null}
                    {nextCursor ? (
                      <div className="flex justify-center">
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11"
                          disabled={loadingOlder}
                          onClick={() => void handleLoadOlder()}
                        >
                          {loadingOlder ? <Spinner className="mr-2 h-4 w-4" /> : null}
                          {t('loadOlder')}
                        </Button>
                      </div>
                    ) : null}
                    {messages.length === 0 ? (
                      <p className="py-8 text-center text-body-sm text-muted-foreground">
                        {t('noMessagesYet')}
                      </p>
                    ) : (
                      (() => {
                        const lastMineId =
                          [...messages].reverse().find((item) => item.senderKind === 'buyer')?.id ??
                          null;
                        const seenByOther = Boolean(
                          lastMineId &&
                            activeThread?.otherPartyLastReadMessageId &&
                            activeThread.otherPartyLastReadMessageId >= lastMineId,
                        );
                        return messages.map((m) => {
                          const isMine = m.senderKind === 'buyer';
                          const isSystem = m.senderKind === 'system';
                          const showSeen = isMine && seenByOther && m.id === lastMineId;
                          if (isSystem)
                            return <SystemLine key={m.id} message={m} locale={locale} />;
                          return (
                            <div
                              key={m.id}
                              className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                            >
                              <div
                                className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-body-sm ${
                                  isMine
                                    ? 'bg-primary text-primary-foreground'
                                    : 'bg-muted text-foreground'
                                }`}
                              >
                                {m.product ? (
                                  <Link
                                    href={`/${locale}/p/${encodeURIComponent(m.product.slug)}`}
                                    className="mb-2 flex items-center gap-2.5 rounded border border-border bg-background/90 p-2 text-foreground hover:bg-muted"
                                    data-testid="message-product-card"
                                  >
                                    {m.product.imageUrl ? (
                                      <img
                                        src={m.product.imageUrl}
                                        alt={m.product.title}
                                        className="h-12 w-12 shrink-0 rounded object-cover"
                                      />
                                    ) : null}
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-caption font-semibold">
                                        {m.product.title}
                                      </p>
                                      {m.product.priceMinor !== null && m.product.currency ? (
                                        <p className="text-caption text-muted-foreground">
                                          {formatMoney(
                                            m.product.priceMinor,
                                            m.product.currency,
                                            locale,
                                          )}
                                        </p>
                                      ) : null}
                                    </div>
                                  </Link>
                                ) : null}
                                {m.body ? (
                                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                                ) : null}
                                {m.attachments.length > 0 ? (
                                  <div className="mt-2 space-y-1.5">
                                    {m.attachments.map((att) =>
                                      att.mime === 'application/pdf' ? (
                                        <a
                                          key={att.id}
                                          href={att.viewUrl}
                                          className="flex min-h-11 items-center gap-1.5 text-caption underline"
                                        >
                                          <FileText
                                            className="h-4 w-4 shrink-0"
                                            aria-hidden="true"
                                          />
                                          <span className="truncate">{att.originalName}</span>
                                        </a>
                                      ) : (
                                        <a
                                          key={att.id}
                                          href={att.viewUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                        >
                                          <img
                                            src={att.viewUrl}
                                            alt={att.originalName}
                                            {...(att.width && att.height
                                              ? { width: att.width, height: att.height }
                                              : {})}
                                            className="h-auto max-h-48 w-auto max-w-full rounded border border-border object-contain"
                                          />
                                        </a>
                                      ),
                                    )}
                                  </div>
                                ) : null}
                              </div>
                              {showSeen ? (
                                <span
                                  className="mt-1 self-end text-caption text-muted-foreground"
                                  data-testid="message-seen"
                                >
                                  {t('seen')}
                                </span>
                              ) : null}
                              {!isMine ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReportingMsgId(m.id);
                                  }}
                                  className="inline-flex min-h-11 items-center gap-1 text-caption text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                >
                                  <Flag className="h-3 w-3" aria-hidden="true" />
                                  <span>{t('reportButton')}</span>
                                </button>
                              ) : null}
                            </div>
                          );
                        });
                      })()
                    )}
                  </>
                )}
              </div>

              {reportingMsgId && selectedId ? (
                <ReportMessagePanel
                  key={reportingMsgId}
                  threadId={selectedId}
                  messageId={reportingMsgId}
                  errorText={errorMessageFor}
                  onClose={() => setReportingMsgId(null)}
                />
              ) : null}

              {/* Composer: not without a conversation to write in */}
              {msgError && !activeThread ? null : (
                <div className="border-t border-border p-3 sm:p-4 space-y-2">
                  {otherTyping ? (
                    <p
                      className="text-caption text-muted-foreground"
                      data-testid="typing-indicator"
                    >
                      {t('typing')}
                    </p>
                  ) : null}
                  {activeThread?.lockedAt ? (
                    <div className="flex items-center gap-2 rounded bg-muted px-3 py-2 text-body-sm text-muted-foreground">
                      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{t('lockedBanner')}</span>
                    </div>
                  ) : activeThread?.blockedBySeller ? (
                    <div
                      className="flex items-center gap-2 rounded bg-muted px-3 py-2 text-body-sm text-muted-foreground"
                      data-testid="thread-blocked-banner"
                    >
                      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{t('errors.blocked')}</span>
                    </div>
                  ) : (
                    <>
                      {files.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {files.map((file, idx) => (
                            <span
                              key={`${file.name}-${idx}`}
                              className="inline-flex items-center gap-1.5 rounded border border-border bg-muted/40 px-2.5 py-1 text-caption"
                            >
                              <span className="max-w-36 truncate">{file.name}</span>
                              <button
                                type="button"
                                aria-label={t('removeFile')}
                                onClick={() =>
                                  updateDraft(selectedId, (d) => ({
                                    ...d,
                                    files: d.files.filter((_, i) => i !== idx),
                                  }))
                                }
                                className="-my-1 -mr-2.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded hover:bg-muted"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {sendError ? (
                        <p className="text-body-sm text-destructive" role="alert">
                          {sendError}
                        </p>
                      ) : null}

                      <div className="flex items-end gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                          className="hidden"
                          onChange={(e) => handleFilePick(e.target.files)}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11 min-w-11 px-3"
                          aria-label={t('attachFiles')}
                          disabled={sending || files.length >= MESSAGE_MAX_ATTACHMENTS}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <Paperclip className="h-4 w-4" />
                        </Button>
                        <textarea
                          value={body}
                          readOnly={sending}
                          onChange={(e) => {
                            const text = e.target.value;
                            updateDraft(selectedId, (d) => ({ ...d, body: text }));
                            if (socketConnected && selectedId && socketRef.current) {
                              const now = Date.now();
                              if (now - lastTypingEmitRef.current >= TYPING_EMIT_THROTTLE_MS) {
                                lastTypingEmitRef.current = now;
                                socketRef.current.emit('thread:typing', { threadId: selectedId });
                              }
                            }
                          }}
                          placeholder={t('composerPlaceholder')}
                          rows={2}
                          aria-label={t('composerLabel')}
                          className="min-h-11 flex-1 resize-none rounded-control border border-border bg-background px-3 py-2 text-body-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        />
                        <Button
                          type="button"
                          className="min-h-11 min-w-11 px-4"
                          disabled={sending || (!body.trim() && files.length === 0)}
                          onClick={() => void handleSend()}
                        >
                          {sending ? (
                            <Spinner className="mr-1.5 h-4 w-4" />
                          ) : (
                            <Send className="mr-1.5 h-4 w-4" />
                          )}
                          {t('send')}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </Surface>
          )}
        </div>
      </div>
    </div>
  );
}
