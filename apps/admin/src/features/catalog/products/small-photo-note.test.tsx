import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderAdmin } from '@/test/render';
import { SmallPhotoNote } from './small-photo-note';

afterEach(cleanup);

describe('SmallPhotoNote (plan/54 SR-T18)', () => {
  it('warns when the shorter side is under 1000 px', () => {
    renderAdmin(<SmallPhotoNote width={1600} height={999} />);
    expect(screen.getByTestId('small-photo')).toHaveTextContent('1600 × 999 px is small');
  });

  it.each([
    [1000, 1000],
    [null, null],
    [0, 0],
  ])('says nothing for %s × %s', (width, height) => {
    renderAdmin(<SmallPhotoNote width={width} height={height} />);
    expect(screen.queryByTestId('small-photo')).toBeNull();
  });
});
