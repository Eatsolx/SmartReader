// Before the first paint; external so the desktop's script-src 'self' allows it.
try {
  const startup = localStorage.getItem('smartreader-next.startup-theme.v1');
  const theme =
    startup === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : startup === 'light' || startup === 'dark'
        ? startup
        : localStorage.getItem('smartreader-next.theme.v1');
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
} catch {
  document.documentElement.dataset.theme = 'light';
}
