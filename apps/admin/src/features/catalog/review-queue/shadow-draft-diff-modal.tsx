'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type {
  ProductShadowDraftDto,
  ReviewShadowDraftRequest,
  ShadowDraftDiffResponse,
} from '@shopnetic/contracts';
import {
  Button,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Spinner,
  StatusBadge,
  toast,
} from '@shopnetic/ui';
import { getShadowDraftDiff, reviewShadowDraft, AdminApiError } from './api';
import { catalogErrorKey } from '@/features/catalog/error-copy';

export type FieldDecision = 'approve' | 'reject' | 'undecided';

export interface ShadowDraftDiffModalProps {
  draft: ProductShadowDraftDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReviewed: (updatedDraft: ProductShadowDraftDto) => void;
}

export function ShadowDraftDiffModal({
  draft,
  open,
  onOpenChange,
  onReviewed,
}: ShadowDraftDiffModalProps) {
  const t = useTranslations('catalog');
  const [diff, setDiff] = useState<ShadowDraftDiffResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [fieldDecisions, setFieldDecisions] = useState<Record<string, FieldDecision>>({});
  const [reviewNote, setReviewNote] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [submittingAction, setSubmittingAction] = useState<'approve' | 'reject' | 'partial' | null>(
    null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rejectionReasonError, setRejectionReasonError] = useState(false);

  // Load diff when modal opens or draft changes
  useEffect(() => {
    if (!open || !draft) {
      setDiff(null);
      setFieldDecisions({});
      setReviewNote('');
      setRejectionReason('');
      setSubmittingAction(null);
      setErrorMsg(null);
      setRejectionReasonError(false);
      return;
    }

    let active = true;
    setLoading(true);
    setErrorMsg(null);

    getShadowDraftDiff(draft.id)
      .then((res) => {
        if (!active) return;
        setDiff(res);
        const initialDecisions: Record<string, FieldDecision> = {};
        for (const item of res.diffs) {
          initialDecisions[item.fieldPath] = 'undecided';
        }
        setFieldDecisions(initialDecisions);
      })
      .catch((err) => {
        if (!active) return;
        const code = err instanceof AdminApiError ? err.code : undefined;
        setErrorMsg(t(catalogErrorKey(code) as Parameters<typeof t>[0]));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, draft?.id, t]);

  const handleSetFieldDecision = (fieldPath: string, decision: FieldDecision) => {
    setFieldDecisions((prev) => ({
      ...prev,
      [fieldPath]: prev[fieldPath] === decision ? 'undecided' : decision,
    }));
  };

  const handleSetAllDecisions = (decision: FieldDecision) => {
    if (!diff) return;
    const next: Record<string, FieldDecision> = {};
    for (const d of diff.diffs) {
      next[d.fieldPath] = decision;
    }
    setFieldDecisions(next);
  };

  const approvedCount = diff
    ? diff.diffs.filter((d) => fieldDecisions[d.fieldPath] === 'approve').length
    : 0;
  const rejectedCount = diff
    ? diff.diffs.filter((d) => fieldDecisions[d.fieldPath] === 'reject').length
    : 0;
  const undecidedCount = diff ? diff.diffs.length - approvedCount - rejectedCount : 0;

  const handleReview = async (action: 'approve' | 'reject' | 'partial') => {
    if (!draft || !diff) return;

    let approvedFields: string[] | undefined;
    let rejectedFields: string[] | undefined;

    if (action === 'approve') {
      approvedFields = diff.diffs.map((d) => d.fieldPath);
      rejectedFields = undefined;
    } else if (action === 'reject') {
      approvedFields = undefined;
      rejectedFields = diff.diffs.map((d) => d.fieldPath);
    } else {
      approvedFields = diff.diffs
        .filter((d) => fieldDecisions[d.fieldPath] === 'approve')
        .map((d) => d.fieldPath);
      rejectedFields = diff.diffs
        .filter((d) => fieldDecisions[d.fieldPath] === 'reject')
        .map((d) => d.fieldPath);

      if (approvedFields.length === 0 && rejectedFields.length === 0) {
        return;
      }
    }

    if (
      (action === 'reject' || (action === 'partial' && (rejectedFields?.length ?? 0) > 0)) &&
      !rejectionReason.trim()
    ) {
      setRejectionReasonError(true);
      return;
    }
    setRejectionReasonError(false);

    setSubmittingAction(action);
    setErrorMsg(null);

    const payload: ReviewShadowDraftRequest = {
      action,
      expectedUpdatedAt: diff.updatedAt,
      ...(reviewNote.trim() ? { reviewNote: reviewNote.trim() } : {}),
      ...(rejectionReason.trim() ? { rejectionReason: rejectionReason.trim() } : {}),
      ...(approvedFields && approvedFields.length > 0 ? { approvedFields } : {}),
      ...(rejectedFields && rejectedFields.length > 0 ? { rejectedFields } : {}),
    };

    try {
      const result = await reviewShadowDraft(draft.id, payload);
      const successMessage =
        action === 'approve'
          ? t('reviewQueue.diffModal.approvedSuccess')
          : action === 'reject'
            ? t('reviewQueue.diffModal.rejectedSuccess')
            : t('reviewQueue.diffModal.partialSuccess');

      toast.success(successMessage);
      onReviewed(result);
      onOpenChange(false);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 409) {
        toast.error(t('reviewQueue.diffModal.conflict'));
        // Reload diff on OCC conflict
        getShadowDraftDiff(draft.id).then((freshDiff) => {
          setDiff(freshDiff);
        });
      } else {
        const code = err instanceof AdminApiError ? err.code : undefined;
        setErrorMsg(t(catalogErrorKey(code) as Parameters<typeof t>[0]));
      }
    } finally {
      setSubmittingAction(null);
    }
  };

  const isPending = draft?.status === 'pending_review';

  function formatValue(val: unknown): string {
    if (val === null || val === undefined) return '—';
    if (typeof val === 'object') {
      try {
        return JSON.stringify(val);
      } catch {
        return String(val);
      }
    }
    return String(val);
  }

  function getTierBadge(tier: 1 | 2 | 3) {
    switch (tier) {
      case 3:
        return (
          <span className="inline-flex items-center rounded-md border border-destructive/20 bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
            {t('reviewQueue.tier.tier3')}
          </span>
        );
      case 2:
        return (
          <span className="inline-flex items-center rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            {t('reviewQueue.tier.tier2')}
          </span>
        );
      case 1:
        return (
          <span className="inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {t('reviewQueue.tier.tier1')}
          </span>
        );
    }
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-4xl max-h-[90vh] flex flex-col">
        <ModalHeader>
          <div className="flex items-center justify-between gap-4 pr-6">
            <div>
              <ModalTitle>{t('reviewQueue.diffModal.title')}</ModalTitle>
              <ModalDescription>{t('reviewQueue.diffModal.description')}</ModalDescription>
            </div>
            {draft && (
              <StatusBadge
                tone={
                  draft.status === 'approved'
                    ? 'success'
                    : draft.status === 'rejected'
                      ? 'danger'
                      : draft.status === 'pending_review'
                        ? 'warning'
                        : 'neutral'
                }
              >
                {t(`reviewQueue.status.${draft.status}`)}
              </StatusBadge>
            )}
          </div>
        </ModalHeader>

        <ModalBody className="flex-1 overflow-y-auto space-y-4 py-2">
          {loading && (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted-foreground">
              <Spinner className="size-6" />
              <p className="text-sm">{t('reviewQueue.diffModal.loadingDiff')}</p>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-md border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
              {errorMsg}
            </div>
          )}

          {!loading && diff && (
            <>
              {/* Product Info Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm">
                <div>
                  <span className="font-medium text-foreground">
                    {diff.productTitle?.['en'] ??
                      diff.productSlug ??
                      t('reviewQueue.diffModal.productFallback')}
                  </span>
                  {diff.productSlug && (
                    <span className="ml-2 font-mono text-xs text-muted-foreground">
                      ({diff.productSlug})
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  <span>
                    {t('reviewQueue.diffModal.proposedBy', {
                      name: diff.proposedByName ?? t('reviewQueue.diffModal.sellerFallback'),
                      date: new Date(diff.proposedAt).toLocaleString(),
                    })}
                  </span>
                </div>
              </div>

              {/* Diffs Table */}
              <div className="rounded-lg border border-border overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-muted/60 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <tr>
                      {isPending && (
                        <th className="w-56 px-3 py-2.5 text-center">
                          <div className="flex items-center justify-center gap-1.5 text-xs font-normal">
                            <span>{t('reviewQueue.diffModal.decisionHeader')}</span>
                            <span className="text-muted-foreground/60">|</span>
                            <button
                              type="button"
                              onClick={() => handleSetAllDecisions('approve')}
                              className="text-[11px] text-emerald-600 hover:underline font-medium"
                            >
                              {t('reviewQueue.diffModal.quickApproveAll')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetAllDecisions('undecided')}
                              className="text-[11px] text-muted-foreground hover:underline font-medium"
                            >
                              {t('reviewQueue.diffModal.quickReset')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetAllDecisions('reject')}
                              className="text-[11px] text-destructive hover:underline font-medium"
                            >
                              {t('reviewQueue.diffModal.quickRejectAll')}
                            </button>
                          </div>
                        </th>
                      )}
                      <th className="px-3 py-2.5">{t('reviewQueue.diffModal.fieldColumn')}</th>
                      <th className="w-28 px-3 py-2.5 text-center">
                        {t('reviewQueue.diffModal.tierLabel')}
                      </th>
                      <th className="w-2/5 px-3 py-2.5 text-muted-foreground">
                        {t('reviewQueue.diffModal.liveValue')}
                      </th>
                      <th className="w-2/5 px-3 py-2.5 text-foreground font-semibold">
                        {t('reviewQueue.diffModal.proposedValue')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {diff.diffs.map((item) => {
                      const decision = fieldDecisions[item.fieldPath] ?? 'undecided';
                      const fieldLabel = item.labelKey.startsWith('products.reviewQueue.fields.')
                        ? t(
                            `reviewQueue.fields.${item.labelKey.replace(
                              'products.reviewQueue.fields.',
                              '',
                            )}` as Parameters<typeof t>[0],
                          )
                        : item.fieldPath;

                      return (
                        <tr
                          key={item.fieldPath}
                          className={`transition-colors hover:bg-muted/30 ${
                            decision === 'approve'
                              ? 'bg-emerald-500/10'
                              : decision === 'reject'
                                ? 'bg-destructive/10'
                                : ''
                          }`}
                        >
                          {isPending && (
                            <td className="px-3 py-2 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1 rounded-md border border-border p-0.5 bg-muted/40">
                                <button
                                  type="button"
                                  data-testid={`decision-approve-${item.fieldPath}`}
                                  title={t('reviewQueue.diffModal.decisionApproveTitle')}
                                  onClick={() => handleSetFieldDecision(item.fieldPath, 'approve')}
                                  className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
                                    decision === 'approve'
                                      ? 'bg-emerald-600 text-white shadow-sm'
                                      : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                                  }`}
                                >
                                  {t('reviewQueue.diffModal.decisionApprove')}
                                </button>
                                <button
                                  type="button"
                                  data-testid={`decision-undecided-${item.fieldPath}`}
                                  title={t('reviewQueue.diffModal.decisionPendingTitle')}
                                  onClick={() =>
                                    handleSetFieldDecision(item.fieldPath, 'undecided')
                                  }
                                  className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
                                    decision === 'undecided'
                                      ? 'bg-secondary text-secondary-foreground font-semibold shadow-sm'
                                      : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                                  }`}
                                >
                                  {t('reviewQueue.diffModal.decisionPending')}
                                </button>
                                <button
                                  type="button"
                                  data-testid={`decision-reject-${item.fieldPath}`}
                                  title={t('reviewQueue.diffModal.decisionRejectTitle')}
                                  onClick={() => handleSetFieldDecision(item.fieldPath, 'reject')}
                                  className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
                                    decision === 'reject'
                                      ? 'bg-destructive text-destructive-foreground shadow-sm'
                                      : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                                  }`}
                                >
                                  {t('reviewQueue.diffModal.decisionReject')}
                                </button>
                              </div>
                            </td>
                          )}
                          <td className="px-3 py-3 font-medium text-foreground">
                            <div>{fieldLabel}</div>
                            <div className="font-mono text-[11px] text-muted-foreground">
                              {item.fieldPath}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-center">{getTierBadge(item.tier)}</td>
                          <td className="px-3 py-3 text-muted-foreground line-through decoration-muted-foreground/60 break-all font-mono text-xs">
                            {formatValue(item.liveValue)}
                          </td>
                          <td className="px-3 py-3 font-mono text-xs font-medium text-foreground bg-emerald-500/5 break-all">
                            {formatValue(item.proposedValue)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Review inputs (only active when pending) */}
              {isPending && (
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <Field
                      label={t('reviewQueue.diffModal.rejectionReasonLabel')}
                      error={
                        rejectionReasonError
                          ? t('reviewQueue.diffModal.rejectionReasonRequired')
                          : undefined
                      }
                    >
                      <Input
                        value={rejectionReason}
                        onChange={(e) => {
                          setRejectionReason(e.target.value);
                          if (e.target.value.trim()) setRejectionReasonError(false);
                        }}
                        placeholder={t('reviewQueue.diffModal.rejectionReasonPlaceholder')}
                      />
                    </Field>

                    <Field label={t('reviewQueue.diffModal.reviewNoteLabel')}>
                      <Input
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder={t('reviewQueue.diffModal.reviewNotePlaceholder')}
                      />
                    </Field>
                  </div>
                </div>
              )}

              {/* Readonly info for already reviewed drafts */}
              {!isPending && draft && (
                <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1 text-muted-foreground">
                  {draft.rejectionReason && (
                    <p>
                      <strong className="text-foreground">
                        {t('reviewQueue.diffModal.rejectionReasonTitle')}
                      </strong>{' '}
                      {draft.rejectionReason}
                    </p>
                  )}
                  {draft.lastReviewNote && (
                    <p>
                      <strong className="text-foreground">
                        {t('reviewQueue.diffModal.reviewNoteTitle')}
                      </strong>{' '}
                      {draft.lastReviewNote}
                    </p>
                  )}
                  {draft.reviewedAt && (
                    <p>
                      <strong className="text-foreground">
                        {t('reviewQueue.diffModal.reviewedAtTitle')}
                      </strong>{' '}
                      {new Date(draft.reviewedAt).toLocaleString()}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </ModalBody>

        <ModalFooter className="flex items-center justify-between gap-3 border-t border-border pt-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submittingAction !== null}
          >
            {t('reviewQueue.diffModal.close')}
          </Button>

          {isPending && diff && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                onClick={() => handleReview('reject')}
                disabled={submittingAction !== null}
              >
                {submittingAction === 'reject' && <Spinner className="size-4 mr-1.5" />}
                {t('reviewQueue.diffModal.rejectAll')}
              </Button>

              {(approvedCount > 0 || rejectedCount > 0) && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleReview('partial')}
                  disabled={submittingAction !== null}
                >
                  {submittingAction === 'partial' && <Spinner className="size-4 mr-1.5" />}
                  {t('reviewQueue.diffModal.applyDecisions', {
                    summary: [
                      approvedCount > 0 ? `${approvedCount} approved` : '',
                      rejectedCount > 0 ? `${rejectedCount} rejected` : '',
                      undecidedCount > 0 ? `${undecidedCount} pending` : '',
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  })}
                </Button>
              )}

              <Button
                type="button"
                variant="primary"
                onClick={() => handleReview('approve')}
                disabled={submittingAction !== null}
              >
                {submittingAction === 'approve' && <Spinner className="size-4 mr-1.5" />}
                {t('reviewQueue.diffModal.approveAll')}
              </Button>
            </div>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
