import { afterEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Modal, ModalContent, ModalTitle } from '../index';

function Page({ removeOnClose = false }: { removeOnClose?: boolean }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(true);
  return (
    <>
      {shown ? (
        <button type="button" onClick={() => setOpen(true)}>
          Cancel parcel
        </button>
      ) : null}
      <button type="button">Other</button>
      <Modal
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o && removeOnClose) setShown(false);
        }}
      >
        <ModalContent aria-describedby={undefined} closeLabel="Close">
          <ModalTitle>Cancel</ModalTitle>
          <input aria-label="Note" />
        </ModalContent>
      </Modal>
    </>
  );
}

afterEach(cleanup);

describe('Modal focus', () => {
  it('Esc gives the focus back to the button that opened it', async () => {
    render(<Page />);
    const opener = screen.getByRole('button', { name: 'Cancel parcel' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('a button that is gone gets no focus and nothing breaks', async () => {
    render(<Page removeOnClose />);
    const opener = screen.getByRole('button', { name: 'Cancel parcel' });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Cancel parcel' })).toBeNull();
    expect(document.activeElement).not.toBe(opener);
  });
});
