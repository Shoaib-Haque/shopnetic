import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { Surface, SectionHeader, Kbd, Monogram, Reveal, EmptyState } from '../index';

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
      expect(el.className).toContain('transition-[box-shadow,transform]');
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
    it('keeps an emoji whole', () => {
      render(<Monogram name="FX 🎧 Audio" />);
      expect(screen.getByText('F🎧')).toBeTruthy();
    });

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

  describe('Monogram decorative', () => {
    it('is hidden from assistive tech when decorative', () => {
      const { container } = render(<Monogram name="Audio" decorative />);
      const el = container.firstElementChild;
      expect(el?.getAttribute('aria-hidden')).toBe('true');
      expect(el?.getAttribute('role')).toBeNull();
    });
  });

  describe('Reveal (plan/40 section 4.6)', () => {
    type IOCallback = (entries: Array<{ isIntersecting: boolean }>) => void;
    let fire: IOCallback = () => undefined;
    const disconnect = vi.fn();
    const options: Array<{ threshold?: number }> = [];

    beforeEach(() => {
      disconnect.mockClear();
      options.length = 0;
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: IOCallback, opts: { threshold?: number }) {
            fire = cb;
            options.push(opts);
          }
          observe() {}
          disconnect() {
            disconnect();
          }
        },
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    it('starts hidden, reveals at 15% in view, then stops observing (once)', () => {
      render(
        <Reveal data-testid="reveal">
          <span>Hello</span>
        </Reveal>,
      );
      const el = screen.getByTestId('reveal');
      expect(el.tagName).toBe('DIV');
      expect(el.getAttribute('data-visible')).toBe('false');
      expect(el.className).toContain('opacity-0');
      expect(options[0]?.threshold).toBe(0.15);

      act(() => fire([{ isIntersecting: true }]));
      expect(el.getAttribute('data-visible')).toBe('true');
      expect(el.className).toContain('opacity-100');
      expect(disconnect).toHaveBeenCalled();
    });

    it('keeps reduced-motion users on the static path (CSS motion-reduce overrides)', () => {
      render(
        <Reveal data-testid="reveal-rm">
          <p>Content</p>
        </Reveal>,
      );
      const el = screen.getByTestId('reveal-rm');
      expect(el.className).toContain('motion-reduce:opacity-100');
      expect(el.className).toContain('motion-reduce:transform-none');
    });

    it('shows immediately when IntersectionObserver is unavailable', () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      render(
        <Reveal data-testid="reveal-no-io">
          <p>Visible</p>
        </Reveal>,
      );
      expect(screen.getByTestId('reveal-no-io').getAttribute('data-visible')).toBe('true');
    });
  });

  describe('EmptyState (plan/40 section 4.3)', () => {
    it('titleAs sets the heading level (h3 by default, h1 when it is the page)', () => {
      const { container, rerender } = render(
        <EmptyState illustration="notFound" title="Page not found" description="Gone." />,
      );
      expect(container.querySelector('h3')?.textContent).toBe('Page not found');
      rerender(
        <EmptyState
          illustration="notFound"
          title="Page not found"
          description="Gone."
          titleAs="h1"
        />,
      );
      expect(container.querySelector('h1')?.textContent).toBe('Page not found');
      expect(container.querySelector('h3')).toBeNull();
    });

    it('renders with cart illustration, title, description', () => {
      render(
        <EmptyState illustration="cart" title="No products yet" description="Check back soon." />,
      );
      expect(screen.getByText('No products yet')).toBeDefined();
      expect(screen.getByText('Check back soon.')).toBeDefined();
    });

    it('renders action link when href provided', () => {
      render(
        <EmptyState
          illustration="search"
          title="Nothing found"
          description="Try again."
          action={{ href: '/search', label: 'Search now' }}
        />,
      );
      const link = screen.getByRole('link', { name: 'Search now' });
      expect(link.getAttribute('href')).toBe('/search');
    });

    it('renders action button when onClick provided', () => {
      const handler = vi.fn();
      render(
        <EmptyState
          illustration="error"
          title="Something went wrong"
          description="Please retry."
          action={{ label: 'Retry', onClick: handler }}
        />,
      );
      const btn = screen.getByRole('button', { name: 'Retry' });
      expect(btn).toBeDefined();
    });
  });
});
