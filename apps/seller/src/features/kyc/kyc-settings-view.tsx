'use client';

import { useId, useRef, useState } from 'react';
import Link from 'next/link';
import type { KycDocument, KycDocumentKind, KycStatus } from '@shopnetic/contracts';
import { Button, StatusBadge, Spinner, notify } from '@shopnetic/ui';
import {
  AlertCircle,
  Clock,
  ExternalLink,
  FileText,
  ShieldAlert,
  ShieldCheck,
  Store,
  UploadCloud,
} from 'lucide-react';
import {
  fetchKycDocumentViewUrl,
  fetchSellerKyc,
  requestKycUploadUrl,
  submitKycDocument,
  uploadKycBinary,
} from './api';

export interface KycSettingsViewProps {
  initialStatus: KycStatus;
  initialDocuments: KycDocument[];
  locale: string;
}

interface DocKindMeta {
  kind: KycDocumentKind;
  title: string;
  description: string;
  allowedFormats: string;
}

const DOCUMENT_KINDS: DocKindMeta[] = [
  {
    kind: 'government_id',
    title: 'Government-Issued Photo ID',
    description:
      'Passport, Driver’s License, or National Identity Card of the authorized merchant representative.',
    allowedFormats: 'JPEG, PNG, WebP or PDF (Max 5MB)',
  },
  {
    kind: 'business_registration',
    title: 'Business Registration Document',
    description:
      'Certificate of Incorporation, Articles of Organization, or Official Business License.',
    allowedFormats: 'JPEG, PNG, WebP or PDF (Max 5MB)',
  },
  {
    kind: 'tax_id',
    title: 'Tax Identification Document',
    description:
      'W-9, W-8BEN-E, VAT Certificate, or official government tax registration confirmation.',
    allowedFormats: 'JPEG, PNG, WebP or PDF (Max 5MB)',
  },
];

export function KycSettingsView({ initialStatus, initialDocuments, locale }: KycSettingsViewProps) {
  const [kycStatus, setKycStatus] = useState<KycStatus>(initialStatus);
  const [documents, setDocuments] = useState<KycDocument[]>(initialDocuments);
  const [uploadingKind, setUploadingKind] = useState<KycDocumentKind | null>(null);
  const [viewingDocId, setViewingDocId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedKindRef = useRef<KycDocumentKind | null>(null);
  const inputId = useId();

  // Find latest document per kind
  const latestByKind: Partial<Record<KycDocumentKind, KycDocument>> = {};
  for (const doc of documents) {
    if (!latestByKind[doc.kind]) {
      latestByKind[doc.kind] = doc;
    }
  }

  const handleSelectFile = (kind: KycDocumentKind) => {
    selectedKindRef.current = kind;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const kind = selectedKindRef.current;
    if (!file || !kind) return;

    if (file.size > 5 * 1024 * 1024) {
      notify.error('File size must not exceed 5MB');
      return;
    }

    setUploadingKind(kind);
    try {
      // 1. Request presigned upload URL
      const { uploadUrl, fileKey } = await requestKycUploadUrl(
        kind,
        file.name,
        file.type || 'application/pdf',
      );

      // 2. Upload binary
      await uploadKycBinary(uploadUrl, file);

      // 3. Submit document to compliance pipeline
      await submitKycDocument(kind, fileKey);

      notify.saved('Document submitted for compliance review');

      // Refresh seller KYC status and list
      const fresh = await fetchSellerKyc();
      setKycStatus(fresh.kycStatus);
      setDocuments(fresh.documents);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to upload document');
    } finally {
      setUploadingKind(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleView = async (documentId: string) => {
    setViewingDocId(documentId);
    try {
      const viewUrl = await fetchKycDocumentViewUrl(documentId);
      window.open(viewUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Could not generate view URL');
    } finally {
      setViewingDocId(null);
    }
  };

  return (
    <div className="space-y-6" data-testid="kyc-settings-view">
      {/* Hidden file input */}
      <input
        id={inputId}
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Header and navigation tabs */}
      <div className="border-b pb-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Shop Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Manage your storefront profile, vacation mode, and compliance verification.
        </p>

        <div className="flex items-center gap-4 mt-6">
          <Link
            href={`/${locale}/settings/shop`}
            className="pb-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors border-b-2 border-transparent"
          >
            Store Profile
          </Link>
          <span className="pb-2 text-sm font-medium text-foreground border-b-2 border-primary">
            Identity & KYC Verification
          </span>
        </div>
      </div>

      {/* Overall Verification Status Banner */}
      {kycStatus === 'verified' && (
        <div className="flex items-center gap-3 p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-950 dark:text-emerald-200">
          <ShieldCheck className="h-6 w-6 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <div className="text-sm">
            <span className="font-semibold block">Merchant Identity Verified</span>
            <span>All required KYC documents have been reviewed and approved by compliance.</span>
          </div>
        </div>
      )}

      {kycStatus === 'pending' && (
        <div className="flex items-center gap-3 p-4 bg-amber-500/10 border border-amber-500/20 rounded-xl text-amber-950 dark:text-amber-200">
          <Clock className="h-6 w-6 text-amber-700 dark:text-amber-400 shrink-0" />
          <div className="text-sm">
            <span className="font-semibold block">Documents Under Review</span>
            <span>
              Your compliance documents have been submitted and are pending administrative review.
            </span>
          </div>
        </div>
      )}

      {kycStatus === 'rejected_resubmit_needed' && (
        <div className="flex items-center gap-3 p-4 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-950 dark:text-rose-200">
          <ShieldAlert className="h-6 w-6 text-rose-600 shrink-0" />
          <div className="text-sm">
            <span className="font-semibold block">Action Required: Changes Requested</span>
            <span>
              One or more documents require resubmission. Please review the feedback below and
              upload updated copies.
            </span>
          </div>
        </div>
      )}

      {kycStatus === 'unsubmitted' && (
        <div className="flex items-center gap-3 p-4 bg-muted/50 border border-border rounded-xl">
          <Store className="h-6 w-6 text-muted-foreground shrink-0" />
          <div className="text-sm">
            <span className="font-semibold block text-foreground">Verification Unsubmitted</span>
            <span className="text-muted-foreground">
              Upload the three required documents below to complete compliance verification.
            </span>
          </div>
        </div>
      )}

      {/* 3 Document Cards */}
      <div className="grid grid-cols-1 gap-4">
        {DOCUMENT_KINDS.map((docMeta) => {
          const doc = latestByKind[docMeta.kind];
          const isUploading = uploadingKind === docMeta.kind;
          const isViewing = doc && viewingDocId === doc.id;

          return (
            <div
              key={docMeta.kind}
              data-testid={`kyc-card-${docMeta.kind}`}
              className="rounded-xl border bg-card p-5 shadow-sm space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="p-2.5 bg-muted/60 rounded-lg text-primary shrink-0 mt-0.5">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-foreground text-sm">{docMeta.title}</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">{docMeta.description}</p>
                    <p className="text-[11px] text-muted-foreground mt-1">
                      {docMeta.allowedFormats}
                    </p>
                  </div>
                </div>

                <div className="shrink-0">
                  <StatusBadge
                    tone={
                      doc?.status === 'verified'
                        ? 'success'
                        : doc?.status === 'pending'
                          ? 'warning'
                          : doc?.status === 'rejected_resubmit_needed'
                            ? 'danger'
                            : 'neutral'
                    }
                  >
                    {doc?.status === 'verified'
                      ? 'Verified'
                      : doc?.status === 'pending'
                        ? 'Pending Review'
                        : doc?.status === 'rejected_resubmit_needed'
                          ? 'Changes Needed'
                          : 'Not Submitted'}
                  </StatusBadge>
                </div>
              </div>

              {/* Rejection Alert Box */}
              {doc?.status === 'rejected_resubmit_needed' && doc.rejectReason && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-lg flex items-start gap-2 text-xs text-rose-800 dark:text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                  <div>
                    <span className="font-semibold">Reason from Compliance: </span>
                    <span>{doc.rejectReason}</span>
                  </div>
                </div>
              )}

              {/* Actions Footer */}
              <div className="flex items-center justify-between pt-2 border-t text-xs">
                <div>
                  {doc && (
                    <span className="text-muted-foreground font-mono text-[11px]">
                      Submitted: {new Date(doc.createdAt).toLocaleDateString()}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {doc && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={Boolean(isViewing)}
                      onClick={() => handleView(doc.id)}
                      className="gap-1.5"
                    >
                      {isViewing && <Spinner className="h-3 w-3" />}
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>View File</span>
                    </Button>
                  )}

                  <Button
                    type="button"
                    variant={doc?.status === 'verified' ? 'outline' : 'primary'}
                    size="sm"
                    disabled={isUploading}
                    onClick={() => handleSelectFile(docMeta.kind)}
                    className="gap-1.5"
                  >
                    {isUploading ? (
                      <>
                        <Spinner className="h-3.5 w-3.5" />
                        <span>Uploading…</span>
                      </>
                    ) : (
                      <>
                        <UploadCloud className="h-3.5 w-3.5" />
                        <span>{doc ? 'Upload New Version' : 'Upload Document'}</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
