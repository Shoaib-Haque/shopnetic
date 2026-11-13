import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { KycDocument, KycQueueItem } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { listKycQueue, reviewKycDocument, getKycDocumentViewUrl } from './api';
import { KycQueueView } from './kyc-queue-view';

vi.mock('./api', () => ({
  listKycQueue: vi.fn(),
  reviewKycDocument: vi.fn(),
  getKycDocumentViewUrl: vi.fn(),
  getSellerCatalogHealth: vi.fn(),
  getPlatformCatalogHealth: vi.fn(),
  getSeller: vi.fn(),
  listSellersPage: vi.fn(),
  updateSellerStatus: vi.fn(),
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
  usePathname: () => '/en/x7f2k9t3m1qp/sellers/kyc',
  useSearchParams: () => mockSearchParams,
}));

const mockedListKycQueue = vi.mocked(listKycQueue);
const mockedReviewKycDocument = vi.mocked(reviewKycDocument);
const mockedGetKycDocumentViewUrl = vi.mocked(getKycDocumentViewUrl);

describe('KycQueueView', () => {
  const mockItem: KycQueueItem = {
    id: '11111111-2222-3333-4444-555555555555',
    sellerId: '99999999-8888-7777-6666-555555555555',
    sellerLegalName: 'Apex International Corp',
    sellerShopName: 'Apex Sellers',
    sellerCountry: 'US',
    kind: 'government_id',
    fileKey: 'kyc/99999999-8888-7777-6666-555555555555/passport.png',
    status: 'pending',
    rejectReason: null,
    createdAt: '2026-11-13T10:00:00.000Z',
    updatedAt: '2026-11-13T10:00:00.000Z',
  };

  beforeEach(() => {
    mockSearchParams = new URLSearchParams();
    vi.clearAllMocks();
    mockedListKycQueue.mockResolvedValue({
      items: [mockItem],
      total: 1,
      nextCursor: undefined,
    });
    mockedGetKycDocumentViewUrl.mockResolvedValue({
      viewUrl: 'https://storage.local/view/passport.png',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders queue items and page header', async () => {
    renderAdmin(<KycQueueView />);

    await waitFor(() => {
      expect(screen.getByText('KYC Review Queue')).toBeInTheDocument();
      expect(screen.getByText('Apex Sellers')).toBeInTheDocument();
      expect(screen.getByText('Apex International Corp')).toBeInTheDocument();
      expect(screen.getByText('Government ID / Passport')).toBeInTheDocument();
      expect(screen.getAllByText('Pending review').length).toBeGreaterThan(0);
      expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
    });
  });

  it('opens preview and review modal when clicking Review', async () => {
    renderAdmin(<KycQueueView />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));

    await waitFor(() => {
      expect(screen.getByText(/Review Document: Government ID/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Approve & Verify/i })).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Reject & Request Resubmission/i }),
      ).toBeInTheDocument();
    });

    expect(mockedGetKycDocumentViewUrl).toHaveBeenCalledWith(mockItem.id);
  });

  it('handles approve & verify flow', async () => {
    const verifiedDoc: KycDocument = {
      ...mockItem,
      status: 'verified',
      reviewedBy: 'staff-acc-1',
      rejectReason: null,
      updatedAt: '2026-11-13T11:00:00.000Z',
    };
    mockedReviewKycDocument.mockResolvedValue(verifiedDoc);

    renderAdmin(<KycQueueView />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Approve & Verify/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Approve & Verify/i }));

    await waitFor(() => {
      expect(mockedReviewKycDocument).toHaveBeenCalledWith(mockItem.id, {
        decision: 'verify',
      });
      expect(screen.queryByText(/Review Document: Government ID/)).not.toBeInTheDocument();
    });
  });

  it('handles reject & resubmit flow with reason validation', async () => {
    const rejectedDoc: KycDocument = {
      ...mockItem,
      status: 'rejected_resubmit_needed',
      reviewedBy: 'staff-acc-1',
      rejectReason: 'Image is too blurry to read legal name',
      updatedAt: '2026-11-13T11:00:00.000Z',
    };
    mockedReviewKycDocument.mockResolvedValue(rejectedDoc);

    renderAdmin(<KycQueueView />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Reject & Request Resubmission/i }),
      ).toBeInTheDocument();
    });

    // Open reject form
    fireEvent.click(screen.getByRole('button', { name: /Reject & Request Resubmission/i }));

    await waitFor(() => {
      expect(
        screen.getByPlaceholderText(/Explain why this document was rejected/i),
      ).toBeInTheDocument();
    });

    const textarea = screen.getByPlaceholderText(/Explain why this document was rejected/i);
    const confirmBtn = screen.getByRole('button', { name: /Confirm Rejection/i });

    // Disabled initially (too short)
    expect(confirmBtn).toBeDisabled();

    // Type reason
    fireEvent.change(textarea, { target: { value: 'Image is too blurry to read legal name' } });
    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockedReviewKycDocument).toHaveBeenCalledWith(mockItem.id, {
        decision: 'reject',
        rejectReason: 'Image is too blurry to read legal name',
      });
      expect(screen.queryByText(/Review Document: Government ID/)).not.toBeInTheDocument();
    });
  });

  it('renders error state and retries', async () => {
    mockedListKycQueue.mockRejectedValueOnce(new Error('Network offline'));

    renderAdmin(<KycQueueView />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });

    mockedListKycQueue.mockResolvedValueOnce({
      items: [mockItem],
      total: 1,
      nextCursor: undefined,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => {
      expect(screen.getByText('Apex Sellers')).toBeInTheDocument();
    });
  });
});
