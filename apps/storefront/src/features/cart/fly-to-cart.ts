/**
 * Fly-to-cart (plan/40 section 6.4): a 48px clone of the product image flies
 * on a curve to the header cart icon (--dur-slow, ease-in-out-soft), shrinking
 * to 0.2 and fading; the caller then updates the count so the badge pops.
 *
 * No flight (resolves at once) with reduced motion, without the Web Animations
 * API, or when the source image or the cart icon is not on screen. Always
 * resolves within FLY_MAX_MS so the cart update never waits on a stalled frame.
 */
export const FLY_DURATION_MS = 320;
const FLY_MAX_MS = 450;
const CLONE_PX = 48;

function onScreen(r: DOMRect): boolean {
  return (
    r.width > 0 &&
    r.height > 0 &&
    r.bottom > 0 &&
    r.right > 0 &&
    r.top < window.innerHeight &&
    r.left < window.innerWidth
  );
}

/** The visible header cart icon (the header can render more than one). */
export function findCartTarget(): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>('[data-cart-target]');
  for (const el of all) if (onScreen(el.getBoundingClientRect())) return el;
  return null;
}

export function flyToCart(source: HTMLImageElement | null): Promise<void> {
  if (typeof window === 'undefined' || !source) return Promise.resolve();
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  const target = findCartTarget();
  const from = source.getBoundingClientRect();
  if (!target || !onScreen(from) || typeof source.animate !== 'function') {
    return Promise.resolve();
  }
  const to = target.getBoundingClientRect();

  const clone = document.createElement('img');
  clone.src = source.currentSrc || source.src;
  clone.alt = '';
  clone.setAttribute('aria-hidden', 'true');
  clone.dataset.flyToCart = '';
  Object.assign(clone.style, {
    position: 'fixed',
    left: '0px',
    top: '0px',
    width: `${CLONE_PX}px`,
    height: `${CLONE_PX}px`,
    objectFit: 'contain',
    borderRadius: '10px',
    background: 'hsl(var(--surface))',
    boxShadow: 'var(--shadow-2)',
    pointerEvents: 'none',
    zIndex: '60',
  });
  document.body.appendChild(clone);

  const x0 = from.left + from.width / 2 - CLONE_PX / 2;
  const y0 = from.top + from.height / 2 - CLONE_PX / 2;
  const x1 = to.left + to.width / 2 - CLONE_PX / 2;
  const y1 = to.top + to.height / 2 - CLONE_PX / 2;
  // Curve: rise above the higher of the two points at mid-flight.
  const midX = (x0 + x1) / 2;
  const midY = Math.min(y0, y1) - 80;

  const anim = clone.animate(
    [
      { transform: `translate(${x0}px, ${y0}px) scale(1)`, opacity: 1 },
      { transform: `translate(${midX}px, ${midY}px) scale(0.6)`, opacity: 0.9, offset: 0.5 },
      { transform: `translate(${x1}px, ${y1}px) scale(0.2)`, opacity: 0.4 },
    ],
    { duration: FLY_DURATION_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' },
  );

  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clone.remove();
      resolve();
    };
    anim.finished.then(finish, finish);
    window.setTimeout(finish, FLY_MAX_MS);
  });
}
