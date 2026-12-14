-- plan/47 RT5 (RT-D11): the rejection emails name the last day to ask Shopnetic to review.
-- Rewrite the seeded v1 email templates only when they still have the seeded text (admin edits kept).
UPDATE "identity"."notification_template"
SET "body_template" = E'Your return {{returnNumber}} for order {{orderNumber}} was rejected after inspection. If you disagree, you can ask Shopnetic to review until {{escalationDeadline}}; after that the items are sent back to you.\n\n{{buyerLink}}\n'
WHERE "event_key" = 'buyer.return_inspected.rejected'
  AND "channel" = 'email'
  AND "locale" = 'en'
  AND "version" = 1
  AND "body_template" = E'Your return {{returnNumber}} for order {{orderNumber}} was rejected after inspection. You can ask Shopnetic to review within 7 days.\n\n{{buyerLink}}\n';

UPDATE "identity"."notification_template"
SET "body_template" = E'Some items in return {{returnNumber}} were accepted (your refund will follow) and some were rejected. If you disagree, you can ask Shopnetic to review the rejected items until {{escalationDeadline}}; after that they are sent back to you.\n\n{{buyerLink}}\n'
WHERE "event_key" = 'buyer.return_inspected.partly_rejected'
  AND "channel" = 'email'
  AND "locale" = 'en'
  AND "version" = 1
  AND "body_template" = E'Some items in return {{returnNumber}} were accepted (your refund will follow) and some were rejected. View details on your return page.\n\n{{buyerLink}}\n';
