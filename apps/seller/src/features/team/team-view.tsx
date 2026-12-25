'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { UserPlus, Users } from 'lucide-react';
import {
  SELLER_MEMBER_ROLE_PRESETS,
  type SellerTeam,
  type SellerTeamInvite,
  type SellerTeamMember,
} from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Skeleton,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import { MemberDialog, type MemberFormValues } from './member-dialog';
import { TeamActivity } from './team-activity';
import {
  TeamApiError,
  cancelInvite,
  fetchTeam,
  inviteMember,
  removeMember,
  resendInvite,
  teamErrorKey,
  updateMember,
  type TeamErrorKey,
} from './team-api';
import { permissionLabelKey } from './team-labels';

type Asking =
  | { kind: 'remove'; member: SellerTeamMember }
  | { kind: 'cancel'; invite: SellerTeamInvite };

/** Settings → Team (plan/53 SD6), owner only. */
export function TeamView({
  locale,
  initialTeam,
  canGrant,
}: {
  locale: string;
  /** null: could not be read on the server, the page reads it itself. */
  initialTeam: SellerTeam | null;
  /** False while the shop is suspended: only looking and taking access away (SD-T41). */
  canGrant: boolean;
}) {
  const t = useTranslations('team');
  const format = useFormatter();
  const [team, setTeam] = useState(initialTeam);
  const [loadError, setLoadError] = useState<TeamErrorKey | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<TeamErrorKey | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [version, setVersion] = useState(0);
  const running = useRef(false);

  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeZone: 'UTC' });

  /** One change at a time; the answer is the whole team. Returns the error key, or null. */
  async function run(
    key: string,
    call: () => Promise<SellerTeam>,
    done?: string,
  ): Promise<TeamErrorKey | null> {
    if (running.current) return null;
    running.current = true;
    setBusyKey(key);
    try {
      setTeam(await call());
      setLoadError(null);
      setVersion((v) => v + 1);
      if (done) notify.saved(done);
      return null;
    } catch (err: unknown) {
      // Somebody else was faster: show the team as it is now.
      if (err instanceof TeamApiError && (err.status === 409 || err.status === 404)) {
        const fresh = await fetchTeam().catch(() => null);
        if (fresh) setTeam(fresh);
      }
      return teamErrorKey(err);
    } finally {
      running.current = false;
      setBusyKey(null);
    }
  }

  async function reload(): Promise<void> {
    setLoadError(await run('load', fetchTeam));
  }

  // An access token that just ran out leaves the server without the team (the BFF renews it).
  useEffect(() => {
    if (initialTeam === null) void reload();
    // Once, on arrival.
  }, []);

  async function submit(values: MemberFormValues): Promise<void> {
    setFormError(null);
    const target = editing;
    const error = target
      ? await run(
          'form',
          () =>
            updateMember(target.id, {
              role: values.role,
              permissions: values.permissions,
              expectedUpdatedAt: target.updatedAt,
            }),
          t('edit.done', { email: target.email }),
        )
      : await run('form', () => inviteMember(values), t('invite.done', { email: values.email }));
    if (error === null) {
      setInviting(false);
      setEditingId(null);
    } else if (error === 'gone') {
      setEditingId(null);
      notify.error(t('errors.gone'), 5000);
    } else setFormError(error);
  }

  async function confirmAsked(): Promise<void> {
    if (!asking) return;
    const error =
      asking.kind === 'remove'
        ? await run(
            'ask',
            () => removeMember(asking.member.id),
            t('remove.done', { email: asking.member.email }),
          )
        : await run('ask', () => cancelInvite(asking.invite.id), t('cancelInvite.done'));
    if (error === null || error === 'gone') setAsking(null);
    if (error) notify.error(t(`errors.${error}`), 5000);
  }

  async function resend(invite: SellerTeamInvite): Promise<void> {
    const error = await run(
      `resend-${invite.id}`,
      () => resendInvite(invite.id),
      t('invite.done', { email: invite.email }),
    );
    if (error) notify.error(t(`errors.${error}`), 5000);
  }

  const editing = team?.members.find((m) => m.id === editingId) ?? null;
  const used = team ? team.members.length + team.invites.filter((i) => !i.expired).length : 0;
  const full = team !== null && used >= team.maxMembers;
  const busy = busyKey !== null;

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6">
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <Users className="h-6 w-6 text-primary" aria-hidden />
            {t('title')}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {team && canGrant ? (
          <Button
            className="min-h-11 shrink-0 gap-2"
            disabled={busy || full}
            onClick={() => {
              setFormError(null);
              setInviting(true);
            }}
          >
            <UserPlus className="h-4 w-4" aria-hidden />
            {t('invite.open')}
          </Button>
        ) : null}
      </div>

      {canGrant ? null : (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-foreground"
        >
          {t('suspendedNote')}
        </p>
      )}

      {team === null && loadError === null ? (
        <div role="status" aria-label={t('loading')} className="space-y-3">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-36 w-full rounded-lg" />
        </div>
      ) : team === null ? (
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-border p-6 text-center text-sm"
        >
          <p className="text-destructive">{t(`errors.${loadError ?? 'generic'}`)}</p>
          <Button
            variant="outline"
            className="min-h-11"
            loading={busy}
            disabled={busy}
            onClick={() => void reload()}
          >
            {t('retry')}
          </Button>
        </div>
      ) : (
        <>
          <section aria-labelledby="team-members" className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="team-members" className="text-lg font-semibold">
                {t('members')}
              </h2>
              <p className="text-sm text-muted-foreground" data-testid="team-count">
                {t('count', { used, max: team.maxMembers })}
              </p>
            </div>
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              <li className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <span className="min-w-0 break-all font-medium">{team.ownerEmail}</span>
                <StatusBadge tone="success">{t('owner')}</StatusBadge>
              </li>
              {team.members.map((m) => (
                <li
                  key={m.id}
                  data-testid="team-member"
                  className="flex flex-col gap-3 p-4 text-sm sm:flex-row sm:items-start sm:justify-between"
                >
                  <PersonAccess
                    email={m.email}
                    role={m.role}
                    permissions={m.permissions}
                    note={t('joined', { date: date(m.joinedAt) })}
                  />
                  <div className="flex shrink-0 gap-2">
                    {canGrant ? (
                      <Button
                        variant="outline"
                        className="min-h-11"
                        disabled={busy}
                        aria-label={t('edit.openNamed', { email: m.email })}
                        onClick={() => {
                          setFormError(null);
                          setEditingId(m.id);
                        }}
                      >
                        {t('edit.open')}
                      </Button>
                    ) : null}
                    <Button
                      variant="outline"
                      className="min-h-11 text-destructive hover:text-destructive"
                      disabled={busy}
                      aria-label={t('remove.openNamed', { email: m.email })}
                      onClick={() => setAsking({ kind: 'remove', member: m })}
                    >
                      {t('remove.open')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            {team.members.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noMembers')}</p>
            ) : null}
            {full && canGrant ? (
              <p role="status" className="text-sm text-muted-foreground">
                {t('errors.full')}
              </p>
            ) : null}
          </section>

          {team.invites.length > 0 ? (
            <section aria-labelledby="team-invites" className="space-y-3">
              <h2 id="team-invites" className="text-lg font-semibold">
                {t('openInvites')}
              </h2>
              <ul className="divide-y divide-border rounded-lg border border-border bg-card">
                {team.invites.map((i) => (
                  <li
                    key={i.id}
                    data-testid="team-invite"
                    className="flex flex-col gap-3 p-4 text-sm sm:flex-row sm:items-start sm:justify-between"
                  >
                    <PersonAccess
                      email={i.email}
                      role={i.role}
                      permissions={i.permissions}
                      expired={i.expired}
                      note={t(i.expired ? 'expiredOn' : 'expiresOn', { date: date(i.expiresAt) })}
                    />
                    <div className="flex shrink-0 gap-2">
                      {canGrant ? (
                        <Button
                          variant="outline"
                          className="min-h-11"
                          disabled={busy}
                          loading={busyKey === `resend-${i.id}`}
                          aria-label={t('invite.resendNamed', { email: i.email })}
                          onClick={() => void resend(i)}
                        >
                          {t('invite.resend')}
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        className="min-h-11"
                        disabled={busy}
                        aria-label={t('cancelInvite.openNamed', { email: i.email })}
                        onClick={() => setAsking({ kind: 'cancel', invite: i })}
                      >
                        {t('cancelInvite.open')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      <TeamActivity locale={locale} version={version} />

      <MemberDialog
        // A new form per opening, and again when the member changed under it (409).
        key={editing ? `${editing.id}-${editing.updatedAt}` : `invite-${inviting}`}
        open={inviting || editing !== null}
        member={editing}
        busy={busyKey === 'form'}
        error={formError}
        onClose={() => {
          setInviting(false);
          setEditingId(null);
        }}
        onSubmit={(values) => void submit(values)}
      />

      <Modal
        open={asking !== null}
        onOpenChange={(open) => (!open && !busy ? setAsking(null) : undefined)}
      >
        <ModalContent size="sm" closeLabel={t('close')}>
          <ModalHeader>
            <ModalTitle>
              {t(asking?.kind === 'cancel' ? 'cancelInvite.title' : 'remove.title')}
            </ModalTitle>
            <ModalDescription className="break-words">
              {asking?.kind === 'cancel'
                ? t('cancelInvite.body', { email: asking.invite.email })
                : t('remove.body', { email: asking?.member.email ?? '' })}
            </ModalDescription>
          </ModalHeader>
          <ModalFooter className="gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={() => setAsking(null)}
            >
              {t('keep')}
            </Button>
            <Button
              variant="destructive"
              className="min-h-11"
              loading={busyKey === 'ask'}
              disabled={busy}
              onClick={() => void confirmAsked()}
            >
              {t(asking?.kind === 'cancel' ? 'cancelInvite.confirm' : 'remove.confirm')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}

function PersonAccess({
  email,
  role,
  permissions,
  note,
  expired = false,
}: Pick<SellerTeamMember, 'email' | 'role' | 'permissions'> & { note: string; expired?: boolean }) {
  const t = useTranslations('team');
  const preset = SELLER_MEMBER_ROLE_PRESETS[role];
  const isPreset =
    preset.length === permissions.length && preset.every((p) => permissions.includes(p));
  return (
    <div className="min-w-0 space-y-1">
      <p className="flex flex-wrap items-center gap-2">
        <span className="break-all font-medium">{email}</span>
        <StatusBadge tone="neutral">{t(`roles.${role}`)}</StatusBadge>
        {isPreset ? null : <StatusBadge tone="neutral">{t('changedAccess')}</StatusBadge>}
        {expired ? <StatusBadge tone="warning">{t('expired')}</StatusBadge> : null}
      </p>
      <p className="text-xs text-muted-foreground">
        {permissions.map((p) => t(permissionLabelKey(p))).join(' · ')}
      </p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
