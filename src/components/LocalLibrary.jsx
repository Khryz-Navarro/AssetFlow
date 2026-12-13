import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Search,
  FolderPlus,
  RefreshCw,
  Folder,
  ChevronDown,
  ChevronUp,
  Music,
  Film,
  Image as ImageIcon,
  Play,
  Pause,
  Download,
  ExternalLink,
  X
} from 'lucide-react';
import {
  fs,
  fsp,
  path,
  IS_WIN,
  IS_MAC,
  HAS_NODE,
  EXT_TO_TYPE,
  toFileUrl,
  fileExists,
  pickFolders,
  revealInOS
} from '../utils/cepBridge.js';

const SKIP_DIRS = new Set([
  'node_modules',
  '$recycle.bin',
  'system volume information',
  '__macosx',
  '.git'
]);

const PAGE_SIZE = 150;
const FILTER_PILLS = [
  { id: 'all', label: 'All' },
  { id: 'audio', label: 'Audio' },
  { id: 'video', label: 'Video' },
  { id: 'image', label: 'Images' }
];

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
}

/** Inline audio playback bar with seekable scrubber. */
function AudioPreviewBar({ filePath }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const src = useMemo(() => toFileUrl(filePath), [filePath]);

  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
    setDuration(0);
    const audio = audioRef.current;
    if (!audio) return;
    audio.load();
    return () => {
      audio.pause();
    };
  }, [src]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      audio.pause();
      setPlaying(false);
    }
  };

  const seek = (e) => {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const next = parseFloat(e.target.value);
    audio.currentTime = next;
    setCurrent(next);
  };

  return (
    <div className="w-full rounded bg-panel-raised p-2.5">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime || 0)}
        onEnded={() => setPlaying(false)}
      />
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          className="af-btn-primary h-7 w-7 !px-0"
          title={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.05}
          value={current}
          onChange={seek}
          className="h-1.5 flex-1 cursor-pointer accent-accent"
        />
        <span className="shrink-0 text-[11px] tabular-nums text-ink-dim">
          {formatTime(current)} / {formatTime(duration)}
        </span>
      </div>
    </div>
  );
}

export default function LocalLibrary({ config, updateConfig, onImportFile, notify }) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [folderFilter, setFolderFilter] = useState('');
  const [showFolders, setShowFolders] = useState(false);

  // Map<folderPath, FileEntry[]> and Map<folderPath, 'scanning'|'ok'|'missing'|'error'>
  const [indexMap, setIndexMap] = useState(() => new Map());
  const [statusMap, setStatusMap] = useState(() => new Map());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState(null);
  const [selectedSize, setSelectedSize] = useState('');
  const [hoverPlayingPath, setHoverPlayingPath] = useState(null);

  const hoverAudioRef = useRef(null);
  const hoverTimerRef = useRef(null);
  const watchersRef = useRef(new Map());
  const resultsRef = useRef(null);

  const scanFolder = useCallback(
    async (root) => {
      if (!HAS_NODE || !fsp || !path) return;
      setStatusMap((prev) => new Map(prev).set(root, 'scanning'));

      if (!(await fileExists(root))) {
        setStatusMap((prev) => new Map(prev).set(root, 'missing'));
        setIndexMap((prev) => new Map(prev).set(root, []));
        return;
      }

      const entries = [];
      const stack = [root];
      let dirsScanned = 0;

      try {
        while (stack.length) {
          const dir = stack.pop();
          let dirents;
          try {
            dirents = await fsp.readdir(dir, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const d of dirents) {
            if (d.name.startsWith('.')) continue;
            const full = path.join(dir, d.name);
            if (d.isDirectory()) {
              if (config.recursive && !SKIP_DIRS.has(d.name.toLowerCase())) {
                stack.push(full);
              }
              continue;
            }
            const ext = path.extname(d.name).toLowerCase();
            const type = EXT_TO_TYPE[ext];
            if (!type) continue;
            const rel = path.relative(root, full);
            entries.push({
              path: full,
              name: d.name,
              ext,
              type,
              root,
              rel,
              rootName: path.basename(root) || root,
              relDir: path.dirname(rel),
              search: rel.toLowerCase()
            });
          }
          if (++dirsScanned % 30 === 0) {
            await new Promise((r) => setTimeout(r, 0));
          }
          if (entries.length >= 200000) break;
        }

        entries.sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        );
        setIndexMap((prev) => new Map(prev).set(root, entries));
        setStatusMap((prev) => new Map(prev).set(root, 'ok'));
      } catch (err) {
        console.error('[AssetFlow] Scan failed:', root, err);
        setStatusMap((prev) => new Map(prev).set(root, 'error'));
      }
    },
    [config.recursive]
  );

  // Sync scans and fs.watch whenever linked folders or recursive setting changes.
  useEffect(() => {
    const active = new Set(config.folders);

    // Clean up removed folders and watchers.
    for (const [root, watcher] of watchersRef.current.entries()) {
      if (!active.has(root)) {
        watcher.close();
        watchersRef.current.delete(root);
      }
    }
    setIndexMap((prev) => {
      const next = new Map(prev);
      for (const k of next.keys()) if (!active.has(k)) next.delete(k);
      return next;
    });

    // Scan and watch every linked folder.
    config.folders.forEach((root) => {
      scanFolder(root);
      if (fs && !watchersRef.current.has(root)) {
        try {
          let debounceTimer = null;
          const w = fs.watch(
            root,
            { recursive: config.recursive && (IS_WIN || IS_MAC), persistent: false },
            (_evt, file) => {
              if (!file || (path && EXT_TO_TYPE[path.extname(String(file)).toLowerCase()])) {
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => scanFolder(root), 1500);
              }
            }
          );
          w.on('error', () => {
            w.close();
            watchersRef.current.delete(root);
          });
          watchersRef.current.set(root, w);
        } catch {
          /* fs.watch is best-effort */
        }
      }
    });
  }, [config.folders, config.recursive, scanFolder]);

  // Cleanup watchers and hover audio on unmount.
  useEffect(() => {
    return () => {
      clearTimeout(hoverTimerRef.current);
      if (hoverAudioRef.current) hoverAudioRef.current.pause();
      for (const w of watchersRef.current.values()) w.close();
      watchersRef.current.clear();
    };
  }, []);

  // Load file size for the selected preview item.
  useEffect(() => {
    setSelectedSize('');
    if (!selected || !fsp) return;
    let cancelled = false;
    fsp
      .stat(selected.path)
      .then((st) => {
        if (!cancelled) setSelectedSize(formatBytes(st.size));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const handleAddFolder = () => {
    const picked = pickFolders({ allowMultiple: true, title: 'Link folders to AssetFlow' });
    if (!picked.length) return;
    const existingLower = new Set(config.folders.map((f) => f.toLowerCase()));
    const fresh = picked.filter((p) => !existingLower.has(p.toLowerCase()));
    if (!fresh.length) return;
    updateConfig({ folders: [...config.folders, ...fresh] });
    notify(`Linked ${fresh.length} folder${fresh.length > 1 ? 's' : ''}`, 'ok');
  };

  const handleRemoveFolder = (root) => {
    updateConfig({ folders: config.folders.filter((f) => f !== root) });
    if (folderFilter === root) setFolderFilter('');
    if (selected && selected.root === root) setSelected(null);
  };

  const handleRescanAll = () => {
    config.folders.forEach((root) => scanFolder(root));
  };

  // Filtered and ranked results.
  const { totalCount, filtered } = useMemo(() => {
    let total = 0;
    for (const root of config.folders) total += (indexMap.get(root) || []).length;

    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const roots = folderFilter ? [folderFilter] : config.folders;
    const out = [];
    for (const root of roots) {
      for (const entry of indexMap.get(root) || []) {
        if (typeFilter !== 'all' && entry.type !== typeFilter) continue;
        if (tokens.length && !tokens.every((t) => entry.search.includes(t))) continue;
        out.push(entry);
      }
    }
    if (tokens.length) {
      const first = tokens[0];
      out.sort((a, b) => {
        const an = a.name.toLowerCase();
        const bn = b.name.toLowerCase();
        const ap = an.startsWith(first) ? 0 : an.includes(first) ? 1 : 2;
        const bp = bn.startsWith(first) ? 0 : bn.includes(first) ? 1 : 2;
        return ap - bp || an.localeCompare(bn, undefined, { numeric: true });
      });
    }
    return { totalCount: total, filtered: out };
  }, [config.folders, indexMap, query, typeFilter, folderFilter]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    if (resultsRef.current) resultsRef.current.scrollTop = 0;
  }, [query, typeFilter, folderFilter]);

  const scanningCount = useMemo(
    () => Array.from(statusMap.values()).filter((s) => s === 'scanning').length,
    [statusMap]
  );

  // Hover audio preview.
  const startHover = (entry) => {
    if (!config.hoverPreview || entry.type !== 'audio') return;
    clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      if (!hoverAudioRef.current) hoverAudioRef.current = new Audio();
      const audio = hoverAudioRef.current;
      audio.src = toFileUrl(entry.path);
      audio.volume = 0.8;
      audio
        .play()
        .then(() => setHoverPlayingPath(entry.path))
        .catch(() => {});
    }, 240);
  };

  const stopHover = () => {
    clearTimeout(hoverTimerRef.current);
    if (hoverAudioRef.current) {
      hoverAudioRef.current.pause();
      hoverAudioRef.current.removeAttribute('src');
    }
    setHoverPlayingPath(null);
  };

  const handleScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 280 && visibleCount < filtered.length) {
      setVisibleCount((c) => Math.min(filtered.length, c + PAGE_SIZE));
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-1.5 px-2 pt-2">
        <div className="relative flex flex-1 items-center">
          <Search size={14} className="pointer-events-none absolute left-2 text-ink-dim" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search linked folders…"
            spellCheck={false}
            className="af-input pl-7"
          />
        </div>
        <button type="button" onClick={handleAddFolder} className="af-icon-btn" title="Link a local folder">
          <FolderPlus size={16} />
        </button>
        <button type="button" onClick={handleRescanAll} className="af-icon-btn" title="Rescan folders">
          <RefreshCw size={15} className={scanningCount ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Filter pills & folder switcher */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-2 py-2">
        <div className="flex items-center gap-1">
          {FILTER_PILLS.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setTypeFilter(pill.id)}
              className={`af-pill ${typeFilter === pill.id ? 'af-pill-active' : ''}`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <select
          value={folderFilter}
          onChange={(e) => setFolderFilter(e.target.value)}
          className="af-input ml-auto w-auto max-w-[44%] px-1.5"
          title="Filter by linked folder"
        >
          <option value="">All folders</option>
          {config.folders.map((root) => (
            <option key={root} value={root}>
              {(path && path.basename(root)) || root}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setShowFolders((s) => !s)}
          className="inline-flex items-center gap-0.5 px-1 text-[11px] text-ink-dim hover:text-ink"
          title="Manage linked folders"
        >
          Folders {showFolders ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      </div>

      {/* Collapsible linked folders list */}
      {showFolders && (
        <ul className="mx-2 mb-2 max-h-36 shrink-0 overflow-y-auto rounded border border-panel-border bg-panel-deep p-1">
          {!config.folders.length ? (
            <li className="px-2 py-1 text-[11px] text-ink-dim">No linked folders yet.</li>
          ) : (
            config.folders.map((root) => {
              const st = statusMap.get(root);
              const count = (indexMap.get(root) || []).length;
              return (
                <li
                  key={root}
                  className="flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-panel-raised"
                >
                  <Folder size={13} className="shrink-0 text-ink-dim" />
                  <span className="flex-1 truncate text-[11px]" title={root}>
                    {root}
                  </span>
                  <span
                    className={`text-[11px] ${
                      st === 'missing' || st === 'error' ? 'text-danger' : 'text-ink-dim'
                    }`}
                  >
                    {st === 'scanning' ? 'scanning…' : st === 'missing' ? 'missing' : count}
                  </span>
                  <button
                    type="button"
                    onClick={() => revealInOS(root)}
                    className="af-icon-btn h-5 w-5"
                    title="Reveal in Explorer/Finder"
                  >
                    <ExternalLink size={11} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveFolder(root)}
                    className="af-icon-btn h-5 w-5 hover:text-danger"
                    title="Unlink folder"
                  >
                    <X size={12} />
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}

      {/* Status bar */}
      <div className="shrink-0 px-2 pb-1 text-[11px] text-ink-dim">
        {filtered.length.toLocaleString()} of {totalCount.toLocaleString()} files
        {scanningCount > 0 && ` · scanning ${scanningCount} folder${scanningCount > 1 ? 's' : ''}…`}
      </div>

      {/* Results list */}
      <div
        ref={resultsRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-1 pb-2"
      >
        {!config.folders.length ? (
          <div className="px-4 py-10 text-center text-ink-dim">
            <p className="mb-1 font-semibold text-ink">No folders linked yet</p>
            <p className="mb-3 text-[11px]">
              Link your local SFX, music, footage, or image directories to browse and import them in 1 click.
            </p>
            <button type="button" onClick={handleAddFolder} className="af-btn-primary">
              <FolderPlus size={14} /> Link Folder
            </button>
          </div>
        ) : !filtered.length ? (
          <div className="px-4 py-10 text-center text-ink-dim">
            {scanningCount ? 'Scanning folders…' : 'No matching files.'}
          </div>
        ) : (
          filtered.slice(0, visibleCount).map((entry) => {
            const isSelected = selected && selected.path === entry.path;
            const isHoverPlaying = hoverPlayingPath === entry.path;
            const url = toFileUrl(entry.path);
            return (
              <div
                key={entry.path}
                onClick={() => setSelected(entry)}
                onDoubleClick={() => onImportFile(entry.path, { insert: true, label: entry.name })}
                onMouseEnter={() => startHover(entry)}
                onMouseLeave={stopHover}
                title={entry.path}
                className={`group flex items-center gap-2 rounded border px-1.5 py-1 transition-colors ${
                  isSelected
                    ? 'border-[#3d5a7a] bg-[#2d3a4a]'
                    : 'border-transparent hover:bg-panel-raised'
                }`}
              >
                {/* Thumbnail */}
                <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded bg-panel-deep text-ink-dim">
                  {entry.type === 'image' ? (
                    <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : entry.type === 'video' ? (
                    <video
                      src={`${url}#t=0.5`}
                      muted
                      preload="metadata"
                      playsInline
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Music size={16} />
                  )}
                  <span className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 text-[8px] font-bold uppercase text-white">
                    {entry.ext.slice(1)}
                  </span>
                </div>

                {/* Metadata */}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ink">{entry.name}</div>
                  <div className="truncate text-[11px] text-ink-dim">
                    {entry.rootName}
                    {entry.relDir !== '.' ? ` / ${entry.relDir}` : ''}
                  </div>
                </div>

                {isHoverPlaying && (
                  <span className="h-2 w-2 shrink-0 rounded-full bg-success" title="Previewing audio" />
                )}

                {/* 1-click actions */}
                <div
                  className={`flex shrink-0 items-center gap-1 transition-opacity ${
                    isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onImportFile(entry.path, { insert: false, label: entry.name });
                    }}
                    className="af-icon-btn h-6 w-6"
                    title="Import to project bin"
                  >
                    <Download size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onImportFile(entry.path, { insert: true, label: entry.name });
                    }}
                    className="af-btn-primary h-6 px-2 text-[11px]"
                    title="Import and insert at playhead"
                  >
                    <Play size={11} /> Insert
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Inline Preview Drawer */}
      {selected && (
        <div className="flex max-h-[46%] shrink-0 flex-col border-t border-panel-border bg-panel-deep">
          <div className="flex items-center gap-1.5 px-2 pt-1.5">
            {selected.type === 'audio' && <Music size={13} className="shrink-0 text-accent" />}
            {selected.type === 'video' && <Film size={13} className="shrink-0 text-accent" />}
            {selected.type === 'image' && <ImageIcon size={13} className="shrink-0 text-accent" />}
            <span className="flex-1 truncate font-semibold text-ink">{selected.name}</span>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="af-icon-btn h-5 w-5"
              title="Close preview"
            >
              <X size={13} />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
            {selected.type === 'audio' ? (
              <AudioPreviewBar filePath={selected.path} />
            ) : selected.type === 'video' ? (
              <video
                key={selected.path}
                src={toFileUrl(selected.path)}
                controls
                preload="metadata"
                className="max-h-48 max-w-full rounded bg-black"
              />
            ) : (
              <img
                src={toFileUrl(selected.path)}
                alt={selected.name}
                className="max-h-48 max-w-full rounded bg-black object-contain"
              />
            )}
          </div>

          <div className="flex items-center gap-1.5 px-2 pb-2">
            <span className="flex-1 truncate text-[11px] text-ink-dim">
              {selected.ext.slice(1).toUpperCase()}
              {selectedSize ? ` · ${selectedSize}` : ''}
            </span>
            <button
              type="button"
              onClick={() => revealInOS(selected.path)}
              className="af-btn bg-transparent"
              title="Reveal in Explorer/Finder"
            >
              Reveal
            </button>
            <button
              type="button"
              onClick={() => onImportFile(selected.path, { insert: false, label: selected.name })}
              className="af-btn"
            >
              Import
            </button>
            <button
              type="button"
              onClick={() => onImportFile(selected.path, { insert: true, label: selected.name })}
              className="af-btn-primary"
            >
              Insert ▸
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
