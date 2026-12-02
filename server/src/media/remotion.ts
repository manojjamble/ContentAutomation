import path from 'node:path';
import { ROOT_DIR } from '../config.ts';

export interface CompositionRenderer {
  /** Render a composition to a silent H.264 mp4. */
  render(opts: { compositionId: string; props: Record<string, unknown>; out: string; signal: AbortSignal; onProgress?: (p: number) => void }): Promise<void>;
}

/**
 * Remotion renderer. The webpack bundle is built once per server process and reused.
 * Browser: Remotion downloads its own headless Chrome on first use; set REMOTION_BROWSER to use an existing one.
 */
export class RemotionService implements CompositionRenderer {
  private bundled: Promise<string> | null = null;

  private serveUrl() {
    this.bundled ??= import('@remotion/bundler').then(({ bundle }) =>
      bundle({ entryPoint: path.join(ROOT_DIR, 'renderers/remotion/index.ts') }),
    );
    this.bundled.catch(() => (this.bundled = null)); // allow retry after a failed bundle
    return this.bundled;
  }

  async render({ compositionId, props, out, signal, onProgress }: Parameters<CompositionRenderer['render']>[0]) {
    const { renderMedia, selectComposition, makeCancelSignal } = await import('@remotion/renderer');
    const serveUrl = await this.serveUrl();
    const browserExecutable = process.env.REMOTION_BROWSER || null;
    const composition = await selectComposition({ serveUrl, id: compositionId, inputProps: props, browserExecutable, logLevel: 'error' });
    const { cancelSignal, cancel } = makeCancelSignal();
    const onAbort = () => cancel();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await renderMedia({
        composition,
        serveUrl,
        codec: 'h264',
        outputLocation: out,
        inputProps: props,
        browserExecutable,
        cancelSignal,
        muted: true,
        logLevel: 'error',
        onProgress: ({ progress }) => onProgress?.(progress),
      });
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
