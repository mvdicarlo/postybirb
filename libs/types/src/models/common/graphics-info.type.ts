/**
 * Snapshot of the machine's GPU state, collected by the Electron main process
 * and shown in Settings > App so users can tell whether hardware acceleration
 * is actually usable on their system.
 */
export type GraphicsInfo = {
  /** True when PostyBirb is running on Linux. */
  isLinux: boolean;
  /** Linux display server, when detectable. */
  displayServer?: 'wayland' | 'x11';
  /** Whether the user enabled hardware acceleration in settings. */
  enabledByUser: boolean;
  /** Whether Chromium is currently compositing with the GPU. */
  accelerationActive: boolean;
  /** Whether a physical GPU was detected (false on software-only systems). */
  gpuPresent: boolean;
  /** GPU renderer string reported by Chromium, when available. */
  gpuRenderer?: string;
};
