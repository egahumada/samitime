const THEME_KEY = 'samitime.theme';

export function getStoredTheme() {
  if (typeof localStorage === 'undefined') return 'light';
  const saved = localStorage.getItem(THEME_KEY);
  return saved === 'dark' ? 'dark' : 'light';
}

export function applyTheme(theme) {
  const normalized = theme === 'dark' ? 'dark' : 'light';
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', normalized);
    const meta = document.getElementById('theme-color-meta');
    if (meta) {
      meta.setAttribute('content', normalized === 'dark' ? '#121B17' : '#344C43');
    }
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(THEME_KEY, normalized);
  }
  return normalized;
}
