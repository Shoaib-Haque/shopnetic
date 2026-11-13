import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { SellerWithShop } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminBulkOfferModal } from './admin-bulk-offer-modal';
import * as api from './api';
import { adminApi } from '@/features/admin-api/client';

vi.mock('@/features/admin-api/client', async () => {
  const actual = await vi.importActual<typeof import('@/features/admin-api/client')>(
    '@/features/admin-api/client',
  );
  return {
    ...actual,
    adminApi: vi.fn(),
  };
});

describe('AdminBulkOfferModal & bulk offer API client', () => {
  const fetchMock = vi.fn();
  const mockedAdminApi = vi.mocked(adminApi);

  const sampleSeller: SellerWithShop = {
    id: '11111111-1111-1111-1111-111111111111',
    accountId: '22222222-2222-2222-2222-222222222222',
    legalName: 'Apex Sellers LLC',
    type: 'business',
    country: 'US',
    status: 'approved',
    commissionOverrideBps: null,
    reserveBps: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    shop: {
      id: '33333333-3333-3333-3333-333333333333',
      sellerId: '11111111-1111-1111-1111-111111111111',
      slug: 'apex-sellers',
      displayName: 'Apex Sellers',
      logoUrl: null,
      bannerUrl: null,
      description: null,
      deletedAt: null,
      vacationUntil: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    deletedAt: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    cleanup();
  });

  describe('API endpoints mapping', () => {
    it('downloadAdminOfferImportTemplate calls /api/admin/offers/import/template', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => 'variantSku,priceMinor,currency',
      });

      const csv = await api.downloadAdminOfferImportTemplate(sampleSeller.id);
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/admin/offers/import/template?sellerId=${sampleSeller.id}`,
      );
      expect(csv).toContain('variantSku');
    });

    it('requestAdminOfferImportUrl calls adminApi with /offers/import/upload-url', async () => {
      mockedAdminApi.mockResolvedValueOnce({
        uploadUrl: 'https://storage.local/upload',
        fileKey: 'key.csv',
      });

      await api.requestAdminOfferImportUrl('offers.csv');
      expect(mockedAdminApi).toHaveBeenCalledWith('/offers/import/upload-url', {
        method: 'POST',
        body: { fileName: 'offers.csv' },
      });
    });

    it('dryRunAdminOfferImport calls adminApi with /offers/import/dry-run', async () => {
      mockedAdminApi.mockResolvedValueOnce({
        totalRows: 1,
        validRows: 1,
        invalidRows: 0,
        errors: [],
      });

      await api.dryRunAdminOfferImport('key.csv', sampleSeller.id);
      expect(mockedAdminApi).toHaveBeenCalledWith('/offers/import/dry-run', {
        method: 'POST',
        body: { fileKey: 'key.csv', sellerId: sampleSeller.id },
      });
    });

    it('commitAdminOfferImport calls adminApi with /offers/import/commit', async () => {
      mockedAdminApi.mockResolvedValueOnce({
        jobId: 'job-123',
      });

      await api.commitAdminOfferImport('key.csv', sampleSeller.id);
      expect(mockedAdminApi).toHaveBeenCalledWith('/offers/import/commit', {
        method: 'POST',
        body: { fileKey: 'key.csv', sellerId: sampleSeller.id },
      });
    });

    it('pollAdminOfferImportJob calls adminApi with /offers/import/:jobId', async () => {
      mockedAdminApi.mockResolvedValueOnce({
        id: 'job-123',
        status: 'completed',
        totalRows: 1,
        processedRows: 1,
        succeededRows: 1,
        failedRows: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      await api.pollAdminOfferImportJob('job-123');
      expect(mockedAdminApi).toHaveBeenCalledWith('/offers/import/job-123');
    });
  });

  describe('Modal Component Rendering', () => {
    it('renders admin bulk offer import modal with seller selection and template download', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => 'variantSku,priceMinor,currency',
      });

      renderAdmin(
        <AdminBulkOfferModal
          open={true}
          onOpenChange={vi.fn()}
          sellers={[sampleSeller]}
          initialSellerId={sampleSeller.id}
        />,
      );

      expect(screen.getByText('Bulk Import Offers (Admin)')).toBeInTheDocument();
      const downloadBtn = screen.getByText('Download Template');
      expect(downloadBtn).toBeInTheDocument();

      fireEvent.click(downloadBtn);

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          `/api/admin/offers/import/template?sellerId=${sampleSeller.id}`,
        );
      });
    });
  });
});
