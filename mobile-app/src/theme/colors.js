// Shared by React Native styles and NativeWind's Tailwind configuration.
const colors = {
  primary: '#285AE8',
  overlay: '#0F172A80',
  google: '#DB4437',
  dangerBorder: '#FECACA',
  primaryDark: '#172B4D',
  highlightStart: '#285AE8',
  highlightEnd: '#1A3FB8',
  chargesGradient: ['#285AE8', '#1A3FB8'],
  highlightText: '#FFFFFF',
  highlightDescription: '#EAF1FF',
  highlightButton: '#FFFFFF',
  highlightBadge: '#FFFFFF20',
  highlightShadow: '#285AE826',
  buttonBackground: '#285AE8',
  buttonText: '#FFFFFF',
  buttonShadow: '#285AE826',
  buttonFocus: '#285AE8',
  background: '#F3F6FA',
  card: '#FFFFFF',
  text: '#172B4D',
  mutedText: '#52647D',
  success: '#166534',
  warning: '#854D0E',
  danger: '#B91C1C',
  presentOnDark: '#4ADE80',
  absentOnDark: '#FCA5A5',
  dutyOnDark: '#93C5FD',
  accent: '#0F766E',
  offline: '#52647D',
  // Supporting surfaces keep status labels readable without relying on color alone.
  border: '#E3E8F0',
  borderStrong: '#75859A',
  surface: '#F3F6FA',
  primarySoft: '#EAF1FF',
  primaryTint: '#EAF1FF',
  successSoft: '#DCFCE7',
  successTint: '#DCFCE7',
  warningSoft: '#FEF3C7',
  warningTint: '#FEF3C7',
  dangerSoft: '#FEE2E2',
  dangerTint: '#FEE2E2',
  accentSoft: '#CCFBF1',
  accentTint: '#CCFBF1',
  offlineSoft: '#F3F6FA',
  offlineTint: '#F3F6FA',
};

// Charts need an alpha channel; derive it from the same palette as other styles.
const withOpacity = (hex, opacity = 1) => {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${opacity})`;
};

module.exports = { ...colors, withOpacity };
