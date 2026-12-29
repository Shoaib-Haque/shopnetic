'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { MoreHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { StaffAccount, StaffRole } from '@shopnetic/contracts';
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  ScrollToTopButton,
  SearchInput,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  notify,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type StatusTone,
} from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import { FormModal } from '@/components/crud/form-modal';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { useScrollLoad } from '@/components/crud/use-scroll-load';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useHighlightTarget } from '@/hooks/use-highlight-target';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { capForMessage } from '@/lib/format';
import { AdminApiError } from '@/features/admin-api/client';
import { staffErrorKey } from '@/features/staff-auth/error-copy';
import {
  activateStaff,
  changeStaffRole,
  deprovisionStaff,
  getStaffAccount,
  listStaff,
  resetStaffTotp,
} from '../api';

const ROLES: StaffRole[] = ['DELIVERY_STAFF', 'SERVICE_ADMIN', 'ADMIN', 'SUPER_ADMIN'];
const STATUS_TONE: Record<StaffAccount['status'], StatusTone> = {
  active: 'success',
  locked: 'warning',
  disabled: 'danger',
  anonymized: 'neutral',
};

/** A confirm-style action (activate / reset-totp / deprovision) — same shape,
 * different copy + call, so one piece of state and one dialog covers all
 * three. "activate" covers both unlock (from `locked`) and reactivate (from
 * `disabled`) — `account.status`, captured when the menu was opened, decides
 * which copy to show. */
type PendingConfirm = { kind: 'activate' | 'resetTotp' | 'deprovision'; account: StaffAccount };

export function StaffList({ currentEmail }: { currentEmail: string }) {
  const t = useTranslations('staff');
  const tCommon = useTranslations('admin');
  const [roleTarget, setRoleTarget] = useState<StaffAccount | null>(null);
  const [roleChoice, setRoleChoice] = useState<StaffRole>('ADMIN');
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [busy, setBusy] = useState(false);

  const searchParams = useSearchParams();
  // A deep link from Audit Log's Target column — `?highlight=accountId` —
  // read once at mount, same pattern as Category List's own highlight/status
  // sync. No separate cleanup call is needed to strip it back out: the q-sync
  // effect below doesn't know about `highlight`, so it naturally drops out of
  // the URL the first time that effect runs (same reasoning Category List's
  // own version of this comment gives).
  const [highlightId] = useState(() => searchParams.get('highlight'));
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const debouncedQ = useDebouncedSearch(q);
  useUrlParamsSync({ q: debouncedQ });

  const fetchPage = useCallback(
    (cursor: string | undefined) =>
      listStaff({
        ...(debouncedQ ? { q: debouncedQ } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 30,
      }).then((page) => ({
        items: page.accounts,
        nextCursor: page.nextCursor,
      })),
    [debouncedQ],
  );

  const {
    items: accounts,
    setItems: setAccounts,
    loading,
    loadingMore,
    loadError,
    loadErrorStatus,
    hasMore,
    sentinelRef,
    retry,
    loadMore,
  } = useScrollLoad<StaffAccount>(fetchPage, [debouncedQ]);

  // deep link from Audit Log's Target column — a direct fetch by id, not a
  // page-walk (`useHighlightTarget`'s own doc comment has the full
  // reasoning). No tab to land on (Staff has no archived view). Always
  // pinned as the first row of the real list below (never spliced into
  // `accounts`) — consistent regardless of whether it happened to already
  // be loaded, told directly not to make this a separate section.
  const [highlighted, setHighlighted] = useHighlightTarget<StaffAccount>({
    targetId: highlightId,
    fetchById: getStaffAccount,
  });

  function applyUpdate(updated: StaffAccount): void {
    setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    // the pinned deep-link row (if this is it) is its own separate state —
    // the patch above never reaches it on its own (`useHighlightTarget`'s
    // own doc comment has the full reasoning). Every Staff mutation
    // (role change, activate, reset-totp, deprovision) funnels through
    // this one function, so this single check covers all of them.
    if (highlighted?.id === updated.id) setHighlighted(updated);
  }

  function reportError(err: unknown): void {
    const code = err instanceof AdminApiError ? err.code : undefined;
    notify.error(t(staffErrorKey(code)));
  }

  async function submitRoleChange(): Promise<void> {
    if (!roleTarget) return;
    // no-op save must not write an audit event or show a "saved" toast for
    // nothing changed — same guard Category's/Brand's form modals already
    // have via react-hook-form's `dirtyFields`; this modal is plain state,
    // so the equivalent check is a direct comparison (the 2026-09-18 fix).
    if (roleTarget.roles[0] === roleChoice) {
      setRoleTarget(null);
      return;
    }
    setBusy(true);
    try {
      const updated = await changeStaffRole(roleTarget.id, roleChoice);
      applyUpdate(updated);
      notify.saved(t('manage.toast.roleChanged', { email: capForMessage(roleTarget.email) }));
      setRoleTarget(null);
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  }

  async function runConfirm(): Promise<void> {
    if (!pendingConfirm) return;
    const { kind, account } = pendingConfirm;
    setBusy(true);
    try {
      const updated = await (kind === 'activate'
        ? activateStaff(account.id)
        : kind === 'resetTotp'
          ? resetStaffTotp(account.id)
          : deprovisionStaff(account.id));
      applyUpdate(updated);
      const toastKey =
        kind === 'activate'
          ? account.status === 'disabled'
            ? 'reactivated'
            : 'unlocked'
          : kind === 'resetTotp'
            ? 'totpReset'
            : 'deprovisioned';
      notify.saved(t(`manage.toast.${toastKey}`, { email: capForMessage(account.email) }));
      setPendingConfirm(null);
    } catch (err) {
      // already active (unlocked/reactivated elsewhere, another tab) — the
      // outcome this action wanted is already true; an error toast would
      // be actively misleading here (the 2026-09-18 fix). `deprovision`/
      // `resetTotp` have no such guard — they no-op harmlessly if repeated,
      // so this only ever fires for `activate`.
      if (kind === 'activate' && err instanceof AdminApiError && err.code === 'VALIDATION_ERROR') {
        notify.info(t('manage.alreadyActive', { email: capForMessage(account.email) }));
        applyUpdate({ ...account, status: 'active' });
        setPendingConfirm(null);
      } else {
        reportError(err);
      }
    } finally {
      setBusy(false);
    }
  }

  function renderMenu(account: StaffAccount): ReactNode {
    const isSelf = account.email === currentEmail;
    const isAnonymized = account.status === 'anonymized';
    return (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger
              aria-label={tCommon('actions.more')}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{tCommon('actions.more')}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent>
          <DropdownMenuItem
            disabled={isSelf || isAnonymized}
            onSelect={() => {
              setRoleTarget(account);
              setRoleChoice(account.roles[0] ?? 'ADMIN');
            }}
          >
            {t('manage.actions.changeRole')}
          </DropdownMenuItem>
          {(account.status === 'locked' || account.status === 'disabled') && (
            <DropdownMenuItem
              disabled={isAnonymized}
              onSelect={() => setPendingConfirm({ kind: 'activate', account })}
            >
              {t(
                account.status === 'disabled'
                  ? 'manage.actions.reactivate'
                  : 'manage.actions.unlock',
              )}
            </DropdownMenuItem>
          )}
          {account.totpEnrolled && (
            <DropdownMenuItem
              disabled={isAnonymized}
              onSelect={() => setPendingConfirm({ kind: 'resetTotp', account })}
            >
              {t('manage.actions.resetTotp')}
            </DropdownMenuItem>
          )}
          {account.status !== 'disabled' && (
            <DropdownMenuItem
              disabled={isSelf || isAnonymized}
              onSelect={() => setPendingConfirm({ kind: 'deprovision', account })}
            >
              {t('manage.actions.deprovision')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function confirmCopyFor(confirm: PendingConfirm): {
    title: string;
    message: string;
    confirm: string;
  } {
    const email = capForMessage(confirm.account.email);
    switch (confirm.kind) {
      case 'activate':
        return confirm.account.status === 'disabled'
          ? {
              title: t('manage.confirmReactivate.title'),
              message: t('manage.confirmReactivate.message', { email }),
              confirm: t('manage.confirmReactivate.confirm'),
            }
          : {
              title: t('manage.confirmUnlock.title'),
              message: t('manage.confirmUnlock.message', { email }),
              confirm: t('manage.confirmUnlock.confirm'),
            };
      case 'resetTotp':
        return {
          title: t('manage.confirmResetTotp.title'),
          message: t('manage.confirmResetTotp.message', { email }),
          confirm: t('manage.confirmResetTotp.confirm'),
        };
      case 'deprovision':
        return {
          title: t('manage.confirmDeprovision.title'),
          message: t('manage.confirmDeprovision.message', { email }),
          confirm: t('manage.confirmDeprovision.confirm'),
        };
    }
  }

  // `spotlight` (a light tint) marks the deep-link target — extracted so
  // the pinned copy (always the first row, see below) and the real list
  // render the exact same shape from one definition.
  const desktopRow = (account: StaffAccount, opts?: { spotlight?: boolean }): ReactNode => {
    const isSelf = account.email === currentEmail;
    return (
      <TableRow
        key={account.id}
        data-staff-row={account.id}
        className={cn('scroll-my-24', opts?.spotlight && 'bg-primary/5')}
      >
        <TableCell>
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate" title={account.email}>
              {account.email}
            </span>
            {isSelf && (
              <span className="shrink-0 text-xs text-muted-foreground">{t('manage.you')}</span>
            )}
          </div>
        </TableCell>
        <TableCell className="hidden truncate lg:table-cell">
          {account.roles.map((role) => t(`invite.roles.${role}`)).join(', ')}
        </TableCell>
        <TableCell>
          <StatusBadge tone={STATUS_TONE[account.status]}>
            {t(`manage.status.${account.status}`)}
          </StatusBadge>
        </TableCell>
        <TableCell className="truncate">
          {account.totpEnrolled ? t('manage.totpEnrolled') : t('manage.totpNotEnrolled')}
        </TableCell>
        <TableCell>{renderMenu(account)}</TableCell>
      </TableRow>
    );
  };

  const mobileCard = (account: StaffAccount, opts?: { spotlight?: boolean }): ReactNode => {
    const isSelf = account.email === currentEmail;
    return (
      <li
        key={account.id}
        data-staff-row={account.id}
        className={cn(
          'flex items-start gap-3 scroll-my-24 px-3 py-3',
          opts?.spotlight && 'bg-primary/5',
        )}
      >
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <span className="truncate font-medium" title={account.email}>
              {account.email}
            </span>
            {isSelf && (
              <span className="shrink-0 text-xs text-muted-foreground">{t('manage.you')}</span>
            )}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span>{account.roles.map((role) => t(`invite.roles.${role}`)).join(', ')}</span>
            <span aria-hidden>·</span>
            <StatusBadge tone={STATUS_TONE[account.status]}>
              {t(`manage.status.${account.status}`)}
            </StatusBadge>
            <span aria-hidden>·</span>
            <span>
              {account.totpEnrolled ? t('manage.totpEnrolled') : t('manage.totpNotEnrolled')}
            </span>
          </p>
        </div>
        <div className="shrink-0">{renderMenu(account)}</div>
      </li>
    );
  };

  const showSpotlight = highlighted !== null;

  return (
    <section className="mb-8">
      <PageHeader title={t('manage.title')} description={t('manage.intro')} />

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput
          value={q}
          onValueChange={setQ}
          onClear={() => setQ('')}
          clearLabel={tCommon('actions.clear')}
          placeholder={t('manage.searchPlaceholder')}
          className="w-full max-w-xs"
        />
      </div>

      {loadError && accounts.length === 0 ? (
        loadErrorStatus === 403 ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {t('errors.noAccess')}
          </p>
        ) : (
          <ScrollLoadError onRetry={retry} />
        )
      ) : loading && !highlighted ? (
        // skipped once the deep-link target is already known, even if the
        // rest of the list hasn't loaded yet — it shows pinned immediately
        // instead of waiting behind the same skeleton as everything else
        // (found live 2026-09-29).
        <ScrollLoadSkeleton />
      ) : accounts.length === 0 && !showSpotlight ? (
        <p className="text-sm text-muted-foreground">
          {debouncedQ ? t('manage.noMatch') : t('manage.empty')}
        </p>
      ) : (
        <>
          {/* desktop: full table (G7 — data tables, responsive by priority) */}
          <div className="hidden rounded-md border border-border md:block">
            <Table className="table-fixed" scrollX={false}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('manage.cols.email')}</TableHead>
                  <TableHead className="hidden w-36 lg:table-cell">
                    {t('manage.cols.role')}
                  </TableHead>
                  <TableHead className="w-28">{t('manage.cols.status')}</TableHead>
                  <TableHead className="w-36">{t('manage.cols.totp')}</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {highlighted && desktopRow(highlighted, { spotlight: true })}
                {accounts
                  .filter((account) => account.id !== highlighted?.id)
                  .map((account) => desktopRow(account))}
              </TableBody>
            </Table>
          </div>
          {/* mobile: one card per account — label + secondary fields on a
              muted sub-line + the same menu as the primary action (G7). */}
          <ul className="divide-y divide-border rounded-md border border-border md:hidden">
            {highlighted && mobileCard(highlighted, { spotlight: true })}
            {accounts
              .filter((account) => account.id !== highlighted?.id)
              .map((account) => mobileCard(account))}
          </ul>
        </>
      )}

      {!loading && accounts.length > 0 && (
        <ScrollLoadFooter
          hasMore={hasMore}
          loadingMore={loadingMore}
          loadError={loadError}
          sentinelRef={sentinelRef}
          onRetry={loadMore}
        />
      )}

      <FormModal
        open={roleTarget !== null}
        onOpenChange={(open) => !open && setRoleTarget(null)}
        title={t('manage.roleModal.title')}
        description={
          roleTarget
            ? t('manage.roleModal.description', { email: capForMessage(roleTarget.email) })
            : ''
        }
        submitLabel={t('manage.roleModal.submit')}
        submitting={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void submitRoleChange();
        }}
      >
        <Field label={t('manage.cols.role')} htmlFor="staff-role-choice">
          <Select value={roleChoice} onValueChange={(val) => setRoleChoice(val as StaffRole)}>
            <SelectTrigger id="staff-role-choice" aria-label={t('manage.cols.role')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLES.map((role) => (
                <SelectItem key={role} value={role}>
                  {t(`invite.roles.${role}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </FormModal>

      {pendingConfirm && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setPendingConfirm(null)}
          title={confirmCopyFor(pendingConfirm).title}
          message={confirmCopyFor(pendingConfirm).message}
          confirmLabel={confirmCopyFor(pendingConfirm).confirm}
          cancelLabel={tCommon('actions.cancel')}
          onConfirm={() => void runConfirm()}
          loading={busy}
          tone={pendingConfirm.kind === 'deprovision' ? 'danger' : 'primary'}
        />
      )}

      <ScrollToTopButton label={tCommon('actions.backToTop')} />
    </section>
  );
}
