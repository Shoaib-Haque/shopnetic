'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  BULK_IMPORT_MAX_FILE_BYTES,
  type BulkImportJob,
  type DryRunImportResponse,
} from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  notify,
} from '@shopnetic/ui';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, UploadCloud } from 'lucide-react';
import {
  commitOfferImport,
  downloadOfferImportTemplate,
  dryRunOfferImport,
  pollOfferImportJob,
  requestOfferImportUrl,
  uploadFileToSignedUrl,
} from './api';

export interface BulkImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImportCompleted?: () => void;
}

type Step = 'select' | 'preview' | 'processing' | 'done';

export function BulkImportModal({ open, onOpenChange, onImportCompleted }: BulkImportModalProps) {
  const t = useTranslations('offers');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>('select');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadedKey, setUploadedKey] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<DryRunImportResponse | null>(null);
  const [activeJob, setActiveJob] = useState<BulkImportJob | null>(null);

  // Reset state when opening/closing
  useEffect(() => {
    if (!open) {
      setStep('select');
      setSelectedFile(null);
      setUploadedKey(null);
      setIsValidating(false);
      setIsCommitting(false);
      setDryRunResult(null);
      setActiveJob(null);
    }
  }, [open]);

  // Poll active import job if processing
  useEffect(() => {
    if (step !== 'processing' || !activeJob?.id) return;

    let isSubscribed = true;
    const interval = setInterval(async () => {
      try {
        const job = await pollOfferImportJob(activeJob.id);
        if (!isSubscribed) return;
        setActiveJob(job);

        if (job.status === 'completed' || job.status === 'failed') {
          clearInterval(interval);
          setStep('done');
          if (job.status === 'completed' && onImportCompleted) {
            onImportCompleted();
          }
        }
      } catch (err) {
        if (!isSubscribed) return;
        notify.error(err instanceof Error ? err.message : 'Unknown polling error');
      }
    }, 1500);

    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [step, activeJob?.id, onImportCompleted]);

  const handleDownloadTemplate = async () => {
    try {
      const csv = await downloadOfferImportTemplate();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'offers-template.csv');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Could not generate template');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > BULK_IMPORT_MAX_FILE_BYTES) {
      notify.error('CSV file must not exceed 5MB.');
      return;
    }

    setSelectedFile(file);
    setDryRunResult(null);
    setUploadedKey(null);
  };

  const handleValidate = async () => {
    if (!selectedFile) return;

    setIsValidating(true);
    try {
      // 1. Request presigned upload URL
      const { uploadUrl, fileKey } = await requestOfferImportUrl(selectedFile.name);

      // 2. Upload binary CSV
      await uploadFileToSignedUrl(uploadUrl, selectedFile);
      setUploadedKey(fileKey);

      // 3. Dry run validate
      const result = await dryRunOfferImport(fileKey);
      setDryRunResult(result);
      setStep('preview');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Could not validate CSV file');
    } finally {
      setIsValidating(false);
    }
  };

  const handleCommit = async () => {
    if (!uploadedKey) return;

    setIsCommitting(true);
    try {
      const commitRes = await commitOfferImport(uploadedKey);
      const initialJob = await pollOfferImportJob(commitRes.jobId);
      setActiveJob(initialJob);
      setStep('processing');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Could not enqueue import job');
    } finally {
      setIsCommitting(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <ModalHeader>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-primary" />
            <ModalTitle>{t('bulk.title')}</ModalTitle>
          </div>
          <ModalDescription>{t('bulk.subtitle')}</ModalDescription>
        </ModalHeader>

        <ModalBody className="space-y-4 py-2">
          {step === 'select' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 bg-muted/40 rounded-lg border border-border">
                <div className="text-sm">
                  <p className="font-medium text-foreground">Need a starting template?</p>
                  <p className="text-xs text-muted-foreground">
                    Download the standardized RFC-4180 CSV header format.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleDownloadTemplate}
                  className="gap-1.5"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t('bulk.downloadTemplate')}
                </Button>
              </div>

              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-border hover:border-primary/60 rounded-xl p-8 text-center cursor-pointer transition-colors bg-muted/20"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <UploadCloud className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                <p className="text-sm font-medium text-foreground">{t('bulk.dropzone')}</p>
                <p className="text-xs text-muted-foreground mt-1">{t('bulk.dropzoneHint')}</p>
              </div>

              {selectedFile && (
                <div className="flex items-center justify-between p-3 bg-card rounded-lg border border-border text-sm">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-primary" />
                    <div>
                      <span className="font-medium">{selectedFile.name}</span>
                      <span className="text-xs text-muted-foreground ml-2">
                        ({formatFileSize(selectedFile.size)})
                      </span>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                  >
                    {t('bulk.changeFile')}
                  </Button>
                </div>
              )}
            </div>
          )}

          {step === 'preview' && dryRunResult && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-3 bg-muted/40 rounded-lg border border-border">
                  <p className="text-xs text-muted-foreground uppercase font-medium tracking-wider">
                    Total Rows
                  </p>
                  <p className="text-2xl font-bold text-foreground mt-1">
                    {dryRunResult.totalRows}
                  </p>
                </div>
                <div className="p-3 bg-emerald-500/10 rounded-lg border border-emerald-500/20">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 uppercase font-medium tracking-wider">
                    Valid Rows
                  </p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                    {dryRunResult.validRows}
                  </p>
                </div>
                <div className="p-3 bg-rose-500/10 rounded-lg border border-rose-500/20">
                  <p className="text-xs text-rose-700 dark:text-rose-400 uppercase font-medium tracking-wider">
                    Errors
                  </p>
                  <p className="text-2xl font-bold text-rose-700 dark:text-rose-400 mt-1">
                    {dryRunResult.invalidRows}
                  </p>
                </div>
              </div>

              {dryRunResult.errors.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
                    <AlertCircle className="h-4 w-4" />
                    <span>
                      {t('bulk.errorsTitle')} ({dryRunResult.errors.length})
                    </span>
                  </div>
                  <div className="border border-border rounded-lg max-h-56 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-16">{t('bulk.colRow')}</TableHead>
                          <TableHead className="w-36">{t('bulk.colSku')}</TableHead>
                          <TableHead>{t('bulk.colError')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {dryRunResult.errors.map((err, idx) => (
                          <TableRow key={`${err.rowNumber}-${idx}`}>
                            <TableCell className="font-mono text-xs">{err.rowNumber}</TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">
                              {err.sku || '—'}
                            </TableCell>
                            <TableCell className="text-xs text-rose-600 dark:text-rose-400">
                              {err.error}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 'processing' && activeJob && (
            <div className="text-center py-6 space-y-4">
              <Spinner className="h-8 w-8 mx-auto text-primary" />
              <div>
                <h4 className="font-semibold text-base">{t('bulk.processingTitle')}</h4>
                <p className="text-xs text-muted-foreground mt-1">{t('bulk.processingSubtitle')}</p>
              </div>
              <div className="w-full bg-muted rounded-full h-2.5 max-w-md mx-auto overflow-hidden">
                <div
                  className="bg-primary h-2.5 rounded-full transition-all duration-300"
                  style={{
                    width: `${
                      activeJob.totalRows > 0
                        ? Math.min(
                            100,
                            Math.round((activeJob.processedRows / activeJob.totalRows) * 100),
                          )
                        : 5
                    }%`,
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {t('bulk.progress', {
                  processed: activeJob.processedRows,
                  total: activeJob.totalRows,
                })}
              </p>
            </div>
          )}

          {step === 'done' && activeJob && (
            <div className="text-center py-6 space-y-4">
              {activeJob.status === 'completed' ? (
                <>
                  <CheckCircle2 className="h-10 w-10 text-emerald-700 dark:text-emerald-400 mx-auto" />
                  <div>
                    <h4 className="font-semibold text-lg">{t('bulk.completedTitle')}</h4>
                    <p className="text-xs text-muted-foreground mt-1">
                      {t('bulk.completedDesc', {
                        succeeded: activeJob.succeededRows,
                        failed: activeJob.failedRows,
                      })}
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <AlertCircle className="h-10 w-10 text-rose-600 mx-auto" />
                  <div>
                    <h4 className="font-semibold text-lg">{t('bulk.failedTitle')}</h4>
                    <p className="text-xs text-muted-foreground mt-1">
                      The bulk import processor encountered an unrecoverable failure.
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </ModalBody>

        <ModalFooter>
          {step === 'select' && (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('bulk.close')}
              </Button>
              <Button
                type="button"
                disabled={!selectedFile || isValidating}
                onClick={handleValidate}
              >
                {isValidating ? (
                  <>
                    <Spinner className="mr-1.5 h-4 w-4" />
                    {t('bulk.validating')}
                  </>
                ) : (
                  t('bulk.validateButton')
                )}
              </Button>
            </>
          )}

          {step === 'preview' && (
            <>
              <Button type="button" variant="outline" onClick={() => setStep('select')}>
                {t('bulk.changeFile')}
              </Button>
              <Button
                type="button"
                disabled={!dryRunResult || dryRunResult.validRows === 0 || isCommitting}
                onClick={handleCommit}
              >
                {isCommitting ? (
                  <>
                    <Spinner className="mr-1.5 h-4 w-4" />
                    {t('bulk.committing')}
                  </>
                ) : (
                  t('bulk.commitButton', { count: dryRunResult?.validRows ?? 0 })
                )}
              </Button>
            </>
          )}

          {step === 'done' && (
            <Button type="button" className="w-full" onClick={() => onOpenChange(false)}>
              {t('bulk.close')}
            </Button>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
