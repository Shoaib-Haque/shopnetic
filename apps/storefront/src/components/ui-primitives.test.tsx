import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Surface, SectionHeader, Kbd, Monogram } from '@shopnetic/ui';

describe('UI Primitives (plan/40 section 4)', () => {
  describe('Surface (plan/40 section 4.1)', () => {
    it('renders default flat variant with rounded-card', () => {
      render(<Surface data-testid="surface">Content</Surface>);
      const el = screen.getByTestId('surface');
      expect(el.className).toContain('bg-surface');
      expect(el.className).toContain('rounded-card');
      expect(el.tagName).toBe('DIV');
      expect(el.textContent).toBe('Content');
    });

    it('renders raised variant with shadow-1', () => {
      render(
        <Surface variant="raised" data-testid="surface-raised">
          Raised
        </Surface>,
      );
      const el = screen.getByTestId('surface-raised');
      expect(el.className).toContain('shadow-1');
    });

    it('renders interactive variant with transition and focus ring', () => {
      render(
        <Surface variant="interactive" data-testid="surface-interactive">
          Interactive
        </Surface>,
      );
      const el = screen.getByTestId('surface-interactive');
      expect(el.className).toContain('shadow-1');
      expect(el.className).toContain('transition-all');
      expect(el.className).toContain('focus-within:ring-2');
    });

    it('renders polymorphic component (as="section" / "article") with padding', () => {
      render(
        <Surface as="section" padding="md" data-testid="surface-section">
          Section
        </Surface>,
      );
      const el = screen.getByTestId('surface-section');
      expect(el.tagName).toBe('SECTION');
      expect(el.className).toContain('p-4');
    });
  });

  describe('SectionHeader (plan/40 section 4.2)', () => {
    it('renders title as h2 by default with optional subtitle', () => {
      render(<SectionHeader title="Trending Deals" subtitle="Handpicked for you" />);
      const heading = screen.getByRole('heading', { level: 2, name: 'Trending Deals' });
      expect(heading).toBeDefined();
      expect(heading.className).toContain('text-h2');
      expect(screen.getByText('Handpicked for you')).toBeDefined();
    });

    it('renders title as h3 when requested', () => {
      render(<SectionHeader title="Sub-section" as="h3" />);
      const heading = screen.getByRole('heading', { level: 3, name: 'Sub-section' });
      expect(heading).toBeDefined();
      expect(heading.className).toContain('text-h3');
    });

    it('renders action link with >= 44px touch target and arrow icon', () => {
      render(
        <SectionHeader
          title="Electronics"
          action={{ href: '/c/electronics', label: 'View all' }}
        />,
      );
      const link = screen.getByRole('link', { name: /View all/i });
      expect(link.getAttribute('href')).toBe('/c/electronics');
      expect(link.className).toContain('min-h-[44px]');
    });
  });

  describe('Kbd (plan/40 section 4.9)', () => {
    it('renders key hint element', () => {
      render(<Kbd>⌘K</Kbd>);
      const kbd = screen.getByText(/K/);
      expect(kbd.tagName).toBe('KBD');
      expect(kbd.className).toContain('bg-surface-sunken');
      expect(kbd.className).toContain('text-caption');
    });
  });

  describe('Monogram (plan/40 section 4.8 & D6)', () => {
    it('renders 1-2 initials from brand/category name', () => {
      render(<Monogram name="Shopnetic Retail" />);
      const el = screen.getByRole('img', { name: 'Shopnetic Retail' });
      expect(el.textContent).toBe('SR');
      expect(el.className).toContain('rounded-card');
      expect(el.className).toContain('font-semibold');
    });

    it('handles single-word names', () => {
      render(<Monogram name="Apple" />);
      const el = screen.getByRole('img', { name: 'Apple' });
      expect(el.textContent).toBe('A');
    });

    it('renders deterministic tints consistently', () => {
      const { container: c1 } = render(<Monogram name="Samsung" />);
      const { container: c2 } = render(<Monogram name="Samsung" />);
      expect(c1.innerHTML).toBe(c2.innerHTML);
    });

    it('supports size variants', () => {
      render(<Monogram name="Nike" size="lg" data-testid="mono-lg" />);
      const el = screen.getByRole('img', { name: 'Nike' });
      expect(el.className).toContain('size-16');
      expect(el.className).toContain('text-h2');
    });
  });
});
