/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./App.tsx', './index.ts', './src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        ink:    '#0A0C10', // app background
        panel:  '#12151C', // cards, tab bar, sheets, headers
        panel2: '#171B24', // elevated / selected / nested surfaces, inputs

        // Structure
        line:   '#232936', // every 1px border and divider

        // Text — on ink or panel only
        fog:    '#E8EAF0', // primary text, headings, big numbers
        muted:  '#8A93A6', // secondary text, labels, inactive icons

        // Action — the brand color. One per screen, never body text
        volt:   '#D4FF00',

        // State
        accent: '#34D399', // success, active, connected, live playback
        danger: '#F87171', // destructive actions, errors
        warn:   '#FBBF24', // paused, caution
        live:   '#FA243C', // recording / LIVE indicator dot
      },
      fontFamily: {
        mono: ['Menlo', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
