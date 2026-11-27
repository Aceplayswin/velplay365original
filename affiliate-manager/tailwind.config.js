/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,jsx,mdx}'],
  theme: {
    extend: {
      colors: {
        // Same gold ramp as the affiliate portal, so the two read as one family.
        brand: {
          50: '#FEFAEB',
          100: '#FDF3CD',
          200: '#FCE99A',
          300: '#FADB67',
          400: '#F7CD4A',
          500: '#F5C542',
          600: '#D9A426',
          700: '#AD7F1B',
          800: '#825F18',
          900: '#6B4E18',
        },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'system-ui', 'sans-serif'],
        display: ['var(--font-outfit)', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
