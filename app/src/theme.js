export const color = {
  primary: '#0052E0', electric: '#0085FF', royal: '#0045D4', violet: '#5338E8',
  ink: '#081538', muted: '#53647D', line: '#DCE5F5', paper: '#FFFFFF', bg: '#F5F7FC', tint: '#EAF2FF',
  success: '#16A34A', warning: '#F59E0B', error: '#EF4444', info: '#2563EB',
};

export const gradients = /** @type {const} */ ({
  primary: [color.electric, color.primary, color.violet],
  welcome: ['#0749C7', '#123CC5', '#3023A7'],
  soft: ['#EAF3FF', '#F7F5FF', '#FFFFFF'],
  visit: ['#E7F2FF', '#F6F9FF', '#FFFFFF'],
});

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, screen: 20, xl: 24 };
export const radius = { card: 20, button: 28, input: 12 };
export const type = { heading: 30, screen: 24, section: 18, card: 16, body: 15, small: 12 };
export const shadow = { card: '0px 5px 18px rgba(24, 58, 115, 0.07)', floating: '0px 5px 22px rgba(13, 51, 118, 0.15)' };
