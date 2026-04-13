import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        'surface-dark': '#15181e',
        'surface-darkest': '#0d0e12',
        'text-light': '#efeff1',
        'text-secondary': '#d5d7db',
        'text-helper': '#656a76',
        'border-subtle': 'rgba(178, 182, 189, 0.4)',
        'action-blue': '#1060ff',
        'link-blue': '#2264d6',
      },
      borderRadius: {
        subtle: '3px',
        standard: '4px',
        comfortable: '5px',
        card: '8px',
      },
      boxShadow: {
        whisper:
          'rgba(97,104,117,0.05) 0px 1px 1px, rgba(97,104,117,0.05) 0px 2px 2px',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

export default config;
