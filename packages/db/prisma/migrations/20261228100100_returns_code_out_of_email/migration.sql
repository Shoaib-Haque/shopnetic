-- plan/47 RT-T15 + plan/42: the return code, like the delivery code, is never in an email.
-- Rewrite the seeded v1 email template only when it still has the seeded text (admin edits kept).
UPDATE "identity"."notification_template"
SET "body_template" = E'Your return request {{returnNumber}} for order {{orderNumber}} has been approved.\n\nYour 6-digit return code is on the return page. Give it to our delivery staff when they pick up your item.\n\n{{buyerLink}}\n'
WHERE "event_key" = 'buyer.return_approved'
  AND "channel" = 'email'
  AND "locale" = 'en'
  AND "version" = 1
  AND "body_template" = E'Your return request {{returnNumber}} for order {{orderNumber}} has been approved.\n\nReturn code: {{returnCode}}\nGive this 6-digit code to our delivery staff when they pick up your item.\n\n{{buyerLink}}\n';
