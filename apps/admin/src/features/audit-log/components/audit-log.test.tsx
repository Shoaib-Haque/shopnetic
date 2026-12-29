import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { AuditEvent } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { triggerIntersection } from '@/test/intersection-observer';
import { listAuditEvents } from '../api';
import { AuditLog, humanizeField } from './audit-log';

vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  listAuditEvents: vi.fn(),
}));

const PATHNAME = '/en/x7f2k9t3m1qp/audit-log';
// per-test control over what `useSearchParams()` returns on mount —
// reassigned (not mutated) in `beforeEach`, and the mock factory re-reads
// this binding on every call rather than capturing one instance.
let mockSearchParams = new URLSearchParams();

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    className,
  }: {
    children: ReactNode;
    href: string;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => PATHNAME,
  useSearchParams: () => mockSearchParams,
}));

const mockedListAuditEvents = vi.mocked(listAuditEvents);

function event(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: '01a0000000000000000000001',
    actorAccountId: 'acc-1',
    actorEmail: 'super@example.com',
    action: 'identity.staff_activated',
    targetType: 'account',
    targetId: 'acc-2',
    before: null,
    after: null,
    reason: null,
    ip: null,
    correlationId: null,
    createdAt: '2026-09-15T10:00:00.000Z',
    ...overrides,
  };
}

// jsdom doesn't apply the responsive `hidden lg:block` / `lg:hidden`
// classes, so the desktop table and the mobile card list both render at
// once — every event's action text appears twice. Real browsers show
// exactly one; `findAllByText`/`getAllByText` is the honest query here, not
// a workaround for a product bug. `tableRowFor` picks out the desktop
// `<tr>` specifically, for tests that need to scope into one row's own
// cells or its own expand toggle.
function tableRowFor(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((el) => el.closest('tr'))
    .find((el): el is HTMLTableRowElement => el !== null);
  if (!row) throw new Error(`no table row found for ${text}`);
  return row;
}

let replaceStateSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mockSearchParams = new URLSearchParams();
  replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  mockedListAuditEvents.mockReset();
  replaceStateSpy.mockRestore();
});

describe('AuditLog', () => {
  it('a buyer row opens the buyer page, and the filters know buyers and templates (RV-36)', async () => {
    mockSearchParams = new URLSearchParams('domain=buyer&targetType=notification_template');
    mockedListAuditEvents.mockResolvedValue({
      events: [event({ action: 'buyer.suspended', targetType: 'buyer', targetId: 'b-1' })],
      nextCursor: undefined,
      names: { 'b-1': 'ann@example.test' },
    });
    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const links = await screen.findAllByRole('link', { name: 'buyer: ann@example.test' });
    expect(links[0]?.getAttribute('href')).toBe('/en/x7f2k9t3m1qp/buyers/b-1');
    expect(mockedListAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'buyer', targetType: 'notification_template' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(await screen.findByText('Buyers')).toBeTruthy();
    expect(screen.getByText('notification_template')).toBeTruthy();
  });

  it('load error → shows the error state, retry re-fetches', async () => {
    mockedListAuditEvents
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ events: [event()], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    expect(await screen.findByText('Couldn’t load the list.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect((await screen.findAllByText('identity.staff_activated')).length).toBeGreaterThan(0);
    expect(mockedListAuditEvents).toHaveBeenCalledTimes(2);
  });

  it('renders rows with actor email, falls back to "System" when there is none', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [event(), event({ id: 'evt-2', actorAccountId: null, actorEmail: null })],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    expect((await screen.findAllByText('super@example.com')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('System').length).toBeGreaterThan(0);
    expect(screen.getByText('No more items')).toBeInTheDocument();
  });

  it('the table only takes over at lg, not md — 768–960px stays on the card list that actually fits it', async () => {
    // Below lg, the table's fixed-width columns (Time/Actor/Action/Target/
    // chevron) don't all fit, and it opts out of horizontal scroll to keep
    // its sticky header working — an overflow there gets silently clipped,
    // not scrolled, so Target and the expand toggle become unreachable.
    mockedListAuditEvents.mockResolvedValueOnce({ events: [event()], nextCursor: undefined });

    const { container } = renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    // two levels up: <table> → Table's own scroll wrapper → this page's
    // `hidden lg:block` wrapper
    const table = screen.getByRole('table').parentElement?.parentElement;
    expect(table).toHaveClass('hidden', 'lg:block');
    expect(table).not.toHaveClass('md:block');

    const cardList = container.querySelector('ul');
    expect(cardList).toHaveClass('lg:hidden');
    expect(cardList).not.toHaveClass('md:hidden');
  });

  it('an empty result shows the empty state, not a table', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({ events: [], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    expect(await screen.findByText('No audit events yet.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('an empty result with active filters shows noMatch copy, not the empty state', async () => {
    mockSearchParams = new URLSearchParams('q=nonexistent');
    mockedListAuditEvents.mockResolvedValueOnce({ events: [], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    expect(
      await screen.findByText('No audit events match your search or filters.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No audit events yet.')).not.toBeInTheDocument();
  });

  it('scrolling the sentinel into view appends the next page; the sentinel disappears once there is no next cursor', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    // one event, shown twice (desktop table + mobile card)
    expect(screen.getAllByText('identity.staff_activated')).toHaveLength(2);

    const sentinel = screen.getByTestId('scroll-sentinel');
    act(() => triggerIntersection(sentinel));

    await screen.findByText('No more items');
    // two events now, each shown twice
    expect(screen.getAllByText('identity.staff_activated')).toHaveLength(4);
    expect(mockedListAuditEvents).toHaveBeenCalledWith({ cursor: 'cursor-1', limit: 30 });
    expect(screen.queryByTestId('scroll-sentinel')).not.toBeInTheDocument();
  });

  it('a sentinel already on screen at mount (short first page) keeps auto-loading until there is no more', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const sentinel = await screen.findByTestId('scroll-sentinel');
    // simulates the observer firing on mount because the sentinel was
    // already visible — no scroll gesture involved
    act(() => triggerIntersection(sentinel));

    await screen.findByText('No more items');
    expect(screen.getAllByText('identity.staff_activated')).toHaveLength(4);
  });

  it('a failed later page keeps the already-loaded row and offers a retry, without wiping the list', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: 'cursor-1' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const sentinel = await screen.findByTestId('scroll-sentinel');
    act(() => triggerIntersection(sentinel));

    expect(await screen.findByText('Couldn’t load the list.')).toBeInTheDocument();
    expect(screen.getAllByText('identity.staff_activated')).toHaveLength(2); // still there

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('No more items');
    expect(screen.getAllByText('identity.staff_activated')).toHaveLength(4);
  });

  it('expanding a row with before/after shows only what changed; a row with nothing to show has no toggle', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          id: 'evt-with-detail',
          before: { status: 'locked', id: 'acc-2', updatedAt: '2026-09-15T00:00:00Z' },
          after: { status: 'active', id: 'acc-2', updatedAt: '2026-09-16T00:00:00Z' },
        }),
        event({ id: 'evt-bare', action: 'identity.session_created' }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    const bareRow = tableRowFor('identity.session_created');
    expect(within(bareRow).queryByRole('button')).not.toBeInTheDocument();

    expect(screen.queryByText('status')).not.toBeInTheDocument();
    // click only the desktop table's toggle — the shared `expanded` state
    // means the mobile card's own copy of the detail opens too
    fireEvent.click(
      within(tableRowFor('identity.staff_activated')).getByRole('button', {
        name: 'View details',
      }),
    );
    // only `status` shows — `id`/`updatedAt` are excluded even though both
    // differ (updatedAt) or are present (id) on both sides
    expect(screen.getAllByText('status')).toHaveLength(2);
    expect(screen.getAllByText('"locked"')).toHaveLength(2);
    expect(screen.getAllByText('"active"')).toHaveLength(2);
    expect(screen.queryByText('id')).not.toBeInTheDocument();
    expect(screen.queryByText('updatedAt')).not.toBeInTheDocument();

    fireEvent.click(
      within(tableRowFor('identity.staff_activated')).getByRole('button', {
        name: 'Hide details',
      }),
    );
    expect(screen.queryByText('status')).not.toBeInTheDocument();
  });

  it('an update where nothing but id/updatedAt differ shows "nothing else changed", not an empty list', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          before: { status: 'active', updatedAt: '2026-09-15T00:00:00Z' },
          after: { status: 'active', updatedAt: '2026-09-16T00:00:00Z' },
        }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    fireEvent.click(
      within(tableRowFor('identity.staff_activated')).getByRole('button', {
        name: 'View details',
      }),
    );

    expect(screen.getAllByText('Nothing else changed.')).toHaveLength(2);
  });

  it('a create (before: null) still shows the full record dump, wrapped, not a diff', async () => {
    // Nothing to diff *against* on a create — every field is the whole
    // relevant state, not a change. Also the one remaining case that still
    // renders the wrapped `<pre>` dump (see the wrap-not-scroll test below).
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [event({ before: null, after: { status: 'locked' } })],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    fireEvent.click(
      within(tableRowFor('identity.staff_activated')).getByRole('button', {
        name: 'View details',
      }),
    );

    expect(screen.getAllByText('After')).toHaveLength(2);
    expect(screen.queryByText('Before')).not.toBeInTheDocument();
    expect(screen.getAllByText(/"status": "locked"/)).toHaveLength(2);
  });

  it("Before/After boxes (a create/delete's full dump) wrap long values instead of scrolling horizontally", async () => {
    // Two independent horizontal scrollbars side by side desync the moment
    // one value is longer than the other — scrolling Before doesn't move
    // After, so corresponding lines stop lining up. Wrapping avoids that
    // failure mode entirely, since there's no scroll position to desync.
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [event({ before: null, after: { status: 'locked' } })],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    fireEvent.click(
      within(tableRowFor('identity.staff_activated')).getByRole('button', {
        name: 'View details',
      }),
    );

    const [afterPre] = screen.getAllByText(/"status": "locked"/).map((el) => el.closest('pre'));
    expect(afterPre).toHaveClass('whitespace-pre-wrap', 'break-words');
    expect(afterPre).not.toHaveClass('overflow-x-auto');
  });

  it('resolves names and humanizes changedFields in single-sided after/before payload', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          before: null,
          after: {
            ownerId: 'prod-uuid-1',
            changedFields: ['brandId', 'titleI18n', 'slug', 'basePriceMinor'],
          },
        }),
      ],
      nextCursor: undefined,
      names: { 'prod-uuid-1': '3P Status Sample' },
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    fireEvent.click(
      within(tableRowFor('identity.staff_activated')).getByRole('button', {
        name: 'View details',
      }),
    );

    expect(screen.getAllByText(/"ownerId": "3P Status Sample \(prod-uuid-1\)"/)).toHaveLength(2);
    expect(screen.getAllByText(/"Brand"/)).toHaveLength(2);
    expect(screen.getAllByText(/"Title"/)).toHaveLength(2);
    expect(screen.getAllByText(/"Slug"/)).toHaveLength(2);
    expect(screen.getAllByText(/"Base Price"/)).toHaveLength(2);
  });

  it('the expand toggle\'s tooltip names the current state\'s action — "View details" ⇄ "Hide details"', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [event({ before: { status: 'locked' }, after: { status: 'active' } })],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    const toggle = within(tableRowFor('identity.staff_activated')).getByRole('button', {
      name: 'View details',
    });

    fireEvent.focus(toggle);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('View details');

    fireEvent.click(toggle);
    fireEvent.focus(toggle);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Hide details');
  });
});

describe('AuditLog — filter bar', () => {
  function openFiltersPanel(): void {
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
  }

  it('typing a search query re-fetches (debounced) with q, resetting to page one', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    fireEvent.change(screen.getByPlaceholderText('Search actor, target, action…'), {
      target: { value: 'sukanto' },
    });

    openFiltersPanel();
    expect(await screen.findByText('Clear filters')).toBeInTheDocument();
    await waitFor(
      () => expect(mockedListAuditEvents).toHaveBeenLastCalledWith({ q: 'sukanto', limit: 30 }),
      { timeout: 2000 },
    );
  });

  it('the Filters panel opens on trigger click and closes on its own close button', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({ events: [event()], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    expect(screen.queryByLabelText('Domain')).not.toBeInTheDocument();

    openFiltersPanel();
    expect(await screen.findByLabelText('Domain')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByLabelText('Domain')).not.toBeInTheDocument());
  });

  // Popover (unlike Dialog, which Modal/Drawer use) has no Overlay/backdrop
  // primitive at all — nothing renders behind it to block pointer events on
  // the rest of the page. jsdom's synthetic events don't do real hit-testing,
  // so this can't directly prove "clicking the search box works while the
  // panel is open" the way a real browser would; what it CAN prove is that
  // the structural mechanism a blocking backdrop would need (a `fixed
  // inset-0` overlay element) simply isn't there, and the search box never
  // becomes `aria-hidden`/inert while the panel is open — both would be true
  // if this had been left on `Drawer`/`Modal`'s `Dialog` primitive instead.
  it('opening the filters panel renders no blocking backdrop, and the search box stays in the accessible tree', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({ events: [event()], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    openFiltersPanel();
    await screen.findByLabelText('Domain');

    expect(document.querySelector('.fixed.inset-0')).not.toBeInTheDocument();
    const search = screen.getByPlaceholderText('Search actor, target, action…');
    expect(search).not.toHaveAttribute('aria-hidden');
    expect(search.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('picking a domain re-fetches with that domain', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    openFiltersPanel();
    fireEvent.click(await screen.findByRole('combobox', { name: 'Domain' }));
    fireEvent.click(screen.getByRole('option', { name: 'Catalog' }));

    await screen.findByText('Clear filters');
    expect(mockedListAuditEvents).toHaveBeenLastCalledWith({ domain: 'catalog', limit: 30 });
  });

  it('picking orders domain re-fetches with that domain', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    openFiltersPanel();
    fireEvent.click(await screen.findByRole('combobox', { name: 'Domain' }));
    fireEvent.click(screen.getByRole('option', { name: 'Orders' }));

    await screen.findByText('Clear filters');
    expect(mockedListAuditEvents).toHaveBeenLastCalledWith({ domain: 'orders', limit: 30 });
  });

  it('picking a target type re-fetches with it', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    openFiltersPanel();
    fireEvent.click(await screen.findByRole('combobox', { name: 'Target type' }));
    fireEvent.click(screen.getByRole('option', { name: 'category' }));

    await screen.findByText('Clear filters');
    expect(mockedListAuditEvents).toHaveBeenLastCalledWith({
      targetType: 'category',
      limit: 30,
    });
  });

  it('setting From/To re-fetches with the date range', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-3' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    openFiltersPanel();
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: '2026-09-01' } });
    await screen.findByText('Clear filters');
    expect(mockedListAuditEvents).toHaveBeenLastCalledWith({ from: '2026-09-01', limit: 30 });

    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-16' } });
    await waitFor(() =>
      expect(mockedListAuditEvents).toHaveBeenLastCalledWith({
        from: '2026-09-01',
        to: '2026-09-16',
        limit: 30,
      }),
    );
  });

  it('clicking anywhere in a date field opens its native picker, not just the calendar icon', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({ events: [event()], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    openFiltersPanel();

    const fromInput = (await screen.findByLabelText('From')) as HTMLInputElement;
    const showPicker = vi.fn();
    fromInput.showPicker = showPicker;

    fireEvent.click(fromInput);
    expect(showPicker).toHaveBeenCalledTimes(1);
  });

  it('"Clear filters" only shows once a filter is set, and resets every one of them', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-3' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-4' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    expect(screen.queryByText('Clear filters')).not.toBeInTheDocument();

    openFiltersPanel();
    fireEvent.click(await screen.findByRole('combobox', { name: 'Domain' }));
    fireEvent.click(screen.getByRole('option', { name: 'Identity' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Target type' }));
    fireEvent.click(screen.getByRole('option', { name: 'account' }));
    await screen.findByText('Clear filters');
    await waitFor(() =>
      expect(mockedListAuditEvents).toHaveBeenLastCalledWith({
        domain: 'identity',
        targetType: 'account',
        limit: 30,
      }),
    );

    fireEvent.click(screen.getByText('Clear filters'));
    expect(screen.queryByText('Clear filters')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Domain' })).toHaveTextContent('All');
    await waitFor(() => expect(mockedListAuditEvents).toHaveBeenLastCalledWith({ limit: 30 }));
  });
});

describe('AuditLog — filters sync to the URL', () => {
  it('a link with filters already in it pre-fills the panel and fetches that filtered view on mount', async () => {
    mockSearchParams = new URLSearchParams({
      q: 'sukanto',
      domain: 'catalog',
      targetType: 'category',
      from: '2026-09-01',
      to: '2026-09-16',
    });
    mockedListAuditEvents.mockResolvedValueOnce({ events: [event()], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');

    expect(mockedListAuditEvents).toHaveBeenCalledWith({
      q: 'sukanto',
      domain: 'catalog',
      targetType: 'category',
      from: '2026-09-01',
      to: '2026-09-16',
      limit: 30,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(await screen.findByRole('combobox', { name: 'Domain' })).toHaveTextContent('Catalog');
    expect(screen.getByRole('combobox', { name: 'Target type' })).toHaveTextContent('category');
    expect(screen.getByLabelText('From')).toHaveValue('2026-09-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-09-16');
  });

  it('an unrecognized domain in the URL falls back to "all" rather than crashing or sticking', async () => {
    mockSearchParams = new URLSearchParams({ domain: 'not-a-real-domain' });
    mockedListAuditEvents.mockResolvedValueOnce({ events: [event()], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));

    expect(await screen.findByRole('combobox', { name: 'Domain' })).toHaveTextContent('All');
  });

  it('changing a filter replaces the URL (not push, so refining a filter never piles up history)', async () => {
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event({ id: 'evt-1' })], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event({ id: 'evt-2' })], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_activated');
    replaceStateSpy.mockClear(); // drop the mount-time no-op replace

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.click(await screen.findByRole('combobox', { name: 'Domain' }));
    fireEvent.click(screen.getByRole('option', { name: 'Identity' }));

    await waitFor(() =>
      expect(replaceStateSpy).toHaveBeenLastCalledWith(
        window.history.state,
        '',
        `${PATHNAME}?domain=identity`,
      ),
    );
  });

  it('clearing filters replaces the URL back down to just the bare pathname', async () => {
    mockSearchParams = new URLSearchParams({ domain: 'catalog' });
    mockedListAuditEvents
      .mockResolvedValueOnce({ events: [event()], nextCursor: undefined })
      .mockResolvedValueOnce({ events: [event()], nextCursor: undefined });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findByText('Clear filters');
    replaceStateSpy.mockClear();

    fireEvent.click(screen.getByText('Clear filters'));

    await waitFor(() =>
      expect(replaceStateSpy).toHaveBeenLastCalledWith(window.history.state, '', PATHNAME),
    );
  });
});

describe('AuditLog — Target column deep-links to the live record', () => {
  // Only `category` and staff-originated `account` rows have anywhere real
  // to land — every other targetType (or a non-staff `account`, like a
  // buyer/marketplace one) stays plain text since there's no admin page to
  // send it to.
  it('a category row links to the Category List, forcing status=all and highlighting the row', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({ targetType: 'category', targetId: 'cat-9', action: 'catalog.category_updated' }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const links = await screen.findAllByText('category: cat-9 (deleted / not found)');
    for (const link of links) {
      expect(link.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/categories?status=all&highlight=cat-9',
      );
    }
  });

  it('a brand row links to the Brand List, highlighting the row', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({ targetType: 'brand', targetId: 'brand-9', action: 'catalog.brand_updated' }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const links = await screen.findAllByText('brand: brand-9 (deleted / not found)');
    for (const link of links) {
      expect(link.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/brands?highlight=brand-9',
      );
    }
  });

  it("a brand row's link is the same plain highlight href regardless of action — the target list resolves live-vs-archived itself now, not the link", async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          id: '01a0000000000000000000011',
          targetType: 'brand',
          targetId: 'brand-1',
          action: 'catalog.brand_deleted',
        }),
        event({
          id: '01a0000000000000000000012',
          targetType: 'brand',
          targetId: 'brand-2',
          action: 'catalog.brand_restored',
        }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    for (const link of await screen.findAllByText('brand: brand-1 (deleted / not found)')) {
      expect(link.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/brands?highlight=brand-1',
      );
    }
    for (const link of await screen.findAllByText('brand: brand-2 (deleted / not found)')) {
      expect(link.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/brands?highlight=brand-2',
      );
    }
  });

  it('a staff-action account row (e.g. a role change) links to the Staff List', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({ targetType: 'account', targetId: 'acc-9', action: 'identity.staff_role_changed' }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const links = await screen.findAllByText('account: acc-9 (deleted / not found)');
    for (const link of links) {
      expect(link.closest('a')).toHaveAttribute('href', '/en/x7f2k9t3m1qp/staff?highlight=acc-9');
    }
  });

  it('a non-staff account row (e.g. a buyer registering) stays plain text — no admin page to send it to', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({ targetType: 'account', targetId: 'acc-9', action: 'identity.account_registered' }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const texts = await screen.findAllByText('account: acc-9 (deleted / not found)');
    for (const text of texts) expect(text.closest('a')).toBeNull();
  });

  it('a session family has no page: plain text, with the owner when the API sent the name', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          targetType: 'session_family',
          targetId: 'sf-1',
          action: 'identity.session_family_revoked',
        }),
      ],
      nextCursor: undefined,
      names: { 'sf-1': 'Session [ann@example.test]' },
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const texts = await screen.findAllByText('session_family: Session [ann@example.test]');
    for (const text of texts) expect(text.closest('a')).toBeNull();
  });

  it('a session that is gone says so; an email target stays plain without a "(deleted / not found)" suffix', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          id: 'ev-session',
          targetType: 'session',
          targetId: '01a1ed3f-session-id',
          action: 'identity.staff_logged_in',
        }),
        event({
          id: 'ev-email',
          targetType: 'email',
          targetId: 'admin@shopnetic.com',
          action: 'identity.staff_invited',
        }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    expect(
      await screen.findAllByText('session: 01a1ed3f-session-id (deleted / not found)'),
    ).toHaveLength(2);
    expect(screen.getAllByText('email: admin@shopnetic.com')).toHaveLength(2);
    expect(
      screen.queryByText(/admin@shopnetic.com \(deleted \/ not found\)/),
    ).not.toBeInTheDocument();
  });

  it('a product row links to Catalog Products with a highlight param', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          targetType: 'product',
          targetId: 'p-1',
          action: 'catalog.product_created',
        }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const texts = await screen.findAllByText('product: p-1 (deleted / not found)');
    for (const text of texts) {
      expect(text.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/products?highlight=p-1',
      );
    }
  });

  it('a product_shadow_draft row links to Review Queue with a highlight param', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          targetType: 'product_shadow_draft',
          targetId: 'psd-1',
          action: 'catalog.draft_created',
        }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const texts = await screen.findAllByText('product_shadow_draft: psd-1 (deleted / not found)');
    for (const text of texts) {
      expect(text.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/review-queue?highlight=psd-1',
      );
    }
  });

  it('renders resolved name in target cell when names map is provided', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          targetType: 'brand',
          targetId: 'b-123',
          action: 'catalog.brand_updated',
        }),
      ],
      names: { 'b-123': 'Nike Sportswear' },
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const texts = await screen.findAllByText('brand: Nike Sportswear');
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(text.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/brands?highlight=b-123',
      );
    }
  });

  it('renders resolved name and formatted currency in expanded diff', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          id: 'diff-evt-1',
          targetType: 'product',
          targetId: 'p-123',
          action: 'catalog.product_updated',
          before: { brandId: 'b-old', basePriceMinor: 2499 },
          after: { brandId: 'b-new', basePriceMinor: 2699 },
        }),
      ],
      names: { 'p-123': 'Running Shoe', 'b-old': 'Adidas', 'b-new': 'Nike' },
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('catalog.product_updated');
    fireEvent.click(
      within(tableRowFor('catalog.product_updated')).getByRole('button', {
        name: 'View details',
      }),
    );

    expect(await screen.findAllByText('$24.99')).toHaveLength(2);
    expect(screen.getAllByText('$26.99')).toHaveLength(2);
    expect(screen.getAllByText('"Adidas"')).toHaveLength(2);
    expect(screen.getAllByText('"Nike"')).toHaveLength(2);
  });

  it('renders Flat Rate and Free Over Threshold labels and dollar amounts (or off) in expanded diff', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          id: 'diff-evt-shipping',
          action: 'orders.shipping_price_updated',
          targetType: 'platform_shipping',
          targetId: '1',
          before: { flatRateMinor: 499, freeOverMinor: 5000 },
          after: { flatRateMinor: 525, freeOverMinor: null },
        }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('orders.shipping_price_updated');
    fireEvent.click(
      within(tableRowFor('orders.shipping_price_updated')).getByRole('button', {
        name: 'View details',
      }),
    );

    expect(await screen.findAllByText('Flat Rate')).toHaveLength(2);
    expect(screen.getAllByText('Free Over Threshold')).toHaveLength(2);
    expect(screen.getAllByText('$4.99')).toHaveLength(2);
    expect(screen.getAllByText('$5.25')).toHaveLength(2);
    expect(screen.getAllByText('$50.00')).toHaveLength(2);
    expect(screen.getAllByText('off')).toHaveLength(2);
  });

  it('an option_type row links to the Option Types list with a highlight param', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          targetType: 'option_type',
          targetId: 'ot-1',
          action: 'catalog.option_type_created',
        }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const texts = await screen.findAllByText('option_type: ot-1 (deleted / not found)');
    for (const text of texts) {
      expect(text.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/option-types?highlight=ot-1',
      );
    }
  });

  it("an option_type row's link is the same plain highlight href regardless of action — the target list resolves live-vs-archived itself now, not the link", async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          id: '01a0000000000000000000021',
          targetType: 'option_type',
          targetId: 'ot-2',
          action: 'catalog.option_type_deleted',
        }),
        event({
          id: '01a0000000000000000000022',
          targetType: 'option_type',
          targetId: 'ot-3',
          action: 'catalog.option_type_restored',
        }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    for (const text of await screen.findAllByText('option_type: ot-2 (deleted / not found)')) {
      expect(text.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/option-types?highlight=ot-2',
      );
    }
    for (const text of await screen.findAllByText('option_type: ot-3 (deleted / not found)')) {
      expect(text.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/option-types?highlight=ot-3',
      );
    }
  });

  it('a value_set row links to the Value Sets list with status=all and a highlight param', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({ action: 'catalog.value_set.update', targetType: 'value_set', targetId: 'vs-1' }),
      ],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    for (const text of await screen.findAllByText('value_set: vs-1 (deleted / not found)')) {
      expect(text.closest('a')).toHaveAttribute(
        'href',
        '/en/x7f2k9t3m1qp/catalog/value-sets?status=all&highlight=vs-1',
      );
    }
  });

  it('shipping settings and zone rows link to the shipping zones page', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          action: 'orders.shipping_price_updated',
          targetType: 'platform_shipping',
          targetId: '1',
        }),
        event({
          id: '01a22c12-0000-7000-8000-0000000000aa',
          action: 'shipping.zone_updated',
          targetType: 'shipping_zone',
          targetId: 'zone-1',
        }),
      ],
      nextCursor: undefined,
      names: { 'zone-1': 'West coast' },
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    for (const text of [
      ...(await screen.findAllByText('platform_shipping: 1')),
      ...screen.getAllByText('shipping_zone: West coast'),
    ]) {
      expect(text.closest('a')).toHaveAttribute('href', '/en/x7f2k9t3m1qp/settings/shipping');
    }
  });

  it('a row with no targetType renders the em dash, not a link', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [event({ targetType: null, targetId: null })],
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    const dashes = await screen.findAllByText('—');
    // page header/other chrome doesn't use an em dash, so every one found
    // here is the Target cell's (desktop + mobile)
    expect(dashes.length).toBeGreaterThan(0);
    for (const dash of dashes) expect(dash.closest('a')).toBeNull();
  });

  it('renders "(deleted / not found)" fallback for unresolved *Id keys in diff, but leaves non-ID keys plain', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          id: 'diff-evt-unresolved',
          targetType: 'product',
          targetId: 'p-100',
          action: 'catalog.product_updated',
          before: { brandId: 'b-missing-old', slug: 'old-slug' },
          after: { brandId: 'b-missing-new', slug: 'new-slug' },
        }),
      ],
      names: { 'p-100': 'Existing Product' },
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('catalog.product_updated');
    fireEvent.click(
      within(tableRowFor('catalog.product_updated')).getByRole('button', {
        name: 'View details',
      }),
    );

    // brandId is an *Id key and missing from names -> renders fallback suffix
    expect(await screen.findAllByText('"b-missing-old (deleted / not found)"')).toHaveLength(2);
    expect(screen.getAllByText('"b-missing-new (deleted / not found)"')).toHaveLength(2);

    // slug is a regular text field -> renders raw string without fallback suffix
    expect(screen.getAllByText('"old-slug"')).toHaveLength(2);
    expect(screen.getAllByText('"new-slug"')).toHaveLength(2);
  });

  it('renders non-entity ID keys (e.g. sessionId, requestId) plain without suffix even when unresolved', async () => {
    mockedListAuditEvents.mockResolvedValueOnce({
      events: [
        event({
          id: 'ev-session',
          targetType: 'session',
          targetId: 'sess-unresolved-123',
          action: 'identity.staff_session_revoked',
          before: null,
          after: { sessionId: 'sess-unresolved-123', requestId: 'req-456' },
        }),
      ],
      names: {},
      nextCursor: undefined,
    });

    renderAdmin(<AuditLog locale="en" basePath="x7f2k9t3m1qp" />);
    await screen.findAllByText('identity.staff_session_revoked');

    fireEvent.click(
      within(tableRowFor('identity.staff_session_revoked')).getByRole('button', {
        name: 'View details',
      }),
    );

    // sessionId and requestId in payload render plain because they are not in RESOLVED_ENTITY_ID_KEYS
    const pres = await screen.findAllByText((content) =>
      content.includes('"sessionId": "sess-unresolved-123"'),
    );
    expect(pres.length).toBeGreaterThan(0);
    expect(pres[0]?.textContent).toContain('"requestId": "req-456"');
    expect(pres[0]?.textContent).not.toContain('(deleted / not found)');
  });
});

describe('humanizeField', () => {
  it('translates known keys using the provided t function with t.has', () => {
    const mockT = Object.assign(
      (key: string) => {
        const messages: Record<string, string> = {
          'fields.brandId': 'Brand Label',
          'fields.titleI18n': 'Localized Title',
          'fields.spec': 'Spec Sheet',
        };
        return messages[key] ?? `auditLog.${key}`;
      },
      {
        has: (key: string) => ['fields.brandId', 'fields.titleI18n', 'fields.spec'].includes(key),
      },
    );

    expect(humanizeField('brandId', mockT)).toBe('Brand Label');
    expect(humanizeField('titleI18n', mockT)).toBe('Localized Title');
    expect(humanizeField('spec.color', mockT)).toBe('Spec Sheet.color');
  });

  it('returns raw field name when t.has returns false without calling t or logging warning', () => {
    const calls: string[] = [];
    const mockT = Object.assign(
      (key: string) => {
        calls.push(key);
        return `auditLog.${key}`;
      },
      {
        has: (key: string) => key === 'fields.titleI18n',
      },
    );

    expect(humanizeField('unclassifiedField', mockT)).toBe('unclassifiedField');
    // Ensure t was not even called for missing key
    expect(calls).not.toContain('fields.unclassifiedField');
  });

  it('returns raw field when t is not provided', () => {
    expect(humanizeField('brandId')).toBe('brandId');
    expect(humanizeField('titleI18n')).toBe('titleI18n');
    expect(humanizeField('spec.dimensions')).toBe('spec.dimensions');
    expect(humanizeField('completelyUnknownField')).toBe('completelyUnknownField');
  });
});
