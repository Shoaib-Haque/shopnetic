'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FileText, Lock, Unlock } from 'lucide-react';
import {
  RESTRICTION_REASON_MAX,
  RESTRICTION_REASON_MIN,
  systemLineKey,
  type AdminThreadDetail,
  type MessageView,
} from '@shopnetic/contracts';
import { Button, Input, StatusBadge, Surface, notify, useChatScroll } from '@shopnetic/ui';
import { LocalTime } from '@/features/deliveries/local-time';
import { storageViewHref } from '@/lib/storage-view-url';
import { AccountRestrictionCard } from './account-restriction-card';
import {
  messagingErrorKey,
  setThreadLock,
  viewAttachment,
  viewThread,
  warnParticipant,
} from './messaging-api';

type Busy = 'lock' | 'warn-buyer' | 'warn-seller' | 'older' | `file-${string}`;

/** A conversation as staff see it: read-only text, with lock, warn and restrict (plan/48 MS-T9). */
export function ThreadPanel({
  locale,
  initial,
  reason,
}: {
  locale: string;
  initial: AdminThreadDetail;
  /** What staff gave to open it; older pages and files are audited with the same reason. */
  reason: string | null;
}) {
  const t = useTranslations('adminMessaging');
  const [thread, setThread] = useState(initial.thread);
  const [messages, setMessages] = useState<MessageView[]>(initial.messages);
  const [nextCursor, setNextCursor] = useState(initial.nextCursor);
  const [note, setNote] = useState('');
  const [noteShort, setNoteShort] = useState(false);
  const [busy, setBusy] = useState<Busy | null>(null);
  const busyRef = useRef(false);
  const reported = new Set(initial.reportedMessageIds);
  const reportedIsOlder =
    nextCursor !== null && reported.size > 0 && !messages.some((m) => reported.has(m.id));

  const chatScroll = useChatScroll({
    conversationId: thread.id,
    firstId: messages.at(-1)?.id ?? null,
    lastId: messages[0]?.id ?? null,
    lastIsMine: true,
  });
  const logRef = chatScroll.ref;
  // Staff come for the reported message, so open on it rather than on the newest one.
  useLayoutEffect(() => {
    const log = logRef.current;
    const first = log?.querySelector('[data-testid="reported-message"]');
    if (!log || !first) return;
    log.scrollTop += first.getBoundingClientRect().top - log.getBoundingClientRect().top - 8;
  }, [logRef]);

  async function run(what: Busy, action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(what);
    try {
      await action();
    } catch (err) {
      notify.error(t(`errors.${messagingErrorKey(err)}`));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  /** Lock, unlock and warn all need the note. */
  function withNote(what: Busy, action: (text: string) => Promise<void>) {
    const text = note.trim();
    if (text.length < RESTRICTION_REASON_MIN) {
      setNoteShort(true);
      return;
    }
    void run(what, async () => {
      await action(text);
      setNote('');
    });
  }

  const toggleLock = () =>
    withNote('lock', async (text) => {
      const lock = !thread.lockedAt;
      const state = await setThreadLock(thread.id, lock, text);
      setThread((prev) => ({ ...prev, ...state }));
      notify.saved(t(lock ? 'lockedToast' : 'unlockedToast'));
    });

  const warn = (side: 'buyer' | 'seller') =>
    withNote(`warn-${side}`, async (text) => {
      const line = await warnParticipant(thread.id, side, text);
      setMessages((prev) => [line, ...prev]);
      notify.saved(t('warnedToast'));
    });

  const loadOlder = (cursor: string) =>
    run('older', async () => {
      const page = await viewThread(thread.id, reason, cursor);
      setMessages((prev) => [...prev, ...page.messages]);
      setNextCursor(page.nextCursor);
    });

  const openFile = (attachmentId: string) =>
    run(`file-${attachmentId}`, async () => {
      const { url } = await viewAttachment(thread.id, attachmentId, reason);
      window.open(storageViewHref(url), '_blank', 'noopener,noreferrer');
    });

  const senderLabel = (m: MessageView) =>
    m.senderKind === 'buyer'
      ? t('sender.buyer', { name: thread.buyerName })
      : m.senderKind === 'seller'
        ? t('sender.seller', { name: thread.shopName })
        : t('sender.system');

  return (
    <>
      <Surface padding="md" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
          <div className="min-w-0">
            <h2 className="break-words text-sm font-semibold text-foreground">
              {thread.buyerName} · {thread.shopName}
            </h2>
            <p className="break-words text-xs text-muted-foreground">{thread.buyerEmail}</p>
            <p className="text-xs text-muted-foreground">
              {thread.orderNumber
                ? t('orderLabel', { number: thread.orderNumber })
                : t('preSaleLabel')}
            </p>
            {thread.lockedAt && thread.lockedReason ? (
              <p className="break-words text-xs text-muted-foreground">
                {t('lockedReason', { reason: thread.lockedReason })}
              </p>
            ) : null}
          </div>
          {thread.lockedAt ? <StatusBadge tone="danger">{t('lockedBadge')}</StatusBadge> : null}
        </div>

        {reportedIsOlder ? (
          <p className="text-xs text-muted-foreground">{t('reportedIsOlder')}</p>
        ) : null}
        <div
          ref={chatScroll.ref}
          onScroll={chatScroll.onScroll}
          className="max-h-[32rem] space-y-2 overflow-y-auto focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          tabIndex={0}
          role="log"
          aria-label={t('messagesLabel')}
        >
          {nextCursor ? (
            <div className="text-center">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                loading={busy === 'older'}
                disabled={busy !== null}
                onClick={() => void loadOlder(nextCursor)}
              >
                {t('loadOlder')}
              </Button>
            </div>
          ) : null}
          {messages.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('noMessages')}</p>
          ) : null}
          {[...messages].reverse().map((m) => {
            const isReported = reported.has(m.id);
            return (
              <div
                key={m.id}
                data-testid={isReported ? 'reported-message' : 'thread-message'}
                className={`space-y-1 rounded-md border p-3 text-sm ${
                  isReported ? 'border-destructive bg-destructive/10' : 'border-border bg-muted/20'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="flex items-center gap-2 font-medium">
                    {senderLabel(m)}
                    {isReported ? (
                      <StatusBadge tone="danger">{t('reportedBadge')}</StatusBadge>
                    ) : null}
                  </span>
                  <LocalTime iso={m.createdAt} locale={locale} />
                </div>
                {m.senderKind === 'system' ? (
                  <p className="text-muted-foreground">
                    {t(`systemLines.${systemLineKey(m.systemKind)}`, {
                      number: m.returnRef?.returnNumber ?? '',
                    })}
                  </p>
                ) : null}
                {m.product ? (
                  <p className="text-muted-foreground">
                    {t('aboutProduct', { title: m.product.title })}
                  </p>
                ) : null}
                {m.body ? (
                  <p className="whitespace-pre-wrap break-words text-foreground">{m.body}</p>
                ) : null}
                {m.attachments.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {m.attachments.map((a) => (
                      <Button
                        key={a.id}
                        type="button"
                        variant="outline"
                        className="min-h-11 max-w-full"
                        loading={busy === `file-${a.id}`}
                        disabled={busy !== null}
                        onClick={() => void openFile(a.id)}
                      >
                        <FileText className="mr-1.5 size-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{t('openFile', { name: a.originalName })}</span>
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          <Input
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setNoteShort(false);
            }}
            maxLength={RESTRICTION_REASON_MAX}
            placeholder={t('actionReasonPlaceholder')}
            aria-label={t('actionReasonLabel')}
            aria-invalid={noteShort}
            className="min-h-11"
          />
          {noteShort ? (
            <p role="alert" className="text-xs text-destructive">
              {t('reasonTooShort', { min: RESTRICTION_REASON_MIN })}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">{t('actionHelp')}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {(['buyer', 'seller'] as const).map((side) => (
              <Button
                key={side}
                type="button"
                variant="outline"
                className="min-h-11"
                loading={busy === `warn-${side}`}
                disabled={busy !== null}
                onClick={() => warn(side)}
              >
                {t(side === 'buyer' ? 'warnBuyer' : 'warnSeller')}
              </Button>
            ))}
            <Button
              type="button"
              className="min-h-11"
              loading={busy === 'lock'}
              disabled={busy !== null}
              onClick={toggleLock}
            >
              {thread.lockedAt ? (
                <Unlock className="mr-1.5 size-4" aria-hidden="true" />
              ) : (
                <Lock className="mr-1.5 size-4" aria-hidden="true" />
              )}
              {t(thread.lockedAt ? 'unlockButton' : 'lockButton')}
            </Button>
          </div>
        </div>
      </Surface>

      <div className="grid gap-4 md:grid-cols-2">
        <AccountRestrictionCard
          accountId={thread.buyerAccountId}
          locale={locale}
          title={t('restriction.titleBuyer')}
          initial={initial.buyerRestriction}
        />
        <AccountRestrictionCard
          accountId={thread.sellerAccountId}
          locale={locale}
          title={t('restriction.titleSeller')}
          initial={initial.sellerRestriction}
        />
      </div>
    </>
  );
}
