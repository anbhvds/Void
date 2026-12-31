
# Void Calendar

Void is a beautiful calendar app that puts your time into the perspective of our time and beyond. 

## Highlights

- **Three Seamless Views**
  - **Solar System** — Heliocentric view of the planets with accurate spin animations, orbital rings, and direct **1 ↔ 3** Earth zoom transitions.
  - **Earth Orbit** — Earth's elliptical path around the Sun with yearly milestones (Perihelion, Equinoxes, Solstices, Aphelion) and vis-viva orbital speed.
  - **Earth View** — Close-up 3D-shaded rotating globe with axial tilt (`23.44°`), live day/night terminator, clouds, ocean specular highlights, city lights, optional GPS pin, and un-boxed traveling sunlight transitions from the Sun to the viewport edge across **1 ↔ 3** and **2 ↔ 3** swipes.

- **Five Themes**
  - **Default** (`observatory`) — Deep navy calm observatory palette.
  - **Surreal** — Dreamy twilight tones.
  - **Simple** — Crisp light minimalist mode.
  - **Simple (AMOLED)** — True-black high-contrast mode.
  - **Hyper Realism** (`hyperreal`) — GPU-accelerated **raw WebGL** planet & Earth renderer using custom GLSL shaders, hardware mipmapping, anisotropic filtering, and local-first 2K NASA Earth maps (with automatic jsDelivr and procedural fallbacks).

- **App-Style Settings Menu**
  - Compact floating menu that springs directly out of the hamburger icon with subtle scale, blur settle, and staggered row entrance.
  - Clean clickable categories (**Theme**, **Show / Hide**, **Solar System**, **Location & Time**, **Backup**) that slide smoothly right-to-left into dedicated detail pages with animated height transitions.
  - Supports **Android-style swipe-right** gesture (plus **Back `‹`** button and `Escape`) to glide back to the root menu, resetting automatically on close.

- **Installable Progressive Web App (PWA)**
  - Full desktop and mobile install support via `manifest.json` and a custom logo icon set (`assets/icons/`), including a safe-zone padded maskable icon.
  - Smart 3-tier Service Worker (`sw.js`) with **network-first** updates for HTML/CSS/JS, **cache-first** for heavy unchanging audio/fonts/icons, and **lazy offline caching** for Hyper Realism Earth maps.
  - Silent `navigator.storage.persist()` request to protect saved events against automatic browser eviction.

- **Universal Backup & Calendar Import/Export**
  - Import **`.csv`** (both **Void Calendar** and **Google Calendar** exports), **`.ics`** (Apple Calendar, Google Calendar, Outlook, Thunderbird), or **`.json`** backups—with automatic format detection and smart deduplication.
  - Export events to **CSV**, universal **ICS**, or a full **JSON** backup (including preferences, theme, clock format, saved name, and coordinates).

- **Typography, Audio & Personalization**
  - Unified self-hosted **Google Sans** variable typography across all UI elements and canvas labels (with a sleek negative-grade `Void v2.1` startup title and Gaussian blur exit transition).
  - Cinematic centered solar-system startup sequence with embedded MP3 audio, mobile-safe Web Audio fallback, first-run name prompt (double-`rAF` smooth fade across browsers), and returning time-of-day greeting.
  - Live ticking local clock (`12h` / `24h` toggle), persistent year progress bar, **Days Lived** stat, Sun–Sat / Mon–Sun week-start toggle, optional **Render Quality** toggle (`Native` / `High` / `Ultra`), and GPS-based sunrise/sunset calculations.

## Project Structure

```text
/
├── index.html                  # App markup, PWA tags & versioned asset links
├── manifest.json               # Web App Manifest for desktop & mobile install
├── sw.js                       # 3-tier Service Worker for offline & fast updates
├── version.json                # Live version marker for cache-busting checks
├── README.md
├── css/
│   └── styles.css              # All themes, drill-down menu & animations
├── js/
│   └── app.js                  # Orbital engine, WebGL renderer, UI, audio & backup
└── assets/
    ├── audio/
    │   ├── startup.mp3         # Opening startup audio
    │   └── jingle.mp3          # Intro reveal jingle
    ├── fonts/
    │   ├── GoogleSans-Variable.ttf
    │   └── GoogleSans-Italic-Variable.ttf
    ├── icons/
    │   ├── favicon-32.png
    │   ├── apple-touch-icon.png
    │   ├── icon-192.png
    │   ├── icon-512.png
    │   └── icon-maskable-512.png
    └── textures/               # Self-hosted 2K NASA Earth maps (Hyper Realism)
```

## Quick Start

- **Live / GitHub Pages:** Open the deployed URL in Chrome, Edge, Safari, or Firefox. Click **Install App** (desktop) or **Add to Home Screen** (mobile) to install as a standalone app.
- **Local Development:** Serve the folder with any static server (e.g., VS Code Live Server or `python3 -m http.server`) so the Service Worker, `version.json`, and local textures work identically to GitHub Pages.

## Controls & Shortcuts

| Action | Control |
| --- | --- |
| Switch views | **Solar System** / **Earth Orbit** / **Earth View** tabs (or swipe) |
| Jump to Today | **Today** button in the calendar panel (or `T` key) |
| Settings, Themes, Render Quality, Clock, GPS, Name, Intro & Backup | Hamburger menu (top-right of the stage) |
| Toggle calendar panel (desktop & mobile landscape) | Semicircle calendar handle on right edge, or swipe left from the right edge (swipe right on handle to close) |
| Go back inside settings | **Back (`‹`)**, swipe right, or `Escape` |
| Clear local data | Remove `helios_orbital_calendar_events_v1` and `helios_orbital_calendar_prefs_v1` in browser storage |

## Optional Self-Hosted Textures (`assets/textures/`)

Place these 5 maps in `assets/textures/` for 100% self-hosted, zero-CDN **Hyper Realism** Earth rendering (if omitted, Void automatically falls back to jsDelivr and then its built-in procedural Earth):

- `earth-blue-marble.jpg` — Day map ([source](https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-blue-marble.jpg))
- `earth-night.jpg` — Night lights ([source](https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-night.jpg))
- `earth-water.png` — Ocean mask ([source](https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-water.png))
- `earth-topology.png` — Elevation bump ([source](https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-topology.png))
- `2k_earth_clouds.jpg` — Cloud layer ([source](https://cdn.jsdelivr.net/gh/Siqister/files/2k_earth_clouds.jpg))

## Version History

### Void Calendar (`v2.2.1`) (Current)

- Minor bug fix and spelling error fixes.

- **New Year (100% Year Completion) Celebration:** Centered solar-system reveal, ambient blurred typography with aura halo, falling confetti ribbons, twin party poppers, smart per-digit year flip (`2026 → 2027`), leap-year-aware revolution counter (`365` / `366`) with faster Earth spin easing smoothly back to rest, and a seamless View 3 handoff.
- **Persistent All-Day January 1st Earth Fireworks:** Continuous multi-location fireworks across the full Earth disc and limb throughout all 24 hours of January 1st, stopping automatically at `00:00:00` on January 2nd. Includes a **New Year → Preview** button under **Location & Time** (and `?newyear=1`).
- **Countdown Soundtrack & Credits:** Plays `assets/audio/newyear.mp3` starting at December 31st `23:59:26`, fading smoothly from `30%` to `100%` into `00:00:00`, fading out naturally over the final 12 seconds.
- **Runtime Optimization:** Cached `newYearState.isJan1` flag removes 60 `Date` allocations/sec from the frame loop, and Dec 31 pre-roll math only runs in the final two minutes before midnight.

### Void Calendar (`v2.2`) 

- **New Year (100% Year Completion) Celebration:** Centered solar-system reveal, ambient blurred typography with aura halo, falling confetti ribbons, twin party poppers, smart per-digit year flip (`2026 → 2027`), leap-year-aware revolution counter (`365` / `366`) with faster Earth spin easing smoothly back to rest, and a seamless View 3 handoff.
- **Persistent All-Day January 1st Earth Fireworks:** Continuous multi-location fireworks across the full Earth disc and limb throughout all 24 hours of January 1st, stopping automatically at `00:00:00` on January 2nd. Includes a **New Year → Preview** button under **Location & Time** (and `?newyear=1`).
- **Countdown Soundtrack & Credits:** Plays `assets/audio/newyear.mp3` starting at December 31st `23:59:26`, fading smoothly from `30%` to `100%` into `00:00:00`, fading out naturally over the final 12 seconds.
- **Runtime Optimization:** Cached `newYearState.isJan1` flag removes 60 `Date` allocations/sec from the frame loop, and Dec 31 pre-roll math only runs in the final two minutes before midnight.


### Void Calendar (`v2.1`) 
- **Version Bump:** Synced `2.1` across `version.json`, `index.html` (`?v=2.1` & startup badge), `sw.js`, `js/app.js` (`APP_VERSION`), and `README.md`. Kept iCalendar export header `VERSION:2.0` per RFC 5545.
- **Hyper Realism Edge-Bleed Fix (Venus, Jupiter, Earth):** Cleared a `4px` transparent safety gutter outside `pxSize` in `drawHyperGlSphere()` before drawing, preventing high-quality `drawImage()` smoothing from sampling stale pixels from a previous larger body on the shared WebGL backbuffer (eliminating the faint top-right hairline box at negligible cost).
- **Startup Solar → Orbit Label Overlap Fix:** Added `viewTransitionLabelAlpha` cross-gating inside `renderViewPair()` so outgoing Solar System planet names fade out by 34% progress and incoming Orbital View month labels and milestone anchors fade in after 52% progress. Adjusted `perihelion`/`dec_sol` and `jun_sol`/`aphelion` offsets, widened edge clamps, and raised the minimum radius for inner month labels (`baseRadius >= 104`).
- **Seamless Non-Hyper Realism View 2 ↔ View 3 Transitions:**
  - Unified sun-tracked ocean specular highlight math across `drawMinimalEarth()`, `drawPersistentTransitionEarth()`, and `drawEarthDetailView()` for both **Default** (`0.36·er`) and **Surreal** (`0.42·er`) so the bright side never shifts when the date pill appears or spin settles.
  - Matched **Default** and **Surreal** ocean stops, land colors, outer rims, axial tilt lines, sunlit limb scatter, and terminators across all three functions.
  - Unified **AMOLED** to `#3f7ab8` ocean and a seamless soft gradient terminator across View 2, transition, and View 3 (`Simple` stays crisp and flat).
  - Replaced **Surreal** View 2's 6 hardcoded city dots with `drawEarthCityLights()` interpolated continuously across `u = 0..1` (no gap or pop).
  - Replaced **Surreal** View 2's mismatched 4-cloud array (`state.doyFloat * 0.82`) with the exact 5-cloud `spin * 1.18` array used in View 3 and transitions.
  - Smoothly crossfaded **Default** View 2's north-pole dot, meridian lines, and drifting clouds.
- **Zooming Earth Orbital Lane (Sun Untouched):** Added `skipEarthOrbitInViews` so Earth's orbit ellipse and swept year-progress arc morph continuously between View 1 and View 2 inside `renderViewPair()`, while leaving the Sun's interpolation untouched.
- **Mobile Startup Centering:** Applied full-viewport `100dvh` `body.is-startup` styling on mobile (`max-width: 980px`) with `.calendar-panel` pulled out of flow until startup completes, centering View 1 on the true phone viewport.
- **Mobile Landscape PC-Like Split Layout:** Added `@media (max-width: 980px) and (orientation: landscape)` locking `.app-shell` to a `100dvh` two-column grid (`minmax(0, 1fr) clamp(250px, 34vw, 330px)`) with a right-docked scrollable calendar panel while leaving portrait mobile as a scrollable page with the calendar at the bottom.
  - Shrunk `.metrics-strip` into a compact single 4-column horizontal row with ellipsis truncation to keep vertical space clear for orbital diagrams.
  - Kept `.top-bar` single-row (`flex-wrap: nowrap`) and nudged `.view-switcher` upward (`translateY(-4px)`) with **At a Glance** untouched, while adding `26px` top clearance in `resizeCanvas()` so `Mar Eq.` never clashes with the slider.
  - Anchored `normalCy` on `height * 0.5` with symmetric vertical scaling so diagrams stay centered on mobile landscape screens.
- **Collapsible Right-Side Calendar Drawer (Desktop & Mobile Landscape):** Added a semicircular `#calendarDrawerToggle` handle with a minimal SVG calendar icon (`border-radius: 999px 0 0 999px`), theme-matched across all 5 themes, hidden on portrait mobile and during startup.
  - Welded `.calendar-panel` and `#calendarDrawerToggle` to the exact same `0.34s cubic-bezier(0.22, 1, 0.36, 1)` open/close transition (fixing the inherited `0.92s` startup transition lag).
  - Persisted open/closed state in `localStorage` (`calendarCollapsed`).
  - Added right-edge touch swipe-to-open (within `28px` of the right edge) and handle swipe-right-to-close gestures.
- **Zero-Shift Floating Playback Button (All Devices & Orientations):** Pulled `.player-fab-wrap` completely out of `.telemetry-dock` flow with `position: absolute`, removing the redundant `resizeCanvas()` call on Playback toggle so showing/hiding or expanding playback never shifts the dock or rescales diagrams.
- **Optimizations & Full Audit:**
  - Cached a 97-point Earth orbit pair table inside `renderViewPair()` keyed on `(year, maxR, baseRadius, cx, cy, exaggerateEcc)`, eliminating ~280 redundant Meeus solar calculations per frame during `solar ↔ orbit` transitions and reusing the same points for the fractional swept year-progress arc.
  - Deferred `resizeCanvas()` inside `applyCalendarCollapsed()` via `requestAnimationFrame()` to avoid double canvas redraws on toggle.
  - Full repo audit passed: `node --check` clean on `js/app.js` and `sw.js`, balanced CSS braces (`364/364`), zero duplicate HTML IDs/JS functions, zero missing `getElementById` targets or assets, and all `data-menu-target` ↔ `data-menu-section` mappings verified.

### Void Calendar (`v2.0`)
- **Full PWA Support:** Added `manifest.json`, custom logo icon set (`assets/icons/` including maskable and Apple touch icons), PWA meta tags, and a 3-tier Service Worker (`sw.js`) with network-first code updates, cache-first static assets, and lazy offline texture caching.
- **Animated Drill-Down Settings Menu:** Redesigned the hamburger menu into clickable category rows with minimalist icons and subtitles that open dedicated detail views. Added spring-from-icon open animation with blur settle, staggered row entrance, animated viewport height, Android-style swipe-right-to-go-back gesture, and synced close/reset state across all controls and themes.
- **Universal Backup System (CSV / ICS / JSON):** Added a **Backup** section with auto-detected import and export for **Void/Google Calendar CSV**, universal **`.ics` (iCalendar)** for Apple/Google/Outlook, and full **`.json`** backups (events + preferences), complete with smart deduplication and `navigator.storage.persist()`.
- **Local-First Hyper Realism Textures:** Switched Earth map loading to prioritize self-hosted files inside `assets/textures/` with automatic jsDelivr and procedural fallbacks.
- **Unified Direct View 1 ↔ View 3 Transitions:** Extended the persistent Earth zoom and un-boxed traveling sunlight transition to direct **Solar System ↔ Earth View** switches.
- **Polish & Reliability:** Upgraded `showOverlayFade()` to double-`requestAnimationFrame` for consistently smooth onboarding/greeting fades across browsers, merged duplicate `.onboarding-card` CSS, and added null-safe guards on menu reflows.

### Void Calendar (`v1.2.2`)

- **Cache-Busting & Version Check:** Added `version.json` auto-checking (`no-store`) paired with `APP_VERSION = "1.2"` and versioned `?v=1.2` links on `css/styles.css` and `js/app.js` so future updates refresh reliably across browsers without busting cached audio or fonts.
- **Unified Google Sans Typography:** Replaced `Inter` with self-hosted variable **Google Sans** (`assets/fonts/GoogleSans-Variable.ttf` and `GoogleSans-Italic-Variable.ttf`) across all UI elements, preloaded the primary font in `index.html`, updated all 10 canvas label renderers with a `document.fonts.ready` redraw hook, and refined the **Void v1.2** startup title using Google Sans's negative grade axis (`font-variation-settings: "GRAD" -50;`) with slightly wider tracking for a thinner, sleeker look.
- **Fluid View 1 & 2 ↔ View 3 Sunlight Transition:** Extracted the View 3 sunlight wash into an un-boxed full-viewport helper (`drawEarthDetailSunlight`) so it no longer shrinks like a floating rectangle during swipes. When transitioning between View 1 and 2 to and from View 3, the sunlight now smoothly blooms and glides between the Sun's live screen position and the left viewport edge (`x = 0`) using GPU-friendly radial gradient interpolation, leaving settled View 3 visuals unchanged.

### Void Calendar (`v1.2`)

- **Modular GitHub Pages Architecture:** Split the single-file app into a zero-build static folder structure (`index.html`, `css/styles.css`, `js/app.js`, `assets/audio/`, `assets/fonts/`, `assets/textures/`, and `version.json`). `index.html` is now ~18 KB, audio MP3s are decoded out of base64 so browsers cache them separately from code updates, and `primeJingleAudio()` now fetches `assets/audio/jingle.mp3` for the mobile Web Audio fallback buffer on `http:`/`https:`.

### Void Calendar (`v1.1.1`)

- **Centered Startup Title & Blur Transition:** Added the **Void v1.1.1** title centered on the startup screen (supporting both dark themes and light `Simple` mode). Tapping **Tap to begin** now fades the pill out immediately while dissolving the title with a synchronized Gaussian blur-out (`blur(18px)`), opacity fade, and subtle scale-out directly over the opening solar system animation.
- **Startup Prompt Override Fix:** Overrode the global `.is-hidden { display: none !important; }` rule on `.startup-prompt.is-hidden` with a delayed `visibility: hidden` (`1.25s`) so CSS exit transitions play smoothly instead of snapping off.
- **Startup UI Flash (FOUC) Fix:** Added `<body class="is-startup">` directly in HTML and disabled CSS transitions while hidden on startup so elements like **At a Glance** and view toggles never briefly flash before disappearing on mobile or desktop.
- **Optional Render Quality Toggle (PC Performance):** Defaulted canvas rendering density to **Native** display resolution (eliminating unnecessary supersampling lag on desktop transitions and view switches) and added a persisted **Render Quality** toggle (`Native` / `High` / `Ultra`) in the menu for users who want optional higher-resolution supersampling.

### `v1.1`
- **Rebranded as Void Calendar:** Updated the app title to **Void Calendar** while keeping existing `localStorage` keys intact so saved events and preferences stay preserved.
- **Raw WebGL Hyper Realism Renderer:** Custom zero-dependency GLSL shader with packed `uDataTex` (ocean mask + bump + clouds), grow-only backbuffer, mipmapping, anisotropic filtering (`EXT_texture_filter_anisotropic`), and graceful 2D CPU fallback.
- **Startup Optimization:** Staggered per-planet WebGL texture pre-warming during Phase 1, single-pass 2K Earth buffer packing, and complete removal of the desktop calendar pane from layout flow during startup (`visibility: hidden` + full-width grid stage).
- **Live Clock & Format Toggle:** Replaced static `Today` eyebrow with a live ticking local clock and added a persisted **24-hour / 12-hour** toggle under **Location & Time**.
- **First-Run Name Prompt & Greeting:** Added opacity-faded first-time nickname onboarding over the blurred solar system, returning time-of-day greetings during the full intro and inside **At a Glance**, plus **Name** (`Set`/`Edit`) and **Opening Intro** (`Replay`) menu controls.
- **Mobile Audio Fix:** Added `playsinline`, per-element gesture priming for `jingle.mp3`, and an in-memory Web Audio fallback buffer.
- **Codebase Cleanup:** Cached all 8 `Intl.DateTimeFormat` instances at module scope, hour-gated the banner greeting update, fixed a regex escape issue in 12-hour `AM`/`PM` formatting, replaced hot `Math.pow` calls in easing helpers with multiplications, guarded overlapping audio fades with a `WeakMap`, and stripped dead onboarding code.

### `v1.0`
- Initial single-file release (originally titled *Helios — Orbital Calendar*) with 3 seamless orbital views, Meeus/J2000.0 solar longitude & Kepler solver, 5 themes (including initial Hyper Realism CPU renderer), GPS pin & sunrise/sunset calculations, calendar/events panel, and embedded startup/jingle MP3 choreography.

## External Assets (Optional — Hyper Realism Earth Only)

Loaded asynchronously from jsDelivr CDN when **Hyper Realism** mode is active (automatically falls back to built-in procedural Earth if blocked or offline):

- Day texture: `https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-blue-marble.jpg`
- Night lights: `https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-night.jpg`
- Ocean mask: `https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-water.png`
- Elevation bump: `https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-topology.png`
- Cloud layer: `https://cdn.jsdelivr.net/gh/Siqister/files/2k_earth_clouds.jpg`

## Local Storage Keys

Retained from `v1.0` for backwards compatibility with existing saved data:

| Key | Contents |
| --- | --- |
| `helios_orbital_calendar_events_v1` | User-saved calendar events |
| `helios_orbital_calendar_prefs_v1` | Theme, view, week start, clock format (`12h`/`24h`), hemisphere, GPS coordinates, saved name, and intro completion flag |

## License

Personal / portfolio project. Feel free to customize and explore.
