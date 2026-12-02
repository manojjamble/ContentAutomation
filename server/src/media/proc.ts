import { spawn } from 'node:child_process';

export const bins = {
  ffmpeg: () => process.env.FFMPEG_BIN || 'ffmpeg',
  ffprobe: () => process.env.FFPROBE_BIN || 'ffprobe',
  python: () => process.env.PYTHON_BIN || 'python3',
  edgeTts: () => process.env.EDGE_TTS_BIN || 'edge-tts',
};

/** Run a command, collect stdout, keep the tail of stderr for errors. Kills the process on abort. */
export function run(
  cmd: string,
  args: string[],
  opts: { signal?: AbortSignal; cwd?: string; timeoutMs?: number; stderr?: boolean } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs) : null;
    const onAbort = () => child.kill('SIGTERM');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
    child.on('error', (e) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      const hint = (e as NodeJS.ErrnoException).code === 'ENOENT' ? ` (is ${cmd} installed and on PATH?)` : '';
      reject(new Error(`${cmd}: ${e.message}${hint}`));
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.signal?.aborted) return reject(new Error('Cancelled'));
      if (code === 0) resolve(opts.stderr ? err : out);
      else reject(new Error(`${cmd} exited with code ${code}: ${err.trim().split('\n').slice(-4).join(' | ')}`));
    });
  });
}
