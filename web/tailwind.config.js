/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#FAF7F2',
        sand: { 100: '#F3EEE5', 200: '#E8E0D2', 300: '#D8CDBA', 400: '#B9AB93' },
        ink: { DEFAULT: '#1D2722', soft: '#4B5750', mute: '#7B857F' },
        forest: { 50: '#EDF4F0', 100: '#D5E6DD', 400: '#3F8A6F', 500: '#236650', 600: '#1B5341', 700: '#143F32', 900: '#0C2A21' },
        clay: { 50: '#FBEFE8', 100: '#F5DCCD', 400: '#D2784F', 500: '#BE5F37', 600: '#A04C29' },
        sky: { 50: '#EBF1F6', 100: '#D3E1EC', 500: '#3E6C91' },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'system-ui', 'sans-serif'],
        display: ['"Fraunces Variable"', 'Georgia', 'serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(29,39,34,.06), 0 4px 14px rgba(29,39,34,.06)',
        pop: '0 12px 40px rgba(29,39,34,.18)',
      },
    },
  },
  plugins: [],
};
