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
});
