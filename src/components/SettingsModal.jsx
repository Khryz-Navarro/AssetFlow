import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { pickFolders } from '../utils/cepBridge.js';
import { detectFfmpeg, getResolvedFfmpeg } from '../utils/ffmpeg.js';

export default function SettingsModal({ open, config, onSave, onClose, notify }) {
  const [form, setForm] = useState(config);
  const [detecting, setDetecting] = useState(false);

  useEffect(() => {
    if (open) setForm(config);
  }, [open, config]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const setField = (key, val) => setForm((prev) => ({ ...prev, [key]: val }));

  const handleDetectFfmpeg = async () => {
    setDetecting(true);
    try {
      const found = await detectFfmpeg({ customPath: form.ffmpegPath.trim(), force: true });
      if (found) {
        setField('ffmpegPath', found);
        notify(`ffmpeg found: ${found}`, 'ok');
      } else {
        notify('ffmpeg not found. Install it or enter its full path.', 'error');
      }
    } finally {
      setDetecting(false);
    }
  };

  const handlePickCache = () => {
    const picked = pickFolders({
      allowMultiple: false,
      title: 'Choose AssetFlow cache folder',
      initialPath: form.cacheDir
    });
    if (picked[0]) setField('cacheDir', picked[0]);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({
      giphyKey: form.giphyKey.trim(),
      tenorKey: form.tenorKey.trim(),
      tenorEndpoint: form.tenorEndpoint,
      ffmpegPath: form.ffmpegPath.trim(),
      gifLoops: Math.max(0, Math.min(20, parseInt(form.gifLoops, 10) || 0)),
      gifMinSeconds: Math.max(0, Math.min(60, parseFloat(form.gifMinSeconds) || 0)),
      cacheDir: form.cacheDir.trim() || config.cacheDir,
      binName: form.binName.trim() || 'AssetFlow',
      hoverPreview: Boolean(form.hoverPreview),
      recursive: Boolean(form.recursive)
    });
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3"
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-full w-full max-w-[420px] flex-col rounded-md border border-panel-border bg-panel-raised shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-panel-border px-3 py-2.5">
          <h2 className="text-[13px] font-semibold text-ink">Settings</h2>
          <button type="button" onClick={onClose} className="af-icon-btn h-6 w-6" title="Close">
            <X size={14} />
          </button>
        </div>

        <form id="af-settings-form" onSubmit={handleSubmit} className="select-text space-y-3 overflow-y-auto px-3 py-2.5">
          <fieldset className="space-y-2">
            <legend className="mb-1 text-[11px] font-bold uppercase tracking-wider text-ink-dim">
              API Keys
            </legend>
            <label className="block text-[11px] text-ink-dim">
              GIPHY API key
              <input
                type="password"
                value={form.giphyKey}
                onChange={(e) => setField('giphyKey', e.target.value)}
                placeholder="developers.giphy.com"
                className="af-input mt-1"
              />
            </label>
            <label className="block text-[11px] text-ink-dim">
              Tenor-compatible endpoint
              <select
                value={form.tenorEndpoint}
                onChange={(e) => setField('tenorEndpoint', e.target.value)}
                className="af-input mt-1"
              >
                <option value="https://api.klipy.com">KLIPY (Tenor v2 drop-in)</option>
                <option value="https://tenor.googleapis.com">Google Tenor (legacy)</option>
              </select>
            </label>
            <label className="block text-[11px] text-ink-dim">
              Tenor / KLIPY API key
              <input
                type="password"
                value={form.tenorKey}
                onChange={(e) => setField('tenorKey', e.target.value)}
                placeholder="partner.klipy.com"
                className="af-input mt-1"
              />
            </label>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 text-[11px] font-bold uppercase tracking-wider text-ink-dim">
              FFmpeg &amp; Conversion
            </legend>
            <label className="block text-[11px] text-ink-dim">
              ffmpeg executable
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  value={form.ffmpegPath}
                  onChange={(e) => setField('ffmpegPath', e.target.value)}
                  placeholder="auto-detect"
                  spellCheck={false}
                  className="af-input flex-1"
                />
                <button
                  type="button"
                  onClick={handleDetectFfmpeg}
                  disabled={detecting}
                  className="af-btn"
                >
                  {detecting ? 'Checking…' : 'Detect'}
                </button>
              </div>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-[11px] text-ink-dim">
                Extra GIF loops
                <input
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  value={form.gifLoops}
                  onChange={(e) => setField('gifLoops', e.target.value)}
                  className="af-input mt-1"
                />
              </label>
              <label className="block text-[11px] text-ink-dim">
                Min clip length (sec)
                <input
                  type="number"
                  min={0}
                  max={60}
                  step={0.5}
                  value={form.gifMinSeconds}
                  onChange={(e) => setField('gifMinSeconds', e.target.value)}
                  className="af-input mt-1"
                />
              </label>
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 text-[11px] font-bold uppercase tracking-wider text-ink-dim">
              Project &amp; Library
            </legend>
            <label className="block text-[11px] text-ink-dim">
              Download / cache folder
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  value={form.cacheDir}
                  onChange={(e) => setField('cacheDir', e.target.value)}
                  spellCheck={false}
                  className="af-input flex-1"
                />
                <button type="button" onClick={handlePickCache} className="af-btn">
                  Browse
                </button>
              </div>
            </label>
            <label className="block text-[11px] text-ink-dim">
              Import bin / folder name
              <input
                type="text"
                value={form.binName}
                onChange={(e) => setField('binName', e.target.value)}
                className="af-input mt-1"
              />
            </label>
            <label className="flex items-center gap-2 text-ink">
              <input
                type="checkbox"
                checked={Boolean(form.hoverPreview)}
                onChange={(e) => setField('hoverPreview', e.target.checked)}
                className="accent-accent"
              />
              Preview audio on hover in Local Library
            </label>
            <label className="flex items-center gap-2 text-ink">
              <input
                type="checkbox"
                checked={Boolean(form.recursive)}
                onChange={(e) => setField('recursive', e.target.checked)}
                className="accent-accent"
              />
              Scan sub-folders recursively
            </label>
          </fieldset>

          <p className="break-all text-[11px] text-ink-dim">
            Detected ffmpeg: {getResolvedFfmpeg() || 'not found'}
          </p>
        </form>

        <div className="flex justify-end gap-1.5 border-t border-panel-border px-3 py-2">
          <button type="button" onClick={onClose} className="af-btn bg-transparent">
            Cancel
          </button>
          <button type="submit" form="af-settings-form" className="af-btn-primary">
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
