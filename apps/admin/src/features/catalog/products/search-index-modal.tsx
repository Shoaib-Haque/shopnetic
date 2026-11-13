'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RefreshCw, Search, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import {
  Button,
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalBody,
  ModalFooter,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import { adminApi, AdminApiError } from '@/features/admin-api/client';

interface SearchIndexStatus {
  numberOfDocuments: number;
  isIndexing: boolean;
  healthy: boolean;
}

interface SearchIndexModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SearchIndexModal({ open, onOpenChange }: SearchIndexModalProps) {
  const t = useTranslations('catalog.products.searchIndex');
  const [status, setStatus] = useState<SearchIndexStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [triggering, setTriggering] = useState(false);

  const fetchStatus = async () => {
    try {
      setLoading(true);
      const data = await adminApi<SearchIndexStatus>('/search/status');
      setStatus(data);
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'UNAUTHENTICATED') return;
      notify.error(t('fetchFailed'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void fetchStatus();
    }
  }, [open]);

  const handleReindex = async () => {
    try {
      setTriggering(true);
      await adminApi('/search/reindex', { method: 'POST' });
      notify.saved(t('reindexScheduled'));
      setTimeout(() => {
        void fetchStatus();
      }, 1500);
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'UNAUTHENTICATED') return;
      notify.error(t('reindexFailed'));
    } finally {
      setTriggering(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="sm:max-w-md">
        <ModalHeader>
          <div className="flex items-center gap-2">
            <Search className="h-5 w-5 text-muted-foreground" />
            <ModalTitle>{t('title')}</ModalTitle>
          </div>
          <ModalDescription>
            Meilisearch engine synchronization status and index maintenance.
          </ModalDescription>
        </ModalHeader>

        <ModalBody className="space-y-4 py-2">
          {loading && !status ? (
            <div className="py-6 flex justify-center items-center text-muted-foreground">
              <RefreshCw className="h-5 w-5 animate-spin mr-2" />
              <span>Loading status…</span>
            </div>
          ) : (
            <div className="rounded-lg border p-4 space-y-3 bg-muted/20">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Status</span>
                {status?.healthy ? (
                  status.isIndexing ? (
                    <StatusBadge tone="warning">
                      <AlertTriangle className="h-3 w-3 mr-1 inline" />
                      {t('indexing')}
                    </StatusBadge>
                  ) : (
                    <StatusBadge tone="success">
                      <CheckCircle2 className="h-3 w-3 mr-1 inline" />
                      {t('healthy')}
                    </StatusBadge>
                  )
                ) : (
                  <StatusBadge tone="danger">
                    <XCircle className="h-3 w-3 mr-1 inline" />
                    {t('unhealthy')}
                  </StatusBadge>
                )}
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Indexed Documents</span>
                <span className="text-sm font-mono font-semibold">
                  {status ? t('documentsCount', { count: status.numberOfDocuments }) : '—'}
                </span>
              </div>
            </div>
          )}
        </ModalBody>

        <ModalFooter className="flex justify-between items-center sm:justify-between">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void fetchStatus()}
            disabled={loading || triggering}
          >
            <RefreshCw className={`h-4 w-4 mr-1 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>

          <div className="flex gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleReindex()}
              disabled={loading || triggering || status?.healthy === false}
            >
              {triggering && <RefreshCw className="h-4 w-4 mr-1 animate-spin" />}
              {t('reindexButton')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
