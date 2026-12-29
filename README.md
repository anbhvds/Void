
# Void Calendar

Void is a beautiful calendar app that puts your time into the perspective of our time and beyond. 

The entire repository can be downloaded as a zip file and run locally on any browser on both mobile and PC, completely offline.

## Highlights

- **Three Seamless Views**
  - **Solar System** — Heliocentric view of the planets with accurate spin animations and orbital lines.
  - **Earth Orbit** — Earth's elliptical path around the Sun with yearly milestones (Perihelion, Equinoxes, Solstices, Aphelion) and vis-viva orbital speed.
  - **Earth View** — Close-up 3D-shaded rotating globe with axial tilt (`23.44°`), live day/night terminator, clouds, ocean specular highlights, city lights, and optional GPS location pin.

- **Five Themes**
  - **Default** (`observatory`) — Deep navy calm observatory palette.
  - **Surreal** — Dreamy twilight tones.
  - **Simple** — Crisp light minimalist mode.
  - **Simple (AMOLED)** — True-black high-contrast mode.
  - **Hyper Realism** (`hyperreal`) — GPU-accelerated **raw WebGL** planet & Earth renderer using custom GLSL shaders, hardware mipmapping, anisotropic filtering, and optional 2K NASA Blue Marble / Black Marble / water mask / elevation bump / cloud maps (automatically falls back to built-in procedural textures and a 2D CPU renderer if WebGL or network access is unavailable).

- **Cinematic Startup & Personal Greeting**
  - Plays the full centered solar-system build-up (orbital lines → planets → Sun & labels) with embedded `startup sound.mp3` and `jingle.mp3` audio, transitioning cleanly into View 1 → View 2 → View 3 as the UI and calendar pane reveal.
  - **First visit:** Smoothly fades in a floating name prompt over the blurred live solar system and saves your nickname locally.
  - **Returning visits:** Fades in a time-of-day greeting (*Good morning / afternoon / evening / night, {name}*) during the intro, fades out before the jingle, and displays permanently inside the **At a Glance** banner underneath the date.
  - **Mobile-safe audio:** Gesture-primes `jingle.mp3` inside the user tap with an in-memory Web Audio fallback buffer.

- **Live Clock & Calendar Tools**
  - Live ticking local clock (`tabular-nums`) with a **24-hour / 12-hour** format toggle in the menu (applied uniformly across the hero clock and sunrise/sunset times).
  - Persistent year progress bar, collapsible playback player, **Days Lived** stat, Sun–Sat / Mon–Sun week-start toggle, and local events saved in `localStorage`.
  - Optional GPS coordinate pinning (`enableHighAccuracy: true`) with local sunrise/sunset math.
  - Menu controls to edit your **Name** or **Replay** the opening intro anytime.

## Controls & Shortcuts

| Action | Control |
| --- | --- |
| Switch views | **Solar System** / **Earth Orbit** / **Earth View** tabs |
| Jump to Today | **Today** button in the calendar panel (or `T` key) |
| Themes, Clock Format, GPS, Name & Replay Intro | Hamburger menu (top-right of the stage) |
| Clear local data | Remove `helios_orbital_calendar_events_v1` and `helios_orbital_calendar_prefs_v1` in browser storage |

## Version History

### Void Calendar (`v2.0`) (Current)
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
