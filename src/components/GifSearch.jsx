import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Search, Download, Play, Loader2, Settings as SettingsIcon } from 'lucide-react';
import { fsp, path, fileExists, ensureDir, sanitizeName } from '../utils/cepBridge.js';
import { fetchJSON, downloadToFile } from '../utils/network.js';
import { convertToEditorVideo, requireFfmpeg } from '../utils/ffmpeg.js';

const PAGE_LIMIT = 30;

async function fetchGiphyPage(query, cursor, apiKey) {
  if (!apiKey) {
    throw new Error('Add your GIPHY API key in Settings (developers.giphy.com).');
  }
  const offset = cursor ? parseInt(cursor, 10) : 0;
  const params = new URLSearchParams({
    api_key: apiKey,
    limit: String(PAGE_LIMIT),
    offset: String(offset),
    rating: 'pg-13',
    bundle: 'messaging_non_clips'
  });
  if (query) params.set('q', query);

  const endpoint = query ? 'search' : 'trending';
  const json = await fetchJSON(`https://api.giphy.com/v1/gifs/${endpoint}?${params}`);

  const items = (json.data || [])
    .map((g) => {
      const im = g.images || {};
      const orig = im.original || {};
      return {
        id: String(g.id),
        title: g.title || g.slug || String(g.id),
        preview: im.fixed_width?.webp || im.fixed_width?.url || im.preview_gif?.url || orig.url,
        gif: orig.url || null,
        mp4: orig.mp4 || im.original_mp4?.mp4 || null
      };
    })
    .filter((item) => item.preview && (item.gif || item.mp4));

  const pg = json.pagination || {};
  const nextOffset = offset + (pg.count || items.length);
  const hasMore = items.length > 0 && (!pg.total_count || nextOffset < pg.total_count);
  return { items, next: hasMore ? String(nextOffset) : null };
}

async function fetchTenorPage(query, cursor, apiKey, endpointBase) {
  if (!apiKey) {
    throw new Error('Add a Tenor / KLIPY API key in Settings (partner.klipy.com).');
  }
  const base = String(endpointBase || 'https://api.klipy.com').replace(/\/+$/, '');
  const params = new URLSearchParams({
    key: apiKey,
    client_key: 'assetflow',
    limit: String(PAGE_LIMIT),
    media_filter: 'gif,tinygif,mp4,nanogif',
    contentfilter: 'medium'
  });
  if (query) params.set('q', query);
  if (cursor) params.set('pos', cursor);

  const json = await fetchJSON(`${base}/v2/${query ? 'search' : 'featured'}?${params}`);
  const items = (json.results || [])
    .map((r) => {
      const mf = r.media_formats || {};
      const gif = mf.gif || {};
      return {
        id: String(r.id),
        title: r.content_description || r.title || String(r.id),
        preview: (mf.tinygif || mf.nanogif || gif).url,
        gif: gif.url || null,
        mp4: mf.mp4?.url || null
      };
    })
    .filter((item) => item.preview && (item.gif || item.mp4));

  const next = json.next && json.next !== '0' && items.length ? String(json.next) : null;
  return { items, next };
}

export default function GifSearch({ config, updateConfig, startJob, onImportFile, onOpenSettings }) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyIds, setBusyIds] = useState(() => new Set());

  const provider = config.gifProvider === 'tenor' ? 'tenor' : 'giphy';
  const format = config.gifFormat === 'mov' ? 'mov' : 'mp4';

  const cursorRef = useRef(null);
  const doneRef = useRef(false);
  const reqIdRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 380);
    return () => clearTimeout(t);
  }, [query]);

  const loadPage = useCallback(
    async (reset = false) => {
      if (!reset && (loading || doneRef.current)) return;

      const reqId = reset ? ++reqIdRef.current : reqIdRef.current;
      if (reset) {
        cursorRef.current = null;
        doneRef.current = false;
        setItems([]);
        setError('');
      }

      setLoading(true);
      try {
        const res =
          provider === 'giphy'
            ? await fetchGiphyPage(debouncedQuery, cursorRef.current, config.giphyKey)
            : await fetchTenorPage(
                debouncedQuery,
                cursorRef.current,
                config.tenorKey,
                config.tenorEndpoint
              );

        if (reqId !== reqIdRef.current) return;
        cursorRef.current = res.next;
        if (!res.next) doneRef.current = true;
        setItems((prev) => (reset ? res.items : [...prev, ...res.items]));
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        doneRef.current = true;
        setError(err.message || 'GIF search failed.');
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    },
    [provider, debouncedQuery, config.giphyKey, config.tenorKey, config.tenorEndpoint, loading]
  );

  // Trigger fresh search whenever provider, query, or API keys change.
  useEffect(() => {
    loadPage(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, debouncedQuery, config.giphyKey, config.tenorKey, config.tenorEndpoint]);

  const handleConvertAndImport = async (item, insert) => {
    if (busyIds.has(item.id)) return;
    setBusyIds((prev) => new Set(prev).add(item.id));
    const job = startJob(`${provider.toUpperCase()} · ${item.title}`);

    try {
      const gifDir = await ensureDir(path.join(config.cacheDir, 'gifs'));
      const srcDir = await ensureDir(path.join(gifDir, '.source'));
      const loops = Number(config.gifLoops) || 0;
      const minSeconds = Number(config.gifMinSeconds) || 0;
      const suffix = loops || minSeconds ? `_l${loops}m${minSeconds}` : '';
      const outFile = path.join(
        gifDir,
        `${provider}_${sanitizeName(item.id)}${suffix}${format === 'mov' ? '_alpha.mov' : '.mp4'}`
      );

      if (!(await fileExists(outFile))) {
        // Use source MP4 when outputting H.264 MP4; use GIF when outputting ProRes 4444 to preserve alpha.
        const useMp4Source = format === 'mp4' && Boolean(item.mp4);
        const srcUrl = useMp4Source ? item.mp4 : item.gif || item.mp4;
        const srcExt = useMp4Source || !item.gif ? '.mp4' : '.gif';
        const srcFile = path.join(srcDir, `${provider}_${sanitizeName(item.id)}${srcExt}`);

        if (!(await fileExists(srcFile))) {
          job.update('Downloading…', 0);
          await downloadToFile(srcUrl, srcFile, {
            onProgress: (p) => job.update('Downloading…', p)
          });
        }

        await requireFfmpeg(config.ffmpegPath);
        job.update(`Converting → ${format.toUpperCase()}…`, 0);
        const tmpOut = outFile.replace(/(\.\w+)$/, '.tmp$1');
        await convertToEditorVideo(srcFile, tmpOut, {
          format,
          loops,
          minSeconds,
          customPath: config.ffmpegPath,
          onProgress: (p) => job.update(`Converting ${Math.round(p * 100)}%`, p)
        });
        await fsp.rename(tmpOut, outFile);
      }

      await onImportFile(outFile, { insert, existingJob: job });
    } catch (err) {
      job.fail(err);
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const handleScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) {
      loadPage(false);
    }
  };

  const attribution =
    provider === 'giphy'
      ? 'POWERED BY GIPHY'
      : /klipy/i.test(config.tenorEndpoint || '')
      ? 'POWERED BY KLIPY (TENOR-COMPATIBLE)'
      : 'VIA TENOR';

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-2 py-2">
        <div className="flex shrink-0 overflow-hidden rounded border border-panel-border">
          {['giphy', 'tenor'].map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => updateConfig({ gifProvider: p })}
              className={`h-6 px-2.5 text-[11px] font-semibold uppercase transition-colors ${
                provider === p
                  ? 'bg-panel-hover text-ink'
                  : 'bg-transparent text-ink-dim hover:text-ink'
              } ${p === 'tenor' ? 'border-l border-panel-border' : ''}`}
            >
              {p === 'giphy' ? 'GIPHY' : 'Tenor'}
            </button>
          ))}
        </div>

        <div className="relative flex min-w-[110px] flex-1 items-center">
          <Search size={14} className="pointer-events-none absolute left-2 text-ink-dim" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search GIFs (empty = trending)…"
            spellCheck={false}
            className="af-input pl-7"
          />
        </div>

        <select
          value={format}
          onChange={(e) => updateConfig({ gifFormat: e.target.value })}
          className="af-input w-auto px-1.5"
          title="Video output format (ffmpeg)"
        >
          <option value="mp4">MP4 · H.264</option>
          <option value="mov">MOV · ProRes 4444</option>
        </select>
      </div>

      {/* Preview grid */}
      <div
        onScroll={handleScroll}
        className="grid min-h-0 flex-1 content-start gap-1.5 overflow-y-auto px-2 pb-2"
        style={{
          gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))',
          gridAutoRows: '92px'
        }}
      >
        {items.map((item) => {
          const isBusy = busyIds.has(item.id);
          return (
            <div
              key={item.id}
              onClick={() => handleConvertAndImport(item, true)}
              title={`${item.title}\nClick to convert & insert at playhead`}
              className="group relative cursor-pointer overflow-hidden rounded bg-panel-raised"
            >
              <img
                src={item.preview}
                alt={item.title}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 flex items-end gap-1 bg-gradient-to-t from-black/75 via-transparent to-transparent p-1 opacity-0 transition-opacity group-hover:opacity-100">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleConvertAndImport(item, false);
                  }}
                  className="af-btn h-5 flex-1 px-1 text-[10px]"
                  title="Convert & import to project bin"
                >
                  <Download size={10} /> Bin
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleConvertAndImport(item, true);
                  }}
                  className="af-btn-primary h-5 flex-1 px-1 text-[10px]"
                  title="Convert & insert at playhead"
                >
                  <Play size={10} /> Insert
                </button>
              </div>
              {isBusy && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/55">
                  <Loader2 size={20} className="animate-spin text-white" />
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="col-span-full flex items-center justify-center gap-2 py-6 text-ink-dim">
            <Loader2 size={15} className="animate-spin" /> Loading GIFs…
          </div>
        )}

        {error && (
          <div className="col-span-full px-4 py-8 text-center text-ink-dim">
            <p className="font-semibold text-danger">{error}</p>
            {/API key/i.test(error) && (
              <button type="button" onClick={onOpenSettings} className="af-btn-primary mt-3">
                <SettingsIcon size={13} /> Open Settings
              </button>
            )}
          </div>
        )}

        {!loading && !error && !items.length && (
          <div className="col-span-full py-10 text-center text-ink-dim">No GIFs found.</div>
        )}
      </div>

      {/* Required provider attribution */}
      <div className="shrink-0 py-1 text-center text-[10px] tracking-wider text-ink-dim">
        {attribution}
      </div>
    </div>
  );
}
