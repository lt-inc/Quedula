// Colour themes. The palette for each lives in styles/tokens.css under [data-theme="…"].
export const themes = ['light', 'dusk', 'midnight', 'system'] as const;
export type Theme = (typeof themes)[number];
export const defaultTheme: Theme = 'midnight';
export const THEME_COOKIE = 'theme';

export function isTheme(value: string | undefined): value is Theme {
  return !!value && (themes as readonly string[]).includes(value);
}

/** Applies a theme at once and remembers it for a year (the server reads the cookie on the next load). */
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.ltTheme = theme === 'light' || theme === 'system' ? 'light' : 'cinema';
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
}
