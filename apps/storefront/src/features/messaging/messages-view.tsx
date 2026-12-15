'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ArrowLeft,
  BellOff,
  Bell,
  FileText,
  Lock,
  MessageSquare,
  Paperclip,
  Send,
  X,
} from 'lucide-react';
import {
  formatMoney,
  MESSAGE_ATTACHMENT_MAX_BYTES_CONTRACT,
  MESSAGE_BODY_MAX,
  MESSAGE_MAX_ATTACHMENTS,
  type MessageView,
  type ThreadListItem,
} from '@shopnetic/contracts';
import { Button, Spinner, StatusBadge, Surface } from '@shopnetic/ui';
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

const THREAD_POLL_MS = 15_000;
const LIST_POLL_MS = 60_000;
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
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(initialThreadId ?? null);
  const [activeThread, setActiveThread] = useState<ThreadListItem | null>(null);
  const [messages, setMessages] = useState<MessageView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [msgLoading, setMsgLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [msgError, setMsgError] = useState<string | null>(null);

  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [muting, setMuting] = useState(false);
  const sendInFlightRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
      if (!silent) {
        setListLoading(true);
        setListError(null);
      }
      try {
        const res = await listBuyerThreads();
        setThreads(res.items);
        setListError(null);
      } catch (err) {
        if (!silent) {
          setListError(errorMessageFor(err));
        }
      } finally {
        if (!silent) {
          setListLoading(false);
        }
      }
    },
    [errorMessageFor],
  );

  const loadMessages = useCallback(
    async (threadId: string, silent = false) => {
      if (!silent) {
        setMsgLoading(true);
        setMsgError(null);
        setMessages([]);
        setNextCursor(null);
      }
      try {
        const res = await listBuyerMessages(threadId);
        // API returns newest first; UI displays oldest->newest (newest at bottom)
        const ordered = [...res.items].reverse();
        setMessages(ordered);
        setNextCursor(res.nextCursor);
        if (res.thread) {
          setActiveThread(res.thread);
        }
        setMsgError(null);
        const newest = res.items[0];
        if (newest && (res.thread?.unreadCount ?? 0) > 0) {
          await markBuyerThreadRead(threadId, newest.id).catch(() => {});
          setThreads((prev) =>
            prev.map((item) => (item.id === threadId ? { ...item, unreadCount: 0 } : item)),
          );
        }
      } catch (err) {
        if (!silent) {
          setMsgError(errorMessageFor(err));
        }
      } finally {
        if (!silent) {
          setMsgLoading(false);
        }
      }
    },
    [errorMessageFor],
  );

  useEffect(() => {
    void loadThreads(false);
  }, [loadThreads]);

  useEffect(() => {
    if (!selectedId) {
      setActiveThread(null);
      setMessages([]);
      return;
    }
    void loadMessages(selectedId, false);
  }, [selectedId, loadMessages]);

  // MS-T14 polling: open thread every 15s, list every 60s; pause while tab is hidden
  useEffect(() => {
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
  }, [selectedId, loadThreads, loadMessages]);

  async function handleLoadOlder() {
    if (!selectedId || !nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await listBuyerMessages(selectedId, nextCursor);
      const olderOrdered = [...res.items].reverse();
      setMessages((prev) => [...olderOrdered, ...prev]);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setMsgError(errorMessageFor(err));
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
    setFiles(next);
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

    sendInFlightRef.current = true;
    setSending(true);
    setSendError(null);

    try {
      const uploadedKeys: string[] = [];
      for (const file of files) {
        const { uploadUrl, fileKey } = await requestBuyerMessageUploadUrl(
          selectedId,
          file.name,
          file.type || 'application/octet-stream',
        );
        await uploadFileToSignedUrl(uploadUrl, file);
        uploadedKeys.push(fileKey);
      }

      const created = await sendBuyerMessage(selectedId, {
        ...(trimmed ? { body: trimmed } : {}),
        ...(uploadedKeys.length > 0 ? { attachmentKeys: uploadedKeys } : {}),
      });

      setMessages((prev) => [...prev, created]);
      setBody('');
      setFiles([]);
      setThreads((prev) =>
        prev.map((item) =>
          item.id === selectedId
            ? {
                ...item,
                lastMessageAt: created.createdAt,
                lastMessagePreview: created.body ?? item.lastMessagePreview,
              }
            : item,
        ),
      );
    } catch (err) {
      // Keep typed text and chosen files on any failure
      setSendError(errorMessageFor(err));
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
                    onClick={() => setSelectedId(thread.id)}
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
                    {thread.lastMessagePreview ? (
                      <p className="truncate text-caption text-muted-foreground">
                        {thread.lastMessagePreview}
                      </p>
                    ) : null}
                  </button>
                );
              })
            )}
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
            <Surface variant="raised" className="flex min-h-[32rem] flex-col overflow-hidden">
              {/* Header + order card */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3 sm:p-4">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 min-w-11 px-2 md:hidden"
                    aria-label={t('back')}
                    onClick={() => setSelectedId(null)}
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </Button>
                  <div>
                    <p className="font-semibold text-foreground">
                      {activeThread?.otherPartyName ?? t('loadingThread')}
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
              </div>

              {/* Messages */}
              <div
                className="flex-1 space-y-3 overflow-y-auto p-3 sm:p-4"
                onScroll={(e) => {
                  if (
                    e.currentTarget.scrollTop <= 24 &&
                    nextCursor &&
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
                      messages.map((m) => {
                        const isMine = m.senderKind === 'buyer';
                        const isSystem = m.senderKind === 'system';
                        if (isSystem) {
                          return (
                            <div
                              key={m.id}
                              className="mx-auto max-w-md rounded bg-muted/60 px-3 py-1.5 text-center text-caption text-muted-foreground"
                            >
                              {m.body ?? m.systemKind}
                            </div>
                          );
                        }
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
                                  href={`/${locale}/products/${encodeURIComponent(m.product.slug)}`}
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
                                        className="flex items-center gap-1.5 text-caption underline"
                                      >
                                        <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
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
                                          className="max-h-48 rounded border border-border object-contain"
                                        />
                                      </a>
                                    ),
                                  )}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </>
                )}
              </div>

              {/* Composer */}
              <div className="border-t border-border p-3 sm:p-4 space-y-2">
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
                              onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded hover:bg-muted"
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
                        onChange={(e) => setBody(e.target.value)}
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
            </Surface>
          )}
        </div>
      </div>
    </div>
  );
}
