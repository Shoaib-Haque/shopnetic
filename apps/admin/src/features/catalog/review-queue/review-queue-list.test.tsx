import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ProductShadowDraftDto } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { listShadowDrafts, getShadowDraft, getShadowDraftDiff } from './api';
import { ReviewQueueList } from './review-queue-list';

vi.mock('./api', () => ({
  listShadowDrafts: vi.fn(),
  getShadowDraft: vi.fn(),
  getShadowDraftDiff: vi.fn(),
  reviewShadowDraft: vi.fn(),
  getPendingDraftCount: vi.fn().mockResolvedValue(1),
  AdminApiError: class AdminApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
    ) {
      super(code);
    }
  },
}));

let mockSearchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: vi.fn(),
    refresh: vi.fn(),
    push: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
  }),
  usePathname: () => '/en/x7f2k9t3m1qp/catalog/review-queue',
  useSearchParams: () => mockSearchParams,
}));

const mockedListShadowDrafts = vi.mocked(listShadowDrafts);
const mockedGetShadowDraft = vi.mocked(getShadowDraft);
const mockedGetShadowDraftDiff = vi.mocked(getShadowDraftDiff);

describe('ReviewQueueList', () => {
  const mockDraft: ProductShadowDraftDto = {
    id: '11111111-1111-1111-1111-111111111111',
    ownerType: 'product',
    ownerId: '22222222-2222-2222-2222-222222222222',
    productId: '22222222-2222-2222-2222-222222222222',
    productTitle: { en: 'Performance Running Shoe' },
    productSlug: 'performance-running-shoe',
    status: 'pending_review',
    snapshot: { titleI18n: { en: 'Pro Marathon Shoe' }, brandId: 'brand-99' },
    changedFields: ['titleI18n', 'brandId'],
    proposedBy: 'seller-acc-1',
    proposedByType: 'seller',
    createdAt: '2026-11-10T12:00:00.000Z',
    updatedAt: '2026-11-10T12:00:00.000Z',
  };

  beforeEach(() => {
    mockSearchParams = new URLSearchParams();
    mockedListShadowDrafts.mockResolvedValue({
      items: [mockDraft],
      nextCursor: null,
      totalPending: 1,
    });
    mockedGetShadowDraft.mockResolvedValue(mockDraft);
    mockedGetShadowDraftDiff.mockResolvedValue({
      draftId: mockDraft.id,
      ownerType: 'product',
      ownerId: mockDraft.ownerId,
      productId: mockDraft.productId,
      productTitle: mockDraft.productTitle,
      productSlug: mockDraft.productSlug,
      status: 'pending_review',
      updatedAt: mockDraft.updatedAt,
      proposedByName: 'Seller Partner',
      proposedAt: mockDraft.createdAt,
      diffs: [
        {
          fieldPath: 'titleI18n.en',
          labelKey: 'products.reviewQueue.fields.title',
          liveValue: 'Performance Running Shoe',
          proposedValue: 'Pro Marathon Shoe',
          tier: 3,
        },
      ],
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders review queue with dynamic title, count badge under title, and initial drafts list', async () => {
    renderAdmin(<ReviewQueueList />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Review Queue - Pending');

    await waitFor(() => {
      expect(screen.getAllByText('Performance Running Shoe').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('performance-running-shoe').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByTestId('review-queue-count-badge')).toHaveTextContent('Pending - 1');
    expect(screen.getAllByText('Product Title').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Brand').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Review changes').length).toBeGreaterThanOrEqual(1);

    // Verify Filters button does not contain the count badge
    const filtersBtn = screen.getByRole('button', { name: /Filters/i });
    expect(filtersBtn).toBeInTheDocument();
    expect(filtersBtn).toHaveTextContent('Filters');
    expect(filtersBtn).not.toHaveTextContent('1');
  });

  it('filters by approved status via Filters popover and updates dynamic title and count badge', async () => {
    renderAdmin(<ReviewQueueList />);

    await waitFor(() => {
      expect(screen.getAllByText('Performance Running Shoe').length).toBeGreaterThanOrEqual(1);
    });

    // Clear filters is not visible initially
    expect(screen.queryByText('Clear filters')).not.toBeInTheDocument();

    // Open filters panel
    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));

    const statusCombobox = await screen.findByRole('combobox', { name: 'Draft status' });
    expect(statusCombobox).toBeInTheDocument();

    mockedListShadowDrafts.mockResolvedValueOnce({
      items: [{ ...mockDraft, id: 'approved-1', status: 'approved' }],
      nextCursor: null,
      totalPending: 3,
    });

    fireEvent.click(statusCombobox);
    fireEvent.click(screen.getByRole('option', { name: 'Approved' }));

    await waitFor(() => {
      expect(mockedListShadowDrafts).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'approved' }),
      );
    });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Review Queue - Approved');
    expect(screen.getByTestId('review-queue-count-badge')).toHaveTextContent('Pending - 3');

    // Clear filters button should now be visible
    expect(screen.getAllByText('Clear filters').length).toBeGreaterThanOrEqual(1);

    // Clicking Clear filters resets to pending status
    mockedListShadowDrafts.mockResolvedValueOnce({
      items: [mockDraft],
      nextCursor: null,
      totalCount: 1,
      totalPending: 1,
    });

    fireEvent.click(screen.getAllByText('Clear filters')[0]!);

    await waitFor(() => {
      expect(mockedListShadowDrafts).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'pending_review' }),
      );
    });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Review Queue - Pending');
    expect(screen.getByTestId('review-queue-count-badge')).toHaveTextContent('Pending - 1');
  });

  it('caps count badge at 9+ when count exceeds 9', async () => {
    mockedListShadowDrafts.mockResolvedValueOnce({
      items: [mockDraft],
      nextCursor: null,
      totalCount: 14,
      totalPending: 14,
    });

    renderAdmin(<ReviewQueueList />);

    await waitFor(() => {
      expect(screen.getByTestId('review-queue-count-badge')).toHaveTextContent('Pending - 9+');
    });
  });

  it('filters by owner type via Filters popover', async () => {
    renderAdmin(<ReviewQueueList />);

    await waitFor(() => {
      expect(screen.getAllByText('Performance Running Shoe').length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));

    const typeCombobox = await screen.findByRole('combobox', { name: 'Owner type' });
    expect(typeCombobox).toBeInTheDocument();

    mockedListShadowDrafts.mockResolvedValueOnce({
      items: [{ ...mockDraft, id: 'offer-draft-1', ownerType: 'offer' }],
      nextCursor: null,
      totalPending: 1,
    });

    fireEvent.click(typeCombobox);
    fireEvent.click(screen.getByRole('option', { name: 'Offer' }));

    await waitFor(() => {
      expect(mockedListShadowDrafts).toHaveBeenCalledWith(
        expect.objectContaining({ ownerType: 'offer' }),
      );
    });
  });

  it('opens diff modal when Review changes button is clicked', async () => {
    renderAdmin(<ReviewQueueList />);

    await waitFor(() => {
      expect(screen.getAllByText('Review changes').length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getAllByText('Review changes')[0]!);

    await waitFor(() => {
      expect(mockedGetShadowDraftDiff).toHaveBeenCalledWith(mockDraft.id);
      expect(screen.getByText('Review Proposed Changes')).toBeInTheDocument();
      expect(screen.getAllByText('Pro Marathon Shoe').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('renders empty state when no drafts match', async () => {
    mockedListShadowDrafts.mockResolvedValueOnce({
      items: [],
      nextCursor: null,
      totalPending: 0,
    });

    renderAdmin(<ReviewQueueList />);

    await waitFor(() => {
      expect(screen.getByText('No review drafts in this view.')).toBeInTheDocument();
    });
  });

  it('supports deep-linking to highlight target item via highlight or target param', async () => {
    mockSearchParams = new URLSearchParams('highlight=' + mockDraft.id);

    renderAdmin(<ReviewQueueList />);

    await waitFor(() => {
      expect(mockedGetShadowDraft).toHaveBeenCalledWith(mockDraft.id);
      expect(screen.getAllByText('Performance Running Shoe').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('initializes status, owner type, and search query from URL searchParams on mount', async () => {
    mockSearchParams = new URLSearchParams('status=rejected&type=offer&q=tee');

    renderAdmin(<ReviewQueueList />);

    await waitFor(() => {
      expect(mockedListShadowDrafts).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'rejected',
          ownerType: 'offer',
          search: 'tee',
        }),
      );
    });

    // Clear filters button should be visible since filters are active
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });
});
