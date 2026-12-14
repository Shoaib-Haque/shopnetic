import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../../messages/en/common.json';
import { OrderBadges } from './status';

afterEach(cleanup);

const renderBadges = (replacementOfReturnNumber: string | null) =>
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <OrderBadges order={{ status: 'confirmed', late: false, replacementOfReturnNumber }} />
    </NextIntlClientProvider>,
  );

describe('OrderBadges (plan/47 RT5)', () => {
  it('marks a replacement parcel with its return number', () => {
    renderBadges('RT-261214-AAAAAA');
    expect(screen.getByText('Replacement of RT-261214-AAAAAA')).toBeTruthy();
  });

  it('no badge on a normal parcel', () => {
    renderBadges(null);
    expect(screen.queryByText(/Replacement/)).toBeNull();
  });
});
