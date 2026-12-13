/**
 * AssetFlow — host/index.jsx
 * ExtendScript (ES3) bridge for Premiere Pro (PPRO) and After Effects (AEFT).
 *
 * Every public function returns a JSON string: { ok: true, ... } or { ok: false, error }.
 * Called from the panel via CSInterface.evalScript('AssetFlow.fn(args)').
 */

/* global app, BridgeTalk, File, ProjectItemType, ImportOptions, ImportAsType, CompItem, FootageItem, FolderItem, qe, $ */

$.global.AssetFlow = (function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * JSON (ExtendScript has no reliable built-in JSON)
   * ------------------------------------------------------------------ */
  function quote(s) {
    return '"' + String(s)
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/[\u0000-\u001f\u007f-\uffff]/g, function (c) {
        var h = c.charCodeAt(0).toString(16);
        while (h.length < 4) h = '0' + h;
        return '\\u' + h;
      }) + '"';
  }

  function stringify(v) {
    if (v === null || v === undefined) return 'null';
    var t = typeof v;
    if (t === 'boolean') return v ? 'true' : 'false';
    if (t === 'number') return isFinite(v) ? String(v) : 'null';
    if (t === 'string') return quote(v);
    var i, out = [];
    if (v instanceof Array) {
      for (i = 0; i < v.length; i++) out.push(stringify(v[i]));
      return '[' + out.join(',') + ']';
    }
    for (i in v) {
      if (v.hasOwnProperty(i) && typeof v[i] !== 'function') out.push(quote(i) + ':' + stringify(v[i]));
    }
    return '{' + out.join(',') + '}';
  }

  function ok(obj) {
    obj = obj || {};
    obj.ok = true;
    obj.app = hostApp();
    return stringify(obj);
  }

  function fail(e) {
    var msg = (e && e.message) ? e.message : String(e);
    if (e && e.line) msg += ' (line ' + e.line + ')';
    return stringify({ ok: false, app: hostApp(), error: msg });
  }

  /* ------------------------------------------------------------------ *
   * Helpers
   * ------------------------------------------------------------------ */
  var IS_WIN = $.os.indexOf('Windows') !== -1;

  function hostApp() {
    var n = (typeof BridgeTalk !== 'undefined') ? BridgeTalk.appName : '';
    if (n === 'premierepro') return 'PPRO';
    if (n === 'aftereffects') return 'AEFT';
    try { if (app.project && app.project.rootItem) return 'PPRO'; } catch (e1) {}
    if (typeof CompItem !== 'undefined') return 'AEFT';
    return 'UNKNOWN';
  }

  function normPath(p) {
    var s = String(p || '').replace(/\\/g, '/');
    return IS_WIN ? s.toLowerCase() : s;
  }

  function fmtSeconds(s) {
    var m = Math.floor(s / 60);
    var sec = (s - m * 60).toFixed(2);
    if (sec.length < 5) sec = '0' + sec;
    return m + ':' + sec;
  }

  /* ------------------------------------------------------------------ *
   * Premiere Pro
   * ------------------------------------------------------------------ */
  function ppFindOrCreateBin(name) {
    var root = app.project.rootItem;
    var i, c;
    for (i = 0; i < root.children.numItems; i++) {
      c = root.children[i];
      if (c && c.type === ProjectItemType.BIN && c.name === name) return c;
    }
    var created = root.createBin(name);
    if (created && typeof created === 'object') return created;
    for (i = 0; i < root.children.numItems; i++) {
      c = root.children[i];
      if (c && c.type === ProjectItemType.BIN && c.name === name) return c;
    }
    return root;
  }

  function ppFindByPath(item, target) {
    var i, c, found, mp;
    for (i = 0; i < item.children.numItems; i++) {
      c = item.children[i];
      if (!c) continue;
      if (c.type === ProjectItemType.BIN) {
        found = ppFindByPath(c, target);
        if (found) return found;
      } else {
        try { mp = c.getMediaPath(); } catch (e) { mp = ''; }
        if (mp && normPath(mp) === target) return c;
      }
    }
    return null;
  }

  function ppItemDuration(item) {
    var d = 0;
    try { d = item.getOutPoint().seconds - item.getInPoint().seconds; } catch (e) {}
    if (!(d > 0) || d > 36000) d = 5;
    return d;
  }

  function ppTrackFree(track, start, end) {
    if (!track) return false;
    try { if (track.isLocked && track.isLocked()) return false; } catch (e) {}
    for (var i = 0; i < track.clips.numItems; i++) {
      var c = track.clips[i];
      if (c.start.seconds < end - 0.0001 && c.end.seconds > start + 0.0001) return false;
    }
    return true;
  }

  /** Lowest track index whose video (and, for A/V, matching audio) region is empty. */
  function ppFindFreeTrack(seq, mediaType, start, end) {
    var v = seq.videoTracks, a = seq.audioTracks, i;
    if (mediaType === 'audio') {
      for (i = 0; i < a.numTracks; i++) if (ppTrackFree(a[i], start, end)) return i;
      return -1;
    }
    for (i = 0; i < v.numTracks; i++) {
      var audioOk = mediaType === 'image' || i >= a.numTracks || ppTrackFree(a[i], start, end);
      if (ppTrackFree(v[i], start, end) && audioOk) return i;
    }
    return -1;
  }

  /** Append a new track via the (undocumented) QE DOM. Best-effort. */
  function ppAddTrack(seq, mediaType) {
    try {
      app.enableQE();
      var qs = qe.project.getActiveSequence();
      var nv = seq.videoTracks.numTracks, na = seq.audioTracks.numTracks;
      if (mediaType === 'audio') qs.addTracks(0, nv, 1, 1, na, 0, 0);
      else if (mediaType === 'image') qs.addTracks(1, nv, 0);
      else qs.addTracks(1, nv, 1, 1, na, 0, 0);
      return true;
    } catch (e) {
      return false;
    }
  }

  function ppImport(filePath, binName, insert, mediaType) {
    if (!app.project) throw new Error('No open Premiere Pro project.');
    var file = new File(filePath);
    var target = normPath(file.fsName);

    var item = ppFindByPath(app.project.rootItem, target);
    var reused = !!item;
    if (!item) {
      var bin = ppFindOrCreateBin(binName || 'AssetFlow');
      app.project.importFiles([file.fsName], true, bin, false);
      item = ppFindByPath(bin, target) || ppFindByPath(app.project.rootItem, target);
      if (!item) throw new Error('Premiere could not import ' + file.displayName + ' (unsupported format?).');
    }

    var res = { name: item.name, reused: reused, inserted: false };
    if (!insert) {
      res.message = (reused ? 'Already in project: ' : 'Imported to bin: ') + item.name;
      return res;
    }

    var seq = app.project.activeSequence;
    if (!seq) {
      res.message = 'Imported ' + item.name + ' — open a sequence to insert at the playhead.';
      return res;
    }

    var t = seq.getPlayerPosition().seconds;
    var dur = ppItemDuration(item);
    var idx = ppFindFreeTrack(seq, mediaType, t, t + dur);
    if (idx < 0 && ppAddTrack(seq, mediaType)) idx = ppFindFreeTrack(seq, mediaType, t, t + dur);

    var tracks = mediaType === 'audio' ? seq.audioTracks : seq.videoTracks;
    var label = mediaType === 'audio' ? 'A' : 'V';
    if (idx >= 0) {
      tracks[idx].overwriteClip(item, t);
      res.message = 'Inserted ' + item.name + ' on ' + label + (idx + 1) + ' @ ' + fmtSeconds(t);
    } else {
      // Every track is occupied and we couldn't add one: ripple-insert on track 1.
      tracks[0].insertClip(item, t);
      res.message = 'Ripple-inserted ' + item.name + ' on ' + label + '1 @ ' + fmtSeconds(t);
    }
    res.inserted = true;
    return res;
  }

  /* ------------------------------------------------------------------ *
   * After Effects
   * ------------------------------------------------------------------ */
  function aeFindOrCreateFolder(name) {
    var items = app.project.items;
    for (var i = 1; i <= items.length; i++) {
      var it = items[i];
      if (it instanceof FolderItem && it.name === name && it.parentFolder === app.project.rootFolder) return it;
    }
    return items.addFolder(name);
  }

  function aeFindFootage(target) {
    var items = app.project.items;
    for (var i = 1; i <= items.length; i++) {
      var it = items[i];
      if (it instanceof FootageItem && it.file && normPath(it.file.fsName) === target) return it;
    }
    return null;
  }

  function aeCreateCompFor(item) {
    var hasVideo = item.hasVideo && item.width > 0;
    var w = hasVideo ? Math.max(4, item.width) : 1920;
    var h = hasVideo ? Math.max(4, item.height) : 1080;
    var pa = item.pixelAspect > 0 ? item.pixelAspect : 1;
    var dur = item.duration > 0 ? item.duration : 10;
    var fps = item.frameRate > 0 ? item.frameRate : 30;
    var comp = app.project.items.addComp(item.name + ' Comp', w, h, pa, dur, fps);
    comp.parentFolder = item.parentFolder;
    return comp;
  }

  function aeImport(filePath, binName, insert) {
    if (!app.project) app.newProject();
    var file = new File(filePath);
    var target = normPath(file.fsName);

    app.beginUndoGroup('AssetFlow Import');
    try {
      var item = aeFindFootage(target);
      var reused = !!item;
      if (!item) {
        var io = new ImportOptions(file);
        if (io.canImportAs(ImportAsType.FOOTAGE)) io.importAs = ImportAsType.FOOTAGE;
        item = app.project.importFile(io);
        if (!item) throw new Error('After Effects could not import ' + file.displayName + '.');
        item.parentFolder = aeFindOrCreateFolder(binName || 'AssetFlow');
      }

      var res = { name: item.name, reused: reused, inserted: false };
      if (!insert) {
        res.message = (reused ? 'Already in project: ' : 'Imported to folder: ') + item.name;
        return res;
      }

      var comp = app.project.activeItem;
      var created = false;
      if (!(comp && comp instanceof CompItem)) {
        comp = aeCreateCompFor(item);
        created = true;
      }

      var time = created ? 0 : comp.time;
      for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
      var layer = comp.layers.add(item);
      layer.startTime = time;
      layer.selected = true;
      if (created) comp.openInViewer();

      res.inserted = true;
      res.message = created
        ? 'Created comp "' + comp.name + '" with ' + item.name
        : 'Added ' + item.name + ' to "' + comp.name + '" @ ' + fmtSeconds(time);
      return res;
    } finally {
      app.endUndoGroup();
    }
  }

  /* ------------------------------------------------------------------ *
   * Public API
   * ------------------------------------------------------------------ */
  return {
    getHostInfo: function () {
      try {
        var id = hostApp();
        return ok({
          name: id === 'PPRO' ? 'Premiere Pro' : id === 'AEFT' ? 'After Effects' : 'Unknown host',
          version: String(app.version),
          hasProject: !!app.project
        });
      } catch (e) { return fail(e); }
    },

    /**
     * @param {string}  filePath   Absolute path on disk.
     * @param {string}  binName    Bin (PPro) / folder (AE) to import into.
     * @param {boolean} insert     Also place on the active sequence/comp at the playhead.
     * @param {string}  mediaType  'audio' | 'video' | 'image' — chooses track type in Premiere.
     */
    importFile: function (filePath, binName, insert, mediaType) {
      try {
        if (!new File(filePath).exists) throw new Error('File not found: ' + filePath);
        var id = hostApp();
        if (id === 'PPRO') return ok(ppImport(filePath, binName, insert, mediaType || 'video'));
        if (id === 'AEFT') return ok(aeImport(filePath, binName, insert));
        throw new Error('Unsupported host application.');
      } catch (e) { return fail(e); }
    }
  };
})();
