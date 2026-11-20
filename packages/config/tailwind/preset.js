/**
 * Shared Tailwind preset — design tokens live here so storefront, seller and
 * admin share one visual language (plan/CODING-RULES.md section G, plan/09 section 5).
 * Colors reference CSS variables defined in @shopnetic/ui tokens.css so
 * theming / dark mode work everywhere.
 *
 * @type {import('tailwindcss').Config}
 */
const preset = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
          muted: 'hsl(var(--destructive-muted))',
        },
        success: {
          DEFAULT: 'hsl(var(--success))',
          foreground: 'hsl(var(--success-foreground))',
          muted: 'hsl(var(--success-muted))',
        },
        warning: {
          DEFAULT: 'hsl(var(--warning))',
          foreground: 'hsl(var(--warning-foreground))',
          muted: 'hsl(var(--warning-muted))',
        },
        // Storefront Refresh surface & layout tokens (plan/40 section 3.2)
        canvas: 'hsl(var(--canvas))',
        surface: {
          DEFAULT: 'hsl(var(--surface))',
          sunken: 'hsl(var(--surface-sunken))',
        },
        band: 'hsl(var(--band))',
        header: 'hsl(var(--header))',
        strip: 'hsl(var(--strip))',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
        // Storefront Refresh radius tokens (plan/40 section 3.3)
        card: 'var(--radius-card, 0.875rem)',
        control: 'var(--radius-control, 0.625rem)',
        pill: 'var(--radius-pill, 9999px)',
      },
      boxShadow: {
        // Storefront Refresh elevation shadows (plan/40 section 3.4)
        1: 'var(--shadow-1)',
        2: 'var(--shadow-2)',
        3: 'var(--shadow-3)',
      },
      transitionDuration: {
        // Storefront Refresh motion tokens (plan/40 section 3.6)
        fast: 'var(--dur-fast, 150ms)',
        base: 'var(--dur-base, 220ms)',
        slow: 'var(--dur-slow, 320ms)',
      },
      transitionTimingFunction: {
        // Storefront Refresh easings (plan/40 section 3.6)
        'out-soft': 'var(--ease-out, cubic-bezier(0.2, 0.8, 0.2, 1))',
        'in-out-soft': 'var(--ease-in-out, cubic-bezier(0.4, 0, 0.2, 1))',
      },
      zIndex: {
        // Storefront Refresh z-index scale (plan/40 section 3.7)
        sticky: '20',
        header: '30',
        drawer: '40',
        modal: '50',
        toast: '60',
      },
      fontFamily: {
        // Inter variable for storefront, system font fallback for admin/seller (plan/40 section 3.1)
        sans: [
          'var(--font-sans, system-ui)',
          'system-ui',
          '-apple-system',
          "'Segoe UI'",
          'Roboto',
          'sans-serif',
        ],
      },
      fontSize: {
        // Storefront Refresh typography scale (plan/40 section 3.1)
        display: [
          'clamp(2rem, 1.25rem + 3vw, 3rem)',
          { lineHeight: '1.1', fontWeight: '700', letterSpacing: '-0.02em' },
        ],
        h1: [
          'clamp(1.625rem, 1.3rem + 1.2vw, 2rem)',
          { lineHeight: '1.2', fontWeight: '700', letterSpacing: '-0.015em' },
        ],
        h2: [
          'clamp(1.25rem, 1.1rem + 0.6vw, 1.5rem)',
          { lineHeight: '1.3', fontWeight: '600', letterSpacing: '-0.01em' },
        ],
        h3: ['1.125rem', { lineHeight: '1.55rem', fontWeight: '600', letterSpacing: '0' }],
        body: ['1rem', { lineHeight: '1.5rem', fontWeight: '400', letterSpacing: '0' }],
        'body-sm': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '0' }],
        caption: ['0.75rem', { lineHeight: '1rem', fontWeight: '500', letterSpacing: '0.01em' }],
      },
    },
  },
  plugins: [
    // `pointer-fine:` — hover effects only for a real mouse/trackpad, so touch
    // taps never leave a "stuck" hover (plan/40 section 4.1, 16.9). Additive:
    // nothing used it before, so admin/seller are unchanged.
    ({ addVariant }) => {
      addVariant('pointer-fine', '@media (pointer: fine)');
    },
  ],
};

export default preset;
