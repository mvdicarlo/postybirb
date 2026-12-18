import type { GraphicsInfo } from '@postybirb/types';
import { StartupOptionsManager } from '@postybirb/utils/common';
import { app } from 'electron';

/** Renderer strings Chromium reports when falling back to software rasterization. */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software/i;

function detectDisplayServer(): 'wayland' | 'x11' | undefined {
  const sessionType = process.env.XDG_SESSION_TYPE?.toLowerCase();
  if (sessionType === 'wayland' || sessionType === 'x11') {
    return sessionType;
  }
  return undefined;
}

/**
 * Collects the current GPU state for display in Settings > App. Must be called
 * after the app is ready — GPU info is only available once Chromium has
 * initialized its GPU process.
 */
export async function getGraphicsInfo(): Promise<GraphicsInfo> {
  const isLinux = process.platform === 'linux';

  let gpuRenderer: string | undefined;
  let gpuPresent = false;
  try {
    const info = (await app.getGPUInfo('basic')) as {
      deviceID?: number;
      auxAttributes?: { glRenderer?: string };
    };
    gpuRenderer = info?.auxAttributes?.glRenderer;
    // A zero device ID (or a software rasterizer name) means no usable GPU.
    gpuPresent =
      (info?.deviceID ?? 0) !== 0 ||
      (!!gpuRenderer && !SOFTWARE_RENDERER.test(gpuRenderer));
  } catch {
    // Rejected when neither a hardware nor a software GPU implementation exists.
  }

  let accelerationActive = false;
  try {
    accelerationActive =
      app.getGPUFeatureStatus()?.gpu_compositing === 'enabled';
  } catch {
    // Feature status is unavailable until GPU info has been collected.
  }

  return {
    isLinux,
    displayServer: isLinux ? detectDisplayServer() : undefined,
    enabledByUser: StartupOptionsManager.get().hardwareAcceleration,
    accelerationActive,
    gpuPresent,
    gpuRenderer,
  };
}
