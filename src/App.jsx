import React, { useState, useEffect, useCallback, useRef } from 'react';
import { FolderOpen, Compass, Film, Settings as SettingsIcon } from 'lucide-react';
import LocalLibrary from './components/LocalLibrary.jsx';
import PinterestBrowser from './components/PinterestBrowser.jsx';
import GifSearch from './components/GifSearch.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import {
  HAS_NODE,
  IN_CEP,
  getDefaultCacheDir,
  applyHostTheme,
  subscribeHostTheme,
  getHostInfo,
  importAssetToHost,
  ensureDir
} from './utils/cepBridge.js';
import { detectFfmpeg } from './utils/ffmpeg.js';

const STORAGE_KEY = 'assetflow.config.v2';

const ENV_GIPHY_KEY = (import.meta.env.VITE_GIPHY_API_KEY || '').trim();
const ENV_TENOR_KEY = (import.meta.env.VITE_TENOR_API_KEY || '').trim();

const DEFAULT_CONFIG = {
  folders: [],
  giphyKey: ENV_GIPHY_KEY,
  tenorKey: ENV_TENOR_KEY,
  tenorEndpoint: 'https://api.klipy.com',
  ffmpegPath: '',
  gifLoops: 0,
  gifMinSeconds: 0,
  gifFormat: 'mp4',
  gifProvider: 'giphy',
  cacheDir: getDefaultCacheDir(),
  binName: 'AssetFlow',
  hoverPreview: true,
  recursive: true,
  lastTab: 'library'
};

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      giphyKey: parsed.giphyKey || ENV_GIPHY_KEY,
      tenorKey: parsed.tenorKey || ENV_TENOR_KEY,
      folders: Array.isArray(parsed.folders) ? parsed.folders : []
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

const TABS = [
  { id: 'library', label: 'Library', icon: FolderOpen },
  { id: 'pinterest', label: 'Pinterest', icon: Compass },
  { id: 'gifs', label: 'GIFs', icon: Film }
];

export default function App() {
  const [config, setConfig] = useState(loadConfig);
  const [activeTab, setActiveTab] = useState(() =>
    ['library', 'pinterest', 'gifs'].includes(config.lastTab) ? config.lastTab : 'library'
  );
  const [hostBadge, setHostBadge] = useState({ code: IN_CEP ? '…' : 'DEV', title: 'Host app' });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [toasts, setToasts] = useState([]);

  const jobIdRef = useRef(0);
  const toastIdRef = useRef(0);

  // Persist config to localStorage.
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      /* ignore quota errors */
    }
  }, [config]);

  const updateConfig = useCallback((patch) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const notify = useCallback((message, kind = 'info', duration = 3800) => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, duration);
  }, []);

  const startJob = useCallback(
    (label) => {
      const id = ++jobIdRef.current;
      setJobs((prev) => [
        ...prev,
        { id, label, status: 'Starting…', progress: null, state: 'active' }
      ]);

      return {
        update(status, progress = null) {
          setJobs((prev) =>
            prev.map((j) => (j.id === id ? { ...j, status, progress } : j))
          );
        },
        done(status = 'Done') {
          setJobs((prev) =>
            prev.map((j) =>
              j.id === id ? { ...j, status, progress: 1, state: 'done' } : j
            )
          );
          setTimeout(() => {
            setJobs((prev) => prev.filter((j) => j.id !== id));
          }, 3500);
        },
        fail(err) {
          const msg = err?.message || String(err);
          setJobs((prev) =>
            prev.map((j) =>
              j.id === id ? { ...j, status: 'Failed', progress: 1, state: 'failed', title: msg } : j
            )
          );
          notify(msg, 'error', 6500);
          setTimeout(() => {
            setJobs((prev) => prev.filter((j) => j.id !== id));
          }, 7000);
        }
      };
    },
    [notify]
  );

  // Sync Adobe host theme, detect host app, warm up ffmpeg & cache dir.
  useEffect(() => {
    applyHostTheme();
    const unsub = subscribeHostTheme(applyHostTheme);

    if (IN_CEP) {
      getHostInfo()
        .then((info) => {
          const code = info.app === 'PPRO' ? 'Pr' : info.app === 'AEFT' ? 'Ae' : info.app;
          setHostBadge({ code, app: info.app, title: `${info.name} ${info.version}` });
        })
        .catch((err) => {
          setHostBadge({ code: 'ERR', title: err.message });
          notify(`ExtendScript host error: ${err.message}`, 'error');
        });
    }

    if (HAS_NODE) {
      detectFfmpeg({ customPath: config.ffmpegPath }).catch(() => {});
      ensureDir(config.cacheDir).catch(() => {});
    }

    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTabChange = (tabId) => {
    setActiveTab(tabId);
    updateConfig({ lastTab: tabId });
  };

  const handleImportFile = useCallback(
    async (filePath, { insert = true, label = '', existingJob = null } = {}) => {
      const job = existingJob || startJob(label || filePath.split(/[\\/]/).pop());
      try {
        job.update(insert ? 'Inserting at playhead…' : 'Importing to bin…', null);
        const res = await importAssetToHost(filePath, {
          binName: config.binName || 'AssetFlow',
          insert
        });
        job.done(res.message || (insert ? 'Inserted at playhead' : 'Imported'));
      } catch (err) {
        job.fail(err);
      }
    },
    [config.binName, startJob]
  );

  const handleSaveSettings = (patch) => {
    const ffmpegChanged = patch.ffmpegPath !== config.ffmpegPath;
    updateConfig(patch);
    setSettingsOpen(false);
    if (ffmpegChanged && HAS_NODE) {
      detectFfmpeg({ customPath: patch.ffmpegPath, force: true }).catch(() => {});
    }
    notify('Settings saved', 'ok');
  };

  const badgeClass =
    hostBadge.app === 'PPRO'
      ? 'bg-[#2a1f4a] text-[#b9a4ff]'
      : hostBadge.app === 'AEFT'
      ? 'bg-[#1f2a4a] text-[#9fb8ff]'
      : 'bg-panel-hover text-ink-dim';

  return (
    <div className="flex h-full flex-col bg-panel text-ink">
      {/* Node.js guard banner when previewed outside CEP */}
      {!HAS_NODE && (
        <div className="shrink-0 bg-[#5a1f1f] px-2.5 py-1.5 text-[11px] text-white">
          Node.js integration is inactive. Open AssetFlow inside Premiere Pro or After Effects with{' '}
          <code>--enable-nodejs</code> enabled.
        </div>
      )}

      {/* Top navigation bar */}
      <header className="flex h-[34px] shrink-0 items-center justify-between border-b border-panel-border bg-panel-deep px-1.5">
        <nav className="flex h-full items-center" role="tablist">
          {TABS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleTabChange(id)}
                className={`flex h-full items-center gap-1.5 border-b-2 px-2.5 transition-colors ${
                  active
                    ? 'border-accent text-ink'
                    : 'border-transparent text-ink-dim hover:text-ink'
                }`}
              >
                <Icon size={14} />
                <span className="hidden min-[330px]:inline">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5">
          <span
            title={hostBadge.title}
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${badgeClass}`}
          >
            {hostBadge.code}
          </span>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="af-icon-btn"
            title="Settings"
          >
            <SettingsIcon size={15} />
          </button>
        </div>
      </header>

      {/* Main views — kept mounted so scroll position & search state persist across tabs */}
      <main className="relative min-h-0 flex-1">
        <section className={`absolute inset-0 ${activeTab === 'library' ? 'block' : 'hidden'}`}>
          <LocalLibrary
            config={config}
            updateConfig={updateConfig}
            onImportFile={handleImportFile}
            notify={notify}
          />
        </section>
        <section className={`absolute inset-0 ${activeTab === 'pinterest' ? 'block' : 'hidden'}`}>
          <PinterestBrowser
            config={config}
            startJob={startJob}
            onImportFile={handleImportFile}
            notify={notify}
          />
        </section>
        <section className={`absolute inset-0 ${activeTab === 'gifs' ? 'block' : 'hidden'}`}>
          <GifSearch
            config={config}
            updateConfig={updateConfig}
            startJob={startJob}
            onImportFile={handleImportFile}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </section>
      </main>

      {/* Active download / conversion job tray */}
      {jobs.length > 0 && (
        <footer className="max-h-28 shrink-0 overflow-y-auto border-t border-panel-border bg-panel-deep">
          {jobs.map((job) => (
            <div key={job.id} title={job.title || job.label} className="flex items-center gap-2 px-2 py-1 text-[11px]">
              <span className="min-w-0 flex-1 truncate">{job.label}</span>
              <span className="h-1 w-20 shrink-0 overflow-hidden rounded bg-panel-hover">
                <i
                  className={`block h-full transition-all ${
                    job.state === 'done'
                      ? 'bg-success'
                      : job.state === 'failed'
                      ? 'bg-danger'
                      : 'bg-accent'
                  } ${job.progress === null && job.state === 'active' ? 'af-indeterminate' : ''}`}
                  style={
                    job.progress !== null
                      ? { width: `${Math.round(job.progress * 100)}%` }
                      : undefined
                  }
                />
              </span>
              <span className="shrink-0 text-ink-dim">{job.status}</span>
            </div>
          ))}
        </footer>
      )}

      {/* Settings modal */}
      <SettingsModal
        open={settingsOpen}
        config={config}
        onSave={handleSaveSettings}
        onClose={() => setSettingsOpen(false)}
        notify={notify}
      />

      {/* Toast notifications */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed inset-x-2 bottom-2 z-50 flex flex-col gap-1.5">
          {toasts.map((t) => (
            <div
              key={t.id}
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className={`pointer-events-auto cursor-pointer break-words rounded border-l-[3px] bg-[#3a3a3a] px-2.5 py-2 text-ink shadow-lg ${
                t.kind === 'error'
                  ? 'border-l-danger'
                  : t.kind === 'ok'
                  ? 'border-l-success'
                  : 'border-l-accent'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
