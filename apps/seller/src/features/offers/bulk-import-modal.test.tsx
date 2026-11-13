import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import { BulkImportModal } from './bulk-import-modal';

describe('BulkImportModal (seller)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = fetchMock;
  });

  it('renders modal and requests CSV template from /api/seller/offers/import/template', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (typeof url === 'string' && url.includes('/api/seller/offers/import/template')) {
        return {
          ok: true,
          status: 200,
          text: async () => 'variantSku,priceMinor,currency,condition\nSKU-1,1999,USD,new',
        };
      }
      return { ok: true, status: 200, json: async () => ({ data: {} }) };
    });

    renderSeller(<BulkImportModal open={true} onOpenChange={vi.fn()} />);

    expect(screen.getByText('Bulk Import Offers')).toBeInTheDocument();
    const downloadBtn = screen.getByText('Download CSV Template');
    expect(downloadBtn).toBeInTheDocument();

    fireEvent.click(downloadBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/seller/offers/import/template');
    });
  });

  it('performs full import dry-run flow calling /import/upload-url and /import/dry-run', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const u = typeof url === 'string' ? url : '';
      if (u.includes('/api/seller/offers/import/upload-url')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              uploadUrl: 'https://storage.local/upload/temp-key.csv',
              fileKey: 'imports/seller-1/temp-key.csv',
            },
          }),
        };
      }
      if (u === 'https://storage.local/upload/temp-key.csv') {
        return { ok: true, status: 200, text: async () => 'ok' };
      }
      if (u.includes('/api/seller/offers/import/dry-run')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              totalRows: 1,
              validRows: 1,
              invalidRows: 0,
              errors: [],
            },
          }),
        };
      }
      if (u.includes('/api/seller/offers/import/commit')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              jobId: '11111111-1111-1111-1111-111111111111',
            },
          }),
        };
      }
      if (u.includes('/api/seller/offers/import/11111111-1111-1111-1111-111111111111')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              id: '11111111-1111-1111-1111-111111111111',
              status: 'completed',
              totalRows: 1,
              processedRows: 1,
              succeededRows: 1,
              failedRows: 0,
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ data: {} }) };
    });

    renderSeller(<BulkImportModal open={true} onOpenChange={vi.fn()} />);

    // Mock file input selection
    const file = new File(['variantSku,priceMinor,currency\nSKU-1,1999,USD'], 'offers.csv', {
      type: 'text/csv',
    });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeInTheDocument();

    fireEvent.change(fileInput, { target: { files: [file] } });

    // Validate button should appear
    const validateBtn = await screen.findByText('Validate CSV (Dry Run)');
    expect(validateBtn).toBeInTheDocument();

    fireEvent.click(validateBtn);

    // Should call upload-url and dry-run
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/seller/offers/import/upload-url',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/seller/offers/import/dry-run',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    // Preview step should show commit button
    const commitBtn = await screen.findByText(/Commit Import/);
    expect(commitBtn).toBeInTheDocument();

    fireEvent.click(commitBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/seller/offers/import/commit',
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });
});
