import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./src/app/**/*.{ts,tsx}', './src/components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        clinical: {
          canvas: 'rgb(var(--ds-canvas) / <alpha-value>)',
          surface: 'rgb(var(--ds-surface) / <alpha-value>)',
          rim: 'rgb(var(--ds-rim) / <alpha-value>)',
          ink: 'rgb(var(--ds-ink) / <alpha-value>)',
          muted: 'rgb(var(--ds-muted) / <alpha-value>)',
          accent: 'rgb(var(--ds-accent) / <alpha-value>)',
        },
      },
      boxShadow: {
        glass: '0 8px 32px rgb(0 0 0 / 0.18), inset 0 1px 0 rgb(255 255 255 / 0.08)',
      },
    },
  },
  plugins: [],
};

export default config;
