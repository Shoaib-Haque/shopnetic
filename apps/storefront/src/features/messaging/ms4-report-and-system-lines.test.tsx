import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SYSTEM_LINE_KINDS, type MessageView } from '@shopnetic/contracts';
import messages from '../../../messages/en/orders.json';
import { ReportMessagePanel } from './report-message-panel';
import { SystemLine } from './system-line';

const threadId = '01950000-0000-7000-8000-000000000001';
const messageId = '01950000-0000-7000-8000-000000000002';
const fetchMock = vi.fn<typeof fetch>();

const line = (over: Partial<MessageView>): MessageView => ({
  id: messageId,
  threadId,
  senderKind: 'system',
  senderAccountId: null,
  body: null,
  product: null,
  returnRef: null,
  systemKind: null,
  attachments: [],
  createdAt: '2026-12-15T09:00:00.000Z',
  ...over,
});

function show(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Report panel (plan/48 MS-T10)', () => {
  it('sends one report on a double click, then closes', async () => {
    let release: (r: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    const onClose = vi.fn();
    show(
      <ReportMessagePanel
        threadId={threadId}
        messageId={messageId}
        onClose={onClose}
        errorText={() => 'failed text'}
      />,
    );
    const send = screen.getByRole('button', { name: messages.orders.messages.reportSubmit });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      messageId,
      reasonCategory: 'offensive',
    });
    release(
      new Response(
        JSON.stringify({
          data: { id: messageId, status: 'pending', createdAt: '2026-12-15T09:00:00.000Z' },
        }),
        { status: 201 },
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('keeps the note and shows the error when sending fails, then can send again', async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ error: { code: 'INTERNAL', message: 'raw' } }), {
          status: 500,
        }),
    );
    const onClose = vi.fn();
    show(
      <ReportMessagePanel
        threadId={threadId}
        messageId={messageId}
        onClose={onClose}
        errorText={() => 'failed text'}
      />,
    );
    const note = screen.getByLabelText(messages.orders.messages.reportNoteLabel);
    fireEvent.change(note, { target: { value: 'He insulted me' } });
    fireEvent.click(screen.getByRole('button', { name: messages.orders.messages.reportSubmit }));
    expect((await screen.findByRole('alert')).textContent).toBe('failed text');
    expect(screen.getByDisplayValue('He insulted me')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: messages.orders.messages.reportSubmit }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});

describe('System lines (plan/48 MS-D12, MS-T9)', () => {
  it('every kind has its own text', () => {
    const texts: Record<string, string> = messages.orders.messages.systemLines;
    for (const kind of SYSTEM_LINE_KINDS) expect(texts[kind], kind).toBeTruthy();
  });

  it('a checked return shows each item and links to the return', () => {
    show(
      <SystemLine
        locale="en"
        message={line({
          systemKind: 'return_inspected_partial',
          returnRef: {
            id: messageId,
            returnNumber: 'RT-1',
            status: 'inspected',
            items: [
              { title: 'Mug', qty: 1, inspection: 'resellable' },
              { title: 'Lamp', qty: 2, inspection: 'rejected' },
            ],
          },
        })}
      />,
    );
    expect(screen.getByText('Mug × 1: Accepted')).toBeTruthy();
    expect(screen.getByText('Lamp × 2: Rejected')).toBeTruthy();
    expect(screen.getByRole('link').getAttribute('href')).toBe('/en/account/returns/RT-1');
  });

  it('a staff warning shows who wrote it and the text; an unknown kind has a fallback', () => {
    show(
      <SystemLine
        locale="en"
        message={line({ systemKind: 'staff_warning_buyer', body: 'Stay polite' })}
      />,
    );
    expect(screen.getByText('Warning from Shopnetic')).toBeTruthy();
    expect(screen.getByText('Stay polite')).toBeTruthy();
    cleanup();
    show(<SystemLine locale="en" message={line({ systemKind: 'something_new' })} />);
    expect(screen.getByText('Update from Shopnetic')).toBeTruthy();
  });
});
