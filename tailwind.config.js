/** @type {import('tailwindcss').Config} */
// Tailwind v3 on purpose: v4 relies on CSS features (oklch, @property, color-mix)
// that CEP's embedded Chromium 88–99 does not support.
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Driven by CSS variables so they follow the host app's brightness setting.
        panel: {
          DEFAULT: 'rgb(var(--af-bg) / <alpha-value>)',
          deep: 'rgb(var(--af-bg-deep) / <alpha-value>)',
          raised: 'rgb(var(--af-bg-raised) / <alpha-value>)',
          hover: 'rgb(var(--af-bg-hover) / <alpha-value>)',
          border: 'rgb(var(--af-border) / <alpha-value>)'
        },
        ink: {
          DEFAULT: 'rgb(var(--af-text) / <alpha-value>)',
          dim: 'rgb(var(--af-text-dim) / <alpha-value>)'
        },
        accent: { DEFAULT: '#2d8ceb', hover: '#4a9ff0' },
        danger: '#e0574f',
        success: '#4caf7a'
      },
      fontFamily: {
        sans: ['"Adobe Clean"', '"Segoe UI"', '-apple-system', 'BlinkMacSystemFont', 'Roboto', 'sans-serif']
      },
      fontSize: { xxs: ['10px', '14px'] }
    }
  },
  plugins: []
};
