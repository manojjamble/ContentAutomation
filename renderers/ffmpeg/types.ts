/** Runs ffmpeg with args (cwd optional); rejects with a readable error. Injected so renderers stay free of server code. */
export type Ff = (args: string[], cwd?: string) => Promise<string>;

export type Aspect = '9:16' | '16:9';
export const DIMS: Record<Aspect, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
};
export const otherAspect = (a: Aspect): Aspect => (a === '9:16' ? '16:9' : '9:16');
export const aspectSuffix = (a: Aspect) => a.replace(':', 'x'); // "9x16"

export const FPS = 30;
export const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p'];
