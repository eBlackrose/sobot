declare const __BUILD__: number | undefined;

/** Stamped into every bundle by build.mjs, so each part knows which build it belongs to. */
export const BUILD: number = typeof __BUILD__ === 'undefined' ? 0 : __BUILD__;
