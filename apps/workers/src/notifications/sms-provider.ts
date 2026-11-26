import { randomUUID } from 'node:crypto';
import type { Logger } from '@shopnetic/observability';

export interface SmsSendInput {
  to: string;
  text: string;
}

export interface SmsSendResult {
  messageId: string;
}

export interface SmsProvider {
  send(input: SmsSendInput): Promise<SmsSendResult>;
}

/**
 * Sandbox SMS adapter (`plan/15` section 2) — logs outbound SMS payloads in dev/test
 * without hitting a paid carrier gateway.
 */
export class SandboxSmsProvider implements SmsProvider {
  constructor(private readonly logger: Logger) {}

  async send(input: SmsSendInput): Promise<SmsSendResult> {
    const messageId = `sandbox-sms-${randomUUID()}`;
    this.logger.info({ messageId, to: input.to, length: input.text.length }, 'sandbox SMS sent');
    return { messageId };
  }
}
