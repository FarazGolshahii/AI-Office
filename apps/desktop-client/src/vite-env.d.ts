/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * "1" in builds made for diagnostics: exposes the sizes of the stream buffers
   * (scripts/tc-ui-01.mjs) and what the floor counts (scripts/tc-ui-02.mjs).
   */
  readonly VITE_OFFICE_DIAGNOSTICS?: string;
}

// Side-effect module that swaps Pixi's generated (eval) code paths for static ones, so Pixi
// runs under a CSP without 'unsafe-eval' (spike S1).
declare module 'pixi.js/unsafe-eval';
