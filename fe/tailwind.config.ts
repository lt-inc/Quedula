import type { Config } from 'tailwindcss';

// Every utility reads a token from src/styles/tokens.css (Hallmark Midnight).
// Never add a literal colour here or an arbitrary bg-[#…] in a component.
const v = (name: string) => `var(--${name})`;

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    borderRadius: {
      none: '0',
      DEFAULT: v('radius-card'),
      card: v('radius-card'),
      pill: v('radius-pill'),
      full: '9999px',
    },
    extend: {
      colors: {
        paper: v('color-paper'),
        'paper-2': v('color-paper-2'),
        'paper-3': v('color-paper-3'),
        ink: v('color-ink'),
        'ink-2': v('color-ink-2'),
        muted: v('color-muted'),
        rule: v('color-rule'),
        'rule-2': v('color-rule-2'),
        accent: v('color-accent'),
        'accent-2': v('color-accent-2'),
        'accent-ink': v('color-accent-ink'),
        focus: v('color-focus'),
        error: v('color-error'),
        success: v('color-success'),
        warning: v('color-warning'),
      },
      fontFamily: {
        sans: [v('font-body')],
        display: [v('font-display')],
      },
      fontSize: {
        xs: [v('text-xs'), { lineHeight: '1.45' }],
        sm: [v('text-sm'), { lineHeight: '1.5' }],
        base: [v('text-md'), { lineHeight: '1.55' }],
        lg: [v('text-lg'), { lineHeight: '1.4' }],
        xl: [v('text-xl'), { lineHeight: '1.25' }],
        '2xl': [v('text-2xl'), { lineHeight: '1.15' }],
        '3xl': [v('text-3xl'), { lineHeight: '1.1' }],
        display: [v('text-display'), { lineHeight: '1.04' }],
        hero: [v('text-hero'), { lineHeight: '1.04' }],
        figure: [v('text-figure'), { lineHeight: '0.95' }],
      },
      boxShadow: {
        card: v('shadow-card'),
      },
      transitionTimingFunction: {
        out: v('ease-out'),
        in: v('ease-in'),
        'in-out': v('ease-in-out'),
      },
      transitionDuration: {
        micro: v('dur-micro'),
        short: v('dur-short'),
        long: v('dur-long'),
      },
      zIndex: {
        raised: v('z-raised'),
        dropdown: v('z-dropdown'),
        sticky: v('z-sticky'),
        'sticky-nav': v('z-sticky-nav'),
        modal: v('z-modal'),
        toast: v('z-toast'),
        tooltip: v('z-tooltip'),
      },
      spacing: {
        'shell-bar': v('shell-bar'),
        sidebar: v('sidebar'),
      },
      maxWidth: {
        container: v('container'),
      },
    },
  },
  plugins: [],
};

export default config;
