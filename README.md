# AssetFlow

**AssetFlow** is a cross-app dockable CEP (Common Extensibility Platform) extension for **Adobe Premiere Pro** and **After Effects** built with **React 18**, **Vite**, **Tailwind CSS**, **Node.js**, and **ExtendScript**.

Browse local asset libraries, pull full-resolution images from Pinterest, and search & auto-convert GIPHY/Tenor GIFs into editor-friendly `.mp4` or `.mov` clips — then import them straight into your project bin or onto the active timeline/composition at the playhead in one click.

---

## Table of Contents

1. [Features](#features)
2. [Requirements](#requirements)
3. [Installation & Setup](#installation--setup)
   - [1. Install Dependencies & Configure `.env`](#1-install-dependencies--configure-env)
   - [2. Build the Extension](#2-build-the-extension)
   - [3. Enable `PlayerDebugMode`](#3-enable-playerdebugmode)
   - [4. Link the Extension into Adobe CEP](#4-link-the-extension-into-adobe-cep)
4. [Using AssetFlow](#using-assetflow)
   - [Tab 1: Local Library](#tab-1-local-library)
   - [Tab 2: Pinterest Browser](#tab-2-pinterest-browser)
   - [Tab 3: GIF Search & Auto-Conversion](#tab-3-gif-search--auto-conversion)
   - [Settings](#settings)
5. [Host Behavior (Premiere Pro vs. After Effects)](#host-behavior-premiere-pro-vs-after-effects)
6. [Development & Debugging](#development--debugging)
7. [Project Structure](#project-structure)
8. [Troubleshooting](#troubleshooting)

---

## Features

- **Local Library**
  - Link, manage, and remove multiple custom local directories (persisted in `localStorage`).
  - Fast search + media-type filter pills (**All**, **Audio**, **Video**, **Images**) across `.wav`, `.mp3`, `.aif`, `.aiff`, `.m4a`, `.mp4`, `.mov`, `.m4v`, `.png`, `.jpg`, `.jpeg`, and `.gif`.
  - Automatic live folder watching (`fs.watch`) so newly added files appear without manual rescans.
  - Hover audio preview + collapsible inline preview drawer (seekable audio bar, video player, image preview, file size, and OS reveal).
  - 1-click **Import to Bin** or **Insert at Playhead**.

- **In-Panel Pinterest Browser**
  - Search Pinterest directly inside Premiere Pro / After Effects without opening an external browser.
  - Paste any Pinterest pin URL, `pin.it` short link, or direct image URL to grab it immediately.
  - Extracts the original full-resolution image (`i.pinimg.com/originals/...`), caches it locally, automatically converts WebP/AVIF stills to `.png` via FFmpeg, and imports/inserts into your project.

- **GIF Search & Video Conversion (GIPHY & Tenor / KLIPY)**
  - Unified search bar with a toggle between **GIPHY** and **Tenor** (configured with KLIPY's Tenor v2-compatible endpoint by default, since Google discontinued the public Tenor API in June 2026).
  - Responsive infinite-scrolling animated preview grid (shows trending GIFs when the search bar is empty).
  - **Auto-Convert to Video** via `ffmpeg`:
    - **MP4 · H.264** (`libx264`, `yuv420p`, even dimensions, SAR 1:1, 30 fps CFR, `+faststart`).
    - **MOV · ProRes 4444** (`prores_ks`, `yuva444p10le`) to preserve GIF alpha transparency.
  - Optional automatic looping / minimum clip duration baked into the rendered clip.

- **Native Adobe Look & Feel**
  - Automatically syncs panel colors and font size with your Premiere Pro / After Effects UI brightness theme.

---

## Requirements

- **Adobe Premiere Pro** 15.0+ (including 2024–2026) and/or **Adobe After Effects** 18.0+ (CEP 11+).
- **Node.js** 18+ (for building the React frontend).
- **FFmpeg** (required for GIF → MP4/MOV conversion and WebP/AVIF → PNG conversion):
  - **Windows (WinGet):**
    ```powershell
    winget install Gyan.FFmpeg
    ```
  - **macOS (Homebrew):**
    ```bash
    brew install ffmpeg
    ```
  - AssetFlow auto-detects `ffmpeg` from `PATH`, WinGet, Scoop, Chocolatey, Homebrew, or a bundled `bin/` folder. You can also set a custom executable path in **Settings**.
- **API Keys (for the GIFs tab):**
  - **GIPHY:** Free API key from [developers.giphy.com](https://developers.giphy.com/).
  - **Tenor-compatible (KLIPY):** Free API key from [partner.klipy.com](https://partner.klipy.com/).

---

## Installation & Setup

### 1. Install Dependencies & Configure `.env`

```bash
npm install
```

Create a `.env` file in the project root (ignored by Git via `.gitignore`) to pre-populate your API keys at build time:

```env
VITE_GIPHY_API_KEY=your_giphy_api_key_here
VITE_TENOR_API_KEY=your_klipy_or_tenor_api_key_here
```

> You can also enter or override API keys at any time inside the panel's **Settings** modal without rebuilding.

### 2. Build the Extension

```bash
npm run build
```

This compiles the React/Tailwind app into `dist/` (`dist/index.html`, `dist/assets/index.js`, `dist/assets/style.css`) using relative `./` paths and classic script loading for Adobe CEP.

### 3. Enable `PlayerDebugMode`

Adobe blocks unsigned CEP extensions until `PlayerDebugMode` is enabled.

- **Windows (PowerShell):**

  ```powershell
  foreach ($v in 9..13) {
    New-Item -Path "HKCU:\Software\Adobe\CSXS.$v" -Force | Out-Null
    Set-ItemProperty -Path "HKCU:\Software\Adobe\CSXS.$v" -Name "PlayerDebugMode" -Value "1" -Type String
  }
  ```

- **macOS (Terminal):**
  ```bash
  for v in 9 10 11 12 13; do
    defaults write com.adobe.CSXS.$v PlayerDebugMode 1
  done
  ```

### 4. Link the Extension into Adobe CEP

Symlink the project folder into your Adobe CEP extensions directory so rebuilding `dist/` updates the panel immediately.

- **Windows — Premiere Pro 2026 app folder (PowerShell as Administrator):**

  ```powershell
  New-Item -ItemType SymbolicLink `
    -Path "C:\Program Files\Adobe\Adobe Premiere Pro 2026\CEP\extensions\com.assetflow" `
    -Target "d:\githubs\extesion"
  ```

- **Windows — Shared user folder (works for both Premiere Pro and After Effects):**

  ```powershell
  New-Item -ItemType Directory -Force "$env:APPDATA\Adobe\CEP\extensions" | Out-Null
  New-Item -ItemType SymbolicLink `
    -Path "$env:APPDATA\Adobe\CEP\extensions\com.assetflow" `
    -Target "d:\githubs\extesion"
  ```

- **macOS (Terminal):**
  ```bash
  mkdir -p "$HOME/Library/Application Support/Adobe/CEP/extensions"
  ln -s /path/to/extesion "$HOME/Library/Application Support/Adobe/CEP/extensions/com.assetflow"
  ```

Restart Premiere Pro / After Effects, then open **Window → Extensions → AssetFlow**.

---

## Using AssetFlow

The top bar contains three tabs (**Library**, **Pinterest**, **GIFs**), a host indicator badge (**Pr** for Premiere Pro, **Ae** for After Effects), and the **Settings** gear button.

### Tab 1: Local Library

1. **Link Folders:** Click the **Folder+** icon in the top-right of the search bar to select one or more local directories (SFX, music, stock footage, overlays, images).
2. **Manage Folders:** Click **Folders ▾** to view linked directories, file counts, reveal a folder in Explorer/Finder, or unlink a folder (`✕`). Click the **Refresh** icon to manually rescan.
3. **Search & Filter:**
   - Type keywords into the search bar (matches filename and subfolder path).
   - Use the **All / Audio / Video / Images** pills and the folder dropdown to narrow results.
4. **Preview:**
   - **Hover** over an audio file to hear a quick snippet (can be toggled off in Settings).
   - **Click** any row to open the inline preview drawer at the bottom (seekable audio bar, HTML5 video player, or full image preview).
5. **Import / Insert:**
   - Click the **Download** icon (or **Import** in the preview drawer) to import the asset into the `AssetFlow` bin/folder.
   - Click **Insert** (or **double-click** a row) to import and place the clip directly onto the active timeline/comp at the playhead.

### Tab 2: Pinterest Browser

1. **Search:** Type a query in the top search bar and press **Enter** or click **Search** to load a masonry grid of pins. Scroll down to load more results automatically.
2. **Paste a Link:** Paste any Pinterest pin URL (`pinterest.com/pin/...`), `pin.it/...` short link, or direct image URL into the second bar and click **Grab** (import to bin) or **Insert ▸** (insert at playhead).
3. **Import a Pin:** Hover over any pin in the grid and click **Bin** or **Insert** (or double-click the pin).
   - AssetFlow resolves the highest-resolution `originals/` image, downloads it to `<cacheDir>/pinterest/`, converts `.webp`/`.avif` to `.png` if necessary, and imports it into Adobe.
   - Previously downloaded pins are served instantly from the local cache.

### Tab 3: GIF Search & Auto-Conversion

1. **Choose Provider:** Toggle between **GIPHY** and **Tenor** on the left of the toolbar.
2. **Search or Browse Trending:** Type a query to search, or leave the search bar empty to browse trending/featured GIFs.
3. **Select Output Format:** Choose **MP4 · H.264** (smallest, fastest, universal) or **MOV · ProRes 4444** (preserves transparent GIF backgrounds).
4. **Convert & Insert:**
   - **Click** any GIF (or hover → **Insert**) to download the full-size asset, transcode it with `ffmpeg`, and insert it onto the timeline/comp at the playhead.
   - Hover → **Bin** to convert and import into the project bin without placing it on the timeline.
   - Live download and conversion progress is displayed in the bottom job tray.

### Settings

Click the **Settings** (gear) icon in the top-right corner to configure:

| Setting                          | Description                                                                             |
| :------------------------------- | :-------------------------------------------------------------------------------------- |
| **GIPHY API key**                | Your GIPHY developer key (overrides `VITE_GIPHY_API_KEY`).                              |
| **Tenor-compatible endpoint**    | Defaults to **KLIPY** (`https://api.klipy.com`).                                        |
| **Tenor / KLIPY API key**        | Your KLIPY / Tenor v2 key (overrides `VITE_TENOR_API_KEY`).                             |
| **ffmpeg executable**            | Leave blank for auto-detection, click **Detect**, or enter a custom path.               |
| **Extra GIF loops**              | Number of extra repeats baked into converted GIF videos (`0`–`20`).                     |
| **Min clip length (sec)**        | Automatically loops short GIFs until they reach at least this duration.                 |
| **Download / cache folder**      | Where Pinterest images and converted GIFs are saved (default: `~/Documents/AssetFlow`). |
| **Import bin / folder name**     | Target bin in Premiere Pro or folder in After Effects (default: `AssetFlow`).           |
| **Preview audio on hover**       | Enables/disables hover audio playback in the Local Library.                             |
| **Scan sub-folders recursively** | Includes nested directories when indexing linked folders.                               |

---

## Host Behavior (Premiere Pro vs. After Effects)

All host actions are handled by [host/index.jsx](file:///d:/githubs/extesion/host/index.jsx):

- **Deduplication:** Before importing, AssetFlow checks whether the exact file path is already in your project and reuses the existing project item instead of creating duplicates.
- **Premiere Pro (`PPRO`):**
  - Imports into the configured bin (default `AssetFlow`).
  - When inserting at the playhead, finds the lowest free track (audio track for audio files, video/linked track for video/image files) at the current playhead time so existing clips are not overwritten. If all tracks are occupied, it attempts to add a new track or falls back to a ripple-insert on track 1.
- **After Effects (`AEFT`):**
  - Imports footage into the configured project folder inside a single undo group (`AssetFlow Import`).
  - Inserts as a new layer at the active composition's current time (`comp.time`). If no composition is active, it automatically creates a new composition matching the footage dimensions and opens it in the viewer.

---

## Development & Debugging

- **Watch mode:** Automatically rebuild `dist/` whenever you edit files in `src/`:

  ```bash
  npm run watch
  ```

  After a rebuild, close and reopen the panel in Premiere Pro / After Effects (or press `Ctrl+R` / `Cmd+R` inside the panel's DevTools).

- **Remote DevTools:** `.debug` exposes Chromium DevTools ports:
  - **Premiere Pro:** Open `http://localhost:8088` in Chrome/Edge.
  - **After Effects:** Open `http://localhost:8089` in Chrome/Edge.

---

## Project Structure

```text
├── .debug                          # CEP remote debugging ports (8088 / 8089)
├── .env                            # Local API keys (gitignored)
├── CSXS/
│   └── manifest.xml                # CEP 11+ manifest (PPRO + AEFT, Node.js enabled)
├── host/
│   └── index.jsx                   # ExtendScript (ES3) Premiere Pro & After Effects API
├── public/
│   ├── icons/                      # Panel icons (light & dark)
│   └── lib/CSInterface.js          # CEP bridge script copied to dist/lib/
├── src/
│   ├── components/
│   │   ├── LocalLibrary.jsx        # Local folder browser, filters & preview drawer
│   │   ├── PinterestBrowser.jsx    # In-panel Pinterest search & original URL extractor
│   │   ├── GifSearch.jsx           # GIPHY / Tenor search & FFmpeg video conversion
│   │   └── SettingsModal.jsx       # Configuration modal
│   ├── utils/
│   │   ├── cepBridge.js            # CSInterface.evalScript(), Node modules, theme sync
│   │   ├── ffmpeg.js               # FFmpeg detection, probing & transcoding
│   │   └── network.js              # Node HTTP/HTTPS client & atomic downloader
│   ├── App.jsx                     # App shell, tabs, job tray & toasts
│   ├── index.css                   # Tailwind CSS + Adobe theme variables
│   └── main.jsx                    # React entry point
├── dist/                           # Production build loaded by CEP
├── index.html
├── package.json
├── postcss.config.js
├── tailwind.config.js
└── vite.config.js
```

---

## Troubleshooting

- **AssetFlow does not appear under Window → Extensions:**
  - Confirm `PlayerDebugMode` is set to `"1"` for your host's CSXS version (e.g., `CSXS.11`, `CSXS.12`, `CSXS.13`).
  - Confirm the symlink points to the project root containing `CSXS/manifest.xml` and `dist/index.html`.
  - Restart Premiere Pro / After Effects completely.
- **`ffmpeg not found` error when importing GIFs:**
  - Install FFmpeg (`winget install Gyan.FFmpeg` or `brew install ffmpeg`), then open **Settings → Detect** or paste the full path to `ffmpeg.exe` / `ffmpeg`.
- **Video preview shows an unsupported codec message in Local Library:**
  - CEP's embedded Chromium only previews browser-supported codecs (such as H.264 `.mp4`). Professional editing codecs like ProRes or DNxHR cannot play in the preview drawer, but **Import** and **Insert** still work normally.
- **Pinterest search returns an error or empty results:**
  - Pinterest's public web search JSON endpoint is undocumented and can occasionally rate-limit requests. You can always copy any pin URL (`pinterest.com/pin/...` or `pin.it/...`) and paste it into the link bar in the Pinterest tab.
