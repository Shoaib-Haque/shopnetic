'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  FileText,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatMoney,
  MAX_SAVED_REPLIES,
  MESSAGE_ATTACHMENT_MAX_BYTES_CONTRACT,
  MESSAGE_BODY_MAX,
  MESSAGE_MAX_ATTACHMENTS,
  SAVED_REPLY_TEXT_MAX,
  type MessageView,
  type SavedReplyDto,
  type SellerThreadTab,
  type ThreadListItem,
} from '@shopnetic/contracts';
import { Button, Input, Spinner, StatusBadge, Surface, notify } from '@shopnetic/ui';
import {
  SellerMessagingClientError,
  blockBuyer,
  createSavedReply,
  deleteSavedReply,
  listSavedReplies,
  listSellerMessages,
  listSellerThreads,
  markSellerThreadRead,
  reorderSavedReplies,
  requestSellerMessageUploadUrl,
  sendSellerMessage,
  unblockBuyer,
  uploadSellerFileToSignedUrl,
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

export interface SellerMessagesViewProps {
  locale: string;
  initialThreadId?: string | undefined;
}

export function SellerMessagesView({ locale, initialThreadId }: SellerMessagesViewProps) {
  const t = useTranslations('messaging');
  const [tab, setTab] = useState<SellerThreadTab>('all');
  const [q, setQ] = useState('');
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
  const sendInFlightRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [savedReplies, setSavedReplies] = useState<SavedReplyDto[]>([]);
  const [newReplyText, setNewReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [showManageReplies, setShowManageReplies] = useState(false);
  const [blockingBusy, setBlockingBusy] = useState(false);
  const [threadBlocked, setThreadBlocked] = useState(false);

  const errorMessageFor = useCallback(
    (err: unknown): string => {
      if (err instanceof SellerMessagingClientError) {
        if (err.isOffline) return t('errors.offline');
        switch (err.code) {
          case 'MESSAGING_RESTRICTED':
            return t('errors.restricted');
          case 'THREAD_LOCKED':
            return t('errors.locked');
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
        const res = await listSellerThreads({ tab, ...(q.trim() ? { q: q.trim() } : {}) });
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
    [tab, q, errorMessageFor],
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
        const res = await listSellerMessages(threadId);
        const ordered = [...res.items].reverse();
        setMessages(ordered);
        setNextCursor(res.nextCursor);
        if (res.thread) {
          setActiveThread(res.thread);
          setThreadBlocked(Boolean(res.thread.blockedBySeller));
        }
        setMsgError(null);
        const newest = res.items[0];
        if (newest && (res.thread?.unreadCount ?? 0) > 0) {
          await markSellerThreadRead(threadId, newest.id).catch(() => {});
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

  const loadSavedReplies = useCallback(async () => {
    try {
      const list = await listSavedReplies();
      setSavedReplies(list);
    } catch {
      // Non-blocking for main thread view
    }
  }, []);

  useEffect(() => {
    void loadThreads(false);
  }, [loadThreads]);

  useEffect(() => {
    void loadSavedReplies();
  }, [loadSavedReplies]);

  useEffect(() => {
    if (!selectedId) {
      setActiveThread(null);
      setMessages([]);
      setThreadBlocked(false);
      return;
    }
    const fromList = threads.find((item) => item.id === selectedId);
    if (fromList) {
      setThreadBlocked(Boolean(fromList.blockedBySeller));
    }
    void loadMessages(selectedId, false);
  }, [selectedId, loadMessages]);

  // MS-T14 polling: open thread 15s, list 60s; paused when hidden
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
      const res = await listSellerMessages(selectedId, nextCursor);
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
        const { uploadUrl, fileKey } = await requestSellerMessageUploadUrl(
          selectedId,
          file.name,
          file.type || 'application/octet-stream',
        );
        await uploadSellerFileToSignedUrl(uploadUrl, file);
        uploadedKeys.push(fileKey);
      }

      const created = await sendSellerMessage(selectedId, {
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
      setSendError(errorMessageFor(err));
    } finally {
      sendInFlightRef.current = false;
      setSending(false);
    }
  }

  async function handleAddSavedReply() {
    const trimmed = newReplyText.trim();
    if (!trimmed || replyBusy) return;
    if (savedReplies.length >= MAX_SAVED_REPLIES) {
      setReplyError(t('savedReplies.maxReached'));
      return;
    }
    if (trimmed.length > SAVED_REPLY_TEXT_MAX) {
      setReplyError(t('savedReplies.tooLong'));
      return;
    }
    setReplyBusy(true);
    setReplyError(null);
    try {
      const created = await createSavedReply(trimmed);
      setSavedReplies((prev) => [...prev, created]);
      setNewReplyText('');
    } catch (err) {
      setReplyError(errorMessageFor(err));
    } finally {
      setReplyBusy(false);
    }
  }

  async function handleDeleteSavedReply(id: string) {
    if (replyBusy) return;
    setReplyBusy(true);
    setReplyError(null);
    try {
      await deleteSavedReply(id);
      setSavedReplies((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setReplyError(errorMessageFor(err));
    } finally {
      setReplyBusy(false);
    }
  }

  async function handleMoveSavedReply(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= savedReplies.length || replyBusy) return;
    const reordered = [...savedReplies];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return;
    reordered.splice(target, 0, moved);
    setReplyBusy(true);
    setReplyError(null);
    try {
      const updated = await reorderSavedReplies(reordered.map((r) => r.id));
      setSavedReplies(updated);
    } catch (err) {
      setReplyError(errorMessageFor(err));
    } finally {
      setReplyBusy(false);
    }
  }

  const tabs: Array<{ key: SellerThreadTab; label: string }> = [
    { key: 'all', label: t('tabs.all') },
    { key: 'unread', label: t('tabs.unread') },
    { key: 'pre_sale', label: t('tabs.preSale') },
    { key: 'orders', label: t('tabs.orders') },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-3 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => setShowManageReplies((v) => !v)}
        >
          {t('savedReplies.manage')}
        </Button>
      </div>

      {showManageReplies ? (
        <Surface variant="raised" className="space-y-3 p-4" data-testid="saved-replies-panel">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">{t('savedReplies.title')}</h2>
            <span className="text-xs text-muted-foreground">
              {savedReplies.length} / {MAX_SAVED_REPLIES}
            </span>
          </div>
          {replyError ? (
            <p className="text-sm text-destructive" role="alert">
              {replyError}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Input
              value={newReplyText}
              onChange={(e) => setNewReplyText(e.target.value)}
              placeholder={t('savedReplies.placeholder')}
              aria-label={t('savedReplies.inputLabel')}
              className="min-h-11"
            />
            <Button
              type="button"
              className="min-h-11"
              disabled={replyBusy || !newReplyText.trim()}
              onClick={() => void handleAddSavedReply()}
            >
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {t('savedReplies.add')}
            </Button>
          </div>
          {savedReplies.length > 0 ? (
            <ul className="divide-y divide-border rounded border border-border">
              {savedReplies.map((r, idx) => (
                <li key={r.id} className="flex items-center justify-between gap-2 p-2.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">{r.text}</span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-9 min-w-9 px-2"
                      aria-label={t('savedReplies.moveUp')}
                      disabled={replyBusy || idx === 0}
                      onClick={() => void handleMoveSavedReply(idx, -1)}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-9 min-w-9 px-2"
                      aria-label={t('savedReplies.moveDown')}
                      disabled={replyBusy || idx === savedReplies.length - 1}
                      onClick={() => void handleMoveSavedReply(idx, 1)}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-9 min-w-9 px-2 text-destructive"
                      aria-label={t('savedReplies.delete')}
                      disabled={replyBusy}
                      onClick={() => void handleDeleteSavedReply(r.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </Surface>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        {/* Thread list */}
        <div
          className={`space-y-3 md:col-span-4 ${selectedId ? 'hidden md:block' : 'block'}`}
          data-testid="seller-thread-list"
        >
          <div className="flex gap-1.5" role="tablist">
            {tabs.map((item) => (
              <Button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={tab === item.key}
                variant={tab === item.key ? 'primary' : 'outline'}
                className="min-h-10 flex-1 text-xs"
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </Button>
            ))}
          </div>
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchLabel')}
            className="min-h-11"
          />

          <Surface variant="raised" className="divide-y divide-border overflow-hidden">
            {listLoading ? (
              <div className="space-y-3 p-4" data-testid="seller-thread-skeleton">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded bg-muted" />
                ))}
              </div>
            ) : listError ? (
              <div className="space-y-3 p-4 text-center">
                <p className="text-sm text-destructive">{listError}</p>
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
              <div className="space-y-2 p-6 text-center">
                <MessageSquare
                  className="mx-auto h-8 w-8 text-muted-foreground"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-foreground">{t('emptyTitle')}</p>
                <p className="text-xs text-muted-foreground">{t('emptyBody')}</p>
              </div>
            ) : (
              threads.map((thread) => (
                <button
                  key={thread.id}
                  type="button"
                  onClick={() => setSelectedId(thread.id)}
                  className={`flex min-h-11 w-full flex-col gap-1 p-3.5 text-left transition-colors hover:bg-muted/50 ${
                    thread.id === selectedId ? 'bg-muted/60' : ''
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
                    <span className="text-xs text-muted-foreground">
                      {t('orderLabel', { number: thread.orderNumber })}
                    </span>
                  ) : null}
                  {thread.lastMessagePreview ? (
                    <p className="truncate text-xs text-muted-foreground">
                      {thread.lastMessagePreview}
                    </p>
                  ) : null}
                </button>
              ))
            )}
          </Surface>
        </div>

        {/* Thread view */}
        <div
          className={`md:col-span-8 ${selectedId ? 'block' : 'hidden md:block'}`}
          data-testid="seller-thread-view"
        >
          {!selectedId ? (
            <Surface
              variant="raised"
              className="flex min-h-80 items-center justify-center p-8 text-center"
            >
              <p className="text-sm text-muted-foreground">{t('selectThread')}</p>
            </Surface>
          ) : (
            <Surface variant="raised" className="flex min-h-[32rem] flex-col overflow-hidden">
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
                    {activeThread?.orderNumber && activeThread.subOrderId ? (
                      <Link
                        href={`/${locale}/orders/${encodeURIComponent(activeThread.subOrderId)}`}
                        className="text-xs font-medium text-primary hover:underline"
                      >
                        {t('orderLabel', { number: activeThread.orderNumber })}
                      </Link>
                    ) : null}
                  </div>
                </div>
                {activeThread?.kind === 'pre_sale' ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={blockingBusy}
                    onClick={() => {
                      if (!activeThread || blockingBusy) return;
                      setBlockingBusy(true);
                      const op = threadBlocked
                        ? unblockBuyer(activeThread.buyerAccountId)
                        : blockBuyer(activeThread.buyerAccountId);
                      void op
                        .then((res) => {
                          setThreadBlocked(res.blocked);
                          setActiveThread((prev) =>
                            prev ? { ...prev, blockedBySeller: res.blocked } : prev,
                          );
                          setThreads((prev) =>
                            prev.map((item) =>
                              item.buyerAccountId === activeThread.buyerAccountId &&
                              item.kind === 'pre_sale'
                                ? { ...item, blockedBySeller: res.blocked }
                                : item,
                            ),
                          );
                          notify.saved(res.blocked ? t('buyerBlocked') : t('buyerUnblocked'));
                        })
                        .catch((err) => {
                          notify.error(errorMessageFor(err));
                        })
                        .finally(() => setBlockingBusy(false));
                    }}
                  >
                    {blockingBusy ? <Spinner className="mr-1.5 h-4 w-4" /> : null}
                    {threadBlocked ? t('unblockBuyer') : t('blockBuyer')}
                  </Button>
                ) : null}
              </div>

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
                  <div className="space-y-3">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-12 w-2/3 animate-pulse rounded bg-muted" />
                    ))}
                  </div>
                ) : msgError ? (
                  <div className="space-y-2 py-6 text-center">
                    <p className="text-sm text-destructive">{msgError}</p>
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
                    {messages.map((m) => {
                      const isMine = m.senderKind === 'seller';
                      const isSystem = m.senderKind === 'system';
                      if (isSystem) {
                        return (
                          <div
                            key={m.id}
                            className="mx-auto max-w-md rounded bg-muted/60 px-3 py-1.5 text-center text-xs text-muted-foreground"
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
                            className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-sm ${
                              isMine
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-muted text-foreground'
                            }`}
                          >
                            {m.product ? (
                              <div
                                className="mb-2 flex items-center gap-2.5 rounded border border-border bg-background/90 p-2 text-foreground"
                                data-testid="seller-message-product-card"
                              >
                                {m.product.imageUrl ? (
                                  <img
                                    src={m.product.imageUrl}
                                    alt={m.product.title}
                                    className="h-10 w-10 shrink-0 rounded object-cover"
                                  />
                                ) : null}
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-semibold">
                                    {m.product.title}
                                  </p>
                                  {m.product.priceMinor !== null && m.product.currency ? (
                                    <p className="text-xs text-muted-foreground">
                                      {formatMoney(
                                        m.product.priceMinor,
                                        m.product.currency,
                                        locale,
                                      )}
                                    </p>
                                  ) : null}
                                </div>
                              </div>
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
                                      className="flex items-center gap-1.5 text-xs underline"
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
                    })}
                  </>
                )}
              </div>

              <div className="space-y-2 border-t border-border p-3 sm:p-4">
                {activeThread?.lockedAt ? (
                  <div className="flex items-center gap-2 rounded bg-muted px-3 py-2 text-sm text-muted-foreground">
                    <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('lockedBanner')}</span>
                  </div>
                ) : (
                  <>
                    {savedReplies.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {savedReplies.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => setBody((prev) => (prev ? `${prev} ${r.text}` : r.text))}
                            className="max-w-48 truncate rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs text-foreground hover:bg-muted"
                          >
                            {r.text}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    {files.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {files.map((file, idx) => (
                          <span
                            key={`${file.name}-${idx}`}
                            className="inline-flex items-center gap-1.5 rounded border border-border bg-muted/40 px-2.5 py-1 text-xs"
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
                      <p className="text-sm text-destructive" role="alert">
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
                        className="min-h-11 flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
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
