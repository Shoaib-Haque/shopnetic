import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { linePictureClass } from '../aisle-palette';
import { LineDepartment } from './line-department';

afterEach(cleanup);

const kitchen = { slug: 'home-kitchen', name: { en: 'Home & Kitchen' }, colorToken: null };

describe('department on a line (plan/54 SR-P3, SR-P4)', () => {
  it('takes the staff colour first, then the one of the department, then none', () => {
    expect(linePictureClass({ ...kitchen, colorToken: 'sport' })).toBe('aisle-line-pic a-sport');
    expect(linePictureClass(kitchen)).toBe('aisle-line-pic a-kitchen');
    expect(linePictureClass(null)).toBe('aisle-line-pic');
  });

  it('writes the name, and nothing when the product is gone', () => {
    const { container, rerender } = render(<LineDepartment department={kitchen} locale="en" />);
    expect(container.textContent).toBe('Home & Kitchen');
    rerender(<LineDepartment department={undefined} locale="en" />);
    expect(container.textContent).toBe('');
  });
});
