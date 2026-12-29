import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ProductShadowDraftDto, ShadowDraftDiffResponse } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { getShadowDraftDiff, reviewShadowDraft } from './api';
import { ShadowDraftDiffModal } from './shadow-draft-diff-modal';

vi.mock('./api', () => ({
  getShadowDraftDiff: vi.fn(),
  reviewShadowDraft: vi.fn(),
  AdminApiError: class AdminApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
      readonly details?:
        | {
            detail?: string | undefined;
            errors?: Array<{ field: string; rule: string; message: string }> | undefined;
          }
        | undefined,
    ) {
      super(code);
    }
  },
}));

const mockedGetShadowDraftDiff = vi.mocked(getShadowDraftDiff);
const mockedReviewShadowDraft = vi.mocked(reviewShadowDraft);

describe('ShadowDraftDiffModal', () => {
  const mockDraft: ProductShadowDraftDto = {
    id: 'draft-1',
    ownerType: 'product',
    ownerId: 'prod-1',
    productId: 'prod-1',
    productTitle: { en: 'Organic Tee' },
    productSlug: 'organic-tee',
    status: 'pending_review',
    snapshot: { titleI18n: { en: 'Premium Tee' }, slug: 'premium-tee' },
    changedFields: ['titleI18n', 'slug'],
    proposedBy: 'seller-1',
    proposedByType: 'seller',
    createdAt: '2026-11-10T12:00:00.000Z',
    updatedAt: '2026-11-10T12:00:00.000Z',
  };

  const mockDiff: ShadowDraftDiffResponse = {
    draftId: 'draft-1',
    ownerType: 'product',
    ownerId: 'prod-1',
    productId: 'prod-1',
    productTitle: { en: 'Organic Tee' },
    productSlug: 'organic-tee',
    status: 'pending_review',
    updatedAt: '2026-11-10T12:00:00.000Z',
    proposedByName: 'Test Seller',
    proposedAt: '2026-11-10T12:00:00.000Z',
    diffs: [
      {
        fieldPath: 'titleI18n',
        labelKey: 'products.reviewQueue.fields.title',
        liveValue: 'Organic Tee',
        proposedValue: 'Premium Tee',
        tier: 3,
      },
      {
        fieldPath: 'slug',
        labelKey: 'products.reviewQueue.fields.slug',
        liveValue: 'organic-tee',
        proposedValue: 'premium-tee',
        tier: 3,
      },
    ],
  };

  beforeEach(() => {
    mockedGetShadowDraftDiff.mockResolvedValue(mockDiff);
    mockedReviewShadowDraft.mockResolvedValue({
      ...mockDraft,
      status: 'approved',
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders diff comparison table with live and proposed values', async () => {
    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Review Proposed Changes')).toBeInTheDocument();
      expect(screen.getAllByText('Organic Tee').length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('Premium Tee').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/organic-tee/).length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('premium-tee').length).toBeGreaterThanOrEqual(1);
    });

    expect(screen.getAllByText('Tier 3 (High)').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Approve All')).toBeInTheDocument();
    expect(screen.getByText('Reject All')).toBeInTheDocument();
  });

  it('renders resolved brand display names instead of raw UUIDs for brandId changes', async () => {
    mockedGetShadowDraftDiff.mockResolvedValueOnce({
      ...mockDiff,
      diffs: [
        {
          fieldPath: 'brandId',
          labelKey: 'products.reviewQueue.fields.brand',
          liveValue: 'Nike',
          proposedValue: 'Adidas',
          tier: 3,
        },
      ],
    });

    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Review Proposed Changes')).toBeInTheDocument();
      expect(screen.getAllByText('Nike').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Adidas').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('approves all proposed changes on Approve All click', async () => {
    const onReviewed = vi.fn();
    const onOpenChange = vi.fn();

    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={onOpenChange}
        onReviewed={onReviewed}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Approve All')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Approve All'));

    await waitFor(() => {
      expect(mockedReviewShadowDraft).toHaveBeenCalledWith(
        'draft-1',
        expect.objectContaining({
          action: 'approve',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: ['titleI18n', 'slug'],
        }),
      );
      expect(onReviewed).toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it('validates rejection reason requirement on Reject All', async () => {
    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Reject All')).toBeInTheDocument();
    });

    // Click reject without reason
    fireEvent.click(screen.getByText('Reject All'));

    expect(
      screen.getByText('A rejection reason is required when rejecting proposed changes.'),
    ).toBeInTheDocument();
    expect(mockedReviewShadowDraft).not.toHaveBeenCalled();

    // Fill rejection reason
    const reasonInput = screen.getByPlaceholderText(/Select or enter a reason/i);
    fireEvent.change(reasonInput, { target: { value: 'Policy violation' } });

    fireEvent.click(screen.getByText('Reject All'));

    await waitFor(() => {
      expect(mockedReviewShadowDraft).toHaveBeenCalledWith(
        'draft-1',
        expect.objectContaining({
          action: 'reject',
          rejectionReason: 'Policy violation',
        }),
      );
    });
  });

  it('supports partial approval by applying only decided fields while leaving undecided pending', async () => {
    const onReviewed = vi.fn();

    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={onReviewed}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Approve All')).toBeInTheDocument();
    });

    // Mark title as approved, leave slug undecided/pending
    const approveTitleBtn = screen.getByTestId('decision-approve-titleI18n');
    fireEvent.click(approveTitleBtn);

    // Now Apply Decisions button should appear
    await waitFor(() => {
      expect(screen.getByText(/Apply Decisions \(1 approved · 1 pending\)/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Apply Decisions/i));

    await waitFor(() => {
      expect(mockedReviewShadowDraft).toHaveBeenCalledWith(
        'draft-1',
        expect.objectContaining({
          action: 'partial',
          approvedFields: ['titleI18n'],
        }),
      );
    });
  });

  it('self-corrects to action "reject" when all fields are rejected via per-field decisions', async () => {
    const onReviewed = vi.fn();
    const onOpenChange = vi.fn();

    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={onOpenChange}
        onReviewed={onReviewed}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Approve All')).toBeInTheDocument();
    });

    // Mark both fields as rejected
    fireEvent.click(screen.getByTestId('decision-reject-titleI18n'));
    fireEvent.click(screen.getByTestId('decision-reject-slug'));

    await waitFor(() => {
      expect(screen.getByText(/Apply Decisions \(2 rejected\)/i)).toBeInTheDocument();
    });

    // Attempting to apply without reason triggers validation error
    fireEvent.click(screen.getByText(/Apply Decisions/i));
    expect(
      screen.getByText('A rejection reason is required when rejecting proposed changes.'),
    ).toBeInTheDocument();
    expect(mockedReviewShadowDraft).not.toHaveBeenCalled();

    // Fill rejection reason
    const reasonInput = screen.getByPlaceholderText(/Select or enter a reason/i);
    fireEvent.change(reasonInput, { target: { value: 'Inaccurate specifications' } });

    fireEvent.click(screen.getByText(/Apply Decisions/i));

    await waitFor(() => {
      expect(mockedReviewShadowDraft).toHaveBeenCalledWith(
        'draft-1',
        expect.objectContaining({
          action: 'reject',
          rejectionReason: 'Inaccurate specifications',
          rejectedFields: ['titleI18n', 'slug'],
        }),
      );
      expect(onReviewed).toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it('submits action "partial" with empty approvedFields when rejecting some fields while leaving others pending', async () => {
    const onReviewed = vi.fn();

    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={onReviewed}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Approve All')).toBeInTheDocument();
    });

    // Mark slug as reject, leave title pending
    fireEvent.click(screen.getByTestId('decision-reject-slug'));

    await waitFor(() => {
      expect(screen.getByText(/Apply Decisions \(1 rejected · 1 pending\)/i)).toBeInTheDocument();
    });

    // Attempting to apply without reason triggers validation error
    fireEvent.click(screen.getByText(/Apply Decisions/i));
    expect(
      screen.getByText('A rejection reason is required when rejecting proposed changes.'),
    ).toBeInTheDocument();
    expect(mockedReviewShadowDraft).not.toHaveBeenCalled();

    // Fill rejection reason
    const reasonInput = screen.getByPlaceholderText(/Select or enter a reason/i);
    fireEvent.change(reasonInput, { target: { value: 'Invalid slug syntax' } });

    fireEvent.click(screen.getByText(/Apply Decisions/i));

    await waitFor(() => {
      expect(mockedReviewShadowDraft).toHaveBeenCalledWith(
        'draft-1',
        expect.objectContaining({
          action: 'partial',
          approvedFields: [],
          rejectedFields: ['slug'],
          rejectionReason: 'Invalid slug syntax',
        }),
      );
      expect(onReviewed).toHaveBeenCalled();
    });
  });

  it('displays specific localized error message when API returns validation error details', async () => {
    const { AdminApiError } = await import('./api');
    mockedReviewShadowDraft.mockRejectedValueOnce(
      new AdminApiError('VALIDATION_ERROR', 422, {
        errors: [
          { field: 'approvedFields', rule: 'custom', message: 'At least one field required' },
        ],
      }),
    );

    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Approve All')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('decision-approve-titleI18n'));
    await waitFor(() => {
      expect(screen.getByText(/Apply Decisions/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Apply Decisions/i));

    await waitFor(() => {
      expect(
        screen.getByText(
          'Please select at least one field to approve or reject before applying decisions.',
        ),
      ).toBeInTheDocument();
    });
  });

  it('does not display rejection reason on approved drafts even if stale rejectionReason exists', async () => {
    const approvedDraftWithStaleReason: ProductShadowDraftDto = {
      ...mockDraft,
      status: 'approved',
      rejectionReason: 'Rejected',
      lastReviewNote: 'LGTM',
      reviewedAt: '2026-11-12T02:35:28.000Z',
    };

    renderAdmin(
      <ShadowDraftDiffModal
        draft={approvedDraftWithStaleReason}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Review Proposed Changes')).toBeInTheDocument();
      expect(screen.getByText(/LGTM/)).toBeInTheDocument();
    });

    expect(screen.queryByText(/Rejection Reason:/i)).not.toBeInTheDocument();
  });

  it('displays rejection reason on rejected drafts', async () => {
    const rejectedDraft: ProductShadowDraftDto = {
      ...mockDraft,
      status: 'rejected',
      rejectionReason: 'Misleading description',
      lastReviewNote: 'Please revise',
      reviewedAt: '2026-11-12T02:35:28.000Z',
    };

    renderAdmin(
      <ShadowDraftDiffModal
        draft={rejectedDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Review Proposed Changes')).toBeInTheDocument();
      expect(screen.getByText(/Rejection Reason:/i)).toBeInTheDocument();
      expect(screen.getByText(/Misleading description/)).toBeInTheDocument();
    });
  });

  it('replaces raw UUIDs for missing brand/category values with a deleted/not-found fallback (RV-85)', async () => {
    const missingBrandId = '11111111-2222-3333-4444-555555555555';
    const missingCatId = '66666666-7777-8888-9999-000000000000';
    mockedGetShadowDraftDiff.mockResolvedValueOnce({
      ...mockDiff,
      diffs: [
        {
          fieldPath: 'brandId',
          labelKey: 'products.reviewQueue.fields.brand',
          liveValue: missingBrandId,
          proposedValue: 'Acme',
          tier: 3,
          decision: 'pending',
        },
        {
          fieldPath: 'categoryId',
          labelKey: 'products.reviewQueue.fields.category',
          liveValue: 'Shoes',
          proposedValue: missingCatId,
          tier: 3,
          decision: 'pending',
        },
      ],
    });

    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Acme').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText(missingBrandId)).toBeNull();
    expect(screen.queryByText(missingCatId)).toBeNull();
    expect(screen.getAllByText('(deleted or not found)').length).toBeGreaterThanOrEqual(2);
  });

  it('appends (deleted) tag when API marks a resolved brand or category as soft-deleted (RV-85)', async () => {
    mockedGetShadowDraftDiff.mockResolvedValueOnce({
      ...mockDiff,
      diffs: [
        {
          fieldPath: 'brandId',
          labelKey: 'products.reviewQueue.fields.brand',
          liveValue: 'Old Nike',
          liveValueDeleted: true,
          proposedValue: 'New Adidas',
          proposedValueDeleted: false,
          tier: 3,
          decision: 'pending',
        },
        {
          fieldPath: 'categoryId',
          labelKey: 'products.reviewQueue.fields.category',
          liveValue: 'Shoes',
          liveValueDeleted: false,
          proposedValue: null,
          proposedValueDeleted: true,
          tier: 3,
          decision: 'pending',
        },
      ],
    });

    renderAdmin(
      <ShadowDraftDiffModal
        draft={mockDraft}
        open={true}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Old Nike (deleted)').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('New Adidas').length).toBeGreaterThan(0);
    expect(screen.getAllByText('(deleted or not found)').length).toBeGreaterThan(0);
  });
});
