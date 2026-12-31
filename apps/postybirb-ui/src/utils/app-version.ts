let serverVersion: string | undefined;

export function setServerVersion(version: string): void {
  serverVersion = version;
}

/** Version of the desktop app, or of the server when its page is open in a browser. */
export function getAppVersion(): string | undefined {
  return window.electron?.app_version ?? serverVersion;
}
