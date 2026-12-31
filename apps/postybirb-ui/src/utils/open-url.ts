export function openUrl(url: string): void {
  if (window.electron) {
    window.electron.openExternalLink(url);
  } else {
    window.open(url, '_blank', 'noopener');
  }
}
