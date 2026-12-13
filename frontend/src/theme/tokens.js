import { cornerRadius } from './cornerRadius';

export const tokens = {
  color: {
    text: '#1e293b', muted: '#475569', subtle: '#64748b',
    surface: '#ffffff', canvas: '#f4f7fb', panel: '#f8fafc', border: '#e2e8f0',
    borderStrong: '#cbd5e1', primary: '#2563eb', primaryDeep: '#1d4ed8', primaryTint: '#eff6ff',
  },
  tone: {
    danger: ['#b42318', '#fef3f2', '#f4c7c3'],
    warning: ['#9a5b00', '#fffaeb', '#f5d48f'],
    success: ['#067647', '#ecfdf3', '#abefc6'],
    info: ['#1d4ed8', '#eff6ff', '#bfdbfe'],
    high: ['#c2410c', '#fff4ed', '#fed7aa'],
    neutral: ['#475569', '#f8fafc', '#e2e8f0'],
  },
  fontFamily: "Inter, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  space: [0, 4, 8, 12, 16, 24, 32, 48],
  text: { xs: 12, sm: 13, base: 14, md: 15, lg: 16, xl: 18, '2xl': 22, '3xl': 28 },
  weight: { regular: 400, medium: 500, semibold: 650, bold: 700 },
  radius: cornerRadius,
  shadow: { raised: '0 1px 2px rgb(15 23 42 / 6%)', overlay: '0 12px 32px rgb(15 23 42 / 16%)' },
  motion: { fast: '120ms', base: '200ms', ease: 'cubic-bezier(.2,.8,.2,1)' },
  breakpoint: { phone: 480, tablet: 768, laptop: 1100, wide: 1440 },
};

const kebabCase = key => key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());

export function applyDesignTokens(element) {
  const setGroup = (prefix, values, unit = '') => {
    for (const [key, value] of Object.entries(values)) {
      element.style.setProperty(`--${prefix}-${kebabCase(key)}`, `${value}${unit}`);
    }
  };
  setGroup('c', tokens.color);
  for (const [tone, [foreground, background, border]] of Object.entries(tokens.tone)) {
    setGroup('c', { [tone]: foreground, [tone + '-bg']: background, [tone + '-border']: border });
  }
  setGroup('space', Object.fromEntries(tokens.space.map(value => [value, value])), 'px');
  setGroup('text', tokens.text, 'px');
  setGroup('weight', tokens.weight);
  setGroup('ui-radius', tokens.radius, 'px');
  setGroup('shadow', tokens.shadow);
  setGroup('motion', tokens.motion);
  element.style.setProperty('--font-family', tokens.fontFamily);
}
