/**
 * AssetFlow — src/utils/ffmpeg.js
 * Auto-detects ffmpeg and converts GIFs/WebM/MP4/WebP into editor-friendly clips
 * via Node's child_process.
 */

import {
  fsp,
  path,
  os,
  childProcess,
  IS_WIN,
  getExtensionPath,
  fileExists
} from './cepBridge.js';

let cachedBinary = null;

async function verifyBinary(bin) {
  if (!bin || !childProcess) return false;
  return new Promise((resolve) => {
    childProcess.execFile(
      bin,
      ['-hide_banner', '-version'],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => resolve(!err && /ffmpeg version/i.test(stdout || ''))
    );
  });
}

async function getCandidatePaths(customPath) {
  if (!path || !os) return [];
  const exe = IS_WIN ? 'ffmpeg.exe' : 'ffmpeg';
  const list = [];

  if (customPath) list.push(customPath);
  const extRoot = getExtensionPath();
  list.push(path.join(extRoot, 'bin', process.platform, exe));
  list.push(path.join(extRoot, 'bin', exe));

  String(process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean)
    .forEach((dir) => list.push(path.join(dir, exe)));

  if (IS_WIN) {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    list.push(
      path.join(local, 'Microsoft', 'WinGet', 'Links', exe),
      path.join(os.homedir(), 'scoop', 'shims', exe),
      'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe',
      path.join(pf, 'ffmpeg', 'bin', exe),
      'C:\\ffmpeg\\bin\\ffmpeg.exe'
    );
    try {
      const pkgRoot = path.join(local, 'Microsoft', 'WinGet', 'Packages');
      const pkgs = await fsp.readdir(pkgRoot);
      for (const pkg of pkgs) {
        if (!/ffmpeg/i.test(pkg)) continue;
        const inner = await fsp.readdir(path.join(pkgRoot, pkg)).catch(() => []);
        for (const sub of inner) {
          list.push(path.join(pkgRoot, pkg, sub, 'bin', exe));
        }
      }
    } catch {
      /* WinGet packages directory not present */
    }
  } else {
    list.push(
      '/opt/homebrew/bin/ffmpeg',
      '/usr/local/bin/ffmpeg',
      '/opt/local/bin/ffmpeg',
      '/usr/bin/ffmpeg',
      '/snap/bin/ffmpeg'
    );
  }

  return Array.from(new Set(list));
}

export async function detectFfmpeg({ customPath = '', force = false } = {}) {
  if (cachedBinary && !force && !customPath) return cachedBinary;
  const candidates = await getCandidatePaths(customPath);
  for (const candidate of candidates) {
    if ((await fileExists(candidate)) && (await verifyBinary(candidate))) {
      cachedBinary = candidate;
      return candidate;
    }
  }
  cachedBinary = null;
  return null;
}

export async function requireFfmpeg(customPath = '') {
  const bin = await detectFfmpeg({ customPath });
  if (!bin) {
    throw new Error(
      'ffmpeg not found. Install it (winget install Gyan.FFmpeg / brew install ffmpeg) or set its path in Settings.'
    );
  }
  return bin;
}

export function getResolvedFfmpeg() {
  return cachedBinary;
}

export async function probeDuration(inputPath, customPath = '') {
  const bin = await requireFfmpeg(customPath);
  return new Promise((resolve) => {
    childProcess.execFile(
      bin,
      ['-hide_banner', '-i', inputPath],
      { timeout: 15000, windowsHide: true },
      (_err, _out, stderr) => {
        const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr || '');
        resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + parseFloat(m[3]) : null);
      }
    );
  });
}

export async function runFfmpeg(args, { customPath = '', totalSeconds = 0, onProgress } = {}) {
  const bin = await requireFfmpeg(customPath);
  return new Promise((resolve, reject) => {
    const proc = childProcess.spawn(
      bin,
      ['-hide_banner', '-nostats', '-progress', 'pipe:1', ...args],
      { windowsHide: true }
    );
    let stderr = '';
    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const line of lines) {
        const m = /^out_time_(?:ms|us)=(\d+)/.exec(line);
        if (m && totalSeconds > 0 && onProgress) {
          onProgress(Math.min(1, Number(m[1]) / 1e6 / totalSeconds));
        }
      }
    });
    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const tail = stderr.trim().split(/\r?\n/).slice(-3).join(' | ');
        reject(new Error(`ffmpeg exited with code ${code}: ${tail}`));
      }
    });
  });
}

/**
 * Convert an animated GIF (or web MP4) into an editor-friendly video file.
 *  - mp4: H.264 High, yuv420p, even dimensions, SAR 1:1, 30 fps CFR, +faststart
 *  - mov: ProRes 4444 (yuva444p10le) preserving GIF alpha transparency
 */
export async function convertToEditorVideo(
  inputPath,
  outputPath,
  { format = 'mp4', loops = 0, minSeconds = 0, customPath = '', onProgress } = {}
) {
  const isGif = path.extname(inputPath).toLowerCase() === '.gif';
  const duration = (await probeDuration(inputPath, customPath)) || 0;

  let repeat = Math.max(0, Math.floor(loops) || 0);
  if (duration > 0 && minSeconds > duration) {
    repeat = Math.max(repeat, Math.ceil(minSeconds / duration) - 1);
  }
  repeat = Math.min(repeat, 200);

  const scale = 'scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos,setsar=1';
  const vf =
    format === 'mov'
      ? `format=rgba,${scale},fps=30`
      : `${isGif ? 'format=rgba,premultiply=inplace=1,' : ''}${scale},fps=30,format=yuv420p`;

  const codec =
    format === 'mov'
      ? ['-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0']
      : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];

  const buildArgs = (rep) => [
    '-y',
    ...(rep > 0 ? ['-stream_loop', String(rep)] : []),
    '-i',
    inputPath,
    '-vf',
    vf,
    ...codec,
    '-an',
    outputPath
  ];

  const totalSeconds = duration ? duration * (repeat + 1) : 0;
  try {
    await runFfmpeg(buildArgs(repeat), { customPath, totalSeconds, onProgress });
  } catch (err) {
    if (repeat === 0) throw err;
    console.warn('[AssetFlow] Looped ffmpeg pass failed, retrying single pass:', err);
    await runFfmpeg(buildArgs(0), { customPath, totalSeconds: duration, onProgress });
  }

  return outputPath;
}

/** Transcode WebP / AVIF still images into PNG for Premiere Pro / After Effects compatibility. */
export async function convertStillToPng(inputPath, outputPath, customPath = '') {
  await runFfmpeg(['-y', '-i', inputPath, '-frames:v', '1', outputPath], { customPath });
  return outputPath;
}
