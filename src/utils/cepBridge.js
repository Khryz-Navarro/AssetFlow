/**
 * AssetFlow — src/utils/cepBridge.js
 * Clean helper for Adobe CEP CSInterface.evalScript() calls, host theme sync,
 * native folder pickers, and Node.js module imports (--enable-nodejs / --mixed-context).
 */

const nodeRequire =
  (typeof window !== 'undefined' && typeof window.require === 'function' && window.require) ||
  (typeof window !== 'undefined' && window.cep_node && window.cep_node.require) ||
  null;

export const HAS_NODE = Boolean(nodeRequire);

function loadNodeModule(name) {
  if (!nodeRequire) return null;
  try {
    return nodeRequire(name);
  } catch (err) {
    console.warn(`[AssetFlow] Failed to require("${name}"):`, err);
    return null;
  }
}

export const fs = loadNodeModule('fs');
export const fsp = fs ? fs.promises : null;
export const path = loadNodeModule('path');
export const os = loadNodeModule('os');
export const http = loadNodeModule('http');
export const https = loadNodeModule('https');
export const zlib = loadNodeModule('zlib');
export const crypto = loadNodeModule('crypto');
export const childProcess = loadNodeModule('child_process');
const urlMod = loadNodeModule('url');

export const IS_WIN = typeof process !== 'undefined' && process.platform === 'win32';
export const IS_MAC = typeof process !== 'undefined' && process.platform === 'darwin';

export const csInterface =
  typeof window !== 'undefined' && window.CSInterface ? new window.CSInterface() : null;

export const IN_CEP = Boolean(csInterface && csInterface.isInCEP && csInterface.isInCEP());

export function getExtensionPath() {
  if (IN_CEP && window.SystemPath) {
    return csInterface.getSystemPath(window.SystemPath.EXTENSION);
  }
  return path ? path.resolve('.') : '.';
}

export function getUserDataPath() {
  if (IN_CEP && window.SystemPath) {
    return csInterface.getSystemPath(window.SystemPath.USER_DATA);
  }
  return os ? os.homedir() : '.';
}

export function getDefaultCacheDir() {
  if (path && os) {
    return path.join(os.homedir(), 'Documents', 'AssetFlow');
  }
  return './AssetFlowCache';
}

export function toFileUrl(filePath) {
  if (urlMod && urlMod.pathToFileURL) {
    return urlMod.pathToFileURL(filePath).href;
  }
  const normalized = String(filePath).replace(/\\/g, '/');
  return normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`;
}

export function shortHash(str) {
  if (crypto) {
    return crypto.createHash('md5').update(String(str)).digest('hex').slice(0, 10);
  }
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  return Math.abs(h).toString(16).padStart(8, '0');
}

export function sanitizeName(str) {
  return String(str || 'asset').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 60) || 'asset';
}

export async function fileExists(p) {
  if (!fsp) return false;
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(p) {
  if (!fsp) return p;
  await fsp.mkdir(p, { recursive: true });
  return p;
}

export async function findCachedFile(dir, prefix) {
  if (!fsp || !path) return null;
  try {
    const files = await fsp.readdir(dir);
    const hit = files.find((f) => f.startsWith(`${prefix}.`) && !f.endsWith('.part'));
    if (!hit) return null;
    const full = path.join(dir, hit);
    const st = await fsp.stat(full);
    return st.size > 0 ? full : null;
  } catch {
    return null;
  }
}

export function revealInOS(targetPath) {
  if (!childProcess || !path) return;
  if (IS_WIN) childProcess.spawn('explorer.exe', ['/select,', targetPath], { detached: true });
  else if (IS_MAC) childProcess.spawn('open', ['-R', targetPath], { detached: true });
  else childProcess.spawn('xdg-open', [path.dirname(targetPath)], { detached: true });
}

/* -------------------------------------------------------------------------- *
 * Media type classification
 * -------------------------------------------------------------------------- */
export const MEDIA_EXTENSIONS = {
  audio: ['.wav', '.mp3', '.aif', '.aiff', '.m4a'],
  video: ['.mp4', '.mov', '.m4v'],
  image: ['.png', '.jpg', '.jpeg', '.gif']
};

export const EXT_TO_TYPE = Object.entries(MEDIA_EXTENSIONS).reduce((acc, [type, exts]) => {
  exts.forEach((ext) => { acc[ext] = type; });
  return acc;
}, {});

export function getMediaType(filePath) {
  if (!path) return 'video';
  return EXT_TO_TYPE[path.extname(filePath).toLowerCase()] || 'video';
}

/* -------------------------------------------------------------------------- *
 * Native folder picker (CEP fs dialog with browser prompt fallback)
 * -------------------------------------------------------------------------- */
export function pickFolders({ allowMultiple = true, title = 'Select Folder', initialPath = '' } = {}) {
  let picked = [];
  const dlg = typeof window !== 'undefined' && window.cep && window.cep.fs;
  if (dlg && (dlg.showOpenDialogEx || dlg.showOpenDialog)) {
    const fn = dlg.showOpenDialogEx || dlg.showOpenDialog;
    const res = fn.call(dlg, allowMultiple, true, title, initialPath);
    if (res && res.err === 0 && Array.isArray(res.data)) picked = res.data;
  } else {
    const p = window.prompt(`${title} (paste full path):`, initialPath);
    if (p) picked = [p];
  }

  return picked
    .map((p) => {
      let s = String(p).trim().replace(/^file:\/\//, '');
      try { s = decodeURI(s); } catch { /* already decoded */ }
      return path ? path.normalize(s) : s;
    })
    .filter(Boolean);
}

/* -------------------------------------------------------------------------- *
 * ExtendScript (host/index.jsx) bridge
 * -------------------------------------------------------------------------- */
function jsxLiteral(val) {
  return JSON.stringify(val === undefined ? null : val).replace(
    /[\u007f-\uffff]/g,
    (c) => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4)
  );
}

export function evalRawScript(script) {
  return new Promise((resolve, reject) => {
    if (!IN_CEP) return reject(new Error('Not running inside Premiere Pro or After Effects.'));
    csInterface.evalScript(script, (res) => {
      if (res === 'EvalScript error.') reject(new Error('ExtendScript evaluation failed.'));
      else resolve(res);
    });
  });
}

export async function ensureHostLoaded() {
  const type = await evalRawScript('typeof AssetFlow');
  if (type !== 'object') {
    const jsxPath = path.join(getExtensionPath(), 'host', 'index.jsx');
    await evalRawScript(`$.evalFile(${jsxLiteral(jsxPath)})`);
  }
}

export async function callHost(fnName, ...args) {
  const script = `AssetFlow.${fnName}(${args.map(jsxLiteral).join(',')})`;
  let raw;
  try {
    raw = await evalRawScript(script);
  } catch {
    raw = '';
  }
  if (!raw || raw === 'undefined') {
    await ensureHostLoaded();
    raw = await evalRawScript(script);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Unexpected host response: ${raw}`);
  }
  if (!parsed.ok) throw new Error(parsed.error || 'Host operation failed.');
  return parsed;
}

export function getHostInfo() {
  return callHost('getHostInfo');
}

export function importAssetToHost(filePath, { binName = 'AssetFlow', insert = true } = {}) {
  return callHost('importFile', filePath, binName, Boolean(insert), getMediaType(filePath));
}

/* -------------------------------------------------------------------------- *
 * Host UI theme sync (Adobe dark/light brightness -> CSS RGB variables)
 * -------------------------------------------------------------------------- */
export function applyHostTheme() {
  if (!IN_CEP) return;
  try {
    const skin = csInterface.getHostEnvironment().appSkinInfo;
    const c = skin.panelBackgroundColor.color;
    const shift = (d) => {
      const clamp = (v) => Math.max(0, Math.min(255, Math.round(v + d)));
      return `${clamp(c.red)} ${clamp(c.green)} ${clamp(c.blue)}`;
    };
    const lum = (0.299 * c.red + 0.587 * c.green + 0.114 * c.blue) / 255;
    const root = document.documentElement.style;
    root.setProperty('--af-bg', shift(0));
    root.setProperty('--af-bg-deep', shift(-7));
    root.setProperty('--af-bg-raised', shift(8));
    root.setProperty('--af-bg-hover', shift(16));
    root.setProperty('--af-border', shift(lum > 0.5 ? -30 : 22));
    root.setProperty('--af-text', lum > 0.5 ? '30 30 30' : '214 214 214');
    root.setProperty('--af-text-dim', lum > 0.5 ? '90 90 90' : '143 143 143');
    if (skin.baseFontSize) {
      root.setProperty('--af-font-size', `${Math.max(11, skin.baseFontSize)}px`);
    }
  } catch (err) {
    console.warn('[AssetFlow] Failed to sync host theme:', err);
  }
}

export function subscribeHostTheme(callback) {
  if (!IN_CEP || !window.CSInterface) return () => {};
  const evt = window.CSInterface.THEME_COLOR_CHANGED_EVENT;
  csInterface.addEventListener(evt, callback);
  return () => csInterface.removeEventListener(evt, callback);
}
