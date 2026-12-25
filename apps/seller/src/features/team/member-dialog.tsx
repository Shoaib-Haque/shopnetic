'use client';

import { useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  SELLER_MEMBER_PERMISSIONS,
  SELLER_MEMBER_ROLES,
  SELLER_MEMBER_ROLE_PRESETS,
  SELLER_TEAM_INVITE_DAYS,
  sellerMemberRoleSchema,
  sellerTeamInviteRequestSchema,
  type SellerMemberPermission,
  type SellerMemberRole,
  type SellerTeamMember,
} from '@shopnetic/contracts';
import {
  Button,
  Checkbox,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@shopnetic/ui';
import type { TeamErrorKey } from './team-api';
import { permissionLabelKey } from './team-labels';

export interface MemberFormValues {
  email: string;
  role: SellerMemberRole;
  permissions: SellerMemberPermission[];
}

/** Invite somebody, or change the role and access of `member`. Mount it with a new key per person. */
export function MemberDialog({
  open,
  member,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  member: SellerTeamMember | null;
  busy: boolean;
  error: TeamErrorKey | null;
  onClose: () => void;
  onSubmit: (values: MemberFormValues) => void;
}) {
  const t = useTranslations('team');
  const id = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<SellerMemberRole>(member?.role ?? 'orders');
  const [ticks, setTicks] = useState<ReadonlySet<SellerMemberPermission>>(
    () => new Set(member?.permissions ?? SELLER_MEMBER_ROLE_PRESETS.orders),
  );
  const [tried, setTried] = useState(false);

  const emailOk =
    member !== null || sellerTeamInviteRequestSchema.shape.email.safeParse(email).success;
  const ticksOk = ticks.size > 0;

  function submit(e: FormEvent): void {
    e.preventDefault();
    setTried(true);
    if (busy || !emailOk || !ticksOk) return;
    onSubmit({
      email: email.trim(),
      role,
      permissions: SELLER_MEMBER_PERMISSIONS.filter((p) => ticks.has(p)),
    });
  }

  return (
    <Modal open={open} onOpenChange={(next) => (!next && !busy ? onClose() : undefined)}>
      <ModalContent size="md" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>{member ? t('edit.title') : t('invite.title')}</ModalTitle>
          <ModalDescription className="break-words">
            {member
              ? t('edit.body', { email: member.email })
              : t('invite.body', { days: SELLER_TEAM_INVITE_DAYS })}
          </ModalDescription>
        </ModalHeader>
        <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <ModalBody className="space-y-4">
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {t(`errors.${error}`)}
              </p>
            ) : null}
            {member ? null : (
              <Field
                label={t('invite.email')}
                htmlFor={`${id}-email`}
                error={tried && !emailOk ? t('invite.emailInvalid') : undefined}
              >
                <Input
                  id={`${id}-email`}
                  type="email"
                  autoComplete="off"
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  invalid={tried && !emailOk}
                  disabled={busy}
                  className="min-h-11"
                />
              </Field>
            )}
            <Field label={t('role')} htmlFor={`${id}-role`} hint={t(`roleHints.${role}`)}>
              <Select
                value={role}
                disabled={busy}
                onValueChange={(value) => {
                  const next = sellerMemberRoleSchema.safeParse(value);
                  if (!next.success) return;
                  setRole(next.data);
                  setTicks(new Set(SELLER_MEMBER_ROLE_PRESETS[next.data]));
                }}
              >
                <SelectTrigger id={`${id}-role`} className="min-h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SELLER_MEMBER_ROLES.map((r) => (
                    <SelectItem key={r} value={r}>
                      {t(`roles.${r}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <fieldset className="space-y-1" disabled={busy}>
              <legend className="text-sm font-medium text-foreground">{t('access')}</legend>
              <p className="text-xs text-muted-foreground">{t('accessHint')}</p>
              <div className="grid gap-x-4 sm:grid-cols-2">
                {SELLER_MEMBER_PERMISSIONS.map((p) => (
                  <label
                    key={p}
                    htmlFor={`${id}-${p}`}
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-foreground"
                  >
                    <Checkbox
                      id={`${id}-${p}`}
                      checked={ticks.has(p)}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        setTicks((prev) => {
                          const next = new Set(prev);
                          if (checked === true) next.add(p);
                          else next.delete(p);
                          return next;
                        })
                      }
                    />
                    {t(permissionLabelKey(p))}
                  </label>
                ))}
              </div>
              {ticksOk ? null : (
                <p role="alert" className="text-xs text-destructive">
                  {t('accessRequired')}
                </p>
              )}
            </fieldset>
          </ModalBody>
          <ModalFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={busy}
              className="min-h-11"
            >
              {t('cancel')}
            </Button>
            <Button type="submit" loading={busy} disabled={busy || !ticksOk} className="min-h-11">
              {member ? t('edit.submit') : t('invite.submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
