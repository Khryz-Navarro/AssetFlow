import React, { useState, useRef } from 'react';
import { Search, Link2, Download, Play, Loader2 } from 'lucide-react';
import {
  fsp,
  path,
  ensureDir,
  findCachedFile,
  sanitizeName,
  shortHash
} from '../utils/cepBridge.js';
import { fetchText, fetchJSON, downloadToFile } from '../utils/network.js';
import { convertStillToPng } from '../utils/ffmpeg.js';

/**
 * Pinterest sets X-Frame-Options / CSP frame-ancestors, so it cannot be iframed directly.
 * Instead we fetch Pinterest's public search & pin JSON resources via Node (no CORS)
 * and render an in-panel masonry browser with 1-click original-resolution extraction.
 */
const PIN_HEADERS = {
  Accept: 'application/json, text/javascript, */*; q=0.01',
  'X-Requested-With': 'XMLHttpRequest',
  'X-Pinterest-AppState': 'active',
  'X-Pinterest-PWS-Handler': 'www/search/[scope].js',
  Referer: 'https://www.pinterest.com/'
};

function buildImageCandidates(imgUrl) {
  const list = [];
  if (!imgUrl) return list;
  const m = /^(https?:\/\/i\.pinimg\.com)\/(?:[^/]+)\/(.+)$/i.exec(imgUrl);
  if (m) {
    const rest = m[2];
    const base = rest.replace(/\.[a-z0-9]+$/i, '');
    const ext = (/\.[a-z0-9]+$/i.exec(rest) || ['.jpg'])[0];
    list.push(`${m[1]}/originals/${rest}`);
    for (const alt of ['.jpg', '.png', '.gif', '.webp']) {
      if (alt !== ext) list.push(`${m[1]}/originals/${base}${alt}`);
    }
    list.push(`${m[1]}/1200x/${rest}`, `${m[1]}/736x/${rest}`);
  }
  list.push(imgUrl);
  return Array.from(new Set(list));
}

async function fetchPinterestSearch(query, bookmark) {
  const data = {
    options: {
      query,
      scope: 'pins',
      bookmarks: bookmark ? [bookmark] : [],
      redux_normalize_feed: true,
      rs: 'typed'
    },
    context: {}
  };
  const qs = new URLSearchParams({
    source_url: `/search/pins/?q=${encodeURIComponent(query)}&rs=typed`,
    data: JSON.stringify(data),
    _: String(Date.now())
  });
  const json = await fetchJSON(
    `https://www.pinterest.com/resource/BaseSearchResource/get/?${qs}`,
    { headers: PIN_HEADERS }
  );
  const rr = json.resource_response || {};
  const raw = Array.isArray(rr.data) ? rr.data : (rr.data && rr.data.results) || [];
  const pins = raw
    .filter((r) => r && r.images && (r.type === 'pin' || !r.type))
    .map((r) => {
      const im = r.images;
      const preview = (im['236x'] || im['474x'] || im['170x'] || im.orig || {}).url;
      const orig = im.orig || {};
      return {
        id: String(r.id),
        title: r.grid_title || r.title || r.description || '',
        preview,
        orig: orig.url || null,
        width: orig.width || 0,
        height: orig.height || 0
      };
    })
    .filter((p) => p.preview);

  const nextBookmark =
    rr.bookmark ||
    (json.resource && json.resource.options && (json.resource.options.bookmarks || [])[0]) ||
    null;

  return { pins, bookmark: nextBookmark };
}

async function resolveOriginalFromUrl(rawInput) {
  const input = rawInput.trim();
  if (/i\.pinimg\.com/i.test(input)) {
    return { id: shortHash(input), candidates: buildImageCandidates(input) };
  }
  if (!/pinterest\.|pin\.it/i.test(input) && /^https?:\/\//i.test(input)) {
    return { id: shortHash(input), candidates: [input] };
  }

  let pageUrl = input;
  let html = '';
  if (!/\/pin\/\d+/.test(pageUrl)) {
    const res = await fetchText(input, { headers: { Accept: 'text/html' } });
    pageUrl = res.url;
    html = res.text;
  }

  const idMatch = /\/pin\/(\d+)/.exec(pageUrl);
  const id = idMatch ? idMatch[1] : shortHash(pageUrl);

  if (idMatch) {
    try {
      const qs = new URLSearchParams({
        source_url: `/pin/${id}/`,
        data: JSON.stringify({ options: { id, field_set_key: 'detailed' }, context: {} })
      });
      const json = await fetchJSON(
        `https://www.pinterest.com/resource/PinResource/get/?${qs}`,
        {
          headers: {
            ...PIN_HEADERS,
            'X-Pinterest-PWS-Handler': 'www/pin/[id].js'
          }
        }
      );
      const orig = json.resource_response?.data?.images?.orig?.url;
      if (orig) return { id, candidates: buildImageCandidates(orig) };
    } catch {
      /* fallback to HTML scraping below */
    }
  }

  if (!html) {
    html = (await fetchText(pageUrl, { headers: { Accept: 'text/html' } })).text;
  }

  const og =
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html) ||
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html);
  if (og) return { id, candidates: buildImageCandidates(og[1].replace(/&amp;/g, '&')) };

  const embedded = /"orig"\s*:\s*\{[^}]*?"url"\s*:\s*"([^"]+)"/.exec(html);
  if (embedded) {
    const clean = embedded[1].replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    return { id, candidates: buildImageCandidates(clean) };
  }

  throw new Error('Could not extract a full-resolution image from that Pinterest link.');
}

export default function PinterestBrowser({ config, startJob, onImportFile, notify }) {
  const [searchInput, setSearchInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [pins, setPins] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyIds, setBusyIds] = useState(() => new Set());

  const queryRef = useRef('');
  const bookmarkRef = useRef(null);
  const doneRef = useRef(false);
  const seenRef = useRef(new Set());

  const loadPage = async (reset = false, overrideQuery = null) => {
    const q = (overrideQuery ?? searchInput).trim();
    if (!q) return;

    if (reset) {
      queryRef.current = q;
      bookmarkRef.current = null;
      doneRef.current = false;
      seenRef.current = new Set();
      setPins([]);
      setError('');
    } else if (loading || doneRef.current || !queryRef.current) {
      return;
    }

    setLoading(true);
    try {
      const { pins: batch, bookmark } = await fetchPinterestSearch(
        queryRef.current,
        bookmarkRef.current
      );
      bookmarkRef.current = bookmark;
      if (!bookmark || bookmark === '-end-' || !batch.length) doneRef.current = true;

      const unique = [];
      for (const pin of batch) {
        if (!seenRef.current.has(pin.id)) {
          seenRef.current.add(pin.id);
          unique.push(pin);
        }
      }
      setPins((prev) => (reset ? unique : [...prev, ...unique]));
    } catch (err) {
      doneRef.current = true;
      setError(err.message || 'Pinterest search failed.');
    } finally {
      setLoading(false);
    }
  };

  const downloadBestCandidate = async (id, candidates, job) => {
    const dir = await ensureDir(path.join(config.cacheDir, 'pinterest'));
    const prefix = `pin_${sanitizeName(id)}`;
    const cached = await findCachedFile(dir, prefix);
    if (cached) return cached;

    let lastErr;
    for (const url of candidates) {
      try {
        job.update(/originals/.test(url) ? 'Downloading original…' : 'Downloading…', null);
        const res = await downloadToFile(url, (ext) => path.join(dir, `${prefix}${ext}`), {
          headers: {
            Referer: 'https://www.pinterest.com/',
            Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*'
          },
          onProgress: (p) => job.update('Downloading…', p)
        });

        if (res.contentType && !/^image\//.test(res.contentType)) {
          await fsp.unlink(res.path).catch(() => {});
          throw new Error(`Unexpected response (${res.contentType})`);
        }

        // Transcode WebP/AVIF into PNG so Premiere Pro / After Effects can import it.
        if (res.ext === '.webp' || res.ext === '.avif') {
          job.update('Converting to PNG…', null);
          const pngPath = path.join(dir, `${prefix}.png`);
          await convertStillToPng(res.path, pngPath, config.ffmpegPath);
          await fsp.unlink(res.path).catch(() => {});
          return pngPath;
        }
        return res.path;
      } catch (err) {
        lastErr = err;
        if (err.status && err.status !== 403 && err.status !== 404) break;
      }
    }
    throw lastErr || new Error('Failed to download Pinterest image.');
  };

  const handlePinAction = async (pin, insert) => {
    if (busyIds.has(pin.id)) return;
    setBusyIds((prev) => new Set(prev).add(pin.id));
    const job = startJob(`Pin · ${pin.title || pin.id}`);
    try {
      const candidates = pin.orig
        ? buildImageCandidates(pin.orig)
        : (await resolveOriginalFromUrl(`https://www.pinterest.com/pin/${pin.id}/`)).candidates;
      const localPath = await downloadBestCandidate(pin.id, candidates, job);
      await onImportFile(localPath, { insert, existingJob: job });
    } catch (err) {
      job.fail(err);
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(pin.id);
        return next;
      });
    }
  };

  const handleUrlGrab = async (insert) => {
    const raw = urlInput.trim();
    if (!raw) {
      notify('Paste a Pinterest pin URL, pin.it link, or direct image URL.', 'error');
      return;
    }
    if (!/^https?:\/\//i.test(raw)) {
      setSearchInput(raw);
      loadPage(true, raw);
      return;
    }

    const job = startJob('Pinterest link');
    try {
      job.update('Resolving original…', null);
      const { id, candidates } = await resolveOriginalFromUrl(raw);
      const localPath = await downloadBestCandidate(id, candidates, job);
      await onImportFile(localPath, { insert, existingJob: job });
      setUrlInput('');
    } catch (err) {
      job.fail(err);
    }
  };

  const handleScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 500) {
      loadPage(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Search bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadPage(true);
        }}
        className="flex shrink-0 items-center gap-1.5 px-2 pt-2"
      >
        <div className="relative flex flex-1 items-center">
          <Search size={14} className="pointer-events-none absolute left-2 text-ink-dim" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search Pinterest…"
            spellCheck={false}
            className="af-input pl-7"
          />
        </div>
        <button type="submit" className="af-btn-primary">
          Search
        </button>
      </form>

      {/* Direct pin URL bar */}
      <div className="flex shrink-0 items-center gap-1.5 px-2 py-2">
        <div className="relative flex flex-1 items-center">
          <Link2 size={14} className="pointer-events-none absolute left-2 text-ink-dim" />
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleUrlGrab(e.shiftKey);
            }}
            placeholder="…or paste a pin / pin.it / image URL"
            spellCheck={false}
            className="af-input pl-7"
          />
        </div>
        <button type="button" onClick={() => handleUrlGrab(false)} className="af-btn" title="Import original to bin">
          Grab
        </button>
        <button
          type="button"
          onClick={() => handleUrlGrab(true)}
          className="af-btn-primary"
          title="Import original & insert at playhead"
        >
          Insert ▸
        </button>
      </div>

      {/* Masonry grid */}
      <div
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
        style={{ columnWidth: '132px', columnGap: '8px' }}
      >
        {!pins.length && !loading && !error && (
          <div className="px-4 py-10 text-center text-ink-dim" style={{ columnSpan: 'all' }}>
            <p className="mb-1 font-semibold text-ink">Browse Pinterest inside your editor</p>
            <p className="text-[11px]">
              Search above or paste a pin link. AssetFlow extracts the original full-resolution image,
              caches it locally, and imports it straight into your timeline.
            </p>
          </div>
        )}

        {pins.map((pin) => {
          const isBusy = busyIds.has(pin.id);
          const aspect = pin.width && pin.height ? `${pin.width} / ${pin.height}` : '1 / 1.3';
          return (
            <div
              key={pin.id}
              onDoubleClick={() => handlePinAction(pin, true)}
              className="group relative mb-2 break-inside-avoid overflow-hidden rounded-md bg-panel-raised"
            >
              <img
                src={pin.preview}
                alt={pin.title}
                loading="lazy"
                referrerPolicy="no-referrer"
                style={{ aspectRatio: aspect }}
                className="block w-full object-cover"
              />
              <div className="absolute inset-0 flex flex-col justify-end gap-1 bg-gradient-to-t from-black/80 via-black/20 to-transparent p-1.5 opacity-0 transition-opacity group-hover:opacity-100">
                {pin.title && (
                  <div className="line-clamp-2 text-[11px] leading-tight text-white">
                    {pin.title}
                  </div>
                )}
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => handlePinAction(pin, false)}
                    className="af-btn h-[22px] flex-1 px-1.5 text-[11px]"
                    title="Download original & import to bin"
                  >
                    <Download size={11} /> Bin
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePinAction(pin, true)}
                    className="af-btn-primary h-[22px] flex-1 px-1.5 text-[11px]"
                    title="Download original & insert at playhead"
                  >
                    <Play size={11} /> Insert
                  </button>
                </div>
                {pin.width > 0 && (
                  <div className="text-[10px] text-white/75">
                    {pin.width}×{pin.height}
                  </div>
                )}
              </div>

              {isBusy && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/55">
                  <Loader2 size={22} className="animate-spin text-white" />
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="flex items-center justify-center gap-2 py-6 text-ink-dim" style={{ columnSpan: 'all' }}>
            <Loader2 size={15} className="animate-spin" /> Loading pins…
          </div>
        )}

        {error && (
          <div className="px-4 py-6 text-center text-ink-dim" style={{ columnSpan: 'all' }}>
            <p className="font-semibold text-danger">Pinterest search failed</p>
            <p className="mt-1 text-[11px]">{error}</p>
            <p className="mt-1 text-[11px]">You can still paste any pin URL in the link bar above.</p>
          </div>
        )}
      </div>
    </div>
  );
}
