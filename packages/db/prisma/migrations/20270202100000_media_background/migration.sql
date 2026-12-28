-- plan/54 SR9: background removal. `file_key` stays the picture buyers see; the upload and the cutout
-- are both kept. Expand only: existing pictures keep NULL and are not touched.
CREATE TYPE "catalog"."MediaBackgroundState" AS ENUM ('waiting', 'removed', 'original', 'failed');

ALTER TABLE "catalog"."media_asset"
  ADD COLUMN "original_file_key" TEXT,
  ADD COLUMN "cutout_file_key" TEXT,
  ADD COLUMN "background_state" "catalog"."MediaBackgroundState";

-- The cutout can only be shown while the way back to the original is known.
ALTER TABLE "catalog"."media_asset" ADD CONSTRAINT "media_asset_background_chk" CHECK (
  "background_state" IS DISTINCT FROM 'removed' OR
  ("original_file_key" IS NOT NULL AND "cutout_file_key" IS NOT NULL AND "file_key" = "cutout_file_key")
);
