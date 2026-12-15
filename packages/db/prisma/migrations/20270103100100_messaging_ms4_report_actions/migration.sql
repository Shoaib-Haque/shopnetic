-- plan/48 MS4 (MS-T10): what staff can do about a reported message. Own migration: new enum values.
ALTER TYPE "review"."ReportActionTaken" ADD VALUE IF NOT EXISTS 'message_warned';
ALTER TYPE "review"."ReportActionTaken" ADD VALUE IF NOT EXISTS 'thread_locked';
ALTER TYPE "review"."ReportActionTaken" ADD VALUE IF NOT EXISTS 'sender_restricted';
