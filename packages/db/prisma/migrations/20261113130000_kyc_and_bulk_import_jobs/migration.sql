-- CreateEnum
CREATE TYPE "seller"."KycDocumentKind" AS ENUM ('government_id', 'business_registration', 'tax_id');

-- CreateEnum
CREATE TYPE "seller"."KycDocumentStatus" AS ENUM ('pending', 'verified', 'rejected_resubmit_needed');

-- CreateEnum
CREATE TYPE "seller"."KycStatus" AS ENUM ('unsubmitted', 'pending', 'verified', 'rejected_resubmit_needed');

-- CreateEnum
CREATE TYPE "inventory"."ImportJobType" AS ENUM ('offers', 'products');

-- CreateEnum
CREATE TYPE "inventory"."ImportJobStatus" AS ENUM ('pending', 'processing', 'completed', 'failed');

-- AlterTable
ALTER TABLE "seller"."seller" ADD COLUMN "kyc_status" "seller"."KycStatus" NOT NULL DEFAULT 'unsubmitted';

-- CreateTable
CREATE TABLE "seller"."kyc_document" (
    "id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "kind" "seller"."KycDocumentKind" NOT NULL,
    "file_key" TEXT NOT NULL,
    "status" "seller"."KycDocumentStatus" NOT NULL DEFAULT 'pending',
    "reviewed_by" UUID,
    "reject_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kyc_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory"."import_job" (
    "id" UUID NOT NULL,
    "type" "inventory"."ImportJobType" NOT NULL,
    "plane" VARCHAR(20) NOT NULL,
    "actor_id" UUID NOT NULL,
    "seller_id" UUID,
    "file_key" TEXT NOT NULL,
    "status" "inventory"."ImportJobStatus" NOT NULL DEFAULT 'pending',
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "processed_rows" INTEGER NOT NULL DEFAULT 0,
    "succeeded_rows" INTEGER NOT NULL DEFAULT 0,
    "failed_rows" INTEGER NOT NULL DEFAULT 0,
    "row_errors" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "import_job_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "kyc_document_seller_id_kind_idx" ON "seller"."kyc_document"("seller_id", "kind");

-- CreateIndex
CREATE INDEX "kyc_document_status_created_at_idx" ON "seller"."kyc_document"("status", "created_at");

-- CreateIndex
CREATE INDEX "import_job_seller_id_status_idx" ON "inventory"."import_job"("seller_id", "status");

-- CreateIndex
CREATE INDEX "import_job_actor_id_status_idx" ON "inventory"."import_job"("actor_id", "status");

-- AddForeignKey
ALTER TABLE "seller"."kyc_document" ADD CONSTRAINT "kyc_document_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "seller"."seller"("id") ON DELETE CASCADE ON UPDATE CASCADE;
