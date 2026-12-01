export function applyToolboxTheme(theme: string | null) {
  if (theme) document.documentElement.dataset.toolboxTheme = theme;
}
