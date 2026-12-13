/**
 * AssetFlow — src/utils/network.js
 * Node.js http/https helpers (bypasses browser CORS inside CEP) with redirects,
 * gzip/deflate/brotli decompression, and atomic file downloads.
 */

import { fs, fsp, path, http, https, zlib, ensureDir } from './cepBridge.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/131.0.0.0 Safari/537.36';

const CONTENT_TYPE_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov'
};

export class HttpError extends Error {
  constructor(status, url, body) {
    super(`HTTP ${status} for ${url}${body ? ` — ${String(body).slice(0, 160)}` : ''}`);
    this.status = status;
    this.url = url;
  }
}

function nodeRequest(urlStr, opts = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (!http || !https) {
      return reject(new Error('Node.js networking is unavailable outside Adobe CEP.'));
    }
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      return reject(new Error(`Invalid URL: ${urlStr}`));
    }

    const lib = u.protocol === 'http:' ? http : https;
    const headers = {
      'User-Agent': USER_AGENT,
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate',
      ...(opts.headers || {})
    };

    const reqOpts = {
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || undefined,
      path: `${u.pathname}${u.search}`,
      method: opts.method || 'GET',
      headers,
      timeout: opts.timeout || 30000
    };

    const req = lib.request(reqOpts, (res) => {
        const status = res.statusCode;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects >= 8) return reject(new Error('Too many redirects'));
          const next = new URL(res.headers.location, u).toString();
          return resolve(nodeRequest(next, opts, redirects + 1));
        }
        let stream = res;
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        if (enc === 'gzip' && zlib) stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate' && zlib) stream = res.pipe(zlib.createInflate());
        else if (enc === 'br' && zlib && zlib.createBrotliDecompress) {
          stream = res.pipe(zlib.createBrotliDecompress());
        }
        resolve({
          status,
          headers: res.headers,
          url: u.toString(),
          stream,
          encoded: Boolean(enc) && enc !== 'identity'
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error(`Request timed out: ${u.hostname}`)));
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function readStream(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

export async function fetchText(url, opts = {}) {
  const res = await nodeRequest(url, opts);
  const text = (await readStream(res.stream)).toString('utf8');
  if (res.status >= 400) throw new HttpError(res.status, url, text);
  return { text, url: res.url, headers: res.headers, status: res.status };
}

export async function fetchJSON(url, opts = {}) {
  const res = await fetchText(url, {
    ...opts,
    headers: { Accept: 'application/json', ...(opts.headers || {}) }
  });
  try {
    return JSON.parse(res.text);
  } catch {
    throw new Error(`Invalid JSON response from ${new URL(url).hostname}`);
  }
}

/**
 * Download a URL to disk atomically (.part -> rename).
 * @param {string} url
 * @param {string | ((ext: string) => string)} dest
 */
export async function downloadToFile(url, dest, { onProgress, headers } = {}) {
  const res = await nodeRequest(url, { headers, timeout: 60000 });
  if (res.status >= 400) {
    const body = await readStream(res.stream).catch(() => Buffer.alloc(0));
    throw new HttpError(res.status, url, body.toString('utf8').slice(0, 200));
  }

  const ctype = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const urlExt = path ? path.extname(new URL(res.url).pathname).toLowerCase() : '';
  const ext = CONTENT_TYPE_EXT[ctype] || urlExt || '.bin';
  const finalPath = typeof dest === 'function' ? dest(ext) : dest;

  await ensureDir(path.dirname(finalPath));

  const total = res.encoded ? 0 : parseInt(res.headers['content-length'] || '0', 10);
  const tmp = `${finalPath}.part`;
  let received = 0;

  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    res.stream.on('data', (chunk) => {
      received += chunk.length;
      if (onProgress) onProgress(total ? received / total : null, received, total);
    });
    res.stream.on('error', (err) => {
      out.destroy();
      reject(err);
    });
    out.on('error', reject);
    out.on('finish', resolve);
    res.stream.pipe(out);
  });

  if (received === 0) {
    await fsp.unlink(tmp).catch(() => {});
    throw new Error('Downloaded file is empty.');
  }

  await fsp.rename(tmp, finalPath);
  return { path: finalPath, contentType: ctype, ext, bytes: received, url: res.url };
}
