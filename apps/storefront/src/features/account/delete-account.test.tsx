import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import commonMessages from '../../../messages/en/common.json';
import { DeleteAccount } from './delete-account';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fetchMock = vi.fn<typeof fetch>();
const replace = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  replace.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { ...window.location, replace });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open() {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <DeleteAccount locale="en" />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
  return within(screen.getByRole('dialog'));
}

const fill = (d: ReturnType<typeof open>, password: string, word: string) => {
  fireEvent.change(d.getByLabelText('Password'), { target: { value: password } });
  fireEvent.change(d.getByLabelText('Type DELETE to confirm'), { target: { value: word } });
};

describe('Delete my account (plan/43 BM3b)', () => {
  it('needs the password and DELETE; nothing is sent before', async () => {
    const d = open();
    expect(d.getByText(/deleted in 7 days/)).toBeTruthy();
    fireEvent.click(d.getByRole('button', { name: 'Delete my account' }));
    expect(d.getByText('Enter your password.')).toBeTruthy();
    expect(d.getByText('Type DELETE in capital letters.')).toBeTruthy();
    fill(d, '12345678', 'delete');
    fireEvent.click(d.getByRole('button', { name: 'Delete my account' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends once, then leaves for the "will be deleted" page with the date', async () => {
    const d = open();
    fill(d, '12345678', 'DELETE');
    fetchMock.mockResolvedValueOnce(json({ data: { deletionDueAt: '2026-12-09T08:00:00.000Z' } }));
    const submit = d.getByRole('button', { name: 'Delete my account' });
    await act(async () => {
      fireEvent.click(submit);
      fireEvent.click(submit);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/account/deletion');
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      password: '12345678',
      confirm: 'DELETE',
    });
    expect(replace).toHaveBeenCalledWith('/en/account/deletion-scheduled?on=2026-12-09');
  });

  it.each([
    [
      json({ error: { code: 'INVALID_CREDENTIALS', status: 422 } }, 422),
      'That password is not right.',
    ],
    [
      json({ error: { code: 'BUYER_ANONYMIZE_BLOCKED', status: 409 } }, 409),
      'This account owns a shop. Close the shop in the seller portal first.',
    ],
    [
      json({ error: { code: 'INTERNAL', status: 500 } }, 500),
      'Something went wrong. Please try again.',
    ],
  ])('shows the error and stays open (%#)', async (response, message) => {
    const d = open();
    fill(d, '12345678', 'DELETE');
    fetchMock.mockResolvedValueOnce(response);
    await act(async () => {
      fireEvent.click(d.getByRole('button', { name: 'Delete my account' }));
    });
    expect(await d.findByText(message)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('a new try clears the last server error', async () => {
    const d = open();
    fill(d, 'wrongpass1', 'DELETE');
    fetchMock.mockResolvedValueOnce(
      json({ error: { code: 'INVALID_CREDENTIALS', status: 422 } }, 422),
    );
    await act(async () => {
      fireEvent.click(d.getByRole('button', { name: 'Delete my account' }));
    });
    expect(await d.findByText('That password is not right.')).toBeTruthy();
    fill(d, '', '');
    fireEvent.click(d.getByRole('button', { name: 'Delete my account' }));
    expect(d.getByText('Enter your password.')).toBeTruthy();
    expect(d.queryByText('That password is not right.')).toBeNull();
  });

  it('offline: the connection message', async () => {
    const d = open();
    fill(d, '12345678', 'DELETE');
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(async () => {
      fireEvent.click(d.getByRole('button', { name: 'Delete my account' }));
    });
    expect(await d.findByText(/couldn't reach the server/)).toBeTruthy();
  });
});
