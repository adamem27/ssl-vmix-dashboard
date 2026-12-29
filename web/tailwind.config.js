/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // CSS variables (index.css): the light and the dark theme give them different values
      colors: { onaccent: 'rgb(var(--onaccent) / <alpha-value>)', ...Object.fromEntries([['ink', [50, 100, 200, 300, 400, 500, 600, 700, 800, 850, 900, 950]],
        ...['accent', 'red', 'amber', 'emerald', 'sky', 'rose', 'violet', 'fuchsia', 'teal'].map((n) => [n, [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]])]
        .map(([n, steps]) => [n, Object.fromEntries(steps.map((s) => [s, `rgb(var(--${n}-${s}) / <alpha-value>)`]))])) },
      fontFamily: {
        sans: ['"Archivo Variable"', 'Archivo', '"Helvetica Neue"', '"Segoe UI"', 'system-ui', '-apple-system', 'Roboto', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', 'Consolas', '"Cascadia Mono"', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
