-- RV-17: a sign-in code works once. Holds the 30-second step of the last accepted code.
ALTER TABLE "identity"."totp_secret" ADD COLUMN "last_used_step" INTEGER;
