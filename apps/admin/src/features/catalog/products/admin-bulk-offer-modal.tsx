'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BULK_IMPORT_MAX_FILE_BYTES,
  type BulkImportJob,
  type DryRunImportResponse,
  type SellerWithShop,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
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
  commitAdminOfferImport,
  downloadAdminOfferImportTemplate,
  dryRunAdminOfferImport,
  pollAdminOfferImportJob,
  requestAdminOfferImportUrl,
} from './api';

export interface AdminBulkOfferModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sellers: SellerWithShop[];
  initialSellerId?: string | null;
  onImportCompleted?: () => void;
}

type Step = 'select' | 'preview' | 'processing' | 'done';

export function AdminBulkOfferModal({
  open,
  onOpenChange,
  sellers,
  initialSellerId,
  onImportCompleted,
}: AdminBulkOfferModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [targetSellerId, setTargetSellerId] = useState<string>(initialSellerId || '');
  const [step, setStep] = useState<Step>('select');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadedKey, setUploadedKey] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<DryRunImportResponse | null>(null);
  const [activeJob, setActiveJob] = useState<BulkImportJob | null>(null);

  useEffect(() => {
    if (initialSellerId) {
      setTargetSellerId(initialSellerId);
    } else if (sellers.length > 0 && !targetSellerId) {
      const first = sellers[0];
      if (first) setTargetSellerId(first.id);
    }
  }, [initialSellerId, sellers, targetSellerId]);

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

  useEffect(() => {
    if (step !== 'processing' || !activeJob?.id) return;

    let isSubscribed = true;
    const interval = setInterval(async () => {
      try {
        const job = await pollAdminOfferImportJob(activeJob.id);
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
        notify.error(err instanceof Error ? err.message : 'Import polling error');
      }
    }, 1500);

    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [step, activeJob?.id, onImportCompleted]);

  const handleDownloadTemplate = async () => {
    try {
      const csv = await downloadAdminOfferImportTemplate(targetSellerId || undefined);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `offers-template-${targetSellerId || 'generic'}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Could not download template');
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
    if (!selectedFile || !targetSellerId) {
      notify.error('Please select a target seller and CSV file');
      return;
    }

    setIsValidating(true);
    try {
      const { uploadUrl, fileKey } = await requestAdminOfferImportUrl(selectedFile.name);

      const res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'content-type': selectedFile.type || 'text/csv' },
        body: selectedFile,
      });
      if (!res.ok) throw new Error('Upload to storage failed');

      setUploadedKey(fileKey);

      const result = await dryRunAdminOfferImport(fileKey, targetSellerId);
      setDryRunResult(result);
      setStep('preview');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Validation failed');
    } finally {
      setIsValidating(false);
    }
  };

  const handleCommit = async () => {
    if (!uploadedKey || !targetSellerId) return;

    setIsCommitting(true);
    try {
      const commitRes = await commitAdminOfferImport(uploadedKey, targetSellerId);
      const initialJob = await pollAdminOfferImportJob(commitRes.jobId);
      setActiveJob(initialJob);
      setStep('processing');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Import commit failed');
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
            <FileSpreadsheet className="size-5 text-primary" />
            <ModalTitle>Bulk Import Offers (Admin)</ModalTitle>
          </div>
          <ModalDescription>
            Import or update up to 2,000 offers for a specific merchant via CSV with dual actor
            attribution.
          </ModalDescription>
        </ModalHeader>

        <ModalBody className="space-y-4 py-2">
          {step === 'select' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground uppercase tracking-wider">
                  Target Seller / Merchant
                </label>
                <Select value={targetSellerId} onValueChange={setTargetSellerId}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select target seller…" />
                  </SelectTrigger>
                  <SelectContent>
                    {sellers.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.shop?.displayName || s.legalName} ({s.id.slice(0, 8)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between p-3 bg-muted/40 rounded-lg border border-border">
                <div className="text-sm">
                  <p className="font-medium text-foreground">Merchant Template</p>
                  <p className="text-xs text-muted-foreground">
                    Pre-populated with seller’s default warehouse name.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleDownloadTemplate}
                  disabled={!targetSellerId}
                  className="gap-1.5"
                >
                  <Download className="size-3.5" />
                  Download Template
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
                <UploadCloud className="size-10 text-muted-foreground mx-auto mb-3" />
                <p className="text-sm font-medium text-foreground">
                  Click to select or drag & drop a .csv file here
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Maximum 2,000 rows and 5MB file size.
                </p>
              </div>

              {selectedFile && (
                <div className="flex items-center justify-between p-3 bg-card rounded-lg border border-border text-sm">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="size-4 text-primary" />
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
                    Change file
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
                    <AlertCircle className="size-4" />
                    <span>Row Validation Errors ({dryRunResult.errors.length})</span>
                  </div>
                  <div className="border border-border rounded-lg max-h-56 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-16">Row</TableHead>
                          <TableHead className="w-36">SKU</TableHead>
                          <TableHead>Error Details</TableHead>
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
              <Spinner className="size-8 mx-auto text-primary" />
              <div>
                <h4 className="font-semibold text-base">Import Job Running</h4>
                <p className="text-xs text-muted-foreground mt-1">
                  Background worker is importing valid rows.
                </p>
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
                Processed {activeJob.processedRows} of {activeJob.totalRows} rows…
              </p>
            </div>
          )}

          {step === 'done' && activeJob && (
            <div className="text-center py-6 space-y-4">
              {activeJob.status === 'completed' ? (
                <>
                  <CheckCircle2 className="size-10 text-emerald-700 dark:text-emerald-400 mx-auto" />
                  <div>
                    <h4 className="font-semibold text-lg">Import Completed</h4>
                    <p className="text-xs text-muted-foreground mt-1">
                      Imported {activeJob.succeededRows} offers successfully ({activeJob.failedRows}{' '}
                      rows failed).
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <AlertCircle className="size-10 text-rose-600 mx-auto" />
                  <div>
                    <h4 className="font-semibold text-lg">Import Failed</h4>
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
                Close
              </Button>
              <Button
                type="button"
                disabled={!selectedFile || !targetSellerId || isValidating}
                onClick={handleValidate}
              >
                {isValidating ? (
                  <>
                    <Spinner className="mr-1.5 size-4" />
                    Validating…
                  </>
                ) : (
                  'Validate CSV'
                )}
              </Button>
            </>
          )}

          {step === 'preview' && (
            <>
              <Button type="button" variant="outline" onClick={() => setStep('select')}>
                Change File
              </Button>
              <Button
                type="button"
                disabled={!dryRunResult || dryRunResult.validRows === 0 || isCommitting}
                onClick={handleCommit}
              >
                {isCommitting ? (
                  <>
                    <Spinner className="mr-1.5 size-4" />
                    Committing…
                  </>
                ) : (
                  `Commit Import (${dryRunResult?.validRows ?? 0} valid rows)`
                )}
              </Button>
            </>
          )}

          {step === 'done' && (
            <Button type="button" className="w-full" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
