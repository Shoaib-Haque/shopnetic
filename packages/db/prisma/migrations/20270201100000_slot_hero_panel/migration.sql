-- plan/54 SR-T10: a home hero banner can take over the first big home panel, with its own colour and
-- picture. Expand only: existing banners keep NULL and show as a strip under the panels.
ALTER TABLE "promotion"."slot_item"
  ADD COLUMN "color_token" VARCHAR(24),
  ADD COLUMN "panel_image_key" VARCHAR(512),
  ADD COLUMN "panel_image_is_cutout" BOOLEAN;

ALTER TABLE "promotion"."slot_item" ADD CONSTRAINT "slot_item_panel_chk" CHECK (
  ("color_token" IS NULL) = ("panel_image_key" IS NULL) AND
  ("panel_image_key" IS NULL OR "slot" = 'home_hero')
);
