(() => {
  "use strict";

  /* ----------------------------------------------------------
     Constants & Helpers
  ---------------------------------------------------------- */
  const APP_VERSION = "2.2.1";
  // Auto-reload once if a newer version.json is deployed (fixes static-host caching on GitHub Pages)
  if (window.location.protocol === "http:" || window.location.protocol === "https:") {
    fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data && typeof data.v === "string" && data.v && data.v !== APP_VERSION) {
          const url = new URL(window.location.href);
          if (url.searchParams.get("v") !== data.v) {
            url.searchParams.set("v", data.v);
            window.location.replace(url.toString());
          }
        }
      })
      .catch(() => {});
  }

  const AU_KM = 149597870.7;
  const GM_SUN = 1.32712440018e11; // km^3 / s^2
  const SEMI_MAJOR_AU = 1.000001018;
  const AXIAL_TILT_RAD = 23.439281 * Math.PI / 180;
  const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];
  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const WEEKDAYS_SUN = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  const WEEKDAYS_MON = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  const STORAGE_KEY = "helios_orbital_calendar_events_v1";
  const PREFS_KEY = "helios_orbital_calendar_prefs_v1";
  const USER_LOCALE = navigator.language || "en-US";
  const USER_TZ = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; }
    catch (_) { return "UTC"; }
  })();

  // Cached Intl.DateTimeFormat instances to avoid per-second allocations
  const _fmtShortTZ = (() => {
    try { return new Intl.DateTimeFormat(USER_LOCALE, { timeZone: USER_TZ, timeZoneName: "short" }); }
    catch (_) { return null; }
  })();
  const _fmtHM24 = (() => {
    try { return new Intl.DateTimeFormat(USER_LOCALE, { timeZone: USER_TZ, hour: "2-digit", minute: "2-digit", hour12: false }); }
    catch (_) { return null; }
  })();
  const _fmtHM12 = (() => {
    try { return new Intl.DateTimeFormat(USER_LOCALE, { timeZone: USER_TZ, hour: "numeric", minute: "2-digit", hour12: true }); }
    catch (_) { return null; }
  })();
  const _fmtHMS24 = (() => {
    try { return new Intl.DateTimeFormat(USER_LOCALE, { timeZone: USER_TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }); }
    catch (_) { return null; }
  })();
  const _fmtHMS12 = (() => {
    try { return new Intl.DateTimeFormat(USER_LOCALE, { timeZone: USER_TZ, hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }); }
    catch (_) { return null; }
  })();
  const _fmtHour24 = (() => {
    try { return new Intl.DateTimeFormat("en-US", { timeZone: USER_TZ, hour: "numeric", hour12: false }); }
    catch (_) { return null; }
  })();
  const _fmtHeroWeekday = (() => {
    try { return new Intl.DateTimeFormat(USER_LOCALE, { weekday: "long" }); }
    catch (_) { return null; }
  })();
  const _fmtHeroDate = (() => {
    try { return new Intl.DateTimeFormat(USER_LOCALE, { day: "numeric", month: "long", year: "numeric" }); }
    catch (_) { return null; }
  })();

  function getShortTZ(dateObj) {
    try {
      if (_fmtShortTZ) {
        const parts = _fmtShortTZ.formatToParts(dateObj);
        const tzPart = parts.find(p => p.type === "timeZoneName");
        return tzPart ? tzPart.value : USER_TZ;
      }
    } catch (_) {}
    return "Local";
  }

  function formatLocalTimeOnly(dateObj) {
    const use12 = (typeof state !== "undefined") ? !!state.hour12 : false;
    const fmt = use12 ? _fmtHM12 : _fmtHM24;
    if (fmt) {
      try { return fmt.format(dateObj); } catch (_) {}
    }
    const h = dateObj.getHours(), m = dateObj.getMinutes();
    if (use12) return `${h % 12 || 12}:${pad2(m)} ${h >= 12 ? "PM" : "AM"}`;
    return `${pad2(h)}:${pad2(m)}`;
  }

  function formatLocalTime(dateObj) {
    return formatLocalTimeOnly(dateObj) + " " + getShortTZ(dateObj);
  }

  function formatBannerClock(dateObj) {
    const use12 = (typeof state !== "undefined") ? !!state.hour12 : false;
    const fmt = use12 ? _fmtHMS12 : _fmtHMS24;
    if (fmt) {
      try {
        const raw = fmt.format(dateObj);
        return use12 ? raw.replace(/\bam\b/i, "AM").replace(/\bpm\b/i, "PM") : raw;
      } catch (_) {}
    }
    const h = dateObj.getHours(), m = dateObj.getMinutes(), s = dateObj.getSeconds();
    if (use12) return `${h % 12 || 12}:${pad2(m)}:${pad2(s)} ${h >= 12 ? "PM" : "AM"}`;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  function detectHemisphereFromTZ(tz) {
    if (!tz) return "N";
    const southHints = [
      "Australia/", "Pacific/Auckland", "Pacific/Chatham", "Pacific/Fiji",
      "America/Argentina", "America/Sao_Paulo", "America/Santiago",
      "America/Montevideo", "America/Asuncion", "America/La_Paz", "America/Lima",
      "Africa/Johannesburg", "Africa/Harare", "Africa/Maputo", "Africa/Windhoek",
      "Antarctica/", "Indian/Antananarivo"
    ];
    return southHints.some(h => tz.startsWith(h)) ? "S" : "N";
  }

  // Accurate NOAA sunrise/sunset calculation for exact coordinates (lat, lon)
  function getSunTimesForLocation(year, month, day, latDeg, lonDeg) {
    const doy = dayOfYearFromDate(year, month, day) + 1;
    const gamma = (2 * Math.PI / daysInYear(year)) * (doy - 1);
    const eqTime = 229.18 * (
      0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma)
    );
    const decl =
      0.006918 -
      0.399912 * Math.cos(gamma) +
      0.070257 * Math.sin(gamma) -
      0.006758 * Math.cos(2 * gamma) +
      0.000907 * Math.sin(2 * gamma) -
      0.002697 * Math.cos(3 * gamma) +
      0.00148 * Math.sin(3 * gamma);

    const latRad = latDeg * Math.PI / 180;
    const zenithRad = 90.833 * Math.PI / 180;
    const cosH = (Math.cos(zenithRad) / (Math.cos(latRad) * Math.cos(decl))) - Math.tan(latRad) * Math.tan(decl);

    if (cosH > 1) return { polar: "night", dayLengthHrs: 0 };
    if (cosH < -1) return { polar: "day", dayLengthHrs: 24 };

    const haDeg = Math.acos(cosH) * 180 / Math.PI;
    const baseUtc = Date.UTC(year, month, day, 0, 0, 0);
    const sunriseMinUTC = 720 - 4 * (lonDeg + haDeg) - eqTime;
    const sunsetMinUTC  = 720 - 4 * (lonDeg - haDeg) - eqTime;
    return {
      polar: null,
      sunrise: new Date(baseUtc + sunriseMinUTC * 60000),
      sunset: new Date(baseUtc + sunsetMinUTC * 60000),
      dayLengthHrs: (2 * haDeg) / 15
    };
  }

  function isLeapYear(y) {
    return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  }

  function daysInYear(y) {
    return isLeapYear(y) ? 366 : 365;
  }

  function normDeg(d) {
    let r = d % 360;
    return r < 0 ? r + 360 : r;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toISODate(y, m, d) {
    return `${y}-${pad2(m + 1)}-${pad2(d)}`;
  }

  function dayOfYearFromDate(y, m, d) {
    const start = Date.UTC(y, 0, 1);
    const cur = Date.UTC(y, m, d);
    return Math.round((cur - start) / 86400000); // 0-indexed
  }

  function dateFromDayOfYear(y, doyFloat) {
    const max = daysInYear(y);
    const clamped = ((doyFloat % max) + max) % max;
    const ms = Date.UTC(y, 0, 1) + clamped * 86400000;
    const dt = new Date(ms);
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth(),
      day: dt.getUTCDate(),
      hour: dt.getUTCHours(),
      minute: dt.getUTCMinutes(),
      doyFloat: clamped
    };
  }

  function getTodayLocal() {
    const now = new Date();
    return {
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate()
    };
  }

  /* ----------------------------------------------------------
     Astronomical Engine (Meeus / J2000.0 + Kepler Solver)
  ---------------------------------------------------------- */
  function julianDayUTC(utcMs) {
    return utcMs / 86400000 + 2440587.5;
  }

  function solveKepler(Mrad, e) {
    let E = Mrad;
    for (let i = 0; i < 6; i++) {
      const f = E - e * Math.sin(E) - Mrad;
      const fp = 1 - e * Math.cos(E);
      E -= f / fp;
    }
    return E;
  }

  function getSolarStateAtMs(utcMs) {
    const jd = julianDayUTC(utcMs);
    const T = (jd - 2451545.0) / 36525.0;

    // Eccentricity of Earth's orbit
    const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;

    // Geometric mean longitude of Sun (deg)
    const L0 = normDeg(280.46646 + T * (36000.76983 + T * 0.0003032));

    // Mean anomaly of Sun / Earth (deg)
    const M = normDeg(357.52911 + T * (35999.05029 - 0.0001537 * T));
    const Mrad = M * Math.PI / 180;

    // Solve Kepler's equation
    const E = solveKepler(Mrad, e);

    // True anomaly
    const nu = 2 * Math.atan2(
      Math.sqrt(1 + e) * Math.sin(E / 2),
      Math.sqrt(1 - e) * Math.cos(E / 2)
    );

    // Heliocentric distance (AU)
    const rAU = SEMI_MAJOR_AU * (1 - e * Math.cos(E));

    // Equation of center (deg)
    const C =
      (1.914602 - T * (0.004817 + 0.000014 * T)) * Math.sin(Mrad) +
      (0.019993 - 0.000101 * T) * Math.sin(2 * Mrad) +
      0.000289 * Math.sin(3 * Mrad);

    // Sun's ecliptic longitude (deg): 0=Mar Eq, 90=Jun Sol, 180=Sep Eq, 270=Dec Sol
    const lambdaSun = normDeg(L0 + C);

    // Earth's heliocentric ecliptic longitude (deg)
    const lambdaEarth = normDeg(lambdaSun + 180);

    // Vis-viva orbital speed (km/s)
    const rKm = rAU * AU_KM;
    const aKm = SEMI_MAJOR_AU * AU_KM;
    const speedKms = Math.sqrt(GM_SUN * (2 / rKm - 1 / aKm));

    // Canvas angle: Dec Solstice (lambdaEarth=90) at right (0),
    // Mar Equinox (lambdaEarth=180) at top (-pi/2),
    // Jun Solstice (lambdaEarth=270) at left (pi),
    // Sep Equinox (lambdaEarth=0) at bottom (+pi/2).
    const screenAngle = -(lambdaEarth - 90) * Math.PI / 180;

    return {
      e,
      M,
      nu,
      rAU,
      rKm,
      speedKms,
      lambdaSun,
      lambdaEarth,
      screenAngle
    };
  }

  // Compute exact milestone dates for a given year via binary search
  const milestoneCache = new Map();

  function findLongitudeCross(year, targetSunLon, approxMonth, approxDay) {
    let low = Date.UTC(year, approxMonth, approxDay - 5);
    let high = Date.UTC(year, approxMonth, approxDay + 5);
    for (let i = 0; i < 30; i++) {
      const mid = (low + high) / 2;
      const lon = getSolarStateAtMs(mid).lambdaSun;
      let diff = lon - targetSunLon;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      if (diff < 0) low = mid;
      else high = mid;
    }
    return new Date((low + high) / 2);
  }

  function findDistanceExtremum(year, approxMonth, approxDay, wantMin) {
    let low = Date.UTC(year, approxMonth, approxDay - 8);
    let high = Date.UTC(year, approxMonth, approxDay + 8);
    // Golden-section search
    const gr = (Math.sqrt(5) - 1) / 2;
    for (let i = 0; i < 28; i++) {
      const c = high - gr * (high - low);
      const d = low + gr * (high - low);
      const rc = getSolarStateAtMs(c).rAU;
      const rd = getSolarStateAtMs(d).rAU;
      if (wantMin ? rc < rd : rc > rd) high = d;
      else low = c;
    }
    return new Date((low + high) / 2);
  }

  function getYearMilestones(year) {
    if (milestoneCache.has(year)) return milestoneCache.get(year);
    const list = [
      { id: "perihelion", label: "Perihelion", short: "Perihelion", color: "#f79d5c", dt: findDistanceExtremum(year, 0, 3, true), kind: "apsis", desc: "Closest to the Sun" },
      { id: "mar_eq", label: "March Equinox", short: "Mar Eq.", color: "#49b39c", dt: findLongitudeCross(year, 0, 2, 20), kind: "season", desc: "Equal day and night" },
      { id: "jun_sol", label: "June Solstice", short: "Jun Sol.", color: "#f6c453", dt: findLongitudeCross(year, 90, 5, 21), kind: "season", desc: "Northern summer solstice" },
      { id: "aphelion", label: "Aphelion", short: "Aphelion", color: "#7ba7f7", dt: findDistanceExtremum(year, 6, 4, false), kind: "apsis", desc: "Farthest from the Sun" },
      { id: "sep_eq", label: "September Equinox", short: "Sep Eq.", color: "#e5a264", dt: findLongitudeCross(year, 180, 8, 22), kind: "season", desc: "Equal day and night" },
      { id: "dec_sol", label: "December Solstice", short: "Dec Sol.", color: "#8ec5ff", dt: findLongitudeCross(year, 270, 11, 21), kind: "season", desc: "Northern winter solstice" }
    ].map(m => {
      const y = m.dt.getUTCFullYear();
      const mo = m.dt.getUTCMonth();
      const d = m.dt.getUTCDate();
      const state = getSolarStateAtMs(m.dt.getTime());
      return {
        ...m,
        year: y,
        month: mo,
        day: d,
        iso: toISODate(y, mo, d),
        doy: dayOfYearFromDate(y, mo, d),
        rAU: state.rAU,
        screenAngle: state.screenAngle
      };
    });
    milestoneCache.set(year, list);
    return list;
  }

  function getSeasonInfo(lambdaSun, hemisphere) {
    let name, color;
    if (lambdaSun >= 0 && lambdaSun < 90) {
      name = hemisphere === "N" ? "Spring" : "Autumn";
      color = hemisphere === "N" ? "#49b39c" : "#e5a264";
    } else if (lambdaSun >= 90 && lambdaSun < 180) {
      name = hemisphere === "N" ? "Summer" : "Winter";
      color = hemisphere === "N" ? "#f6c453" : "#78b4f0";
    } else if (lambdaSun >= 180 && lambdaSun < 270) {
      name = hemisphere === "N" ? "Autumn" : "Spring";
      color = hemisphere === "N" ? "#e5a264" : "#49b39c";
    } else {
      name = hemisphere === "N" ? "Winter" : "Summer";
      color = hemisphere === "N" ? "#78b4f0" : "#f6c453";
    }
    return { name, color };
  }

  /* ----------------------------------------------------------
     State & Persistence
  ---------------------------------------------------------- */
  const today = getTodayLocal();

  const state = {
    year: today.year,
    doyFloat: dayOfYearFromDate(today.year, today.month, today.day),
    viewMonth: today.month,
    viewYear: today.year,
    playing: false,
    speedDaysPerSec: 18.25, // ~20s per year default
    view: "orbit", // "solar" | "orbit" | "earth"
    theme: "observatory",
    showLabels: true,
    showPlayback: true,
    playerOpen: false,
    showMetrics: true,
    showAnchors: true,
    exaggerateEcc: false,
    hemisphere: detectHemisphereFromTZ(USER_TZ),
    weekStart: 0, // 0 = Sun, 1 = Mon
    hour12: false, // false = 24-hour, true = 12-hour
    calendarCollapsed: false,
    lastNewYearYear: 0,
    userName: "",
    hasCompletedIntro: false,
    renderQuality: "native", // "native" | "high" | "ultra"
    userLocation: null, // { lat, lon } when granted
    events: [],
    editingEventId: null,
    selectedColor: "#5ea8ef"
  };

  function loadState() {
    try {
      const rawEv = localStorage.getItem(STORAGE_KEY);
      if (rawEv) state.events = JSON.parse(rawEv);
    } catch (_) {
      state.events = [];
    }
    try {
      const rawPrefs = localStorage.getItem(PREFS_KEY);
      if (rawPrefs) {
        const p = JSON.parse(rawPrefs);
        if (["solar", "orbit", "earth"].includes(p.view)) state.view = p.view;
        if (p.theme === "pixel") state.theme = "simple";
        else if (["observatory", "surreal", "simple", "amoled", "hyperreal"].includes(p.theme)) state.theme = p.theme;
        if (typeof p.showLabels === "boolean") state.showLabels = p.showLabels;
        if (typeof p.showPlayback === "boolean") state.showPlayback = p.showPlayback;
        if (typeof p.showMetrics === "boolean") state.showMetrics = p.showMetrics;
        if (typeof p.showAnchors === "boolean") state.showAnchors = p.showAnchors;
        if (typeof p.exaggerateEcc === "boolean") state.exaggerateEcc = p.exaggerateEcc;
        if (p.hemisphere === "N" || p.hemisphere === "S") state.hemisphere = p.hemisphere;
        if (p.weekStart === 0 || p.weekStart === 1) state.weekStart = p.weekStart;
        if (typeof p.hour12 === "boolean") state.hour12 = p.hour12;
        if (typeof p.calendarCollapsed === "boolean") state.calendarCollapsed = p.calendarCollapsed;
        if (typeof p.lastNewYearYear === "number") state.lastNewYearYear = p.lastNewYearYear;
        if (typeof p.userName === "string") state.userName = p.userName.trim().slice(0, 32);
        if (typeof p.hasCompletedIntro === "boolean") state.hasCompletedIntro = p.hasCompletedIntro;
        if (p.renderQuality === "native" || p.renderQuality === "high" || p.renderQuality === "ultra") state.renderQuality = p.renderQuality;
        if (p.userLocation && typeof p.userLocation.lat === "number" && typeof p.userLocation.lon === "number") {
          state.userLocation = p.userLocation;
        }
      }
    } catch (_) {}
  }

  function saveEvents() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.events));
    } catch (_) {}
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        view: state.view,
        theme: state.theme,
        showLabels: state.showLabels,
        showPlayback: state.showPlayback,
        showMetrics: state.showMetrics,
        showAnchors: state.showAnchors,
        exaggerateEcc: state.exaggerateEcc,
        hemisphere: state.hemisphere,
        weekStart: state.weekStart,
        hour12: !!state.hour12,
        calendarCollapsed: !!state.calendarCollapsed,
        lastNewYearYear: state.lastNewYearYear || 0,
        userName: state.userName || "",
        hasCompletedIntro: !!state.hasCompletedIntro,
        renderQuality: state.renderQuality || "native",
        userLocation: state.userLocation
      }));
    } catch (_) {}
  }

  /* ----------------------------------------------------------
     DOM References
  ---------------------------------------------------------- */
  const canvas = document.getElementById("orbitCanvas");
  let ctx = canvas.getContext("2d");
  const todayBannerTime = document.getElementById("todayBannerTime");
  const todayBannerDate = document.getElementById("todayBannerDate");

  const playPauseBtn = document.getElementById("playPauseBtn");
  const playIcon = document.getElementById("playIcon");
  const pauseIcon = document.getElementById("pauseIcon");
  const prevDayBtn = document.getElementById("prevDayBtn");
  const nextDayBtn = document.getElementById("nextDayBtn");
  const speedSelect = document.getElementById("speedSelect");
  const yearSlider = document.getElementById("yearSlider");
  const scrubberDayLabel = document.getElementById("scrubberDayLabel");
  const scrubberPctLabel = document.getElementById("scrubberPctLabel");

  const metricDistAU = document.getElementById("metricDistAU");
  const metricDistKm = document.getElementById("metricDistKm");
  const metricSpeed = document.getElementById("metricSpeed");
  const metricOrbitNote = document.getElementById("metricOrbitNote");
  const metricLon = document.getElementById("metricLon");
  const metricProgress = document.getElementById("metricProgress");
  const metricRemaining = document.getElementById("metricRemaining");

  const menuToggleBtn = document.getElementById("menuToggleBtn");
  const settingsMenu = document.getElementById("settingsMenu");
  const themeGrid = document.getElementById("themeGrid");
  const viewSwitcher = document.getElementById("viewSwitcher");
  const metricLabel1 = document.getElementById("metricLabel1");
  const metricLabel2 = document.getElementById("metricLabel2");
  const metricLabel3 = document.getElementById("metricLabel3");
  const metricTilt = document.getElementById("metricTilt");
  const metricLabel4 = document.getElementById("metricLabel4");
  const visPlaybackToggle = document.getElementById("visPlaybackToggle");
  const visMetricsToggle = document.getElementById("visMetricsToggle");
  const visAnchorsToggle = document.getElementById("visAnchorsToggle");
  const toggleLabelsInput = document.getElementById("toggleLabelsInput");
  const telemetryDock = document.getElementById("telemetryDock");
  const playerFabWrap = document.getElementById("playerFabWrap");
  const playerFabBtn = document.getElementById("playerFabBtn");
  const playbackRow = document.getElementById("playbackRow");
  const metricsStrip = document.getElementById("metricsStrip");
  const anchorsSection = document.getElementById("anchorsSection");
  const toggleEccBtn = document.getElementById("toggleEccBtn");
  const toggleHemiBtn = document.getElementById("toggleHemiBtn");
  const toggleWeekStartBtn = document.getElementById("toggleWeekStartBtn");
  const toggleRenderQualityBtn = document.getElementById("toggleRenderQualityBtn");
  const toggleClockFmtBtn = document.getElementById("toggleClockFmtBtn");
  const userNameSummary = document.getElementById("userNameSummary");
  const editNameBtn = document.getElementById("editNameBtn");
  const replayIntroBtn = document.getElementById("replayIntroBtn");
  const previewNewYearBtn = document.getElementById("previewNewYearBtn");
  const newYearOverlay = document.getElementById("newYearOverlay");
  const newYearStage = document.getElementById("newYearStage");
  const newYearSkipBtn = document.getElementById("newYearSkipBtn");
  const newYearCredits = document.getElementById("newYearCredits");
  const newYearConfettiCanvas = document.getElementById("newYearConfettiCanvas");
  const tzCodeText = document.getElementById("tzCodeText");
  const locCoordsLabel = document.getElementById("locCoordsLabel");
  const useLocationBtn = document.getElementById("useLocationBtn");
  const clearLocationBtn = document.getElementById("clearLocationBtn");

  const heroWeekday = document.getElementById("heroWeekday");
  const heroDate = document.getElementById("heroDate");
  const seasonDot = document.getElementById("seasonDot");
  const heroSeasonText = document.getElementById("heroSeasonText");
  const todayBtn = document.getElementById("todayBtn");

  const calMonthName = document.getElementById("calMonthName");
  const calYearText = document.getElementById("calYearText");
  const prevYearBtn = document.getElementById("prevYearBtn");
  const nextYearBtn = document.getElementById("nextYearBtn");
  const prevMonthBtn = document.getElementById("prevMonthBtn");
  const nextMonthBtn = document.getElementById("nextMonthBtn");
  const weekdaysRow = document.getElementById("weekdaysRow");
  const daysGrid = document.getElementById("daysGrid");

  const milestonesTitle = document.getElementById("milestonesTitle");
  const milestoneChips = document.getElementById("milestoneChips");
  const eventsTitle = document.getElementById("eventsTitle");
  const eventsList = document.getElementById("eventsList");
  const openAddEventBtn = document.getElementById("openAddEventBtn");

  const eventModal = document.getElementById("eventModal");
  const modalTitle = document.getElementById("modalTitle");
  const closeModalBtn = document.getElementById("closeModalBtn");
  const cancelModalBtn = document.getElementById("cancelModalBtn");
  const eventForm = document.getElementById("eventForm");
  const evTitle = document.getElementById("evTitle");
  const evDate = document.getElementById("evDate");
  const evTime = document.getElementById("evTime");
  const evNotes = document.getElementById("evNotes");
  const colorPicker = document.getElementById("colorPicker");
  const toastEl = document.getElementById("toast");

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
  }

  /* ----------------------------------------------------------
     Starfield (Deterministic Minimalist Backdrop)
  ---------------------------------------------------------- */
  const stars = [];
  const starSystems = [];
  const meteors = [];
  let nextMeteorAtSec = 2.8;

  (function initStars() {
    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    // Generous layered starfield (dust, crisp field stars, subtle bright hero stars)
    for (let i = 0; i < 260; i++) {
      const tier = rand();
      const r = tier > 0.94 ? (1.1 + rand() * 0.95) : (tier > 0.65 ? (0.65 + rand() * 0.55) : (0.3 + rand() * 0.4));
      const a = tier > 0.94 ? (0.48 + rand() * 0.34) : (tier > 0.65 ? (0.24 + rand() * 0.32) : (0.1 + rand() * 0.2));
      stars.push({
        x: rand(),
        y: rand(),
        r,
        a,
        hero: tier > 0.96,
        tint: rand() > 0.8 ? "warm" : (rand() < 0.22 ? "cool" : "neutral"),
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 0.55 + rand() * 0.9
      });
    }

    // Delicate distant star systems / mini clusters with whisper-faint links
    const anchors = [
      { x: 0.14, y: 0.22 },
      { x: 0.84, y: 0.19 },
      { x: 0.18, y: 0.78 },
      { x: 0.82, y: 0.76 }
    ];
    for (const anc of anchors) {
      const nodes = [];
      const count = 4 + Math.floor(rand() * 2);
      for (let j = 0; j < count; j++) {
        nodes.push({
          x: anc.x + (rand() - 0.5) * 0.11,
          y: anc.y + (rand() - 0.5) * 0.11,
          r: 0.65 + rand() * 0.65
        });
      }
      starSystems.push(nodes);
    }
  })();

  function spawnMeteor(nowSec) {
    const fromTop = Math.random() > 0.35;
    const x = fromTop ? (Math.random() * 0.82 + 0.08) * width : width * (0.04 + Math.random() * 0.2);
    const y = fromTop ? Math.random() * height * 0.32 : Math.random() * height * 0.55;
    const angle = (22 + Math.random() * 26) * Math.PI / 180;
    const speed = 220 + Math.random() * 140;
    meteors.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      len: 52 + Math.random() * 58,
      bornSec: nowSec,
      lifeSec: 0.85 + Math.random() * 0.45
    });
  }

  function drawMeteors(nowSec) {
    if (nowSec >= nextMeteorAtSec && meteors.length < 2) {
      spawnMeteor(nowSec);
      nextMeteorAtSec = nowSec + 3.6 + Math.random() * 4.8;
    }
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      const age = nowSec - m.bornSec;
      if (age >= m.lifeSec) {
        meteors.splice(i, 1);
        continue;
      }
      const lifeT = age / m.lifeSec;
      const fade = Math.sin(lifeT * Math.PI); // gentle fade in & out
      const hx = m.x + m.vx * age;
      const hy = m.y + m.vy * age;
      const mag = Math.hypot(m.vx, m.vy);
      const tx = hx - (m.vx / mag) * m.len * (0.65 + 0.35 * fade);
      const ty = hy - (m.vy / mag) * m.len * (0.65 + 0.35 * fade);

      const g = ctx.createLinearGradient(hx, hy, tx, ty);
      const peakAlpha = (state.theme === "surreal" ? 0.72 : (state.theme === "amoled" ? 0.58 : 0.52)) * fade;
      g.addColorStop(0, `rgba(255, 248, 230, ${peakAlpha.toFixed(3)})`);
      g.addColorStop(0.28, `rgba(190, 220, 255, ${(peakAlpha * 0.45).toFixed(3)})`);
      g.addColorStop(1, "rgba(190, 220, 255, 0)");

      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = g;
      ctx.lineWidth = state.theme === "surreal" ? 1.45 : 1.15;
      ctx.lineCap = "round";
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hx, hy, 1.35, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 252, 240, ${(peakAlpha * 0.95).toFixed(3)})`;
      ctx.fill();
    }
  }

  /* ----------------------------------------------------------
     Canvas Sizing & Coordinate Mapping
  ---------------------------------------------------------- */
  let width = 800;
  let height = 560;
  let dpr = 1;
  let cx = 400;
  let cy = 280;
  let baseRadius = 210;
  let safeTopPx = 148;
  let normalSafeTopPx = 148, normalSafeBottomPx = 110, normalCy = 240, normalBaseRadius = 120;
  let safeBottomPx = 152;

  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    width = Math.max(220, Math.round(rect.width));
    height = Math.max(220, Math.round(rect.height));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    // Default to native display density (smooth on PC & sharp on phones); allow optional 2x / 3x supersampling
    const rawDpr = window.devicePixelRatio || 1;
    const rq = (typeof state !== "undefined" && state.renderQuality) ? state.renderQuality : "native";
    const isDesktop = window.innerWidth >= 981;
    if (rq === "ultra") {
      dpr = Math.min(Math.max(rawDpr, 3), 4);
    } else if (rq === "high") {
      dpr = Math.min(Math.max(rawDpr, 2), 3);
    } else {
      dpr = Math.min(rawDpr, isDesktop ? 2 : 3);
    }
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    // Compute open center area between top UI (header + switcher) and bottom telemetry dock
    const stageRect = rect;
    const switcherEl = typeof viewSwitcher !== "undefined" ? viewSwitcher : document.getElementById("viewSwitcher");
    const dockEl = typeof telemetryDock !== "undefined" ? telemetryDock : document.getElementById("telemetryDock");
    const isMobLandscape = window.innerWidth <= 980 && window.innerWidth > window.innerHeight;
    // Tighter vertical cushion on short mobile landscape screens so diagrams stay on the center line
    const topCushion = isMobLandscape ? 26 : 38;
    const botCushion = isMobLandscape ? 10 : 34;
    safeTopPx = switcherEl
      ? Math.max(0, switcherEl.getBoundingClientRect().bottom - stageRect.top) + topCushion
      : (isMobLandscape ? 58 : 148);
    safeBottomPx = (dockEl && !dockEl.classList.contains("is-hidden"))
      ? Math.max(0, stageRect.bottom - dockEl.getBoundingClientRect().top) + botCushion
      : (isMobLandscape ? 12 : 36);
    const availH = Math.max(120, height - safeTopPx - safeBottomPx);

    normalSafeTopPx = safeTopPx;
    normalSafeBottomPx = safeBottomPx;
    if (isMobLandscape) {
      // Anchor directly on the true vertical center line of the screen while keeping clear of top/bottom UI
      const maxClearHalf = Math.max(54, availH * 0.5);
      normalCy = Math.max(safeTopPx + maxClearHalf * 0.78, Math.min(height - safeBottomPx - maxClearHalf * 0.78, height * 0.5));
    } else {
      normalCy = safeTopPx + availH / 2;
    }

    // Reserve explicit margin for outer milestone labels so nothing clips or crowds
    const hPad = state.showLabels ? Math.min(220, width * 0.36) : 96;
    const vPad = state.showLabels ? Math.min(126, availH * (isMobLandscape ? 0.20 : 0.28)) : (isMobLandscape ? 32 : 64);
    const symHalfH = isMobLandscape ? Math.max(48, Math.min(normalCy - safeTopPx, (height - safeBottomPx) - normalCy)) : (availH * 0.5);
    normalBaseRadius = Math.max(isMobLandscape ? 52 : 64, Math.min((width - hPad) * 0.5, symHalfH - vPad * 0.5));

    cx = width / 2;
    cy = normalCy;
    baseRadius = normalBaseRadius;
    renderOrbit(performance.now());
  }

  // Map orbital state to 2D canvas coordinates relative to the Sun focus
  function orbitPoint(solarState) {
    const visualEcc = state.exaggerateEcc ? 0.22 : solarState.e;
    const scaleR = baseRadius * (1 - visualEcc * visualEcc) / (1 + visualEcc * Math.cos(solarState.nu));
    // Sun is at the focus (cx, cy). Distance scale directly follows true anomaly & eccentricity!
    // Note: if visualEcc is exaggerated, use the real true anomaly offset relative to perihelion
    const angle = solarState.screenAngle;
    return {
      x: cx + Math.cos(angle) * scaleR,
      y: cy + Math.sin(angle) * scaleR,
      r: scaleR
    };
  }

  function orbitPointFromMs(utcMs) {
    return orbitPoint(getSolarStateAtMs(utcMs));
  }

  /* ----------------------------------------------------------
     Rendering: Minimalist Sun, Orbit, Earth with Axial Tilt & Terminator
  ---------------------------------------------------------- */
  function drawStars(nowSec) {
    if (state.theme === "simple") {
      // Keep light porcelain mode ultra-calm and minimalist
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, baseRadius * 0.5, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(24, 26, 32, 0.055)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
      return;
    }

    const isSurreal = state.theme === "surreal";
    const isAmoled = state.theme === "amoled";

    if (isSurreal) {
      // Soft cosmic nebula dust wash
      const neb1 = ctx.createRadialGradient(cx * 0.55, cy * 0.7, 10, cx * 0.55, cy * 0.7, Math.max(width, height) * 0.45);
      neb1.addColorStop(0, "rgba(116, 72, 168, 0.14)");
      neb1.addColorStop(1, "rgba(116, 72, 168, 0)");
      ctx.fillStyle = neb1;
      ctx.fillRect(0, 0, width, height);

      const neb2 = ctx.createRadialGradient(cx * 1.38, cy * 1.25, 10, cx * 1.38, cy * 1.25, Math.max(width, height) * 0.42);
      neb2.addColorStop(0, "rgba(42, 118, 188, 0.13)");
      neb2.addColorStop(1, "rgba(42, 118, 188, 0)");
      ctx.fillStyle = neb2;
      ctx.fillRect(0, 0, width, height);
    }

    // Delicate distant star systems (whisper-faint constellation lines & paired dots)
    ctx.save();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = isAmoled ? "rgba(255, 255, 255, 0.045)" : (isSurreal ? "rgba(195, 218, 255, 0.065)" : "rgba(190, 212, 245, 0.05)");
    for (const sys of starSystems) {
      ctx.beginPath();
      for (let j = 0; j < sys.length - 1; j++) {
        ctx.moveTo(sys[j].x * width, sys[j].y * height);
        ctx.lineTo(sys[j + 1].x * width, sys[j + 1].y * height);
      }
      ctx.stroke();
      for (const node of sys) {
        ctx.beginPath();
        ctx.arc(node.x * width, node.y * height, node.r, 0, Math.PI * 2);
        ctx.fillStyle = isAmoled ? "rgba(235, 238, 245, 0.36)" : (isSurreal ? "rgba(220, 234, 255, 0.48)" : "rgba(210, 226, 250, 0.38)");
        ctx.fill();
      }
    }
    ctx.restore();

    // Generous layered starfield
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const sx = s.x * width;
      const sy = s.y * height;
      const twinkle = 0.74 + 0.26 * Math.sin(nowSec * s.twinkleSpeed + s.phase);
      const mult = isSurreal ? 1.25 : (isAmoled ? 0.85 : 0.96);
      const alpha = Math.min(0.95, s.a * mult * twinkle);
      const r = isSurreal ? s.r * 1.08 : (isAmoled ? s.r * 0.92 : s.r);

      const rgb = s.tint === "warm"
        ? "255, 226, 192"
        : (s.tint === "cool" ? "188, 218, 255" : "234, 242, 255");

      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
      ctx.fill();

      // Subtle 4-point sparkle on a few hero stars
      if (s.hero && !isAmoled) {
        const len = r * (isSurreal ? 4.2 : 3.1);
        ctx.strokeStyle = `rgba(${rgb}, ${(alpha * 0.32).toFixed(3)})`;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(sx - len, sy);
        ctx.lineTo(sx + len, sy);
        ctx.moveTo(sx, sy - len);
        ctx.lineTo(sx, sy + len);
        ctx.stroke();
      }
    }

    // Occasional subtle shooting stars / meteors
    drawMeteors(nowSec);
  }


  // ==================== HYPER REALISM 3D ASSET ENGINE ====================
  // Self-contained procedural equirectangular textures (seamless longitude) +
  // real-time per-pixel 3D orthographic spherical Lambert / Fresnel / specular shading.
  const hyperTex = {};
  const hyperBufCanvas = document.createElement("canvas");
  const hyperBufCtx = hyperBufCanvas.getContext("2d");
  let hyperBufImg = null;
  const hyperEarthCacheCanvas = document.createElement("canvas");
  const hyperEarthCacheCtx = hyperEarthCacheCanvas.getContext("2d");
  let hyperEarthCacheImg = null;
  let hyperEarthCacheKey = null;

  function hHash(ix, iy, iz) {
    let n = ix * 374761393 + iy * 668265263 + iz * 2147483647;
    n = (n ^ (n >> 13)) * 1274126177;
    return ((n ^ (n >> 16)) >>> 0) / 4294967295;
  }

  function hSmooth(t) { return t * t * (3 - 2 * t); }

  function hNoise3(x, y, z) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = hSmooth(x - ix), fy = hSmooth(y - iy), fz = hSmooth(z - iz);
    const c000 = hHash(ix, iy, iz),       c100 = hHash(ix + 1, iy, iz);
    const c010 = hHash(ix, iy + 1, iz),   c110 = hHash(ix + 1, iy + 1, iz);
    const c001 = hHash(ix, iy, iz + 1),   c101 = hHash(ix + 1, iy, iz + 1);
    const c011 = hHash(ix, iy + 1, iz + 1), c111 = hHash(ix + 1, iy + 1, iz + 1);
    const x00 = c000 + (c100 - c000) * fx;
    const x10 = c010 + (c110 - c010) * fx;
    const x01 = c001 + (c101 - c001) * fx;
    const x11 = c011 + (c111 - c011) * fx;
    const y0 = x00 + (x10 - x00) * fy;
    const y1 = x01 + (x11 - x01) * fy;
    return y0 + (y1 - y0) * fz;
  }

  function hFbm3(x, y, z, oct = 4) {
    let val = 0, amp = 0.5, freq = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      val += hNoise3(x * freq, y * freq, z * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.04;
    }
    return val / norm;
  }

  function hClamp(v, lo = 0, hi = 255) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function hLerp(a, b, t) { return a + (b - a) * t; }

  function hSphereCoord(u, v) {
    const lon = (u - 0.5) * Math.PI * 2;
    const lat = (0.5 - v) * Math.PI;
    const cl = Math.cos(lat);
    return [cl * Math.cos(lon), Math.sin(lat), cl * Math.sin(lon), lon, lat];
  }

  function buildEarthHyperTextures() {
    const W = 512, H = 256;
    const landC = document.createElement("canvas");
    landC.width = W; landC.height = H;
    const lctx = landC.getContext("2d");
    lctx.fillStyle = "#000";
    lctx.fillRect(0, 0, W, H);
    lctx.fillStyle = "#fff";
    for (const poly of EARTH_POLYS) {
      lctx.beginPath();
      for (let i = 0; i < poly.length; i++) {
        const x = ((poly[i][0] + 180) / 360) * W;
        const y = ((90 - poly[i][1]) / 180) * H;
        if (i === 0) lctx.moveTo(x, y); else lctx.lineTo(x, y);
      }
      lctx.closePath();
      lctx.fill();
    }
    const landMask = lctx.getImageData(0, 0, W, H).data;

    const desertC = document.createElement("canvas");
    desertC.width = W; desertC.height = H;
    const dctx = desertC.getContext("2d");
    dctx.fillStyle = "#000";
    dctx.fillRect(0, 0, W, H);
    dctx.fillStyle = "#fff";
    for (const d of EARTH_DESERTS) {
      const x = ((d[0] + 180) / 360) * W;
      const y = ((90 - d[1]) / 180) * H;
      const rx = (d[2] / 360) * W;
      const ry = (d[3] / 180) * H;
      dctx.beginPath();
      dctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      dctx.fill();
    }
    const desertMask = dctx.getImageData(0, 0, W, H).data;

    const cityC = document.createElement("canvas");
    cityC.width = W; cityC.height = H;
    const cctx = cityC.getContext("2d");
    cctx.fillStyle = "#000";
    cctx.fillRect(0, 0, W, H);
    for (const ct of EARTH_CITIES) {
      const x = ((ct[0] + 180) / 360) * W;
      const y = ((90 - ct[1]) / 180) * H;
      const r = 2.0 + (ct[2] || 1) * 1.4;
      const g = cctx.createRadialGradient(x, y, 0.2, x, y, r);
      g.addColorStop(0, "rgba(255,220,130,1)");
      g.addColorStop(0.5, "rgba(255,170,70,0.45)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      cctx.fillStyle = g;
      cctx.beginPath();
      cctx.arc(x, y, r, 0, Math.PI * 2);
      cctx.fill();
    }
    const cityData = cctx.getImageData(0, 0, W, H).data;

    const rgba = new Uint8ClampedArray(W * H * 4);
    const clouds = new Uint8Array(W * H);
    const oceanMask = new Uint8Array(W * H);
    const cities = new Uint8Array(W * H);

    for (let y = 0; y < H; y++) {
      const v = (y + 0.5) / H;
      const latDeg = 90 - v * 180;
      const absLat = Math.abs(latDeg);
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / W;
        const idx = y * W + x;
        const p4 = idx * 4;
        const [sx, sy, sz] = hSphereCoord(u, v);

        const n1 = hFbm3(sx * 3.1 + 1.4, sy * 3.1 - 0.8, sz * 3.1 + 2.1, 4);
        const n2 = hFbm3(sx * 8.4 - 2.3, sy * 8.4 + 1.2, sz * 8.4 - 0.7, 3);
        const isLand = landMask[p4] > 110;
        const isDesert = desertMask[p4] > 110;

        cities[idx] = cityData[p4];

        if (!isLand) {
          oceanMask[idx] = 255;
          const shelf = (
            landMask[((y * W + ((x + 2) % W)) * 4)] > 110 ||
            landMask[((y * W + ((x - 2 + W) % W)) * 4)] > 110 ||
            landMask[((Math.min(H - 1, y + 2) * W + x) * 4)] > 110 ||
            landMask[((Math.max(0, y - 2) * W + x) * 4)] > 110
          ) ? 1 : 0;
          const depth = hClamp((n1 - 0.25) * 1.4, 0, 1);
          let r = hLerp(6, 18, depth);
          let g = hLerp(28, 76, depth);
          let b = hLerp(74, 148, depth);
          if (shelf) { r += 16; g += 44; b += 38; }
          if (absLat > 78 + n2 * 5) {
            r = 216; g = 228; b = 238;
            oceanMask[idx] = 40;
          }
          rgba[p4] = hClamp(r); rgba[p4 + 1] = hClamp(g); rgba[p4 + 2] = hClamp(b); rgba[p4 + 3] = 255;
        } else {
          oceanMask[idx] = 0;
          const elev = n1 * 0.68 + n2 * 0.32;
          let r, g, b;
          if (absLat > 69 - n2 * 5 || (latDeg < -61 && absLat > 58)) {
            r = 224 + n2 * 22; g = 230 + n2 * 20; b = 236 + n2 * 18;
          } else if (isDesert || (absLat > 16 && absLat < 34 && n1 > 0.56)) {
            r = hLerp(158, 206, elev);
            g = hLerp(130, 174, elev);
            b = hLerp(82, 118, elev);
          } else if (elev > 0.72) {
            r = hLerp(118, 168, (elev - 0.72) / 0.28);
            g = hLerp(104, 152, (elev - 0.72) / 0.28);
            b = hLerp(88, 134, (elev - 0.72) / 0.28);
          } else {
            const trop = Math.max(0, 1 - absLat / 56);
            r = hLerp(46, 86, 1 - trop) + n2 * 22;
            g = hLerp(98, 132, trop) + (n1 - 0.5) * 32;
            b = hLerp(42, 68, 1 - trop) + n2 * 12;
          }
          rgba[p4] = hClamp(r); rgba[p4 + 1] = hClamp(g); rgba[p4 + 2] = hClamp(b); rgba[p4 + 3] = 255;
        }

        const swirl = hFbm3(sx * 2.2, sy * 2.8, sz * 2.2, 3);
        const cn = hFbm3(sx * 3.8 + swirl * 1.4, sy * 4.8 + swirl * 0.6, sz * 3.8 - swirl * 1.1, 4);
        const cVal = Math.max(0, Math.min(1, (cn - 0.49) * 3.1));
        clouds[idx] = Math.round(cVal * 255);
      }
    }
    return { W, H, rgba, oceanMask, clouds, cities };
  }

  function buildPlanetTexture(name) {
    if (name === "Earth") return buildEarthHyperTextures();
    const isBig = name === "Jupiter" || name === "Sun" || name === "Moon";
    const W = isBig ? 320 : 224;
    const H = isBig ? 160 : 112;
    const rgba = new Uint8ClampedArray(W * H * 4);

    const craters = [];
    if (name === "Mercury" || name === "Moon") {
      const count = name === "Moon" ? 36 : 48;
      for (let i = 0; i < count; i++) {
        craters.push({
          x: (hHash(i, 1, 7) * 2 - 1),
          y: (hHash(i, 2, 11) * 1.8 - 0.9),
          z: (hHash(i, 3, 13) * 2 - 1),
          r: 0.08 + hHash(i, 4, 17) * 0.22
        });
      }
    }

    for (let y = 0; y < H; y++) {
      const v = (y + 0.5) / H;
      const absLat = Math.abs(0.5 - v) * 2;
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / W;
        const p4 = (y * W + x) * 4;
        const [sx, sy, sz, lon, lat] = hSphereCoord(u, v);
        let r = 128, g = 128, b = 128;

        if (name === "Sun") {
          const gran = hFbm3(sx * 9.5 + 1.2, sy * 9.5 - 0.7, sz * 9.5 + 0.4, 4);
          const macro = hFbm3(sx * 3.6 - 0.9, sy * 3.6 + 1.8, sz * 3.6 - 1.1, 3);
          const heat = hClamp(macro * 0.55 + gran * 0.45, 0, 1);
          const spot = Math.max(0, 0.31 - macro) * 2.1;
          const t = Math.max(0, Math.min(1, heat - spot));
          r = hLerp(175, 255, Math.min(1, t * 1.35));
          g = hLerp(62, 244, Math.pow(t, 1.08));
          b = hLerp(8, 176, Math.pow(t, 2.2));
        } else if (name === "Mercury") {
          const n = hFbm3(sx * 5.2, sy * 5.2, sz * 5.2, 4);
          const fine = hFbm3(sx * 14, sy * 14, sz * 14, 2);
          let base = 112 + n * 58 + (fine - 0.5) * 22;
          for (const c of craters) {
            const dx = sx - c.x, dy = sy - c.y, dz = sz - c.z;
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (d < c.r) base -= (1 - d / c.r) * 24;
            else if (d < c.r * 1.22) base += (1 - (d - c.r) / (c.r * 0.22)) * 18;
          }
          r = base * 1.04; g = base * 1.0; b = base * 0.94;
        } else if (name === "Moon") {
          const maria = hFbm3(sx * 2.6 + 0.5, sy * 2.6 - 0.9, sz * 2.6 + 1.2, 3);
          const reg = hFbm3(sx * 10, sy * 10, sz * 10, 3);
          let base = maria < 0.47 ? hLerp(94, 128, reg) : hLerp(162, 212, reg);
          for (const c of craters) {
            const dx = sx - c.x, dy = sy - c.y, dz = sz - c.z;
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (d < c.r) base -= (1 - d / c.r) * 20;
            else if (d < c.r * 1.18) base += 12;
          }
          r = base; g = base * 0.99; b = base * 0.96;
        } else if (name === "Venus") {
          const turb = hFbm3(sx * 2.8, sy * 4.5, sz * 2.8, 3);
          const band = Math.sin(lat * 9.5 + turb * 3.8) * 0.5 + 0.5;
          const n = hFbm3(sx * 4.5 + turb, sy * 3.2, sz * 4.5, 4);
          const t = band * 0.5 + n * 0.5;
          r = hLerp(178, 240, t);
          g = hLerp(138, 206, t);
          b = hLerp(82, 138, t);
        } else if (name === "Mars") {
          const n = hFbm3(sx * 3.4 + 0.8, sy * 3.4, sz * 3.4 - 0.5, 4);
          const fine = hFbm3(sx * 11, sy * 11, sz * 11, 3);
          if (absLat > 0.84 + (fine - 0.5) * 0.08) {
            r = 236; g = 232; b = 226;
          } else {
            const basalt = n < 0.44 ? (0.44 - n) * 2.2 : 0;
            r = hLerp(182, 224, n) - basalt * 86 + (fine - 0.5) * 20;
            g = hLerp(86, 128, n) - basalt * 48 + (fine - 0.5) * 14;
            b = hLerp(52, 82, n) - basalt * 28 + (fine - 0.5) * 10;
          }
        } else if (name === "Jupiter") {
          const turb = hFbm3(sx * 4.0, sy * 9.5, sz * 4.0, 4);
          const wLat = lat + (turb - 0.5) * 0.14;
          const b1 = Math.sin(wLat * 21.0) * 0.5 + 0.5;
          const b2 = Math.cos(wLat * 9.5 + turb * 1.4) * 0.5 + 0.5;
          const t = b1 * 0.62 + b2 * 0.38;
          r = hLerp(152, 234, t);
          g = hLerp(102, 208, t);
          b = hLerp(68, 174, Math.pow(t, 1.25));
          if (absLat > 0.72) {
            const pf = (absLat - 0.72) / 0.28;
            r = hLerp(r, 128, pf * 0.55);
            g = hLerp(g, 118, pf * 0.55);
            b = hLerp(b, 108, pf * 0.55);
          }
          const dLon = Math.atan2(Math.sin(lon - 0.65), Math.cos(lon - 0.65));
          const dLat = lat + 0.34;
          const spotDist = Math.sqrt((dLon / 0.28) ** 2 + (dLat / 0.14) ** 2);
          if (spotDist < 1.0) {
            const sf = Math.pow(1 - spotDist, 0.7);
            const swirl = Math.sin(spotDist * 14 + turb * 4) * 14;
            r = hLerp(r, 198 + swirl, sf * 0.92);
            g = hLerp(g, 92 + swirl * 0.4, sf * 0.92);
            b = hLerp(b, 62, sf * 0.92);
          }
        } else if (name === "Saturn") {
          const turb = hFbm3(sx * 3.0, sy * 8.0, sz * 3.0, 3);
          const wLat = lat + (turb - 0.5) * 0.05;
          const b1 = Math.sin(wLat * 18.0) * 0.5 + 0.5;
          const b2 = Math.cos(wLat * 7.0) * 0.5 + 0.5;
          const t = b1 * 0.55 + b2 * 0.45;
          r = hLerp(178, 232, t);
          g = hLerp(158, 212, t);
          b = hLerp(112, 162, t);
          if (absLat > 0.74) {
            const pf = (absLat - 0.74) / 0.26;
            r = hLerp(r, 142, pf * 0.48);
            g = hLerp(g, 138, pf * 0.48);
            b = hLerp(b, 118, pf * 0.48);
          }
        } else if (name === "Uranus") {
          const n = hFbm3(sx * 2.5, sy * 5.0, sz * 2.5, 3);
          const t = 0.55 + 0.25 * Math.sin(lat * 6) + (n - 0.5) * 0.18;
          r = hLerp(112, 178, t);
          g = hLerp(196, 234, t);
          b = hLerp(208, 240, t);
        } else if (name === "Neptune") {
          const turb = hFbm3(sx * 3.5, sy * 8.0, sz * 3.5, 3);
          const band = Math.sin(lat * 13.0 + turb * 1.6) * 0.5 + 0.5;
          r = hLerp(28, 72, band);
          g = hLerp(68, 128, band);
          b = hLerp(178, 242, band);
          if (turb > 0.67 && absLat < 0.68) {
            const cf = (turb - 0.67) / 0.22;
            r = hLerp(r, 218, cf * 0.65);
            g = hLerp(g, 232, cf * 0.65);
            b = hLerp(b, 255, cf * 0.65);
          }
        }

        rgba[p4] = hClamp(r); rgba[p4 + 1] = hClamp(g); rgba[p4 + 2] = hClamp(b); rgba[p4 + 3] = 255;
      }
    }
    return { W, H, rgba };
  }

  // Real NASA Blue Marble / Black Marble satellite imagery via CORS-enabled jsDelivr CDN
  // Automatically falls back to the built-in procedural Earth if offline or blocked.
  let realEarthState = "idle"; // "idle" | "loading" | "ready" | "error"
  // Self-hosted Hyper Realism 2K Earth maps (falls back to jsDelivr if local files aren't added yet, then procedural Earth)
  const REAL_EARTH_URLS = {
    day:      "assets/textures/earth-blue-marble.jpg",
    night:    "assets/textures/earth-night.jpg",
    water:    "assets/textures/earth-water.png",
    topology: "assets/textures/earth-topology.png",
    clouds:   "assets/textures/2k_earth_clouds.jpg"
  };

  const REAL_EARTH_FALLBACK_URLS = {
    day:      "https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-blue-marble.jpg",
    night:    "https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-night.jpg",
    water:    "https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-water.png",
    topology: "https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-topology.png",
    clouds:   "https://cdn.jsdelivr.net/gh/Siqister/files/2k_earth_clouds.jpg"
  };

  function loadEarthMap(key) {
    return loadCorsImg(REAL_EARTH_URLS[key]).catch(() => loadCorsImg(REAL_EARTH_FALLBACK_URLS[key]));
  }

  function loadCorsImg(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Failed: " + url));
      img.src = url;
    });
  }

  function sampleImgData(img, W, H) {
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const cx2 = c.getContext("2d");
    cx2.drawImage(img, 0, 0, W, H);
    return cx2.getImageData(0, 0, W, H).data;
  }

  function loadRealEarthTextures() {
    if (realEarthState !== "idle") return;
    realEarthState = "loading";
    Promise.all([
      loadEarthMap("day"),
      loadEarthMap("night").catch(() => null),
      loadEarthMap("water").catch(() => null),
      loadEarthMap("topology").catch(() => null),
      loadEarthMap("clouds").catch(() => null)
    ]).then(([dayImg, nightImg, waterImg, topoImg, cloudImg]) => {
      const W = 2048, H = 1024;
      const dayData = sampleImgData(dayImg, W, H);
      const nightData = nightImg ? sampleImgData(nightImg, W, H) : null;
      const waterData = waterImg ? sampleImgData(waterImg, W, H) : null;
      const topoData  = topoImg  ? sampleImgData(topoImg, W, H)  : null;
      const cloudData = cloudImg ? sampleImgData(cloudImg, W, H) : null;

      const count = W * H;
      const oceanMask = new Uint8Array(count);
      const clouds = new Uint8Array(count);
      const cities = new Uint8Array(count);
      const nightRgb = nightData ? new Uint8ClampedArray(count * 3) : null;
      const bump = topoData ? new Uint8Array(count) : null;
      const nightPacked = new Uint8Array(count * 4);
      const dataPacked = new Uint8Array(count * 4);

      for (let i = 0; i < count; i++) {
        const p4 = i * 4;
        let oVal;
        if (waterData) {
          oVal = waterData[p4] > 110 ? 255 : 0;
        } else {
          oVal = (dayData[p4 + 2] > dayData[p4] * 1.15 && dayData[p4 + 2] > dayData[p4 + 1] * 1.05) ? 255 : 0;
        }
        oceanMask[i] = oVal;

        const cVal = cloudData ? Math.min(255, Math.max(0, Math.round((cloudData[p4] - 28) * 1.25))) : 0;
        clouds[i] = cVal;

        let cityVal = 0;
        if (nightData) {
          const nr = nightData[p4], ng = nightData[p4 + 1], nb = nightData[p4 + 2];
          const lum = Math.max(nr, ng, nb);
          cityVal = lum > 22 ? lum : 0;
          cities[i] = cityVal;
          nightRgb[i * 3]     = nr;
          nightRgb[i * 3 + 1] = ng;
          nightRgb[i * 3 + 2] = nb;
          nightPacked[p4]     = nr;
          nightPacked[p4 + 1] = ng;
          nightPacked[p4 + 2] = nb;
        }
        nightPacked[p4 + 3] = cityVal;

        const bVal = topoData ? topoData[p4] : 128;
        if (topoData) bump[i] = bVal;

        dataPacked[p4]     = oVal;
        dataPacked[p4 + 1] = bVal;
        dataPacked[p4 + 2] = cVal;
        dataPacked[p4 + 3] = 255;
      }

      hyperTex["Earth"] = {
        W, H,
        rgba: dayData,
        oceanMask,
        clouds,
        cities,
        nightRgb,
        bump,
        nightPacked,
        dataPacked,
        isRealPhoto: true
      };
      realEarthState = "ready";
    }).catch(() => {
      realEarthState = "error";
    });
  }

  function getHyperTex(name) {
    if (name === "Earth" && realEarthState === "idle") {
      loadRealEarthTextures();
    }
    if (!hyperTex[name]) hyperTex[name] = buildPlanetTexture(name);
    return hyperTex[name];
  }

  // ----------------------------------------------------------
  // Lightweight raw WebGL GPU renderer for Hyper Realism spheres
  // (zero external libraries; automatic fallback to 2D CPU loop)
  // ----------------------------------------------------------
  const hyperGl = {
    canvas: null,
    gl: null,
    program: null,
    uniforms: null,
    anisoExt: null,
    maxAniso: 1,
    maxTexSize: 2048,
    texCache: {},
    ready: false,
    disabled: false
  };

  function isPowerOfTwo(v) {
    return v > 0 && (v & (v - 1)) === 0;
  }

  function compileGlShader(gl, type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function initHyperGl() {
    if (hyperGl.ready) return true;
    if (hyperGl.disabled) return false;
    try {
      const glCanvas = document.createElement("canvas");
      glCanvas.width = 512;
      glCanvas.height = 512;
      const opts = {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance"
      };
      const gl = glCanvas.getContext("webgl", opts) || glCanvas.getContext("experimental-webgl", opts);
      if (!gl) {
        hyperGl.disabled = true;
        return false;
      }

      const vsSrc = `
        attribute vec2 aPos;
        varying vec2 vPos;
        void main() {
          vPos = aPos;
          gl_Position = vec4(aPos, 0.0, 1.0);
        }
      `;

      const fsSrc = `
        precision highp float;
        varying vec2 vPos;

        uniform sampler2D uDayTex;
        uniform sampler2D uNightTex;
        uniform sampler2D uDataTex;
        uniform vec2 uTexSize;
        uniform float uCosT;
        uniform float uSinT;
        uniform float uSpin;
        uniform float uCloudSpin;
        uniform vec3 uLightDir;
        uniform vec3 uHalfDir;
        uniform float uIsEarth;
        uniform float uIsSun;
        uniform float uIsRealPhoto;
        uniform float uAmbient;
        uniform float uCityFade;
        uniform float uHasBump;
        uniform vec3 uAtmoColor;

        const float INV_TWO_PI = 0.15915494309;
        const float INV_PI     = 0.31830988618;

        void main() {
          float nx = vPos.x;
          float ny = -vPos.y;
          float r2 = nx * nx + ny * ny;
          if (r2 > 1.0) discard;

          float r = sqrt(r2);
          float nz = sqrt(max(0.0, 1.0 - r2));
          float edgeAA = r2 > 0.96 ? clamp((1.0 - r) / 0.022, 0.0, 1.0) : 1.0;

          float rx =  nx * uCosT + ny * uSinT;
          float ry = -nx * uSinT + ny * uCosT;
          float lon = atan(rx, nz);
          float lat = asin(clamp(-ry, -1.0, 1.0));

          float u = fract((lon - uSpin) * INV_TWO_PI + 0.5);
          float v = clamp(0.5 - lat * INV_PI, 0.0005, 0.9995);

          vec3 baseCol = texture2D(uDayTex, vec2(u, v)).rgb;

          if (uIsSun > 0.5) {
            float mu = nz;
            float sqrtMu = sqrt(mu);
            float ld = 0.42 + 0.58 * (sqrtMu * 0.7 + mu * 0.3);
            float om = 1.0 - mu;
            float rimHeat = om * om;
            vec3 sunCol = vec3(
              baseCol.r * ld + rimHeat * (58.0 / 255.0),
              baseCol.g * ld * (1.0 - rimHeat * 0.25),
              baseCol.b * mu * (0.65 + 0.35 * sqrtMu)
            );
            gl_FragColor = vec4(clamp(sunCol, 0.0, 1.0), edgeAA);
            return;
          }

          float ndl = dot(vec3(nx, ny, nz), uLightDir);
          vec4 dataSample = vec4(0.0);
          if (uIsEarth > 0.5) {
            dataSample = texture2D(uDataTex, vec2(u, v));
            if (uHasBump > 0.5 && ndl > -0.05) {
              float du = 1.0 / uTexSize.x;
              float dv = 1.0 / uTexSize.y;
              float bR = texture2D(uDataTex, vec2(fract(u + du), v)).g;
              float bD = texture2D(uDataTex, vec2(u, min(0.9995, v + dv))).g;
              float dx = (bR - dataSample.g) * 3.57;
              float dy = (bD - dataSample.g) * 3.57;
              ndl += dx * uLightDir.x + dy * uLightDir.y;
            }
          }

          float diff = max(0.0, ndl);
          float lightBoost = uIsEarth > 0.5 ? diff * (1.16 - 0.16 * diff) : diff * (1.06 - 0.06 * diff);
          float light = uAmbient + (1.0 - uAmbient) * lightBoost;

          if (uIsEarth > 0.5) {
            float cu = fract((lon - uCloudSpin) * INV_TWO_PI + 0.5);
            float cloudAmt = texture2D(uDataTex, vec2(cu, v)).b;
            float isOcean = step(0.5, dataSample.r);

            vec3 col = baseCol * light;

            if (isOcean > 0.5 && ndl > 0.04) {
              float ndh = max(0.0, dot(vec3(nx, ny, nz), uHalfDir));
              float sp = ndh * ndh; sp *= sp; sp *= sp; sp *= sp; sp *= sp;
              float specPow = uIsRealPhoto > 0.5 ? (sp * ndh * ndh * 0.95) : (sp * 1.15);
              float spec = specPow * (1.0 - cloudAmt * 0.85) * min(1.0, ndl * 2.5);
              col += spec * vec3(215.0 / 255.0, 232.0 / 255.0, 1.0);
            }

            if (cloudAmt > 0.04) {
              float cd = max(0.0, ndl + 0.06);
              float clight = uAmbient + (1.0 - uAmbient) * min(1.0, cd * (1.24 - 0.24 * cd));
              float ca = cloudAmt * (uIsRealPhoto > 0.5 ? 0.78 : 0.88);
              vec3 cloudCol = vec3(244.0 / 255.0, 248.0 / 255.0, 1.0) * clight;
              col = mix(col, cloudCol, ca);
            }

            if (ndl > -0.14 && ndl < 0.22) {
              float dusk = sin(((ndl + 0.14) / 0.36) * 3.14159265);
              float duskStr = (uIsRealPhoto > 0.5 ? 28.0 : 34.0) / 255.0;
              col.r += dusk * duskStr * (1.0 - cloudAmt * 0.3);
              col.g += dusk * (12.0 / 255.0) * (1.0 - cloudAmt * 0.3);
            }

            if (uCityFade > 0.02 && ndl < 0.12) {
              vec4 nightSample = texture2D(uNightTex, vec2(u, v));
              if (nightSample.a > 0.07) {
                float nightMask = clamp((0.12 - ndl) / 0.28, 0.0, 1.0);
                float fade = nightMask * uCityFade * (1.0 - cloudAmt * 0.55);
                if (uIsRealPhoto > 0.5) {
                  col += nightSample.rgb * fade * vec3(1.18, 1.08, 0.92);
                } else {
                  col += nightSample.rgb * fade;
                }
              }
            }

            float omz = 1.0 - nz;
            float fresnel = omz * omz * omz * (1.08 - 0.08 * omz);
            float atmoLit = clamp(ndl * 1.45 + 0.38, 0.08, 1.0);
            col += fresnel * atmoLit * vec3(62.0 / 255.0, 146.0 / 255.0, 246.0 / 255.0);

            gl_FragColor = vec4(clamp(col, 0.0, 1.0), edgeAA);
          } else {
            float omz = 1.0 - nz;
            float fresnel = (omz * omz * omz) * max(0.0, ndl * 1.1 + 0.22);
            vec3 col = baseCol * light + fresnel * uAtmoColor * 0.42;
            gl_FragColor = vec4(clamp(col, 0.0, 1.0), edgeAA);
          }
        }
      `;

      const vs = compileGlShader(gl, gl.VERTEX_SHADER, vsSrc);
      const fs = compileGlShader(gl, gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) {
        hyperGl.disabled = true;
        return false;
      }

      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        hyperGl.disabled = true;
        return false;
      }

      const quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const aPos = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      gl.useProgram(prog);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.SCISSOR_TEST);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

      const anisoExt = gl.getExtension("EXT_texture_filter_anisotropic") ||
                       gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic") ||
                       gl.getExtension("MOZ_EXT_texture_filter_anisotropic");

      hyperGl.canvas = glCanvas;
      hyperGl.gl = gl;
      hyperGl.program = prog;
      hyperGl.anisoExt = anisoExt;
      hyperGl.maxAniso = anisoExt ? Math.min(8, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 4) : 1;
      hyperGl.maxTexSize = Math.min(1400, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 1024);
      hyperGl.uniforms = {
        uDayTex:      gl.getUniformLocation(prog, "uDayTex"),
        uNightTex:    gl.getUniformLocation(prog, "uNightTex"),
        uDataTex:     gl.getUniformLocation(prog, "uDataTex"),
        uTexSize:     gl.getUniformLocation(prog, "uTexSize"),
        uCosT:        gl.getUniformLocation(prog, "uCosT"),
        uSinT:        gl.getUniformLocation(prog, "uSinT"),
        uSpin:        gl.getUniformLocation(prog, "uSpin"),
        uCloudSpin:   gl.getUniformLocation(prog, "uCloudSpin"),
        uLightDir:    gl.getUniformLocation(prog, "uLightDir"),
        uHalfDir:     gl.getUniformLocation(prog, "uHalfDir"),
        uIsEarth:     gl.getUniformLocation(prog, "uIsEarth"),
        uIsSun:       gl.getUniformLocation(prog, "uIsSun"),
        uIsRealPhoto: gl.getUniformLocation(prog, "uIsRealPhoto"),
        uAmbient:     gl.getUniformLocation(prog, "uAmbient"),
        uCityFade:    gl.getUniformLocation(prog, "uCityFade"),
        uHasBump:     gl.getUniformLocation(prog, "uHasBump"),
        uAtmoColor:   gl.getUniformLocation(prog, "uAtmoColor")
      };

      gl.uniform1i(hyperGl.uniforms.uDayTex, 0);
      gl.uniform1i(hyperGl.uniforms.uNightTex, 1);
      gl.uniform1i(hyperGl.uniforms.uDataTex, 2);

      glCanvas.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        hyperGl.ready = false;
        hyperGl.texCache = {};
        hyperGl.disabled = true;
      }, false);
      glCanvas.addEventListener("webglcontextrestored", () => {
        hyperGl.disabled = false;
        hyperGl.ready = false;
        hyperGl.texCache = {};
      }, false);

      hyperGl.ready = true;
      return true;
    } catch (_) {
      hyperGl.disabled = true;
      return false;
    }
  }

  function uploadGlRgbaTex(gl, texObj, data, W, H) {
    const pot = isPowerOfTwo(W) && isPowerOfTwo(H);
    gl.bindTexture(gl.TEXTURE_2D, texObj);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, pot ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (pot) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      if (hyperGl.anisoExt) {
        gl.texParameterf(gl.TEXTURE_2D, hyperGl.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, hyperGl.maxAniso);
      }
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
  }

  function getHyperGlEntry(name, tex) {
    const gl = hyperGl.gl;
    const cached = hyperGl.texCache[name];
    if (cached && cached.rgbaRef === tex.rgba && cached.isRealPhoto === !!tex.isRealPhoto) {
      return cached;
    }
    if (cached) {
      if (cached.day) gl.deleteTexture(cached.day);
      if (cached.night) gl.deleteTexture(cached.night);
      if (cached.data) gl.deleteTexture(cached.data);
    }

    const { W, H, rgba, oceanMask, clouds, cities, nightRgb, bump, isRealPhoto } = tex;
    const entry = {
      rgbaRef: rgba,
      isRealPhoto: !!isRealPhoto,
      W,
      H,
      hasBump: !!bump,
      day: gl.createTexture(),
      night: null,
      data: null
    };

    uploadGlRgbaTex(gl, entry.day, rgba, W, H);

    if (name === "Earth") {
      let nightPacked = tex.nightPacked;
      let dataPacked = tex.dataPacked;
      if (!nightPacked || !dataPacked) {
        const n = W * H;
        nightPacked = new Uint8Array(n * 4);
        dataPacked = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) {
          const p4 = i * 4;
          const c = cities ? cities[i] : 0;
          if (nightRgb) {
            const n3 = i * 3;
            nightPacked[p4]     = nightRgb[n3];
            nightPacked[p4 + 1] = nightRgb[n3 + 1];
            nightPacked[p4 + 2] = nightRgb[n3 + 2];
          } else {
            const g = c / 255;
            nightPacked[p4]     = Math.round(g * 255);
            nightPacked[p4 + 1] = Math.round(g * 188);
            nightPacked[p4 + 2] = Math.round(g * 82);
          }
          nightPacked[p4 + 3] = c;

          dataPacked[p4]     = oceanMask ? oceanMask[i] : 0;
          dataPacked[p4 + 1] = bump ? bump[i] : 128;
          dataPacked[p4 + 2] = clouds ? clouds[i] : 0;
          dataPacked[p4 + 3] = 255;
        }
      }
      entry.night = gl.createTexture();
      entry.data = gl.createTexture();
      uploadGlRgbaTex(gl, entry.night, nightPacked, W, H);
      uploadGlRgbaTex(gl, entry.data, dataPacked, W, H);
    }

    hyperGl.texCache[name] = entry;
    return entry;
  }

  function drawHyperGlSphere(name, tex, cx0, cy0, radius, sunDirAngle, spinRad, opts) {
    if (!initHyperGl()) return false;
    const gl = hyperGl.gl;
    const u = hyperGl.uniforms;
    const isEarth = name === "Earth";
    const isSun = name === "Sun";
    const tiltRad = opts.tiltRad || 0;
    const cloudSpin = opts.cloudSpin !== undefined ? opts.cloudSpin : spinRad * 1.16;
    const cityFade = opts.cityFade !== undefined ? opts.cityFade : (isEarth ? 1 : 0);

    // Full crisp native DPR resolution on GPU (no transition downscaling needed)
    const glDprCap = (typeof state !== "undefined" && state.renderQuality === "ultra") ? 3 : 2;
    const targetPx = Math.round(radius * 2 * Math.min(dpr, glDprCap));
    const pxSize = Math.max(8, Math.min(hyperGl.maxTexSize, targetPx));

    // Grow-only high-water-mark backbuffer avoids reallocation stalls between planets/zooms
    const glCanvas = hyperGl.canvas;
    if (glCanvas.width < pxSize || glCanvas.height < pxSize) {
      const nextSize = Math.min(hyperGl.maxTexSize, Math.max(512, Math.ceil(pxSize / 128) * 128));
      glCanvas.width = nextSize;
      glCanvas.height = nextSize;
    }

    const entry = getHyperGlEntry(name, tex);

    const lxRaw = Math.cos(sunDirAngle);
    const lyRaw = Math.sin(sunDirAngle);
    const lzRaw = isEarth ? 0.24 : 0.28;
    const lLen = Math.hypot(lxRaw, lyRaw, lzRaw);
    const lx = lxRaw / lLen, ly = lyRaw / lLen, lz = lzRaw / lLen;
    const hx = lx, hy = ly, hz = lz + 1;
    const hLen = Math.hypot(hx, hy, hz);

    let ar = 0, ag = 0, ab = 0;
    if (name === "Venus")        { ar = 255/255; ag = 214/255; ab = 132/255; }
    else if (name === "Mars")    { ar = 240/255; ag = 148/255; ab = 102/255; }
    else if (name === "Jupiter") { ar = 236/255; ag = 204/255; ab = 164/255; }
    else if (name === "Saturn")  { ar = 238/255; ag = 220/255; ab = 172/255; }
    else if (name === "Uranus")  { ar = 152/255; ag = 236/255; ab = 244/255; }
    else if (name === "Neptune") { ar = 96/255;  ag = 168/255; ab = 255/255; }

    const ambient = isEarth ? (tex.isRealPhoto ? 0.055 : 0.045) : (name === "Moon" || name === "Mercury" ? 0.03 : 0.06);

    // Clear a 4px transparent safety gutter outside pxSize so high-quality drawImage
    // smoothing never samples stale pixels left over from a larger previous planet/Sun.
    const clearW = Math.min(glCanvas.width, pxSize + 4);
    const clearH = Math.min(glCanvas.height, pxSize + 4);
    gl.viewport(0, 0, pxSize, pxSize);
    gl.scissor(0, 0, clearW, clearH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.scissor(0, 0, pxSize, pxSize);

    gl.useProgram(hyperGl.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, entry.day);
    if (isEarth) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, entry.night);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, entry.data);
    } else {
      // Bind day texture as harmless placeholder so WebGL never warns about unbound samplers
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, entry.day);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, entry.day);
    }

    gl.uniform2f(u.uTexSize, entry.W, entry.H);
    gl.uniform1f(u.uCosT, Math.cos(tiltRad));
    gl.uniform1f(u.uSinT, Math.sin(tiltRad));
    gl.uniform1f(u.uSpin, spinRad);
    gl.uniform1f(u.uCloudSpin, cloudSpin);
    gl.uniform3f(u.uLightDir, lx, ly, lz);
    gl.uniform3f(u.uHalfDir, hx / hLen, hy / hLen, hz / hLen);
    gl.uniform1f(u.uIsEarth, isEarth ? 1 : 0);
    gl.uniform1f(u.uIsSun, isSun ? 1 : 0);
    gl.uniform1f(u.uIsRealPhoto, tex.isRealPhoto ? 1 : 0);
    gl.uniform1f(u.uAmbient, ambient);
    gl.uniform1f(u.uCityFade, cityFade);
    gl.uniform1f(u.uHasBump, entry.hasBump ? 1 : 0);
    gl.uniform3f(u.uAtmoColor, ar, ag, ab);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const sy = glCanvas.height - pxSize;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(glCanvas, 0, sy, pxSize, pxSize, cx0 - radius, cy0 - radius, radius * 2, radius * 2);
    ctx.restore();
    return true;
  }

  function drawHyperRealSphere(name, cx0, cy0, radius, sunDirAngle, spinRad, opts = {}) {
    if (radius < 1.2) return;
    const tex = getHyperTex(name);
    if (!hyperGl.disabled && drawHyperGlSphere(name, tex, cx0, cy0, radius, sunDirAngle, spinRad, opts)) {
      return;
    }
    const { W, H, rgba, oceanMask, clouds, cities, nightRgb, bump, isRealPhoto } = tex;
    const isEarth = name === "Earth";
    const isSun = name === "Sun";
    const tiltRad = opts.tiltRad || 0;
    const cosT = Math.cos(tiltRad), sinT = Math.sin(tiltRad);
    const cloudSpin = opts.cloudSpin !== undefined ? opts.cloudSpin : spinRad * 1.16;

    const isMovingFast =
      (typeof viewTransition !== "undefined" && viewTransition.active) ||
      (typeof startupState !== "undefined" && (startupState.recenterStartMs > 0 || startupState.running)) ||
      (typeof viewSettle !== "undefined" && viewSettle.active && viewSettle.view === "earth");
    const resScale = isEarth ? Math.min(dpr, isMovingFast ? 2 : 3) : Math.min(dpr, 2);
    const maxRes = isEarth ? (isMovingFast ? 340 : (isRealPhoto ? 640 : 480)) : 256;
    const pxSize = Math.max(8, Math.min(maxRes, Math.round(radius * 2 * resScale)));
    const useHeroCache = isEarth && pxSize >= 120;
    const cityFade = opts.cityFade !== undefined ? opts.cityFade : (isEarth ? 1 : 0);

    if (useHeroCache) {
      const k = `${isRealPhoto ? 1 : 0}|${pxSize}|${Math.round(sunDirAngle * 300)}|${Math.round(spinRad * 320)}|${Math.round(cloudSpin * 240)}|${Math.round(tiltRad * 300)}|${Math.round(cityFade * 40)}`;
      if (hyperEarthCacheKey === k && hyperEarthCacheCanvas.width === pxSize) {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(hyperEarthCacheCanvas, cx0 - radius, cy0 - radius, radius * 2, radius * 2);
        ctx.restore();
        return;
      }
      hyperEarthCacheKey = k;
      if (hyperEarthCacheCanvas.width !== pxSize || hyperEarthCacheCanvas.height !== pxSize) {
        hyperEarthCacheCanvas.width = pxSize;
        hyperEarthCacheCanvas.height = pxSize;
        hyperEarthCacheImg = hyperEarthCacheCtx.createImageData(pxSize, pxSize);
      } else if (!hyperEarthCacheImg) {
        hyperEarthCacheImg = hyperEarthCacheCtx.createImageData(pxSize, pxSize);
      }
    } else if (hyperBufCanvas.width !== pxSize || hyperBufCanvas.height !== pxSize) {
      hyperBufCanvas.width = pxSize;
      hyperBufCanvas.height = pxSize;
      hyperBufImg = hyperBufCtx.createImageData(pxSize, pxSize);
    } else if (!hyperBufImg) {
      hyperBufImg = hyperBufCtx.createImageData(pxSize, pxSize);
    }
    const targetCanvas = useHeroCache ? hyperEarthCacheCanvas : hyperBufCanvas;
    const targetCtx = useHeroCache ? hyperEarthCacheCtx : hyperBufCtx;
    const img = useHeroCache ? hyperEarthCacheImg : hyperBufImg;
    const out = img.data;

    const lxRaw = Math.cos(sunDirAngle);
    const lyRaw = Math.sin(sunDirAngle);
    const lzRaw = isEarth ? 0.24 : 0.28;
    const lLen = Math.hypot(lxRaw, lyRaw, lzRaw);
    const lx = lxRaw / lLen, ly = lyRaw / lLen, lz = lzRaw / lLen;

    const hx = lx, hy = ly, hz = lz + 1;
    const hLen = Math.hypot(hx, hy, hz);
    const hnx = hx / hLen, hny = hy / hLen, hnz = hz / hLen;

    const invR = 2 / pxSize;
    const twoPi = Math.PI * 2;
    const invTwoPi = 1 / twoPi;
    const invPi = 1 / Math.PI;
    for (let py = 0; py < pxSize; py++) {
      const ny = (py + 0.5) * invR - 1;
      const ny2 = ny * ny;
      for (let px = 0; px < pxSize; px++) {
        const nx = (px + 0.5) * invR - 1;
        const r2 = nx * nx + ny2;
        if (r2 > 1.0) continue;

        const nz = Math.sqrt(1 - r2);
        const oIdx = (py * pxSize + px) * 4;
        const edgeAA = r2 > 0.96 ? Math.min(1, (1 - Math.sqrt(r2)) / 0.022) : 1;

        const rx =  nx * cosT + ny * sinT;
        const ry = -nx * sinT + ny * cosT;
        const lon = Math.atan2(rx, nz);
        const lat = Math.asin(Math.max(-1, Math.min(1, -ry)));

        const uRaw = ((lon - spinRad) * invTwoPi + 0.5) % 1;
        const u = uRaw < 0 ? uRaw + 1 : uRaw;
        const v = Math.max(0, Math.min(0.9999, 0.5 - lat * invPi));

        const fx = u * W;
        const fy = v * H;
        const tx = Math.min(W - 1, fx | 0);
        const ty = Math.min(H - 1, fy | 0);
        const tIdx = ty * W + tx;
        const p4 = tIdx * 4;

        let cr, cg, cb;
        if (isEarth && pxSize >= 80) {
          const tx1 = tx + 1 < W ? tx + 1 : 0;
          const ty1 = ty + 1 < H ? ty + 1 : H - 1;
          const wx = fx - tx, wy = fy - ty;
          const iw = 1 - wx, ih = 1 - wy;
          const p01 = (ty * W + tx1) * 4;
          const p10 = (ty1 * W + tx) * 4;
          const p11 = (ty1 * W + tx1) * 4;
          const w00 = iw * ih, w01 = wx * ih, w10 = iw * wy, w11 = wx * wy;
          cr = rgba[p4]     * w00 + rgba[p01]     * w01 + rgba[p10]     * w10 + rgba[p11]     * w11;
          cg = rgba[p4 + 1] * w00 + rgba[p01 + 1] * w01 + rgba[p10 + 1] * w10 + rgba[p11 + 1] * w11;
          cb = rgba[p4 + 2] * w00 + rgba[p01 + 2] * w01 + rgba[p10 + 2] * w10 + rgba[p11 + 2] * w11;
        } else {
          cr = rgba[p4]; cg = rgba[p4 + 1]; cb = rgba[p4 + 2];
        }

        if (isSun) {
          const mu = nz;
          const sqrtMu = Math.sqrt(mu);
          const ld = 0.42 + 0.58 * (sqrtMu * 0.7 + mu * 0.3);
          const om = 1 - mu;
          const rimHeat = om * om;
          cr = hClamp(cr * ld + rimHeat * 58);
          cg = hClamp(cg * ld * (1 - rimHeat * 0.25));
          cb = hClamp(cb * mu * (0.65 + 0.35 * sqrtMu));
          out[oIdx] = cr; out[oIdx + 1] = cg; out[oIdx + 2] = cb; out[oIdx + 3] = (255 * edgeAA) | 0;
          continue;
        }

        let ndl = nx * lx + ny * ly + nz * lz;
        // Real 3D elevation bump relief shading on mountains (Himalayas, Andes, Rockies, Alps)
        if (isEarth && bump && ndl > -0.05) {
          const txR = tx + 1 < W ? tx + 1 : 0;
          const tyD = ty + 1 < H ? ty + 1 : H - 1;
          const dx = (bump[ty * W + txR] - bump[tIdx]) * 0.014;
          const dy = (bump[tyD * W + tx]  - bump[tIdx]) * 0.014;
          ndl += (dx * lx + dy * ly);
        }
        const ambient = isEarth ? (isRealPhoto ? 0.055 : 0.045) : (name === "Moon" || name === "Mercury" ? 0.03 : 0.06);
        const diff = Math.max(0, ndl);
        const light = ambient + (1 - ambient) * (isEarth ? diff * (1.16 - 0.16 * diff) : diff * (1.06 - 0.06 * diff));

        if (isEarth) {
          const cuRaw = ((lon - cloudSpin) * invTwoPi + 0.5) % 1;
          const cu = cuRaw < 0 ? cuRaw + 1 : cuRaw;
          const cTx = Math.min(W - 1, (cu * W) | 0);
          const cloudAmt = clouds[ty * W + cTx] / 255;

          const isOcean = oceanMask[tIdx] > 128;
          let rr = cr * light;
          let gg = cg * light;
          let bb = cb * light;

          if (isOcean && ndl > 0.04) {
            const ndh = Math.max(0, nx * hnx + ny * hny + nz * hnz);
            let sp = ndh * ndh; sp *= sp; sp *= sp; sp *= sp; sp *= sp;
            const spec = (isRealPhoto ? sp * ndh * ndh * 0.95 : sp * 1.15) * (1 - cloudAmt * 0.85) * Math.min(1, ndl * 2.5);
            rr += spec * 215;
            gg += spec * 232;
            bb += spec * 255;
          }

          if (cloudAmt > 0.04) {
            const cd = Math.max(0, ndl + 0.06);
            const clight = ambient + (1 - ambient) * Math.min(1, cd * (1.24 - 0.24 * cd));
            const ca = cloudAmt * (isRealPhoto ? 0.78 : 0.88);
            rr = hLerp(rr, 244 * clight, ca);
            gg = hLerp(gg, 248 * clight, ca);
            bb = hLerp(bb, 255 * clight, ca);
          }

          if (ndl > -0.14 && ndl < 0.22) {
            const dusk = Math.sin(((ndl + 0.14) / 0.36) * Math.PI);
            rr += dusk * (isRealPhoto ? 28 : 34) * (1 - cloudAmt * 0.3);
            gg += dusk * 12 * (1 - cloudAmt * 0.3);
          }

          if (cityFade > 0.02 && ndl < 0.12 && cities[tIdx] > 18) {
            const nightMask = Math.max(0, Math.min(1, (0.12 - ndl) / 0.28));
            const fade = nightMask * cityFade * (1 - cloudAmt * 0.55);
            if (nightRgb) {
              const n3 = tIdx * 3;
              rr += nightRgb[n3]     * fade * 1.18;
              gg += nightRgb[n3 + 1] * fade * 1.08;
              bb += nightRgb[n3 + 2] * fade * 0.92;
            } else {
              const glow = (cities[tIdx] / 255) * fade;
              rr += glow * 255;
              gg += glow * 188;
              bb += glow * 82;
            }
          }

          const omz = 1 - nz;
          const fresnel = omz * omz * omz * (1.08 - 0.08 * omz);
          const atmoLit = Math.max(0.08, Math.min(1, ndl * 1.45 + 0.38));
          rr += fresnel * 62 * atmoLit;
          gg += fresnel * 146 * atmoLit;
          bb += fresnel * 246 * atmoLit;

          out[oIdx] = hClamp(rr);
          out[oIdx + 1] = hClamp(gg);
          out[oIdx + 2] = hClamp(bb);
          out[oIdx + 3] = Math.round(255 * edgeAA);
        } else {
          const omz = 1 - nz;
          const fresnel = (omz * omz * omz) * Math.max(0, ndl * 1.1 + 0.22);
          let ar = 0, ag = 0, ab = 0;
          if (name === "Venus")   { ar = 255; ag = 214; ab = 132; }
          else if (name === "Mars")    { ar = 240; ag = 148; ab = 102; }
          else if (name === "Jupiter") { ar = 236; ag = 204; ab = 164; }
          else if (name === "Saturn")  { ar = 238; ag = 220; ab = 172; }
          else if (name === "Uranus")  { ar = 152; ag = 236; ab = 244; }
          else if (name === "Neptune") { ar = 96;  ag = 168; ab = 255; }

          out[oIdx]     = hClamp(cr * light + fresnel * ar * 0.42);
          out[oIdx + 1] = hClamp(cg * light + fresnel * ag * 0.42);
          out[oIdx + 2] = hClamp(cb * light + fresnel * ab * 0.42);
          out[oIdx + 3] = Math.round(255 * edgeAA);
        }
      }
    }

    targetCtx.putImageData(img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(targetCanvas, cx0 - radius, cy0 - radius, radius * 2, radius * 2);
    ctx.restore();
  }

  function drawHyperRealSun(nowSec, sunR) {
    const pulse = 1 + 0.025 * Math.sin(nowSec * 0.9);
    const coronaR = Math.max(sunR * 3.2, baseRadius * 0.68) * pulse;
    const halo = ctx.createRadialGradient(cx, cy, sunR * 0.72, cx, cy, coronaR);
    halo.addColorStop(0, "rgba(255, 236, 178, 0.72)");
    halo.addColorStop(0.14, "rgba(255, 168, 56, 0.34)");
    halo.addColorStop(0.36, "rgba(222, 92, 22, 0.11)");
    halo.addColorStop(0.68, "rgba(160, 48, 10, 0.03)");
    halo.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.beginPath();
    ctx.arc(cx, cy, coronaR, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(nowSec * 0.035);
    for (let i = 0; i < 8; i++) {
      ctx.save();
      ctx.rotate((i / 8) * Math.PI * 2);
      const len = sunR * (1.85 + 0.38 * Math.sin(nowSec * 0.55 + i * 2.1));
      const sg = ctx.createLinearGradient(sunR * 0.85, 0, len, 0);
      sg.addColorStop(0, "rgba(255, 206, 118, 0.22)");
      sg.addColorStop(1, "rgba(255, 110, 28, 0)");
      ctx.beginPath();
      ctx.ellipse(sunR * 1.15, 0, len * 0.52, sunR * (0.14 + (i % 3) * 0.04), 0, 0, Math.PI * 2);
      ctx.fillStyle = sg;
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    drawHyperRealSphere("Sun", cx, cy, sunR, -Math.PI * 0.5, nowSec * 0.045);

    ctx.beginPath();
    ctx.arc(cx, cy, sunR * 1.01, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 178, 72, 0.52)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  function drawHyperRealEarth(ex, ey, er, sunDirAngle, spin, nowSec, opts = {}) {
    const outerR = er * (opts.haloScale || 1.38);
    const atmo = ctx.createRadialGradient(ex, ey, er * 0.88, ex, ey, outerR);
    atmo.addColorStop(0, "rgba(92, 178, 255, 0.42)");
    atmo.addColorStop(0.38, "rgba(48, 128, 232, 0.14)");
    atmo.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.beginPath();
    ctx.arc(ex, ey, outerR, 0, Math.PI * 2);
    ctx.fillStyle = atmo;
    ctx.fill();

    if (opts.showAxis !== false) {
      const axLen = er * (opts.axisScale || 1.28);
      const axX = Math.sin(AXIAL_TILT_RAD);
      const axY = -Math.cos(AXIAL_TILT_RAD);
      ctx.beginPath();
      ctx.moveTo(ex - axX * axLen, ey - axY * axLen);
      ctx.lineTo(ex + axX * axLen, ey + axY * axLen);
      ctx.strokeStyle = "rgba(210, 228, 255, 0.3)";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    drawHyperRealSphere("Earth", ex, ey, er, sunDirAngle, spin, {
      tiltRad: AXIAL_TILT_RAD * (opts.tiltFactor !== undefined ? opts.tiltFactor : 0.52),
      cloudSpin: spin * 1.15 + nowSec * 0.008,
      cityFade: opts.cityFade !== undefined ? opts.cityFade : 1
    });
  }

  function drawHyperSaturnRings(px, py, pSize, sunAng, half) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-0.42);
    const startA = half === "back" ? Math.PI : 0;
    const endA   = half === "back" ? Math.PI * 2 : Math.PI;
    const bands = [
      { r: 1.38, w: 0.16, col: "rgba(186, 168, 134, 0.32)" },
      { r: 1.66, w: 0.30, col: "rgba(232, 212, 168, 0.78)" },
      { r: 1.88, w: 0.08, col: "rgba(12, 10, 14, 0.72)" },
      { r: 2.12, w: 0.24, col: "rgba(214, 194, 152, 0.64)" },
      { r: 2.34, w: 0.05, col: "rgba(222, 206, 174, 0.36)" }
    ];
    for (const b of bands) {
      ctx.beginPath();
      ctx.ellipse(0, 0, pSize * b.r, pSize * b.r * 0.29, 0, startA, endA);
      ctx.strokeStyle = b.col;
      ctx.lineWidth = Math.max(1.0, pSize * b.w);
      ctx.stroke();
    }
    if (half === "back") {
      ctx.beginPath();
      ctx.ellipse(0, 0, pSize * 2.25, pSize * 0.65, 0, Math.PI, Math.PI * 2);
      const sh = ctx.createLinearGradient(0, -pSize * 0.7, 0, 0);
      sh.addColorStop(0, "rgba(0,0,0,0.52)");
      sh.addColorStop(1, "rgba(0,0,0,0)");
      ctx.strokeStyle = sh;
      ctx.lineWidth = pSize * 0.9;
      ctx.stroke();
    }
    ctx.restore();
  }
  // ==================== END HYPER REALISM ENGINE ====================

  function drawSun(nowSec) {
    const sunR = Math.max(18, Math.min(30, baseRadius * 0.125));
    if (state.theme === "hyperreal") { drawHyperRealSun(nowSec, sunR); return; }

    if (state.theme === "simple") {
      // Clean minimalist amber solar disc on light porcelain
      ctx.beginPath();
      ctx.arc(cx, cy, sunR * 1.48, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(217, 119, 36, 0.11)";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, sunR, 0, Math.PI * 2);
      ctx.fillStyle = "#d97724";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx - sunR * 0.18, cy - sunR * 0.18, sunR * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 244, 224, 0.42)";
      ctx.fill();
      return;
    }

    if (state.theme === "amoled") {
      // Crisp minimalist solar disc on pure black
      ctx.beginPath();
      ctx.arc(cx, cy, sunR * 1.45, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(245, 185, 81, 0.12)";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, sunR, 0, Math.PI * 2);
      ctx.fillStyle = "#f5b951";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx - sunR * 0.18, cy - sunR * 0.18, sunR * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 248, 220, 0.45)";
      ctx.fill();
      return;
    }

    if (state.theme === "surreal") {
      // Deep multi-layer solar corona + volumetric streamers
      const pulse = 1 + 0.035 * Math.sin(nowSec * 1.1);
      const halo = ctx.createRadialGradient(cx, cy, sunR * 0.6, cx, cy, baseRadius * 0.62 * pulse);
      halo.addColorStop(0, "rgba(255, 228, 152, 0.56)");
      halo.addColorStop(0.16, "rgba(255, 164, 58, 0.28)");
      halo.addColorStop(0.42, "rgba(218, 92, 24, 0.09)");
      halo.addColorStop(1, "rgba(180, 60, 12, 0)");
      ctx.beginPath();
      ctx.arc(cx, cy, baseRadius * 0.62 * pulse, 0, Math.PI * 2);
      ctx.fillStyle = halo;
      ctx.fill();

      // Subtle rotating corona flares
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(nowSec * 0.06);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        const flareGrad = ctx.createLinearGradient(sunR * 0.9, 0, sunR * 2.4, 0);
        flareGrad.addColorStop(0, "rgba(255, 198, 102, 0.26)");
        flareGrad.addColorStop(1, "rgba(255, 120, 32, 0)");
        ctx.beginPath();
        ctx.ellipse(sunR * 1.4, 0, sunR * 1.1, sunR * 0.22, 0, 0, Math.PI * 2);
        ctx.fillStyle = flareGrad;
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();

      // Lifelike photosphere with procedural granulation
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, sunR * 1.1, 0, Math.PI * 2);
      ctx.clip();

      const coreGrad = ctx.createRadialGradient(cx, cy, sunR * 0.08, cx, cy, sunR * 1.12);
      coreGrad.addColorStop(0, "#fffdf0");
      coreGrad.addColorStop(0.48, "#ffd46a");
      coreGrad.addColorStop(0.82, "#f07c22");
      coreGrad.addColorStop(1, "#b83b0e");
      ctx.fillStyle = coreGrad;
      ctx.fillRect(cx - sunR * 1.2, cy - sunR * 1.2, sunR * 2.4, sunR * 2.4);

      // Animated granulation cells
      for (let i = 0; i < 18; i++) {
        const ang = i * 2.39996 + nowSec * 0.08 * (i % 2 === 0 ? 1 : -0.6);
        const rad = ((i * 19) % 100) / 100 * sunR * 0.86;
        const gx = cx + Math.cos(ang) * rad;
        const gy = cy + Math.sin(ang) * rad;
        const gr = sunR * (0.12 + (i % 4) * 0.045);
        const cg = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        if (i % 3 === 0) {
          cg.addColorStop(0, "rgba(255, 250, 210, 0.36)");
          cg.addColorStop(1, "rgba(255, 200, 90, 0)");
        } else {
          cg.addColorStop(0, "rgba(182, 58, 12, 0.28)");
          cg.addColorStop(1, "rgba(182, 58, 12, 0)");
        }
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Chromosphere bright limb
      ctx.beginPath();
      ctx.arc(cx, cy, sunR * 1.11, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 218, 140, 0.45)";
      ctx.lineWidth = 1.6;
      ctx.stroke();
      return;
    }

    // Default Observatory theme
    const pulse = 1 + 0.03 * Math.sin(nowSec * 1.4);
    const outerGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, baseRadius * 0.44 * pulse);
    outerGrad.addColorStop(0, "rgba(255, 214, 118, 0.34)");
    outerGrad.addColorStop(0.28, "rgba(246, 178, 70, 0.14)");
    outerGrad.addColorStop(0.65, "rgba(242, 140, 48, 0.03)");
    outerGrad.addColorStop(1, "rgba(242, 140, 48, 0)");
    ctx.beginPath();
    ctx.arc(cx, cy, baseRadius * 0.44 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = outerGrad;
    ctx.fill();

    const discGrad = ctx.createRadialGradient(
      cx - sunR * 0.25, cy - sunR * 0.25, sunR * 0.1,
      cx, cy, sunR
    );
    discGrad.addColorStop(0, "#fff8dc");
    discGrad.addColorStop(0.55, "#f8cb5e");
    discGrad.addColorStop(1, "#e6942d");
    ctx.beginPath();
    ctx.arc(cx, cy, sunR, 0, Math.PI * 2);
    ctx.fillStyle = discGrad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, sunR + 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 232, 165, 0.22)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawOrbitPath() {
    const total = daysInYear(state.year);
    const step = 2;

    if (!skipEarthOrbitInViews) {
      // Subtle orbit track
      ctx.beginPath();
      for (let d = 0; d <= total; d += step) {
        const ms = Date.UTC(state.year, 0, 1) + d * 86400000;
        const p = orbitPointFromMs(ms);
        if (d === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.strokeStyle = state.theme === "simple"
        ? "rgba(24, 26, 32, 0.14)"
        : (state.theme === "amoled" ? "rgba(255, 255, 255, 0.15)" : (state.theme === "surreal" ? "rgba(195, 214, 245, 0.18)" : "rgba(180, 200, 232, 0.16)"));
      ctx.lineWidth = (state.theme === "simple" || state.theme === "amoled") ? 1.5 : 1.25;
      ctx.stroke();

      // Swept year progress arc (Jan 1 -> current date)
      ctx.beginPath();
      const current = Math.max(0, Math.min(total, state.doyFloat));
      const sweepSteps = Math.max(2, Math.ceil(current));
      for (let i = 0; i <= sweepSteps; i++) {
        const d = (i / sweepSteps) * current;
        const ms = Date.UTC(state.year, 0, 1) + d * 86400000;
        const p = orbitPointFromMs(ms);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = state.theme === "simple"
        ? "#2f6690"
        : (state.theme === "amoled" ? "#7ab8ff" : (state.theme === "surreal" ? "rgba(116, 192, 255, 0.72)" : "rgba(94, 168, 239, 0.62)"));
      ctx.lineWidth = (state.theme === "simple" || state.theme === "amoled") ? 2.6 : 2.2;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Subtle month boundary ticks & labels
    ctx.font = "500 10px 'Google Sans', -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let m = 0; m < 12; m++) {
      const ms = Date.UTC(state.year, m, 1);
      const s = getSolarStateAtMs(ms);
      const p = orbitPoint(s);
      const dirX = Math.cos(s.screenAngle);
      const dirY = Math.sin(s.screenAngle);

      ctx.beginPath();
      ctx.moveTo(p.x - dirX * 4, p.y - dirY * 4);
      ctx.lineTo(p.x + dirX * 4, p.y + dirY * 4);
      ctx.strokeStyle = state.theme === "simple" ? "rgba(24, 26, 32, 0.22)" : (state.theme === "amoled" ? "rgba(255, 255, 255, 0.24)" : "rgba(210, 224, 245, 0.25)");
      ctx.lineWidth = 1;
      ctx.stroke();

      if (state.showLabels && baseRadius >= 104 && viewTransitionLabelAlpha > 0.02) {
        // Place month labels cleanly INSIDE the orbit ring so they never overlap outer milestones
        const midMs = Date.UTC(state.year, m, 15);
        const midS = getSolarStateAtMs(midMs);
        const midP = orbitPoint(midS);
        const lDist = -Math.max(22, Math.min(30, baseRadius * 0.18));
        const lx = midP.x + Math.cos(midS.screenAngle) * lDist;
        const ly = midP.y + Math.sin(midS.screenAngle) * lDist;

        const curDate = dateFromDayOfYear(state.year, state.doyFloat);
        const isCurMonth = curDate.month === m;
        ctx.save();
        ctx.globalAlpha *= viewTransitionLabelAlpha;
        ctx.font = isCurMonth ? "600 9.5px 'Google Sans', -apple-system, sans-serif" : "500 9px 'Google Sans', -apple-system, sans-serif";
        ctx.fillStyle = state.theme === "simple"
          ? (isCurMonth ? "#181a20" : "rgba(82, 86, 96, 0.56)")
          : (state.theme === "amoled" ? (isCurMonth ? "#ffffff" : "rgba(161, 161, 170, 0.56)") : (isCurMonth ? "rgba(220, 236, 255, 0.95)" : "rgba(130, 148, 174, 0.58)"));
        ctx.fillText(MONTH_SHORT[m].toUpperCase(), lx, ly);
        ctx.restore();
      }
    }
  }

  function drawMilestonesAndEvents() {
    const milestones = getYearMilestones(state.year);

    // Draw subtle dashed cross-axes for solstices & equinoxes
    if (state.showLabels) {
      ctx.save();
      ctx.setLineDash([3, 6]);
      ctx.strokeStyle = state.theme === "simple" ? "rgba(24, 26, 32, 0.07)" : "rgba(255, 255, 255, 0.055)";
      ctx.lineWidth = 1;
      for (const m of milestones) {
        if (m.kind !== "season") continue;
        const p = orbitPointFromMs(m.dt.getTime());
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Milestones
    for (const m of milestones) {
      const p = orbitPointFromMs(m.dt.getTime());
      const rDot = m.kind === "season" ? 4.2 : 3.2;

      ctx.beginPath();
      ctx.arc(p.x, p.y, rDot + 4, 0, Math.PI * 2);
      ctx.fillStyle = state.theme === "simple" ? "#f7f6f2" : (state.theme === "amoled" ? "#000000" : "rgba(10, 14, 22, 0.6)");
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p.x, p.y, rDot, 0, Math.PI * 2);
      ctx.fillStyle = m.color;
      ctx.fill();

      if (state.showLabels && viewTransitionLabelAlpha > 0.02) {
        let lx = p.x;
        let ly = p.y;
        let align = "center";

        // Place each milestone with dedicated side & vertical offset so pairs
        // (Dec Sol. / Perihelion and Jun Sol. / Aphelion) never touch or overlap
        if (m.id === "mar_eq") {
          align = "center";
          lx = p.x;
          ly = p.y - 24;
        } else if (m.id === "sep_eq") {
          align = "center";
          lx = p.x;
          ly = p.y + 24;
        } else if (m.id === "perihelion") {
          align = "left";
          lx = p.x + 18;
          ly = p.y - 22;
        } else if (m.id === "dec_sol") {
          align = "left";
          lx = p.x + 18;
          ly = p.y + 24;
        } else if (m.id === "jun_sol") {
          align = "right";
          lx = p.x - 18;
          ly = p.y - 24;
        } else if (m.id === "aphelion") {
          align = "right";
          lx = p.x - 18;
          ly = p.y + 22;
        }

        // Clamp safely inside canvas bounds with full label width clearance
        ly = Math.max(20, Math.min(height - 20, ly));
        lx = Math.max(align === "right" ? 76 : (align === "center" ? 36 : 12), Math.min(width - (align === "left" ? 76 : (align === "center" ? 36 : 12)), lx));

        ctx.save();
        ctx.globalAlpha *= viewTransitionLabelAlpha;

        // Subtle hairline leader tick connecting dot to label
        ctx.beginPath();
        ctx.moveTo(p.x + Math.cos(m.screenAngle) * (rDot + 2), p.y + Math.sin(m.screenAngle) * (rDot + 2));
        const anchorX = align === "left" ? lx - 5 : (align === "right" ? lx + 5 : lx);
        const anchorY = m.id === "mar_eq" ? ly + 10 : (m.id === "sep_eq" ? ly - 10 : ly);
        ctx.lineTo(anchorX, anchorY);
        ctx.strokeStyle = state.theme === "simple" ? "rgba(24, 26, 32, 0.16)" : "rgba(210, 224, 245, 0.18)";
        ctx.lineWidth = 0.9;
        ctx.stroke();

        ctx.font = "500 10px 'Google Sans', -apple-system, sans-serif";
        ctx.textAlign = align;
        ctx.textBaseline = "middle";
        ctx.fillStyle = state.theme === "simple"
          ? (m.kind === "season" ? "#181a20" : "#525660")
          : (state.theme === "amoled" ? (m.kind === "season" ? "#f4f4f5" : "#a1a1aa") : (m.kind === "season" ? "rgba(228, 236, 250, 0.88)" : "rgba(170, 186, 210, 0.72)"));
        ctx.fillText(m.short, lx, ly - 5);
        ctx.font = "400 9px 'Google Sans', -apple-system, sans-serif";
        ctx.fillStyle = state.theme === "simple" ? "rgba(82, 86, 96, 0.78)" : (state.theme === "amoled" ? "rgba(161, 161, 170, 0.78)" : "rgba(138, 154, 180, 0.68)");
        ctx.fillText(`${MONTH_SHORT[m.month]} ${m.day}`, lx, ly + 6);
        ctx.restore();
      }

    }

    // User events for current year plotted directly on the orbit ring!
    const yearEvents = state.events.filter(ev => ev.date.startsWith(`${state.year}-`));
    for (const ev of yearEvents) {
      const [yy, mm, dd] = ev.date.split("-").map(Number);
      const ms = Date.UTC(yy, mm - 1, dd, 12, 0, 0);
      const p = orbitPointFromMs(ms);
      const angle = getSolarStateAtMs(ms).screenAngle;
      const ex = p.x + Math.cos(angle) * 9;
      const ey = p.y + Math.sin(angle) * 9;

      ctx.beginPath();
      ctx.arc(ex, ey, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = ev.color || "#5ea8ef";
      ctx.fill();
      ctx.strokeStyle = state.theme === "simple" ? "#f7f6f2" : (state.theme === "amoled" ? "#000000" : "#0b0f18");
      ctx.lineWidth = 1.2;
      ctx.stroke();

    }
  }

  function drawSunEarthRay(p) {
    const grad = ctx.createLinearGradient(cx, cy, p.x, p.y);
    if (state.theme === "simple") {
      grad.addColorStop(0, "rgba(217, 119, 36, 0.32)");
      grad.addColorStop(1, "rgba(47, 102, 144, 0.22)");
    } else if (state.theme === "amoled") {
      grad.addColorStop(0, "rgba(245, 185, 81, 0.28)");
      grad.addColorStop(1, "rgba(122, 184, 255, 0.22)");
    } else if (state.theme === "surreal") {
      grad.addColorStop(0, "rgba(255, 212, 118, 0.3)");
      grad.addColorStop(0.65, "rgba(255, 190, 96, 0.09)");
      grad.addColorStop(1, "rgba(110, 190, 255, 0.2)");
    } else {
      grad.addColorStop(0, "rgba(246, 196, 83, 0.22)");
      grad.addColorStop(0.7, "rgba(246, 196, 83, 0.08)");
      grad.addColorStop(1, "rgba(94, 168, 239, 0.16)");
    }
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(p.x, p.y);
    ctx.strokeStyle = grad;
    ctx.lineWidth = (state.theme === "simple" || state.theme === "amoled") ? 1.2 : 1;
    ctx.stroke();
  }

  /* ----------------------------------------------------------
     Real Spherical Earth Projection (Orthographic Globe)
     Compact stylized [lon, lat] outlines so Earth looks unmistakably
     real while staying crisp and homogeneous across all 4 themes.
  ---------------------------------------------------------- */
  const EARTH_POLYS = [
    // North America
    [[-168,66],[-162,70],[-140,70],[-124,69],[-110,68],[-96,69],[-84,66],[-78,61],[-65,59],[-56,52],[-61,46],[-67,44],[-71,41],[-75,38],[-81,31],[-81,25],[-83,29],[-90,29],[-97,26],[-96,19],[-88,21],[-84,15],[-80,8],[-83,10],[-91,15],[-102,19],[-106,24],[-112,31],[-117,33],[-122,38],[-124,45],[-130,54],[-142,60],[-155,58],[-165,61]],
    // Greenland
    [[-52,60],[-42,62],[-34,68],[-20,74],[-19,81],[-38,83],[-60,81],[-70,76],[-58,72],[-54,66]],
    // South America
    [[-79,9],[-74,11],[-66,10],[-59,7],[-50,0],[-38,-5],[-35,-9],[-39,-15],[-42,-23],[-49,-28],[-53,-34],[-58,-38],[-65,-42],[-67,-51],[-70,-55],[-74,-49],[-73,-39],[-71,-26],[-76,-14],[-81,-5]],
    // Europe + Scandinavia + UK hint
    [[-9,37],[-9,43],[-2,43],[-5,48],[2,51],[8,54],[10,58],[5,61],[12,67],[22,70],[31,69],[35,64],[46,66],[52,62],[48,54],[42,47],[38,44],[29,41],[24,38],[19,40],[16,45],[12,44],[15,38],[11,42],[7,44],[3,42],[-5,36]],
    // Great Britain & Ireland
    [[-6,50],[2,51],[1,54],[-2,58],[-5,57],[-5,53]],
    // Africa
    [[-17,15],[-16,23],[-10,31],[-6,36],[3,37],[10,37],[12,33],[22,32],[32,31],[36,24],[42,13],[51,11],[48,3],[41,-3],[40,-12],[36,-21],[32,-28],[26,-34],[18,-34],[15,-25],[12,-14],[10,-4],[10,4],[2,6],[-8,5],[-14,9]],
    // Madagascar
    [[44,-25],[48,-24],[50,-14],[48,-12],[45,-17]],
    // Arabia & Middle East / India / Eurasia / Asia
    [[34,31],[36,37],[45,40],[50,43],[52,55],[48,66],[62,70],[80,72],[104,76],[130,72],[158,69],[176,66],[168,61],[158,54],[144,54],[140,47],[132,42],[128,35],[122,37],[121,31],[120,24],[114,22],[108,20],[109,12],[103,10],[100,15],[96,17],[92,22],[87,21],[80,10],[77,8],[72,20],[66,25],[58,23],[50,15],[43,13],[38,20]],
    // Japan
    [[130,31],[134,34],[140,36],[142,40],[145,44],[141,43],[137,37],[132,33]],
    // Southeast Asia / Sumatra / Borneo / Philippines
    [[98,10],[103,1],[106,-6],[114,-7],[118,2],[115,6],[109,2],[104,3]],
    [[121,18],[126,12],[126,6],[122,9]],
    // Australia
    [[114,-22],[122,-17],[131,-12],[141,-12],[146,-18],[153,-26],[151,-34],[142,-38],[132,-32],[122,-34],[115,-34],[113,-27]],
    // New Zealand
    [[168,-46],[172,-42],[177,-37],[174,-40],[170,-45]],
    // Antarctica
    [[-180,-74],[-140,-73],[-100,-72],[-65,-68],[-30,-72],[10,-70],[60,-68],[110,-67],[155,-71],[180,-74],[180,-90],[-180,-90]]
  ];

  // Subtle arid desert accents (Sahara, Arabia, Outback) for Surreal theme
  const EARTH_DESERTS = [
    [[-15,24],[4,29],[24,28],[33,24],[31,17],[10,16],[-12,18]],
    [[37,27],[48,29],[57,23],[52,16],[42,15],[36,21]],
    [[120,-24],[134,-21],[138,-28],[128,-30],[119,-28]]
  ];

  // Real major city-light clusters [lon, lat] for the night side in Surreal & Default
  const EARTH_CITIES = [
    [-74,41],[-88,42],[-118,34],[-122,37],[-95,30],[-80,26], // N America
    [-99,19],[-46,-23],[-58,-34],[-70,-33], // LatAm
    [-0.1,51.5],[2.3,48.8],[12.5,41.9],[13.4,52.5],[-3.7,40.4],[37.6,55.7], // Europe
    [31.2,30],[3.4,6.5],[28,-26],[55.3,25.2], // Africa & ME
    [77.2,28.6],[72.8,19],[80.2,13],[88.3,22.5],[100.5,13.7],[103.8,1.3], // India / SEA
    [116.4,39.9],[121.5,31.2],[114.1,22.3],[127,37.5],[139.7,35.7], // East Asia
    [151.2,-33.9],[144.9,-37.8] // Australia
  ];

  function drawProjectedPolygon(poly, cx0, cy0, radius, spinRad, fillStyle) {
    ctx.beginPath();
    let started = false;
    let visibleCount = 0;
    const degToRad = Math.PI / 180;
    for (let i = 0; i < poly.length; i++) {
      const lon = poly[i][0] * degToRad + spinRad;
      const lat = poly[i][1] * degToRad;
      const cosLat = Math.cos(lat);
      const x3 = cosLat * Math.sin(lon);
      const y3 = -Math.sin(lat);
      const z3 = cosLat * Math.cos(lon);
      if (z3 >= -0.05) visibleCount++;
      // Clamp wrapped horizon points cleanly to the sphere limb
      const len2 = Math.hypot(x3, y3);
      const px = z3 >= 0 ? x3 : (len2 > 0.001 ? x3 / len2 : 0);
      const py = z3 >= 0 ? y3 : (len2 > 0.001 ? y3 / len2 : 0);
      const sx = cx0 + px * radius;
      const sy = cy0 + py * radius;
      if (!started) {
        ctx.moveTo(sx, sy);
        started = true;
      } else {
        ctx.lineTo(sx, sy);
      }
    }
    if (visibleCount >= 2 && started) {
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
      ctx.strokeStyle = fillStyle;
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(0.45, radius * 0.008);
      ctx.stroke();
    }
  }

  function drawRealEarthContinents(cx0, cy0, radius, spinRad, landColor, desertColor, showIce) {
    for (let i = 0; i < EARTH_POLYS.length; i++) {
      const isAntarctica = i === EARTH_POLYS.length - 1;
      if (isAntarctica && !showIce) continue;
      const col = isAntarctica ? (state.theme === "simple" ? "rgba(247, 246, 242, 0.88)" : "rgba(232, 242, 255, 0.84)") : landColor;
      drawProjectedPolygon(EARTH_POLYS[i], cx0, cy0, radius, spinRad, col);
    }
    if (desertColor) {
      for (const d of EARTH_DESERTS) {
        drawProjectedPolygon(d, cx0, cy0, radius, spinRad, desertColor);
      }
    }
    if (showIce) {
      ctx.fillStyle = state.theme === "simple" ? "rgba(247, 246, 242, 0.84)" : "rgba(234, 244, 255, 0.78)";
      ctx.beginPath();
      ctx.ellipse(cx0, cy0 - radius * 0.94, radius * 0.42, radius * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawEarthCityLights(cx0, cy0, radius, spinRad, nightOnRight, dotRadius, alpha) {
    const degToRad = Math.PI / 180;
    ctx.fillStyle = `rgba(255, 214, 128, ${alpha})`;
    for (let i = 0; i < EARTH_CITIES.length; i++) {
      const lon = EARTH_CITIES[i][0] * degToRad + spinRad;
      const lat = EARTH_CITIES[i][1] * degToRad;
      const cosLat = Math.cos(lat);
      const x3 = cosLat * Math.sin(lon);
      const y3 = -Math.sin(lat);
      const z3 = cosLat * Math.cos(lon);
      if (z3 <= 0.12) continue;
      // Show only on the dark hemisphere (x3 > 0.12 when sunlight comes from left)
      if (nightOnRight && x3 < 0.12) continue;
      ctx.beginPath();
      ctx.arc(cx0 + x3 * radius, cy0 + y3 * radius, dotRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawMinimalEarth(p, solarState) {
    if (skipEarthInViews) return;
    const er = Math.max(12, Math.min(20, baseRadius * (state.theme === "surreal" ? 0.095 : 0.085)));
    const sunDirAngle = Math.atan2(cy - p.y, cx - p.x);
    const nightAngle = sunDirAngle + Math.PI;
    const spinPhase = (state.doyFloat * 0.55) % (Math.PI * 2);

    const dt = dateFromDayOfYear(state.year, state.doyFloat);
    // Position Earth's date pill cleanly above/below Earth toward the vertical side with most breathing room
    const tx = p.x;
    const ty = (p.y < cy - baseRadius * 0.45) ? (p.y + er + 14) : (p.y - er - 14);
    const earthTagText = `${MONTH_SHORT[dt.month]} ${dt.day}`;
    function drawEarthDatePill(textColor) {
      ctx.save();
      ctx.font = "600 9.5px 'Google Sans', -apple-system, sans-serif";
      const tw = ctx.measureText(earthTagText).width;
      const pw = tw + 10;
      const ph = 16;
      const rx = Math.max(4, Math.min(width - pw - 4, tx - pw / 2));
      const ry = Math.max(4, Math.min(height - ph - 4, ty - ph / 2));
      const r = ph / 2;
      ctx.beginPath();
      ctx.moveTo(rx + r, ry);
      ctx.lineTo(rx + pw - r, ry);
      ctx.arcTo(rx + pw, ry, rx + pw, ry + r, r);
      ctx.lineTo(rx + pw, ry + ph - r);
      ctx.arcTo(rx + pw, ry + ph, rx + pw - r, ry + ph, r);
      ctx.lineTo(rx + r, ry + ph);
      ctx.arcTo(rx, ry + ph, rx, ry + ph - r, r);
      ctx.lineTo(rx, ry + r);
      ctx.arcTo(rx, ry, rx + r, ry, r);
      ctx.closePath();
      ctx.fillStyle = state.theme === "simple"
        ? "rgba(255, 255, 255, 0.92)"
        : (state.theme === "amoled" ? "rgba(0, 0, 0, 0.92)" : "rgba(10, 14, 24, 0.88)");
      ctx.fill();
      ctx.strokeStyle = state.theme === "simple"
        ? "rgba(24, 26, 32, 0.14)"
        : (state.theme === "amoled" ? "rgba(255, 255, 255, 0.22)" : "rgba(180, 215, 255, 0.26)");
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = textColor;
      ctx.fillText(earthTagText, rx + pw / 2, ry + ph / 2 + 0.3);
      ctx.restore();
    }

    // Shared axial tilt line
    const axisLen = er * 1.62;
    const axX = Math.sin(AXIAL_TILT_RAD);
    const axY = -Math.cos(AXIAL_TILT_RAD);

    if (state.theme === "hyperreal") {
      drawHyperRealEarth(p.x, p.y, er, sunDirAngle, spinPhase, performance.now() / 1000, { haloScale: 1.9, axisScale: 1.56, tiltFactor: 0.55, cityFade: 0.85 });
      drawEarthDatePill("#f5f7fc");
      return;
    }

    if (state.theme === "simple" || state.theme === "amoled") {
      const isAmoled = state.theme === "amoled";
      ctx.beginPath();
      ctx.moveTo(p.x - axX * axisLen, p.y - axY * axisLen);
      ctx.lineTo(p.x + axX * axisLen, p.y + axY * axisLen);
      ctx.strokeStyle = isAmoled ? "rgba(255, 255, 255, 0.36)" : "rgba(24, 26, 32, 0.3)";
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, er, 0, Math.PI * 2);
      ctx.clip();

      // Clean ocean (AMOLED matches View 3 & transition seamlessly)
      ctx.fillStyle = isAmoled ? "#3f7ab8" : "#2f6690";
      ctx.fillRect(p.x - er, p.y - er, er * 2, er * 2);

      // Real stylized continents wrapped on tilted sphere
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(AXIAL_TILT_RAD * 0.55);
      drawRealEarthContinents(0, 0, er, spinPhase, isAmoled ? "#5eae8b" : "#5e8f72", null, true);
      ctx.restore();

      // Terminator shadow (AMOLED uses seamless soft gradient matching View 3)
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(nightAngle);
      if (isAmoled) {
        const ng = ctx.createLinearGradient(-er * 0.12, 0, er * 0.48, 0);
        ng.addColorStop(0, "rgba(0,0,0,0)");
        ng.addColorStop(0.5, "rgba(0,0,0,0.58)");
        ng.addColorStop(1, "rgba(0,0,0,0.88)");
        ctx.fillStyle = ng;
        ctx.fillRect(-er, -er, er * 2, er * 2);
      } else {
        ctx.fillStyle = "rgba(24, 26, 32, 0.25)";
        ctx.fillRect(0, -er, er, er * 2);
      }
      ctx.restore();

      ctx.restore();

      ctx.beginPath();
      ctx.arc(p.x, p.y, er, 0, Math.PI * 2);
      ctx.strokeStyle = isAmoled ? "#000000" : "#f7f6f2";
      ctx.lineWidth = 2;
      ctx.stroke();

      drawEarthDatePill(isAmoled ? "#f4f4f5" : "#181a20");
      return;
    }

    if (state.theme === "surreal") {
      // Volumetric Rayleigh atmospheric halo
      const halo = ctx.createRadialGradient(p.x, p.y, er * 0.82, p.x, p.y, er * 2.35);
      halo.addColorStop(0, "rgba(96, 184, 255, 0.5)");
      halo.addColorStop(0.32, "rgba(56, 134, 232, 0.18)");
      halo.addColorStop(1, "rgba(32, 82, 168, 0)");
      ctx.beginPath();
      ctx.arc(p.x, p.y, er * 2.35, 0, Math.PI * 2);
      ctx.fillStyle = halo;
      ctx.fill();

      // Subtle tilted axis
      ctx.beginPath();
      ctx.moveTo(p.x - axX * axisLen, p.y - axY * axisLen);
      ctx.lineTo(p.x + axX * axisLen, p.y + axY * axisLen);
      ctx.strokeStyle = "rgba(200, 224, 255, 0.3)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, er, 0, Math.PI * 2);
      ctx.clip();

      // Deep realistic ocean with sunlit specular highlight (matched to View 3 & transition)
      const sx = p.x + Math.cos(sunDirAngle) * er * 0.42;
      const sy = p.y + Math.sin(sunDirAngle) * er * 0.42;
      const ocean = ctx.createRadialGradient(sx, sy, er * 0.1, p.x, p.y, er * 1.15);
      ocean.addColorStop(0, "#62c4ff");
      ocean.addColorStop(0.28, "#1e6ec2");
      ocean.addColorStop(0.72, "#0c3368");
      ocean.addColorStop(1, "#051228");
      ctx.fillStyle = ocean;
      ctx.fillRect(p.x - er, p.y - er, er * 2, er * 2);

      // Detailed layered continents & polar ice caps
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(AXIAL_TILT_RAD * 0.55);

      drawRealEarthContinents(0, 0, er, spinPhase, "#398a5d", "rgba(186, 154, 96, 0.72)", true);

      // Drifting semi-transparent cloud wisps (matched identically to View 3 & transition)
      const cloudSpin = spinPhase * 1.18;
      ctx.fillStyle = "rgba(255,255,255,0.34)";
      const clouds = [
        { phi: 0.5, y: -0.34, rx: 0.38, ry: 0.08 },
        { phi: 1.7, y:  0.04, rx: 0.46, ry: 0.09 },
        { phi: 3.0, y:  0.32, rx: 0.34, ry: 0.075 },
        { phi: 4.3, y: -0.14, rx: 0.42, ry: 0.08 },
        { phi: 5.5, y:  0.18, rx: 0.3,  ry: 0.065 }
      ];
      for (const c of clouds) {
        const ang = c.phi + cloudSpin;
        const x = Math.sin(ang) * er * 0.92;
        if (Math.cos(ang) > -0.18) {
          ctx.beginPath();
          ctx.ellipse(x, c.y * er, c.rx * er * Math.max(0.22, Math.abs(Math.cos(ang))), c.ry * er, -0.06, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // Realistic soft twilight terminator
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(nightAngle);
      const shadowGrad = ctx.createLinearGradient(-er * 0.18, 0, er * 0.62, 0);
      shadowGrad.addColorStop(0, "rgba(2, 6, 16, 0)");
      shadowGrad.addColorStop(0.32, "rgba(110, 56, 34, 0.22)"); // sunset dusk band matched to View 3
      shadowGrad.addColorStop(0.58, "rgba(2, 6, 16, 0.72)");
      shadowGrad.addColorStop(1, "rgba(1, 3, 10, 0.94)");
      ctx.fillStyle = shadowGrad;
      ctx.fillRect(-er, -er, er * 2, er * 2);

      ctx.restore();

      // Real city-light clusters (matches View 3 & transition seamlessly)
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(AXIAL_TILT_RAD * 0.55);
      drawEarthCityLights(0, 0, er, spinPhase, true, 0.72, 0.52);
      ctx.restore();

      // Atmospheric crescent scatter on sunlit limb
      ctx.beginPath();
      ctx.arc(p.x, p.y, er - 0.8, sunDirAngle - 1.35, sunDirAngle + 1.35);
      ctx.strokeStyle = "rgba(155, 220, 255, 0.75)";
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.restore();

      drawEarthDatePill("#f2f6ff");
      return;
    }

    // Default Observatory Theme
    const halo = ctx.createRadialGradient(p.x, p.y, er * 0.7, p.x, p.y, er * 2.1);
    halo.addColorStop(0, "rgba(94, 168, 239, 0.34)");
    halo.addColorStop(1, "rgba(94, 168, 239, 0)");
    ctx.beginPath();
    ctx.arc(p.x, p.y, er * 2.1, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(p.x - axX * axisLen, p.y - axY * axisLen);
    ctx.lineTo(p.x + axX * axisLen, p.y + axY * axisLen);
    ctx.strokeStyle = "rgba(210, 228, 255, 0.42)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(p.x + axX * axisLen, p.y + axY * axisLen, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(210, 228, 255, 0.85)";
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, er, 0, Math.PI * 2);
    ctx.clip();

    const sxDef = p.x + Math.cos(sunDirAngle) * er * 0.36;
    const syDef = p.y + Math.sin(sunDirAngle) * er * 0.36;
    const ocean = ctx.createRadialGradient(sxDef, syDef, er * 0.12, p.x, p.y, er * 1.1);
    ocean.addColorStop(0, "#70b9f6");
    ocean.addColorStop(0.55, "#2f77c9");
    ocean.addColorStop(1, "#143769");
    ctx.fillStyle = ocean;
    ctx.fillRect(p.x - er, p.y - er, er * 2, er * 2);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(AXIAL_TILT_RAD * 0.55);

    drawRealEarthContinents(0, 0, er, spinPhase, "#47a885", null, true);

    ctx.beginPath();
    ctx.moveTo(-er, 0);
    ctx.lineTo(er, 0);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
    ctx.lineWidth = 0.8;
    ctx.stroke();

    const mx = Math.sin(spinPhase) * er;
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.abs(mx), er, 0, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 0.75;
    ctx.stroke();

    ctx.restore();

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(nightAngle);
    const shadowGrad = ctx.createLinearGradient(-er * 0.18, 0, er * 0.62, 0);
    shadowGrad.addColorStop(0, "rgba(2, 6, 16, 0)");
    shadowGrad.addColorStop(0.32, "rgba(2, 6, 16, 0.22)");
    shadowGrad.addColorStop(0.58, "rgba(2, 6, 16, 0.72)");
    shadowGrad.addColorStop(1, "rgba(1, 3, 10, 0.94)");
    ctx.fillStyle = shadowGrad;
    ctx.fillRect(-er, -er, er * 2, er * 2);
    ctx.restore();

    ctx.restore();

    ctx.beginPath();
    ctx.arc(p.x, p.y, er, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(180, 220, 255, 0.55)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    drawEarthDatePill("#eef4ff");
  }

  /* ----------------------------------------------------------
     View 1: Full Solar System (All 8 Planets Synced to Date)
  ---------------------------------------------------------- */
  const PLANETS = [
    { name: "Mercury", period: 87.969,  L0: 252.251, periDeg: 77.456,  e: 0.2056, rFrac: 0.22, size: 3.1, color: "#a8a39b", simpleCol: "#8d8a82" },
    { name: "Venus",   period: 224.701, L0: 181.979, periDeg: 131.533, e: 0.0068, rFrac: 0.31, size: 4.5, color: "#d9b378", simpleCol: "#c99a59" },
    { name: "Earth",   period: 365.256, L0: 100.464, periDeg: 102.947, e: 0.0167, rFrac: 0.42, size: 5.2, color: "#5ea8ef", simpleCol: "#2f6690", isEarth: true },
    { name: "Mars",    period: 686.980, L0: 355.453, periDeg: 336.041, e: 0.0934, rFrac: 0.53, size: 4.0, color: "#d46a4a", simpleCol: "#b85538" },
    { name: "Jupiter", period: 4332.59, L0: 34.404,  periDeg: 14.754,  e: 0.0489, rFrac: 0.67, size: 9.2, color: "#cfa278", simpleCol: "#b5865a", banded: true },
    { name: "Saturn",  period: 10759.2, L0: 49.944,  periDeg: 92.432,  e: 0.0565, rFrac: 0.79, size: 7.6, color: "#e0c48c", simpleCol: "#c7a86e", rings: true },
    { name: "Uranus",  period: 30685.4, L0: 313.232, periDeg: 170.964, e: 0.0457, rFrac: 0.89, size: 5.4, color: "#8ad4de", simpleCol: "#63aab5", thinRing: true },
    { name: "Neptune", period: 60189.0, L0: 304.880, periDeg: 44.971,  e: 0.0113, rFrac: 0.97, size: 5.2, color: "#4e7fe6", simpleCol: "#3d65b8" }
  ];

  function planetVisualEcc(pl) {
    if (!state.exaggerateEcc) return pl.e;
    // Boost eccentricity dramatically while keeping orbits well-formed inside the frame
    return Math.min(0.42, pl.e * 2.6 + (pl.e < 0.03 ? 0.14 : 0.06));
  }

  function planetOrbitPoint(pl, lonDeg, maxR) {
    const ecc = planetVisualEcc(pl);
    const a = maxR * pl.rFrac * (state.exaggerateEcc ? 0.86 : 1.0);
    const nu = (lonDeg - pl.periDeg) * Math.PI / 180;
    const r = a * (1 - ecc * ecc) / (1 + ecc * Math.cos(nu));
    const angle = -(lonDeg - 90) * Math.PI / 180;
    return {
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
      angle
    };
  }

  function drawSolarSystemView(nowSec) {
    const isSimple = state.theme === "simple";
    const isAmoled = state.theme === "amoled";
    const isSurreal = state.theme === "surreal";

    // Startup animation progress (all 1.0 outside startup intro)
    const sActive = startupState.running;
    const sElapsed = sActive ? Math.max(0, performance.now() - startupState.startMs) / 1000 : 99;
    const sClamp = (t) => Math.max(0, Math.min(1, t));
    const sEase = (t) => { const k = 1 - sClamp(t); return 1 - k * k * k; };
    const sEaseBack = (t) => {
      const x = sClamp(t);
      const c1 = 1.5, c3 = c1 + 1;
      const xm = x - 1; return 1 + c3 * xm * xm * xm + c1 * xm * xm;
    };
    const sunIntro = sActive ? sEase((sElapsed - 5.1) / 1.45) : 1;
    const restIntro = sActive ? sEase((sElapsed - 5.8) / 1.65) : 1;

    const availHalfH = Math.max(72, Math.min(cy - safeTopPx, (height - safeBottomPx) - cy));
    const maxR = Math.max(76, Math.min((width - (state.showLabels ? 110 : 60)) * 0.46, availHalfH * 0.92));
    const currentMs = Date.UTC(state.year, 0, 1) + state.doyFloat * 86400000;
    const daysSinceJ2000 = (currentMs - Date.UTC(2000, 0, 1, 12, 0, 0)) / 86400000 + newYearState.solarBoostDays;

    // Subtle asteroid belt between Mars and Jupiter (Phase 3 during startup)
    if (!isSimple && restIntro > 0.01) {
      const beltR = maxR * (state.exaggerateEcc ? 0.51 : 0.59);
      ctx.save();
      ctx.globalAlpha = restIntro;
      ctx.fillStyle = isAmoled ? "rgba(255,255,255,0.14)" : (isSurreal ? "rgba(205, 195, 180, 0.22)" : "rgba(180, 196, 220, 0.14)");
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 2 + nowSec * 0.004 + (i % 7) * 0.13;
        const rr = beltR + Math.sin(i * 4.3) * (maxR * 0.025);
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, (i % 3 === 0 ? 1.1 : 0.7), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Phase 1: Draw Keplerian orbital paths (lines stagger in outward from Mercury -> Neptune)
    const orbSteps = 96;
    for (let pi = 0; pi < PLANETS.length; pi++) {
      const pl = PLANETS[pi];
      if (skipEarthOrbitInViews && pl.isEarth) continue;
      const lineProg = sActive ? sEase((sElapsed - pi * 0.22) / 1.15) : 1;
      if (lineProg <= 0.005) continue;
      const endStep = Math.max(1, Math.round(orbSteps * lineProg));
      ctx.save();
      ctx.globalAlpha = sActive ? Math.min(1, lineProg * 1.4) : 1;
      ctx.beginPath();
      for (let s = 0; s <= endStep; s++) {
        const lon = (s / orbSteps) * 360;
        const pt = planetOrbitPoint(pl, lon, maxR);
        if (s === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      if (lineProg >= 0.999) ctx.closePath();
      if (pl.isEarth) {
        ctx.strokeStyle = isSimple ? "rgba(47, 102, 144, 0.5)" : (isAmoled ? "rgba(122, 184, 255, 0.48)" : "rgba(94, 168, 239, 0.48)");
        ctx.lineWidth = 1.6;
      } else {
        ctx.strokeStyle = isSimple ? "rgba(24, 26, 32, 0.13)" : (isAmoled ? "rgba(255, 255, 255, 0.12)" : "rgba(185, 205, 235, 0.14)");
        ctx.lineWidth = 1;
      }
      ctx.stroke();
      ctx.restore();
    }

    // Phase 3: Sun blooms into the center with its radiant corona
    if (!skipSunInViews && sunIntro > 0.01) {
      const origBase = baseRadius;
      baseRadius = Math.max(82, maxR * 0.46) * (sActive ? (0.45 + 0.55 * sunIntro) : 1);
      ctx.save();
      ctx.globalAlpha = sunIntro;
      drawSun(nowSec);
      ctx.restore();
      baseRadius = origBase;
    }

    // Phase 2: Planets materialize outward from Mercury -> Neptune
    updateNewYearPhysics(performance.now());
    const earthPos = getSolarStateAtMs(currentMs);
    const labelBoxes = [];

    const solarSettle = getSettleAmount("solar", nowSec);
    for (let pi = 0; pi < PLANETS.length; pi++) {
      const pl = PLANETS[pi];
      const planetProg = sActive ? sClamp((sElapsed - (2.7 + pi * 0.22)) / 0.85) : 1;
      if (planetProg <= 0.005) continue;
      const planetScale = sActive ? Math.max(0.01, sEaseBack(planetProg)) : 1;
      const planetAlpha = sActive ? sEase(planetProg * 1.4) : 1;
      const baseLon = pl.isEarth
        ? earthPos.lambdaEarth
        : normDeg(pl.L0 + (daysSinceJ2000 / pl.period) * 360);
      // Pure visual deceleration offset: faster inner planets sweep more, settling to exact true angle
      const visualSweep = pl.isEarth
        ? 34
        : Math.min(190, (365.256 / pl.period) * 52 + 22);
      const lon = normDeg(baseLon - solarSettle * visualSweep);
      const pt = planetOrbitPoint(pl, lon, maxR);
      const px = pt.x;
      const py = pt.y;
      const pSize = pl.size * Math.max(0.75, Math.min(1.22, maxR / 210));

      // Earth year-progress swept arc along its ellipse (Phase 3 during startup)
      if (!skipEarthOrbitInViews && pl.isEarth && restIntro > 0.01) {
        const totalDays = daysInYear(state.year);
        const cur = Math.max(0, Math.min(totalDays, state.doyFloat)) * restIntro;
        const segs = Math.max(2, Math.ceil(cur / 3));
        ctx.save();
        ctx.globalAlpha = restIntro;
        ctx.beginPath();
        for (let k = 0; k <= segs; k++) {
          const dMs = Date.UTC(state.year, 0, 1) + (k / segs) * cur * 86400000;
          const dLon = getSolarStateAtMs(dMs).lambdaEarth;
          const sp = planetOrbitPoint(pl, dLon, maxR);
          if (k === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        }
        ctx.strokeStyle = isSimple ? "#2f6690" : (isAmoled ? "#7ab8ff" : "rgba(94, 168, 239, 0.85)");
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      }

      if (skipEarthInViews && pl.isEarth) continue;

      ctx.save();
      ctx.globalAlpha = planetAlpha;
      ctx.translate(px, py);
      ctx.scale(planetScale, planetScale);
      ctx.translate(-px, -py);

      // Saturn rings (behind planet body half)
      if (pl.rings) {
        if (state.theme === "hyperreal") {
          drawHyperSaturnRings(px, py, pSize, Math.atan2(cy - py, cx - px), "back");
        } else {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(-0.42);
          ctx.beginPath();
          ctx.ellipse(0, 0, pSize * 2.15, pSize * 0.62, 0, 0, Math.PI * 2);
          ctx.strokeStyle = isSimple ? "rgba(182, 148, 92, 0.72)" : (isSurreal ? "rgba(232, 208, 158, 0.8)" : "rgba(218, 192, 138, 0.65)");
          ctx.lineWidth = Math.max(1.8, pSize * 0.36);
          ctx.stroke();
          ctx.restore();
        }
      }

      if (pl.thinRing) {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(1.1);
        ctx.beginPath();
        ctx.ellipse(0, 0, pSize * 1.85, pSize * 0.34, 0, 0, Math.PI * 2);
        ctx.strokeStyle = isSimple ? "rgba(99, 170, 181, 0.45)" : "rgba(155, 224, 234, 0.45)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }

      // Subtle glow for Earth & Surreal planets
      if (!isSimple && !isAmoled && (pl.isEarth || isSurreal)) {
        const pg = ctx.createRadialGradient(px, py, pSize * 0.5, px, py, pSize * 2.2);
        pg.addColorStop(0, pl.isEarth ? "rgba(94, 168, 239, 0.42)" : "rgba(255, 255, 255, 0.16)");
        pg.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.beginPath();
        ctx.arc(px, py, pSize * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = pg;
        ctx.fill();
      }

      // Planet sphere
      if (state.theme === "hyperreal") {
        const pSunAng = Math.atan2(cy - py, cx - px);
        const pSpin = (daysSinceJ2000 * (pl.isEarth ? 0.55 : (365.25 / Math.max(40, pl.period)) * 0.8) + nowSec * (pl.isEarth ? 0.06 : 0.08)) % (Math.PI * 2);
        if (pl.isEarth) {
          drawHyperRealEarth(px, py, pSize * 1.18, pSunAng, pSpin, nowSec, { showAxis: false, haloScale: 1.8, cityFade: 0.7 });
        } else {
          drawHyperRealSphere(pl.name, px, py, pSize, pSunAng, pSpin, { tiltRad: pl.name === "Uranus" ? 1.1 : (pl.rings ? -0.35 : 0.1) });
          if (pl.rings) drawHyperSaturnRings(px, py, pSize, pSunAng, "front");
        }
      } else {
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, pSize, 0, Math.PI * 2);
      ctx.clip();

      if (isSimple || isAmoled) {
        ctx.fillStyle = isSimple ? pl.simpleCol : pl.color;
        ctx.fillRect(px - pSize, py - pSize, pSize * 2, pSize * 2);
        if (pl.banded) {
          ctx.fillStyle = "rgba(255,255,255,0.2)";
          ctx.fillRect(px - pSize, py - pSize * 0.35, pSize * 2, pSize * 0.28);
          ctx.fillStyle = "rgba(110,60,25,0.22)";
          ctx.fillRect(px - pSize, py + pSize * 0.18, pSize * 2, pSize * 0.25);
        }
      } else {
        const sunAng = Math.atan2(cy - py, cx - px);
        const lx = px + Math.cos(sunAng) * pSize * 0.45;
        const ly = py + Math.sin(sunAng) * pSize * 0.45;
        const grad = ctx.createRadialGradient(lx, ly, pSize * 0.08, px, py, pSize * 1.15);
        grad.addColorStop(0, "#ffffff");
        grad.addColorStop(0.28, pl.color);
        grad.addColorStop(1, "#090e1a");
        ctx.fillStyle = grad;
        ctx.fillRect(px - pSize, py - pSize, pSize * 2, pSize * 2);

        if (pl.banded) {
          ctx.fillStyle = "rgba(255, 232, 200, 0.24)";
          ctx.fillRect(px - pSize, py - pSize * 0.36, pSize * 2, pSize * 0.26);
          ctx.fillStyle = "rgba(128, 68, 32, 0.28)";
          ctx.fillRect(px - pSize, py + pSize * 0.14, pSize * 2, pSize * 0.22);
        }
      }
      ctx.restore();
      }

      // Planet crisp ring highlight on Earth
      if (pl.isEarth) {
        ctx.beginPath();
        ctx.arc(px, py, pSize + 2.5, 0, Math.PI * 2);
        ctx.strokeStyle = isSimple ? "rgba(47, 102, 144, 0.4)" : "rgba(155, 210, 255, 0.55)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.restore(); // end startup planet scale/alpha

      // Optional clean non-overlapping planet label (Phase 3 during startup)
      if (state.showLabels && restIntro > 0.01 && viewTransitionLabelAlpha > 0.02) {
        ctx.save();
        ctx.globalAlpha = restIntro * viewTransitionLabelAlpha;
        const lyBase = py - pSize - 9;
        let ly = lyBase;
        const lw = pl.name.length * 5.6 + 8;
        // Simple collision nudge if another label is close
        for (const b of labelBoxes) {
          if (Math.abs(px - b.x) < (lw + b.w) * 0.52 && Math.abs(ly - b.y) < 12) {
            ly = py + pSize + 11;
          }
        }
        labelBoxes.push({ x: px, y: ly, w: lw });

        ctx.font = pl.isEarth ? "600 9.5px 'Google Sans', -apple-system, sans-serif" : "500 9px 'Google Sans', -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = isSimple
          ? (pl.isEarth ? "#181a20" : "rgba(82, 86, 96, 0.78)")
          : (isAmoled ? (pl.isEarth ? "#7ab8ff" : "rgba(212, 212, 216, 0.75)") : (pl.isEarth ? "#dcecff" : "rgba(182, 198, 222, 0.72)"));
        ctx.fillText(pl.name, px, ly);
        ctx.restore();
      }
    }
  }

  /* ----------------------------------------------------------
     View 3: Zoomed Real-Time Earth View (Rotation + Sun & Moon)
  ---------------------------------------------------------- */
  const SYNODIC_MONTH = 29.530588853;
  const NEW_MOON_EPOCH_MS = Date.UTC(2000, 0, 6, 18, 14, 0);

  function getMoonInfo(utcMs) {
    const ageDays = (((utcMs - NEW_MOON_EPOCH_MS) / 86400000) % SYNODIC_MONTH + SYNODIC_MONTH) % SYNODIC_MONTH;
    const phase = ageDays / SYNODIC_MONTH; // 0=New, 0.25=First Q, 0.5=Full, 0.75=Last Q
    const illum = (1 - Math.cos(phase * Math.PI * 2)) / 2;
    let name;
    if (phase < 0.03 || phase >= 0.97) name = "New Moon";
    else if (phase < 0.22) name = "Waxing Crescent";
    else if (phase < 0.28) name = "First Quarter";
    else if (phase < 0.47) name = "Waxing Gibbous";
    else if (phase < 0.53) name = "Full Moon";
    else if (phase < 0.72) name = "Waning Gibbous";
    else if (phase < 0.78) name = "Last Quarter";
    else name = "Waning Crescent";
    return { ageDays, phase, illum, name };
  }

  // Full-viewport sunlight wash for View 3 (un-boxed so it glides cleanly between the Sun and x = 0 during View 2 <-> 3 transitions)
  function drawEarthDetailSunlight(ox, oy, alpha, u, erOverride) {
    if (alpha <= 0.002) return;
    const isSimple = state.theme === "simple";
    const isAmoled = state.theme === "amoled";
    const isSurreal = state.theme === "surreal";
    const bandH = Math.max(160, Math.min(cy - safeTopPx, (height - safeBottomPx) - cy) * 2);
    const er = erOverride !== undefined ? erOverride : Math.max(42, Math.min(width, bandH) * 0.26);
    const t = Math.max(0, Math.min(1, u));
    const e = t * t * (3 - 2 * t);

    ctx.save();
    ctx.globalAlpha *= alpha;

    if (!isSimple) {
      const targetReach = Math.max(width * 0.72, cx + er * 0.45);
      const startReach = Math.max(96, width * 0.22);
      const reach = startReach + (targetReach - startReach) * e;
      const innerR = 4 + (1 - e) * 18;
      // Soften stop positions slightly during travel for a smooth blur-out / blur-in feel
      const stopMid = 0.24 + (1 - e) * 0.08;
      const stopFar = 0.62 + (1 - e) * 0.12;
      const edgeGlow = ctx.createRadialGradient(ox, oy, innerR, ox, oy, reach);
      edgeGlow.addColorStop(0, isAmoled ? "rgba(245, 190, 95, 0.34)" : (isSurreal ? "rgba(255, 224, 148, 0.5)" : "rgba(248, 204, 108, 0.36)"));
      edgeGlow.addColorStop(stopMid, isAmoled ? "rgba(245, 172, 68, 0.14)" : (isSurreal ? "rgba(255, 178, 78, 0.22)" : "rgba(246, 184, 78, 0.14)"));
      edgeGlow.addColorStop(stopFar, isSurreal ? "rgba(242, 148, 56, 0.05)" : "rgba(242, 148, 56, 0.025)");
      edgeGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = edgeGlow;
      ctx.fillRect(0, 0, width, height);

      // Soft vertical rim beam eases in right along the left viewport edge once the rays arrive
      const beamFade = Math.max(0, Math.min(1, (t - 0.35) / 0.65));
      if (beamFade > 0.005) {
        ctx.save();
        ctx.globalAlpha *= beamFade;
        const beamW = Math.max(48, width * 0.12);
        const beam = ctx.createLinearGradient(0, 0, beamW, 0);
        beam.addColorStop(0, isAmoled ? "rgba(255, 212, 128, 0.22)" : (isSurreal ? "rgba(255, 232, 168, 0.34)" : "rgba(255, 220, 140, 0.2)"));
        beam.addColorStop(1, "rgba(255, 212, 128, 0)");
        ctx.fillStyle = beam;
        ctx.fillRect(0, 0, beamW, height);
        ctx.restore();
      }
    } else {
      // Minimalist subtle warm sunlight wash: travels as a soft radial bloom in transit, settles into left-edge linear wash
      if (t < 0.999) {
        const bloomR = Math.max(120, width * (0.2 + 0.34 * e));
        const bloom = ctx.createRadialGradient(ox, oy, 8, ox, oy, bloomR);
        bloom.addColorStop(0, "rgba(217, 119, 36, 0.14)");
        bloom.addColorStop(0.55, "rgba(217, 119, 36, 0.05)");
        bloom.addColorStop(1, "rgba(217, 119, 36, 0)");
        ctx.save();
        ctx.globalAlpha *= (1 - e);
        ctx.fillStyle = bloom;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
      if (e > 0.005) {
        ctx.save();
        ctx.globalAlpha *= e;
        const simpleGlow = ctx.createLinearGradient(0, 0, width * 0.38, 0);
        simpleGlow.addColorStop(0, "rgba(217, 119, 36, 0.14)");
        simpleGlow.addColorStop(1, "rgba(217, 119, 36, 0)");
        ctx.fillStyle = simpleGlow;
        ctx.fillRect(0, 0, width * 0.38, height);
        ctx.restore();
      }
    }

    ctx.restore();
  }

  const newYearState = {
    active: false,
    timers: [],
    rafId: 0,
    solarBoostDays: 0,
    spinBoostAngle: 0,
    spinVel: 0,
    spinTargetVel: 0,
    lastFrameMs: 0,
    isJan1: (new Date().getMonth() === 0 && new Date().getDate() === 1),
    forceFireworks: (new Date().getMonth() === 0 && new Date().getDate() === 1),
    isPreviewGlow: false,
    fireworks: [],
    nextBurstMs: 0,
    lastKnownYear: new Date().getFullYear()
  };

  function isNewYearDayNow() {
    const n = new Date();
    return n.getMonth() === 0 && n.getDate() === 1;
  }

  function updateNewYearPhysics(nowMs) {
    if (!newYearState.lastFrameMs) {
      newYearState.lastFrameMs = nowMs;
      return;
    }
    const dt = Math.min(0.08, Math.max(0, (nowMs - newYearState.lastFrameMs) / 1000));
    newYearState.lastFrameMs = nowMs;
    if (newYearState.active) {
      newYearState.solarBoostDays += dt * 42;
    }
    // Smooth acceleration & deceleration for Earth spin during View 3 celebration
    const ease = Math.min(1, dt * 2.2);
    newYearState.spinVel += (newYearState.spinTargetVel - newYearState.spinVel) * ease;
    if (Math.abs(newYearState.spinVel) > 0.002) {
      newYearState.spinBoostAngle = (newYearState.spinBoostAngle + newYearState.spinVel * dt) % (Math.PI * 2);
    }
  }

  function drawEarthFireworks(cx0, cy0, er, nowMs) {
    if (!newYearState.isJan1 && !newYearState.forceFireworks) {
      if (newYearState.fireworks.length) newYearState.fireworks.length = 0;
      return;
    }
    const isSimple = state.theme === "simple";
    const pool = newYearState.fireworks;
    const palettes = isSimple
      ? ["#d97724", "#2f6690", "#3a8f72", "#c85555"]
      : ["#ffd278", "#7ab8ff", "#ff8fa3", "#7ef2c8", "#fff3c4"];

    if (newYearState.nextBurstMs > nowMs + 600) newYearState.nextBurstMs = nowMs;
    if (nowMs >= newYearState.nextBurstMs && pool.length < 16) {
      // Spawn across the ENTIRE Earth disc (random latitudes/longitudes) AND all around the limb
      const onSurface = Math.random() < 0.62;
      const ang = Math.random() * Math.PI * 2;
      const dist = onSurface
        ? er * (Math.sqrt(Math.random()) * 0.92)
        : er * (0.98 + Math.random() * 0.46);
      const bx = cx0 + Math.cos(ang) * dist;
      const by = cy0 + Math.sin(ang) * dist;
      const col = palettes[Math.floor(Math.random() * palettes.length)];
      const count = 18 + Math.floor(Math.random() * 9);
      const parts = [];
      for (let i = 0; i < count; i++) {
        const pa = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.24;
        const spd = (0.24 + Math.random() * 0.50) * er;
        parts.push({ vx: Math.cos(pa) * spd, vy: Math.sin(pa) * spd, sz: 0.95 + Math.random() * 1.35 });
      }
      pool.push({ x: bx, y: by, born: nowMs, life: 1050 + Math.random() * 650, col, parts });
      newYearState.nextBurstMs = nowMs + 130 + Math.random() * 190;
    }

    if (!pool.length) return;
    ctx.save();
    for (let i = pool.length - 1; i >= 0; i--) {
      const b = pool[i];
      const t = (nowMs - b.born) / b.life;
      if (t >= 1) {
        pool.splice(i, 1);
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 3);
      const alpha = (1 - t) * (1 - t * 0.25) * (isSimple ? 0.78 : 0.96);

      // Soft initial flash core
      if (t < 0.22) {
        ctx.globalAlpha = Math.max(0, (1 - t / 0.22) * (isSimple ? 0.55 : 0.85));
        ctx.fillStyle = isSimple ? b.col : "#ffffff";
        ctx.beginPath();
        ctx.arc(b.x, b.y, er * (0.04 + t * 0.14), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = b.col;
      ctx.fillStyle = b.col;
      ctx.lineCap = "round";
      for (let j = 0; j < b.parts.length; j++) {
        const pt = b.parts[j];
        const px = b.x + pt.vx * easeOut * 0.48;
        const py = b.y + pt.vy * easeOut * 0.48 + t * t * er * 0.09;
        const prevT = Math.max(0, t - 0.09);
        const prevEase = 1 - Math.pow(1 - prevT, 3);
        const tx = b.x + pt.vx * prevEase * 0.48;
        const ty = b.y + pt.vy * prevEase * 0.48 + prevT * prevT * er * 0.09;
        ctx.globalAlpha = Math.max(0, alpha * 0.65);
        ctx.lineWidth = Math.max(0.6, pt.sz * 0.75 * (1 - t * 0.5));
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(px, py);
        ctx.stroke();

        ctx.globalAlpha = Math.max(0, alpha);
        ctx.beginPath();
        ctx.arc(px, py, pt.sz * (1 - t * 0.52), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawEarthDetailView(nowSec) {
    const isSimple = state.theme === "simple";
    const isAmoled = state.theme === "amoled";
    const isSurreal = state.theme === "surreal";

    // Combine selected calendar date with live UTC clock time for real-time rotation
    const liveNow = new Date();
    const selectedUtcMs = Date.UTC(state.year, 0, 1) + state.doyFloat * 86400000;
    const liveHourFrac = (liveNow.getUTCHours() + liveNow.getUTCMinutes() / 60 + liveNow.getUTCSeconds() / 3600) / 24;
    const simMs = state.playing ? selectedUtcMs : (Math.floor(selectedUtcMs / 86400000) * 86400000 + liveHourFrac * 86400000);

    const bandH = Math.max(160, Math.min(cy - safeTopPx, (height - safeBottomPx) - cy) * 2);
    const er = Math.max(42, Math.min(width, bandH) * 0.26);
    const moonOrbitR = Math.min(Math.min(width, bandH) * 0.42, er * 1.68);
    const moon = getMoonInfo(simMs);
    updateNewYearPhysics(performance.now());
    const sunDirAngle = -Math.PI; // Sunlight enters cleanly from the LEFT (-X) so terminator is crisp and dramatic

    // Seamless sunlight radiating directly from the left edge of the screen (x = 0)
    if (!skipSunlightInEarthView) {
      drawEarthDetailSunlight(0, cy, 1, 1, er);
    }

    // Moon orbit ring
    ctx.beginPath();
    ctx.arc(cx, cy, moonOrbitR, 0, Math.PI * 2);
    ctx.setLineDash([3, 6]);
    ctx.strokeStyle = isSimple ? "rgba(24, 26, 32, 0.14)" : (isAmoled ? "rgba(255, 255, 255, 0.14)" : "rgba(200, 218, 244, 0.16)");
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);

    const axLen = er * 1.24;
    const axX = Math.sin(AXIAL_TILT_RAD);
    const axY = -Math.cos(AXIAL_TILT_RAD);

    if (!skipEarthInViews) {
    if (state.theme === "hyperreal") {
      const earthSettle = getSettleAmount("earth", nowSec);
      const spin = ((simMs / 86400000) % 1) * Math.PI * 2 + (state.playing ? 0 : nowSec * 0.015) - earthSettle * Math.PI * 0.85 + newYearState.spinBoostAngle;
      drawHyperRealEarth(cx, cy, er, sunDirAngle, spin, nowSec, { haloScale: 1.42, axisScale: 1.24, tiltFactor: 0.52, cityFade: 1 });
      if (state.userLocation) {
        const degToRad = Math.PI / 180;
        const uLon = state.userLocation.lon * degToRad + spin;
        const uLat = state.userLocation.lat * degToRad;
        const uCos = Math.cos(uLat);
        const ux3 = uCos * Math.sin(uLon);
        const uy3 = -Math.sin(uLat);
        const uz3 = uCos * Math.cos(uLon);
        if (uz3 > 0.05) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(AXIAL_TILT_RAD * 0.52);
          const px = ux3 * er, py = uy3 * er;
          const pulse = 1 + 0.35 * Math.sin(nowSec * 3.0);
          ctx.beginPath();
          ctx.arc(px, py, 5.2 * pulse, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255, 210, 120, 0.34)";
          ctx.fill();
          ctx.beginPath();
          ctx.arc(px, py, 3.0, 0, Math.PI * 2);
          ctx.fillStyle = "#ffd278";
          ctx.fill();
          ctx.strokeStyle = "#040711";
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();
        }
      }
    } else {
    // Earth atmospheric glow
    if (!isSimple) {
      const atmo = ctx.createRadialGradient(cx, cy, er * 0.88, cx, cy, er * (isSurreal ? 1.46 : 1.32));
      atmo.addColorStop(0, isAmoled ? "rgba(122, 184, 255, 0.28)" : (isSurreal ? "rgba(96, 184, 255, 0.48)" : "rgba(94, 168, 239, 0.32)"));
      atmo.addColorStop(0.45, isSurreal ? "rgba(56, 134, 232, 0.14)" : "rgba(94, 168, 239, 0.08)");
      atmo.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.beginPath();
      ctx.arc(cx, cy, er * (isSurreal ? 1.46 : 1.32), 0, Math.PI * 2);
      ctx.fillStyle = atmo;
      ctx.fill();
    }

    // Axial tilt line (23.44 deg)
    ctx.beginPath();
    ctx.moveTo(cx - axX * axLen, cy - axY * axLen);
    ctx.lineTo(cx + axX * axLen, cy + axY * axLen);
    ctx.strokeStyle = isSimple ? "rgba(24, 26, 32, 0.26)" : "rgba(210, 228, 255, 0.32)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Large Earth Sphere
    const earthSettle = getSettleAmount("earth", nowSec);
    const spin = ((simMs / 86400000) % 1) * Math.PI * 2 + (state.playing ? 0 : nowSec * 0.015) - earthSettle * Math.PI * 0.85 + newYearState.spinBoostAngle;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, er, 0, Math.PI * 2);
    ctx.clip();

    // Ocean
    if (isSimple) {
      ctx.fillStyle = "#2f6690";
    } else if (isAmoled) {
      ctx.fillStyle = "#3f7ab8";
    } else if (isSurreal) {
      const sx = cx + Math.cos(sunDirAngle) * er * 0.42;
      const sy = cy + Math.sin(sunDirAngle) * er * 0.42;
      const ocean = ctx.createRadialGradient(sx, sy, er * 0.1, cx, cy, er * 1.15);
      ocean.addColorStop(0, "#62c4ff");
      ocean.addColorStop(0.28, "#1e6ec2");
      ocean.addColorStop(0.72, "#0c3368");
      ocean.addColorStop(1, "#051228");
      ctx.fillStyle = ocean;
    } else {
      const sx = cx + Math.cos(sunDirAngle) * er * 0.36;
      const sy = cy + Math.sin(sunDirAngle) * er * 0.36;
      const ocean = ctx.createRadialGradient(sx, sy, er * 0.12, cx, cy, er * 1.1);
      ocean.addColorStop(0, "#70b9f6");
      ocean.addColorStop(0.55, "#2f77c9");
      ocean.addColorStop(1, "#143769");
      ctx.fillStyle = ocean;
    }
    ctx.fillRect(cx - er, cy - er, er * 2, er * 2);

    // Rotating tilted globe features
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(AXIAL_TILT_RAD * 0.52);

    // Real continents projected onto the rotating 3D sphere (matching each theme's palette)
    const earthLandCol = isSimple ? "#5e8f72" : (isAmoled ? "#5eae8b" : (isSurreal ? "#398a5d" : "#47a885"));
    const earthDesertCol = isSurreal ? "rgba(186, 154, 96, 0.72)" : null;
    drawRealEarthContinents(0, 0, er, spin, earthLandCol, earthDesertCol, true);

    // Subtle latitude lines (equator & tropics)
    ctx.strokeStyle = isSimple ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.12)";
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(-er, 0); ctx.lineTo(er, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-er * 0.92, -er * 0.39); ctx.lineTo(er * 0.92, -er * 0.39); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-er * 0.92, er * 0.39); ctx.lineTo(er * 0.92, er * 0.39); ctx.stroke();

    // Drifting cloud wisps in Default & Surreal
    if (!isSimple && !isAmoled) {
      const cloudSpin = spin * 1.18;
      ctx.fillStyle = isSurreal ? "rgba(255,255,255,0.34)" : "rgba(255,255,255,0.22)";
      const clouds = [
        { phi: 0.5, y: -0.34, rx: 0.38, ry: 0.08 },
        { phi: 1.7, y:  0.04, rx: 0.46, ry: 0.09 },
        { phi: 3.0, y:  0.32, rx: 0.34, ry: 0.075 },
        { phi: 4.3, y: -0.14, rx: 0.42, ry: 0.08 },
        { phi: 5.5, y:  0.18, rx: 0.3,  ry: 0.065 }
      ];
      for (const c of clouds) {
        const ang = c.phi + cloudSpin;
        const x = Math.sin(ang) * er * 0.92;
        if (Math.cos(ang) > -0.18) {
          ctx.beginPath();
          ctx.ellipse(x, c.y * er, c.rx * er * Math.max(0.22, Math.abs(Math.cos(ang))), c.ry * er, -0.06, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();

    // Dramatic day/night terminator on right hemisphere (+X is night, -X faces Sun)
    if (isSimple) {
      ctx.fillStyle = "rgba(24, 26, 32, 0.24)";
      ctx.fillRect(cx, cy - er, er, er * 2);
    } else if (isAmoled) {
      const ng = ctx.createLinearGradient(cx - er * 0.12, cy, cx + er * 0.48, cy);
      ng.addColorStop(0, "rgba(0,0,0,0)");
      ng.addColorStop(0.5, "rgba(0,0,0,0.58)");
      ng.addColorStop(1, "rgba(0,0,0,0.88)");
      ctx.fillStyle = ng;
      ctx.fillRect(cx - er, cy - er, er * 2, er * 2);
    } else {
      const ng = ctx.createLinearGradient(cx - er * 0.18, cy, cx + er * 0.62, cy);
      ng.addColorStop(0, "rgba(2, 6, 16, 0)");
      ng.addColorStop(0.32, isSurreal ? "rgba(110, 56, 34, 0.22)" : "rgba(2, 6, 16, 0.22)");
      ng.addColorStop(0.58, "rgba(2, 6, 16, 0.72)");
      ng.addColorStop(1, "rgba(1, 3, 10, 0.94)");
      ctx.fillStyle = ng;
      ctx.fillRect(cx - er, cy - er, er * 2, er * 2);

      // Real city-light clusters rotating smoothly on the night hemisphere
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(AXIAL_TILT_RAD * 0.52);
      drawEarthCityLights(0, 0, er, spin, true, isSurreal ? 1.3 : 1.0, isSurreal ? 0.85 : 0.55);
      ctx.restore();
    }

    // User exact coordinates pin (rotates accurately with real Earth!)
    if (state.userLocation) {
      const degToRad = Math.PI / 180;
      const uLon = state.userLocation.lon * degToRad + spin;
      const uLat = state.userLocation.lat * degToRad;
      const uCos = Math.cos(uLat);
      const ux3 = uCos * Math.sin(uLon);
      const uy3 = -Math.sin(uLat);
      const uz3 = uCos * Math.cos(uLon);
      if (uz3 > 0.05) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(AXIAL_TILT_RAD * 0.52);
        const px = ux3 * er;
        const py = uy3 * er;
        const pulse = 1 + 0.35 * Math.sin(nowSec * 3.0);
        ctx.beginPath();
        ctx.arc(px, py, 5.2 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = isSimple ? "rgba(217, 119, 36, 0.28)" : "rgba(246, 196, 83, 0.32)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, py, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = isSimple ? "#d97724" : "#ffd06b";
        ctx.fill();
        ctx.strokeStyle = isSimple ? "#ffffff" : "#0b0f18";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Sunlit atmospheric limb scatter on left edge
    if (!isSimple) {
      ctx.beginPath();
      ctx.arc(cx, cy, er - 1, sunDirAngle - 1.35, sunDirAngle + 1.35);
      ctx.strokeStyle = isSurreal ? "rgba(155, 224, 255, 0.85)" : "rgba(140, 206, 255, 0.6)";
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }
    ctx.restore();

    // Outer subtle rim on Earth
    ctx.beginPath();
    ctx.arc(cx, cy, er, 0, Math.PI * 2);
    ctx.strokeStyle = isSimple ? "#f7f6f2" : (isAmoled ? "rgba(255,255,255,0.22)" : "rgba(180,220,255,0.35)");
    ctx.lineWidth = isSimple ? 2.5 : 1.1;
    ctx.stroke();
    }
    }

    // Jan 1 / New Year fireworks bursting across the entire Earth disc & limb
    drawEarthFireworks(cx, cy, er, performance.now());

    // Orbiting Moon at true synodic phase angle
    // phase 0 (New) is toward the Sun (left, angle PI); phase 0.5 (Full) is opposite (right, angle 0)
    const moonAngle = Math.PI - moon.phase * Math.PI * 2;
    const mx = cx + Math.cos(moonAngle) * moonOrbitR;
    const my = cy + Math.sin(moonAngle) * moonOrbitR;
    const mr = Math.max(8, Math.min(14, er * 0.19));

    if (!isSimple) {
      const mg = ctx.createRadialGradient(mx, my, mr * 0.4, mx, my, mr * 1.9);
      mg.addColorStop(0, isSurreal ? "rgba(220, 228, 244, 0.28)" : "rgba(220, 228, 244, 0.16)");
      mg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.beginPath();
      ctx.arc(mx, my, mr * 1.9, 0, Math.PI * 2);
      ctx.fillStyle = mg;
      ctx.fill();
    }

    if (state.theme === "hyperreal") {
      drawHyperRealSphere("Moon", mx, my, mr, sunDirAngle, moon.phase * Math.PI * 2);
    } else {
    ctx.save();
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = isSimple ? "#cfccc3" : "#d4d8e0";
    ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);

    // Subtle Moon craters
    ctx.fillStyle = isSimple ? "rgba(120,116,108,0.32)" : "rgba(130,138,154,0.36)";
    ctx.beginPath(); ctx.arc(mx - mr * 0.28, my - mr * 0.22, mr * 0.22, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(mx + mr * 0.25, my + mr * 0.18, mr * 0.28, 0, Math.PI * 2); ctx.fill();

    // Moon night shadow (always facing right/+X away from Sun)
    ctx.fillStyle = isSimple ? "rgba(24, 26, 32, 0.55)" : "rgba(6, 9, 18, 0.85)";
    ctx.fillRect(mx, my - mr, mr, mr * 2);
    ctx.restore();

    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.strokeStyle = isSimple ? "#f7f6f2" : "rgba(255,255,255,0.2)";
    ctx.lineWidth = 1;
    ctx.stroke();
    }

    // Clean labels if Orbit Labels enabled
    if (state.showLabels) {
      ctx.font = "500 10px 'Google Sans', -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isSimple ? "#525660" : (isAmoled ? "#a1a1aa" : "rgba(210, 224, 245, 0.78)");
      ctx.fillText(moon.name, mx, my + mr + 13);

      ctx.font = "500 9px 'Google Sans', -apple-system, sans-serif";
      ctx.fillStyle = isSimple ? "rgba(217, 119, 36, 0.72)" : "rgba(246, 196, 83, 0.62)";
      ctx.textAlign = "left";
      ctx.fillText("SUNLIGHT →", 10, cy);

      ctx.textAlign = "center";
      ctx.fillStyle = isSimple ? "#525660" : "rgba(180, 198, 224, 0.7)";
      ctx.fillText("23.44° N", cx + axX * (axLen + 11), cy + axY * (axLen + 11));
    }
  }

  const VIEW_ORDER = ["solar", "orbit", "earth"];
  const viewTransition = {
    active: false,
    from: "orbit",
    to: "orbit",
    dir: 1,
    startP: 0,
    endP: 1,
    startMs: 0,
    durationMs: 360,
    swipeOffsetPx: 0,
    swiping: false,
    swipeStartX: 0,
    swipeStartY: 0,
    swipeAxisLocked: null,
    wheelCooldownUntil: 0
  };

  function easeOutCubic(t) {
    const k = 1 - t;
    return 1 - k * k * k;
  }

  // Purely visual post-swipe momentum settle (slows smoothly down to exact true model position)
  const viewSettle = {
    active: false,
    view: "orbit",
    startMs: 0,
    delayMs: 90,
    durationMs: 2600
  };

  function triggerViewSettle(viewName, nowMs) {
    viewSettle.active = true;
    viewSettle.view = viewName;
    viewSettle.startMs = nowMs + viewSettle.delayMs;
  }

  function getSettleAmount(viewName, nowSec) {
    if (!viewSettle.active || viewSettle.view !== viewName) return 0;
    const nowMs = nowSec * 1000;
    const elapsed = nowMs - viewSettle.startMs;
    if (elapsed <= 0) return 1; // brief momentum hold during transition entry
    if (elapsed >= viewSettle.durationMs) {
      viewSettle.active = false;
      return 0;
    }
    return 1 - easeOutCubic(elapsed / viewSettle.durationMs);
  }

  function swipeSpanPx() {
    return Math.max(180, Math.min(420, width * 0.6));
  }

  // Single source of truth for BOTH live swipe dragging AND animated completion
  // so releasing a swipe continues from the exact rendered frame with zero flash.
  let skipSunInViews = false;
  let skipEarthInViews = false;
  let skipSunlightInEarthView = false;
  let skipEarthOrbitInViews = false;
  let viewTransitionLabelAlpha = 1;

  function getSolarSunBaseRadius() {
    const availHalfH = Math.max(72, Math.min(cy - safeTopPx, (height - safeBottomPx) - cy));
    const maxR = Math.max(76, Math.min((width - (state.showLabels ? 110 : 60)) * 0.46, availHalfH * 0.92));
    return Math.max(82, maxR * 0.46);
  }

  function drawPersistentTransitionEarth(ex, ey, er, sunDirAngle, spin, nowSec, u) {
    if (state.theme === "hyperreal") {
      drawHyperRealEarth(ex, ey, er, sunDirAngle, spin, nowSec, {
        haloScale: 1.9 + (1.42 - 1.9) * u,
        axisScale: 1.56 + (1.24 - 1.56) * u,
        tiltFactor: 0.55 + (0.52 - 0.55) * u,
        cityFade: 0.85 + 0.15 * u
      });
      return;
    }
    const isSimple = state.theme === "simple";
    const isAmoled = state.theme === "amoled";
    const isSurreal = state.theme === "surreal";
    const nightAngle = sunDirAngle + Math.PI;

    // Atmospheric glow (fades in smoothly from 0 on AMOLED to match View 2)
    if (!isSimple) {
      const atmoFade = isAmoled ? Math.min(1, u / 0.55) : 1;
      if (atmoFade > 0.01) {
        const outerR = er * (isSurreal ? (2.35 + (1.46 - 2.35) * u) : (2.1 + (1.32 - 2.1) * u));
        const atmo = ctx.createRadialGradient(ex, ey, er * 0.85, ex, ey, outerR);
        atmo.addColorStop(0, isAmoled ? `rgba(122, 184, 255, ${(0.28 * atmoFade).toFixed(3)})` : (isSurreal ? "rgba(96, 184, 255, 0.48)" : "rgba(94, 168, 239, 0.34)"));
        atmo.addColorStop(0.45, isSurreal ? "rgba(56, 134, 232, 0.14)" : `rgba(94, 168, 239, ${(0.08 * atmoFade).toFixed(3)})`);
        atmo.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.beginPath();
        ctx.arc(ex, ey, outerR, 0, Math.PI * 2);
        ctx.fillStyle = atmo;
        ctx.fill();
      }
    }

    // Axial tilt line (23.44 deg) + Default View 2 north-pole marker crossfade
    const axLen = er * (1.62 + (1.24 - 1.62) * u);
    const axX = Math.sin(AXIAL_TILT_RAD);
    const axY = -Math.cos(AXIAL_TILT_RAD);
    ctx.beginPath();
    ctx.moveTo(ex - axX * axLen, ey - axY * axLen);
    ctx.lineTo(ex + axX * axLen, ey + axY * axLen);
    const axisAlpha = isSimple
      ? (0.30 + (0.26 - 0.30) * u)
      : (isAmoled ? (0.36 + (0.32 - 0.36) * u) : (isSurreal ? (0.30 + (0.32 - 0.30) * u) : (0.42 + (0.32 - 0.42) * u)));
    ctx.strokeStyle = isSimple ? `rgba(24, 26, 32, ${axisAlpha.toFixed(3)})` : `rgba(210, 228, 255, ${axisAlpha.toFixed(3)})`;
    ctx.lineWidth = isSimple ? (1.25 + (1.1 - 1.25) * u) : 1.1;
    ctx.stroke();

    if (!isSimple && !isAmoled && !isSurreal && u < 0.45) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - u / 0.45);
      ctx.beginPath();
      ctx.arc(ex + axX * axLen, ey + axY * axLen, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(210, 228, 255, 0.85)";
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(ex, ey, er, 0, Math.PI * 2);
    ctx.clip();

    // Ocean
    if (isSimple) {
      ctx.fillStyle = "#2f6690";
    } else if (isAmoled) {
      ctx.fillStyle = "#3f7ab8";
    } else if (isSurreal) {
      const sx = ex + Math.cos(sunDirAngle) * er * 0.42;
      const sy = ey + Math.sin(sunDirAngle) * er * 0.42;
      const ocean = ctx.createRadialGradient(sx, sy, er * 0.1, ex, ey, er * 1.15);
      ocean.addColorStop(0, "#62c4ff");
      ocean.addColorStop(0.28, "#1e6ec2");
      ocean.addColorStop(0.72, "#0c3368");
      ocean.addColorStop(1, "#051228");
      ctx.fillStyle = ocean;
    } else {
      const sx = ex + Math.cos(sunDirAngle) * er * 0.36;
      const sy = ey + Math.sin(sunDirAngle) * er * 0.36;
      const ocean = ctx.createRadialGradient(sx, sy, er * 0.12, ex, ey, er * 1.1);
      ocean.addColorStop(0, "#70b9f6");
      ocean.addColorStop(0.55, "#2f77c9");
      ocean.addColorStop(1, "#143769");
      ctx.fillStyle = ocean;
    }
    ctx.fillRect(ex - er, ey - er, er * 2, er * 2);

    // Rotating tilted globe features
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(AXIAL_TILT_RAD * (0.55 + (0.52 - 0.55) * u));

    const earthLandCol = isSimple ? "#5e8f72" : (isAmoled ? "#5eae8b" : (isSurreal ? "#398a5d" : "#47a885"));
    const earthDesertCol = isSurreal ? "rgba(186, 154, 96, 0.72)" : null;
    drawRealEarthContinents(0, 0, er, spin, earthLandCol, earthDesertCol, true);

    // Subtle latitude lines fading in toward Earth View
    if (u > 0.08) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (u - 0.08) / 0.72);
      ctx.strokeStyle = isSimple ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.12)";
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(-er, 0); ctx.lineTo(er, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-er * 0.92, -er * 0.39); ctx.lineTo(er * 0.92, -er * 0.39); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-er * 0.92, er * 0.39); ctx.lineTo(er * 0.92, er * 0.39); ctx.stroke();
      ctx.restore();
    }

    // Default View 2 rotating meridian line fading out smoothly toward View 3
    if (!isSimple && !isAmoled && !isSurreal && u < 0.55) {
      const mFade = Math.max(0, 1 - u / 0.55);
      const mx = Math.sin(spin) * er;
      ctx.save();
      ctx.globalAlpha = mFade;
      ctx.beginPath();
      ctx.moveTo(-er, 0);
      ctx.lineTo(er, 0);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.abs(mx), er, 0, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 0.75;
      ctx.stroke();
      ctx.restore();
    }

    // Drifting cloud wisps (always on in Surreal; crossfaded in Default to match View 2)
    if (!isSimple && !isAmoled) {
      const cloudFade = isSurreal ? 1 : Math.max(0, Math.min(1, (u - 0.18) / 0.62));
      if (cloudFade > 0.01) {
        const cloudSpin = spin * 1.18;
        ctx.fillStyle = isSurreal ? "rgba(255,255,255,0.34)" : `rgba(255,255,255,${(0.22 * cloudFade).toFixed(3)})`;
        const clouds = [
          { phi: 0.5, y: -0.34, rx: 0.38, ry: 0.08 },
          { phi: 1.7, y:  0.04, rx: 0.46, ry: 0.09 },
          { phi: 3.0, y:  0.32, rx: 0.34, ry: 0.075 },
          { phi: 4.3, y: -0.14, rx: 0.42, ry: 0.08 },
          { phi: 5.5, y:  0.18, rx: 0.3,  ry: 0.065 }
        ];
        for (const c of clouds) {
          const ang = c.phi + cloudSpin;
          const x = Math.sin(ang) * er * 0.92;
          if (Math.cos(ang) > -0.18) {
            ctx.beginPath();
            ctx.ellipse(x, c.y * er, c.rx * er * Math.max(0.22, Math.abs(Math.cos(ang))), c.ry * er, -0.06, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
    ctx.restore();

    // Day/night terminator aligned to smoothly interpolated sunDirAngle
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(nightAngle);
    if (isSimple) {
      ctx.fillStyle = "rgba(24, 26, 32, 0.24)";
      ctx.fillRect(0, -er, er, er * 2);
    } else if (isAmoled) {
      const ng = ctx.createLinearGradient(-er * 0.12, 0, er * 0.48, 0);
      ng.addColorStop(0, "rgba(0,0,0,0)");
      ng.addColorStop(0.5, "rgba(0,0,0,0.58)");
      ng.addColorStop(1, "rgba(0,0,0,0.88)");
      ctx.fillStyle = ng;
      ctx.fillRect(-er, -er, er * 2, er * 2);
    } else {
      const ng = ctx.createLinearGradient(-er * 0.18, 0, er * 0.62, 0);
      ng.addColorStop(0, "rgba(2, 6, 16, 0)");
      ng.addColorStop(0.32, isSurreal ? "rgba(110, 56, 34, 0.22)" : "rgba(2, 6, 16, 0.22)");
      ng.addColorStop(0.58, "rgba(2, 6, 16, 0.72)");
      ng.addColorStop(1, "rgba(1, 3, 10, 0.94)");
      ctx.fillStyle = ng;
      ctx.fillRect(-er, -er, er * 2, er * 2);
    }
    ctx.restore();

    // Real city lights: continuous interpolation in Surreal; smooth fade-in in Default
    if (!isSimple && !isAmoled && (isSurreal || u > 0.25)) {
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(AXIAL_TILT_RAD * (0.55 + (0.52 - 0.55) * u));
      if (isSurreal) {
        const dotR = 0.72 + (1.3 - 0.72) * u;
        const alpha = 0.52 + (0.85 - 0.52) * u;
        drawEarthCityLights(0, 0, er, spin, true, dotR, alpha);
      } else {
        const cityFade = Math.min(1, (u - 0.25) / 0.65);
        drawEarthCityLights(0, 0, er, spin, true, 1.0, 0.55 * cityFade);
      }
      ctx.restore();
    }

    // User GPS location pin fading in smoothly
    if (state.userLocation && u > 0.35) {
      const degToRad = Math.PI / 180;
      const uLon = state.userLocation.lon * degToRad + spin;
      const uLat = state.userLocation.lat * degToRad;
      const uCos = Math.cos(uLat);
      const ux3 = uCos * Math.sin(uLon);
      const uy3 = -Math.sin(uLat);
      const uz3 = uCos * Math.cos(uLon);
      if (uz3 > 0.05) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (u - 0.35) / 0.5);
        ctx.translate(ex, ey);
        ctx.rotate(AXIAL_TILT_RAD * 0.52);
        const px = ux3 * er;
        const py = uy3 * er;
        const pulse = 1 + 0.35 * Math.sin(nowSec * 3.0);
        ctx.beginPath();
        ctx.arc(px, py, 5.2 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = isSimple ? "rgba(217, 119, 36, 0.28)" : "rgba(246, 196, 83, 0.32)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, py, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = isSimple ? "#d97724" : "#ffd06b";
        ctx.fill();
        ctx.strokeStyle = isSimple ? "#ffffff" : "#0b0f18";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Sunlit atmospheric limb scatter (continuous in Surreal; fades in cleanly on AMOLED/Default)
    if (!isSimple) {
      const limbFade = isSurreal ? 1 : Math.min(1, u / 0.55);
      if (limbFade > 0.01) {
        ctx.beginPath();
        ctx.arc(ex, ey, er - (isSurreal ? (0.8 + 0.2 * u) : 1), sunDirAngle - 1.35, sunDirAngle + 1.35);
        ctx.strokeStyle = isSurreal
          ? `rgba(155, 224, 255, ${(0.75 + 0.10 * u).toFixed(3)})`
          : `rgba(140, 206, 255, ${(0.60 * limbFade).toFixed(3)})`;
        ctx.lineWidth = 2.2 + 0.2 * u;
        ctx.stroke();
      }
    }
    ctx.restore();

    // Outer rim matched pixel-for-pixel per theme at both u=0 (View 2) and u=1 (View 3)
    if (isSimple) {
      ctx.beginPath();
      ctx.arc(ex, ey, er, 0, Math.PI * 2);
      ctx.strokeStyle = "#f7f6f2";
      ctx.lineWidth = 2.0 + 0.5 * u;
      ctx.stroke();
    } else if (isAmoled) {
      const rv = Math.round(255 * u);
      const ra = 1.0 + (0.22 - 1.0) * u;
      ctx.beginPath();
      ctx.arc(ex, ey, er, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${rv}, ${rv}, ${rv}, ${ra.toFixed(3)})`;
      ctx.lineWidth = 2.0 + (1.1 - 2.0) * u;
      ctx.stroke();
    } else if (isSurreal) {
      if (u > 0.01) {
        ctx.beginPath();
        ctx.arc(ex, ey, er, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(180, 220, 255, ${(0.35 * u).toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    } else {
      ctx.beginPath();
      ctx.arc(ex, ey, er, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(180, 220, 255, ${(0.55 + (0.35 - 0.55) * u).toFixed(3)})`;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
  }

  function renderViewPair(fromView, toView, dir, p, nowSec) {
    const clamped = Math.max(0, Math.min(1, p));

    // Seamless zoom-into-Earth transition for BOTH Earth Orbit (2) <-> Earth View (3)
    // and direct Solar System (1) <-> Earth View (3)
    const isOrbitEarth =
      (fromView === "orbit" && toView === "earth") ||
      (fromView === "earth" && toView === "orbit");
    const isSolarEarth =
      (fromView === "solar" && toView === "earth") ||
      (fromView === "earth" && toView === "solar");

    if (isOrbitEarth || isSolarEarth) {
      const bgView = isSolarEarth ? "solar" : "orbit";
      const u = fromView === bgView ? clamped : (1 - clamped); // 0 = solar/orbit, 1 = earth detail

      let startP, startEr, startSunAngle, startSpin;
      if (isSolarEarth) {
        // Compute exact View 1 (solar) Earth state
        const availHalfH = Math.max(72, Math.min(cy - safeTopPx, (height - safeBottomPx) - cy));
        const maxR = Math.max(76, Math.min((width - (state.showLabels ? 110 : 60)) * 0.46, availHalfH * 0.92));
        const earthPl = PLANETS.find(pl => pl.isEarth) || PLANETS[2];
        const solarSettle = getSettleAmount("solar", nowSec);
        const nowMs = Date.UTC(state.year, 0, 1) + state.doyFloat * 86400000;
        const daysSinceJ2000 = (nowMs - Date.UTC(2000, 0, 1, 12, 0, 0)) / 86400000;
        const earthPos = getSolarStateAtMs(nowMs);
        const lon = normDeg(earthPos.lambdaEarth - solarSettle * 34);
        startP = planetOrbitPoint(earthPl, lon, maxR);
        startEr = Math.max(4, earthPl.size * Math.max(0.75, Math.min(1.22, maxR / 210)));
        startSunAngle = Math.atan2(cy - startP.y, cx - startP.x);
        startSpin = (daysSinceJ2000 * 0.55 + nowSec * 0.06) % (Math.PI * 2);
      } else {
        // Compute exact View 2 (orbit) Earth state
        const orbitSettle = getSettleAmount("orbit", nowSec);
        const visualDoy = state.doyFloat - orbitSettle * 28;
        const orbitMs = Date.UTC(state.year, 0, 1) + visualDoy * 86400000;
        const solarState = getSolarStateAtMs(orbitMs);
        startP = orbitPoint(solarState);
        startEr = Math.max(12, Math.min(20, baseRadius * (state.theme === "surreal" ? 0.095 : 0.085)));
        startSunAngle = Math.atan2(cy - startP.y, cx - startP.x);
        startSpin = (state.doyFloat * 0.55) % (Math.PI * 2);
      }

      // Compute exact View 3 (earth detail) Earth state
      const bandH = Math.max(160, Math.min(cy - safeTopPx, (height - safeBottomPx) - cy) * 2);
      const detailEr = Math.max(42, Math.min(width, bandH) * 0.26);
      const detailSunAngle = -Math.PI;
      const liveNow = new Date();
      const selectedUtcMs = Date.UTC(state.year, 0, 1) + state.doyFloat * 86400000;
      const liveHourFrac = (liveNow.getUTCHours() + liveNow.getUTCMinutes() / 60 + liveNow.getUTCSeconds() / 3600) / 24;
      const simMs = state.playing ? selectedUtcMs : (Math.floor(selectedUtcMs / 86400000) * 86400000 + liveHourFrac * 86400000);
      const earthSettle = getSettleAmount("earth", nowSec);
      const detailSpin = ((simMs / 86400000) % 1) * Math.PI * 2 + (state.playing ? 0 : nowSec * 0.015) - earthSettle * Math.PI * 0.85;

      // Smooth camera zoom into Earth (background view expands outward centered on Earth itself)
      const bgScale = 1 + u * (isSolarEarth ? 2.4 : 2.15);
      const bgAlpha = Math.max(0, 1 - u * 1.45);
      const detailScale = 0.62 + u * 0.38;
      const detailAlpha = Math.min(1, Math.max(0, (u - 0.1) / 0.9));

      // Travel View 3 sunlight smoothly between the Sun's live screen position and (0, cy) un-boxed
      const sunScreenX = Math.max(-width * 0.2, Math.min(width * 1.2, startP.x + (cx - startP.x) * bgScale));
      const sunScreenY = Math.max(-height * 0.15, Math.min(height * 1.15, startP.y + (cy - startP.y) * bgScale));
      const sunEase = u * u * (3 - 2 * u);
      const sunGlowX = sunScreenX + (0 - sunScreenX) * sunEase;
      const sunGlowY = sunScreenY + (cy - sunScreenY) * sunEase;
      const sunGlowAlpha = Math.max(0, Math.min(1, u * 1.15));
      drawEarthDetailSunlight(sunGlowX, sunGlowY, sunGlowAlpha, u, detailEr);

      skipEarthInViews = true;
      skipSunlightInEarthView = true;
      try {
        drawTransformedView(bgView, nowSec, bgAlpha, bgScale, 0, startP.x, startP.y);
        drawTransformedView("earth", nowSec, detailAlpha, detailScale, 0, cx, cy);
      } finally {
        skipEarthInViews = false;
        skipSunlightInEarthView = false;
      }

      // Interpolated persistent Earth gliding smoothly between orbital position and center stage
      const ex = startP.x + (cx - startP.x) * u;
      const ey = startP.y + (cy - startP.y) * u;
      const er = startEr * Math.pow(detailEr / startEr, u);
      const dAng = Math.atan2(Math.sin(detailSunAngle - startSunAngle), Math.cos(detailSunAngle - startSunAngle));
      const sunAng = startSunAngle + dAng * u;
      const dSpin = Math.atan2(Math.sin(detailSpin - startSpin), Math.cos(detailSpin - startSpin));
      const spin = startSpin + dSpin * u;

      drawPersistentTransitionEarth(ex, ey, er, sunAng, spin, nowSec, u);
      return;
    }

    // Pure centered depth transition: zoom in fade to next view, zoom out fade to previous
    const fromScale = dir > 0 ? (1 + clamped * 0.55) : (1 - clamped * 0.42);
    const toScale   = dir > 0 ? (0.58 + clamped * 0.42) : (1.55 - clamped * 0.55);
    // Slightly faster outgoing fade so the previous view clears cleanly without lingering
    const fromAlpha = Math.max(0, 1 - clamped * 1.18);
    const toAlpha   = Math.min(1, clamped * 1.08);

    // Keep the Sun anchored & persistent when transitioning between Solar System (1) and Earth Orbit (2)
    const persistSun =
      (fromView === "solar" && toView === "orbit") ||
      (fromView === "orbit" && toView === "solar");

    // Cross-gate labels cleanly during Solar <-> Orbit transitions so planet names
    // fade out before month abbreviations and milestone anchors fade in (zero overlap).
    const fromLabelAlpha = Math.max(0, 1 - clamped / 0.34);
    const toLabelAlpha = Math.max(0, Math.min(1, (clamped - 0.52) / 0.42));

    skipSunInViews = persistSun;
    skipEarthOrbitInViews = persistSun;
    try {
      viewTransitionLabelAlpha = fromLabelAlpha;
      drawTransformedView(fromView, nowSec, fromAlpha, fromScale, 0);
      viewTransitionLabelAlpha = toLabelAlpha;
      drawTransformedView(toView, nowSec, toAlpha, toScale, 0);
    } finally {
      skipSunInViews = false;
      skipEarthOrbitInViews = false;
      viewTransitionLabelAlpha = 1;
    }

    if (persistSun) {
      // Persistent Earth orbital lane & swept year-progress arc smoothly zooming between View 1 and View 2
      const uOrbit = fromView === "solar" ? clamped : (1 - clamped); // 0 = solar, 1 = orbit
      const easeOrbit = uOrbit * uOrbit * (3 - 2 * uOrbit);
      const availHalfH = Math.max(72, Math.min(cy - safeTopPx, (height - safeBottomPx) - cy));
      const maxR = Math.max(76, Math.min((width - (state.showLabels ? 110 : 60)) * 0.46, availHalfH * 0.92));
      const earthPl = PLANETS[2];
      const totalDays = daysInYear(state.year);
      const yearStartMs = Date.UTC(state.year, 0, 1);
      const isSimpleT = state.theme === "simple";
      const isAmoledT = state.theme === "amoled";
      const isSurrealT = state.theme === "surreal";

      // Single cached point-pair table per layout/year/eccentricity avoids ~280 Meeus calls/frame
      const trackSteps = 96;
      const cacheKey = `${state.year}|${Math.round(maxR * 2)}|${Math.round(baseRadius * 2)}|${Math.round(cx)}|${Math.round(cy)}|${state.exaggerateEcc ? 1 : 0}`;
      if (!renderViewPair._orbCache || renderViewPair._orbCache.key !== cacheKey) {
        const pts = new Array(trackSteps + 1);
        for (let i = 0; i <= trackSteps; i++) {
          const d = (i / trackSteps) * totalDays;
          const sState = getSolarStateAtMs(yearStartMs + d * 86400000);
          const p1 = planetOrbitPoint(earthPl, sState.lambdaEarth, maxR);
          const p2 = orbitPoint(sState);
          pts[i] = [p1.x, p1.y, p2.x, p2.y];
        }
        renderViewPair._orbCache = { key: cacheKey, pts };
      }
      const orbPts = renderViewPair._orbCache.pts;

      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= trackSteps; i++) {
        const q = orbPts[i];
        const px = q[0] + (q[2] - q[0]) * easeOrbit;
        const py = q[1] + (q[3] - q[1]) * easeOrbit;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      const trackLwSolar = 1.6;
      const trackLwOrbit = (isSimpleT || isAmoledT) ? 1.5 : 1.25;
      ctx.strokeStyle = isSimpleT
        ? `rgba(24, 26, 32, ${(0.18 + (0.14 - 0.18) * easeOrbit).toFixed(3)})`
        : (isAmoledT
          ? `rgba(180, 210, 255, ${(0.32 + (0.15 - 0.32) * easeOrbit).toFixed(3)})`
          : `rgba(165, 200, 240, ${(0.36 + (0.16 - 0.36) * easeOrbit).toFixed(3)})`);
      ctx.lineWidth = trackLwSolar + (trackLwOrbit - trackLwSolar) * easeOrbit;
      ctx.stroke();

      // Reuse cached track points up to the exact fractional current day
      const curFrac = Math.max(0, Math.min(1, state.doyFloat / totalDays)) * trackSteps;
      const curFull = Math.floor(curFrac);
      const curT = curFrac - curFull;
      ctx.beginPath();
      for (let i = 0; i <= curFull; i++) {
        const q = orbPts[i];
        const px = q[0] + (q[2] - q[0]) * easeOrbit;
        const py = q[1] + (q[3] - q[1]) * easeOrbit;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      if (curFull < trackSteps && curT > 0.001) {
        const q0 = orbPts[curFull];
        const q1 = orbPts[curFull + 1];
        const p1x = q0[0] + (q1[0] - q0[0]) * curT;
        const p1y = q0[1] + (q1[1] - q0[1]) * curT;
        const p2x = q0[2] + (q1[2] - q0[2]) * curT;
        const p2y = q0[3] + (q1[3] - q0[3]) * curT;
        ctx.lineTo(p1x + (p2x - p1x) * easeOrbit, p1y + (p2y - p1y) * easeOrbit);
      }
      ctx.strokeStyle = isSimpleT
        ? "#2f6690"
        : (isAmoledT ? "#7ab8ff" : (isSurrealT ? "rgba(116, 192, 255, 0.78)" : "rgba(94, 168, 239, 0.74)"));
      ctx.lineWidth = 2.2 + (((isSimpleT || isAmoledT) ? 2.6 : 2.2) - 2.2) * easeOrbit;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.restore();

      // Sun behavior kept completely untouched
      const solarSunBase = getSolarSunBaseRadius();
      const orbitSunBase = baseRadius;
      const fromR = fromView === "solar" ? solarSunBase : orbitSunBase;
      const toR   = toView === "solar"   ? solarSunBase : orbitSunBase;
      const origBase = baseRadius;
      baseRadius = fromR + (toR - fromR) * clamped;
      drawSun(nowSec);
      baseRadius = origBase;
    }
  }

  function startTransition(fromView, toView, dir, startP, endP, durationMs, commitView) {
    viewTransition.from = fromView;
    viewTransition.to = toView;
    viewTransition.dir = dir;
    viewTransition.startP = startP;
    viewTransition.endP = endP;
    viewTransition.startMs = performance.now();
    viewTransition.durationMs = Math.max(110, durationMs);
    viewTransition.active = true;
    viewTransition.swipeOffsetPx = 0;

    if (commitView) {
      state.view = toView;
      triggerViewSettle(toView, viewTransition.startMs);
      savePrefs();
      updatePrefButtons();
      updateReadouts();
    }
  }

  function switchView(nextView, fromStartup = false) {
    if (!VIEW_ORDER.includes(nextView)) return;
    if (!fromStartup && startupState && startupState.running) {
      finishStartupInstant();
      if (nextView === state.view) return;
    }
    if (nextView === state.view && !viewTransition.active) return;

    const fromIdx = VIEW_ORDER.indexOf(state.view);
    const toIdx = VIEW_ORDER.indexOf(nextView);
    const dir = toIdx >= fromIdx ? 1 : -1;
    startTransition(state.view, nextView, dir, 0, 1, 460, true);
  }

  function renderSingleView(viewName, nowSec) {
    if (viewName === "solar") {
      drawSolarSystemView(nowSec);
      return;
    }
    if (viewName === "earth") {
      drawEarthDetailView(nowSec);
      return;
    }
    drawOrbitPath();
    drawMilestonesAndEvents();

    const orbitSettle = getSettleAmount("orbit", nowSec);
    const visualDoy = state.doyFloat - orbitSettle * 28;
    const currentMs = Date.UTC(state.year, 0, 1) + visualDoy * 86400000;
    const solarState = getSolarStateAtMs(currentMs);
    const p = orbitPoint(solarState);

    drawSunEarthRay(p);
    if (!skipSunInViews) {
      drawSun(nowSec);
    }
    drawMinimalEarth(p, solarState);
  }

  // Reusable offscreen compositing buffers so each view fades as ONE solid flat layer
  // (zero internal shape ghosting, zero alpha popping, smooth 60fps zoom-fade).
  const offBufA = document.createElement("canvas");
  const offBufB = document.createElement("canvas");
  let offSlot = 0;

  function ensureOffscreenBuffer(buf) {
    const transDpr = Math.min(dpr, 2);
    const tw = Math.max(1, Math.round(width * transDpr));
    const th = Math.max(1, Math.round(height * transDpr));
    if (buf.width !== tw || buf.height !== th) {
      buf.width = tw;
      buf.height = th;
    }
    return transDpr;
  }

  function drawTransformedView(viewName, nowSec, alpha, scale, offsetX, pivotX = cx, pivotY = cy) {
    if (alpha <= 0.01) return;
    const buf = (offSlot++ % 2 === 0) ? offBufA : offBufB;
    const transDpr = ensureOffscreenBuffer(buf);
    const offCtx = buf.getContext("2d");

    offCtx.setTransform(transDpr, 0, 0, transDpr, 0, 0);
    offCtx.clearRect(0, 0, width, height);
    offCtx.globalAlpha = 1;

    const mainCtx = ctx;
    ctx = offCtx;
    try {
      renderSingleView(viewName, nowSec);
    } finally {
      ctx = mainCtx;
    }

    mainCtx.save();
    mainCtx.globalAlpha = Math.max(0, Math.min(1, alpha));
    mainCtx.translate(pivotX + offsetX, pivotY);
    mainCtx.scale(scale, scale);
    mainCtx.translate(-pivotX, -pivotY);
    mainCtx.drawImage(buf, 0, 0, width, height);
    mainCtx.restore();
  }

  function renderOrbit(nowMs) {
    const nowSec = nowMs / 1000;

    // Smoothly glide from true screen center during startup -> intended resting layout on UI reveal
    let centerMix = 0;
    if (typeof startupState !== "undefined") {
      if (startupState.centered) {
        centerMix = 1;
      } else if (startupState.recenterStartMs > 0) {
        const rt = (nowMs - startupState.recenterStartMs) / 920;
        if (rt >= 1) {
          startupState.recenterStartMs = 0;
          centerMix = 0;
        } else {
          centerMix = 1 - easeOutCubic(Math.max(0, rt));
        }
      }
    }
    if (centerMix > 0.0005) {
      const fullCenterRadius = Math.max(64, Math.min(width * 0.43, height * 0.41));
      const invM = 1 - centerMix;
      safeTopPx = normalSafeTopPx * invM;
      safeBottomPx = normalSafeBottomPx * invM;
      cx = width / 2;
      cy = normalCy + (height / 2 - normalCy) * centerMix;
      baseRadius = normalBaseRadius + (fullCenterRadius - normalBaseRadius) * centerMix;
    } else {
      safeTopPx = normalSafeTopPx;
      safeBottomPx = normalSafeBottomPx;
      cx = width / 2;
      cy = normalCy;
      baseRadius = normalBaseRadius;
    }

    offSlot = 0;
    ctx.clearRect(0, 0, width, height);

    drawStars(nowSec);

    // Unified smooth transition (handles tab clicks, swipe completion, and swipe bounce-back)
    if (viewTransition.active) {
      const rawT = (nowMs - viewTransition.startMs) / viewTransition.durationMs;
      if (rawT >= 1) {
        viewTransition.active = false;
        renderSingleView(state.view, nowSec);
        return;
      }
      const eased = easeOutCubic(Math.max(0, rawT));
      const p = viewTransition.startP + (viewTransition.endP - viewTransition.startP) * eased;
      renderViewPair(viewTransition.from, viewTransition.to, viewTransition.dir, p, nowSec);
      return;
    }

    // Live horizontal swipe preview using the exact same renderViewPair math
    if (viewTransition.swiping && Math.abs(viewTransition.swipeOffsetPx) > 1) {
      const curIdx = VIEW_ORDER.indexOf(state.view);
      const dragX = viewTransition.swipeOffsetPx;
      const neighborIdx = dragX < 0 ? curIdx + 1 : curIdx - 1;
      const hasNeighbor = neighborIdx >= 0 && neighborIdx < VIEW_ORDER.length;

      if (hasNeighbor) {
        const dir = dragX < 0 ? 1 : -1;
        const p = Math.min(1, Math.abs(dragX) / swipeSpanPx());
        renderViewPair(state.view, VIEW_ORDER[neighborIdx], dir, p, nowSec);
      } else {
        // Gentle rubber-band resistance at first/last view
        const rubber = Math.sign(dragX) * Math.min(42, Math.abs(dragX) * 0.2);
        drawTransformedView(state.view, nowSec, 1, 1, rubber);
      }
      return;
    }

    renderSingleView(state.view, nowSec);
  }

  /* ----------------------------------------------------------
     UI Sync & Calendar Rendering
  ---------------------------------------------------------- */
  function updateReadouts() {
    const total = daysInYear(state.year);
    const dt = dateFromDayOfYear(state.year, state.doyFloat);
    const ms = Date.UTC(state.year, 0, 1) + state.doyFloat * 86400000;
    const s = getSolarStateAtMs(ms);
    const season = getSeasonInfo(s.lambdaSun, state.hemisphere);

    const dayNum = Math.floor(state.doyFloat) + 1;
    const pct = (state.doyFloat / total) * 100;
    const remaining = Math.max(0, total - dayNum);

    // Slider
    yearSlider.max = String(total - 0.01);
    yearSlider.value = String(state.doyFloat);
    scrubberDayLabel.textContent = `Day ${dayNum} of ${total}`;
    scrubberPctLabel.textContent = `${pct.toFixed(1)}% of year`;
    const fillCol = state.theme === "simple" ? "#2f6690" : (state.theme === "amoled" ? "#7ab8ff" : "#5ea8ef");
    const trackCol = state.theme === "simple" ? "#e0ded6" : "rgba(255, 255, 255, 0.14)";
    yearSlider.style.background = `linear-gradient(to right, ${fillCol} ${pct.toFixed(2)}%, ${trackCol} ${pct.toFixed(2)}%)`;

    // Metrics adapted to the active diagram view
    if (state.view === "earth") {
      const liveNow = new Date();
      const moon = getMoonInfo(state.playing ? ms : Date.UTC(dt.year, dt.month, dt.day, liveNow.getUTCHours(), liveNow.getUTCMinutes()));
      metricLabel1.textContent = "Moon Phase";
      metricDistAU.textContent = moon.name;
      metricDistKm.textContent = `${(moon.illum * 100).toFixed(0)}% illuminated`;

      metricLabel2.textContent = "Local Time";
      metricSpeed.textContent = formatLocalTime(liveNow);
      metricOrbitNote.textContent = USER_TZ.split("/").pop().replace(/_/g, " ");

      if (state.userLocation) {
        const st = getSunTimesForLocation(dt.year, dt.month, dt.day, state.userLocation.lat, state.userLocation.lon);
        metricLabel3.textContent = "Sunrise / Set";
        if (st.polar === "day") {
          metricLon.textContent = "24h Daylight";
          metricTilt.textContent = "Midnight sun";
        } else if (st.polar === "night") {
          metricLon.textContent = "Polar Night";
          metricTilt.textContent = "Sun below horizon";
        } else {
          metricLon.textContent = `${formatLocalTimeOnly(st.sunrise)} · ${formatLocalTimeOnly(st.sunset)}`;
          const h = Math.floor(st.dayLengthHrs);
          const m = Math.round((st.dayLengthHrs - h) * 60);
          metricTilt.textContent = `${h}h ${m}m daylight`;
        }
      } else {
        metricLabel3.textContent = "Rotation";
        metricLon.textContent = "15.0° / hr";
        metricTilt.textContent = `Axial tilt 23.44°`;
      }

      metricLabel4.textContent = "Lunar Age";
      metricProgress.textContent = `${moon.ageDays.toFixed(1)} d`;
      metricRemaining.textContent = `of 29.5 d cycle`;
    } else if (state.view === "solar") {
      metricLabel1.textContent = "Earth Distance";
      metricDistAU.textContent = `${s.rAU.toFixed(4)} AU`;
      metricDistKm.textContent = `${(s.rKm / 1e6).toFixed(1)}M km`;

      metricLabel2.textContent = "Earth Speed";
      metricSpeed.textContent = `${s.speedKms.toFixed(2)} km/s`;
      metricOrbitNote.textContent = "8 planets active";

      metricLabel3.textContent = "Solar Longitude";
      metricLon.textContent = `${s.lambdaSun.toFixed(1)}°`;
      metricTilt.textContent = state.exaggerateEcc ? "Exaggerated ellipses" : "Compressed scale";

      metricLabel4.textContent = "Days Lived";
      metricProgress.textContent = `${dayNum}`;
      metricRemaining.textContent = remaining === 0 ? "Final day of year" : `${remaining} day${remaining === 1 ? "" : "s"} left`;
    } else {
      metricLabel1.textContent = "Sun Distance";
      metricDistAU.textContent = `${s.rAU.toFixed(4)} AU`;
      metricDistKm.textContent = `${(s.rKm / 1e6).toFixed(1)}M km`;

      metricLabel2.textContent = "Orbital Speed";
      metricSpeed.textContent = `${s.speedKms.toFixed(2)} km/s`;
      metricOrbitNote.textContent = state.exaggerateEcc ? "Exaggerated view" : `True e = ${s.e.toFixed(4)}`;

      metricLabel3.textContent = "Solar Longitude";
      metricLon.textContent = `${s.lambdaSun.toFixed(1)}°`;
      metricTilt.textContent = "Axial tilt 23.44°";

      metricLabel4.textContent = "Days Lived";
      metricProgress.textContent = `${dayNum}`;
      metricRemaining.textContent = remaining === 0 ? "Final day of year" : `${remaining} day${remaining === 1 ? "" : "s"} left`;
    }

    // Top Today banner (always real current local date in "27 December, Monday" format)
    const nowLocal = getTodayLocal();
    const todayObj = new Date(nowLocal.year, nowLocal.month, nowLocal.day);
    todayBannerDate.textContent = `${nowLocal.day} ${MONTH_NAMES[nowLocal.month]}, ${WEEKDAYS_LONG[todayObj.getDay()]}`;
    tzCodeText.textContent = getShortTZ(new Date());

    // Selected date hero in calendar panel
    const localDateObj = new Date(dt.year, dt.month, dt.day);
    heroWeekday.textContent = _fmtHeroWeekday ? _fmtHeroWeekday.format(localDateObj) : WEEKDAYS_LONG[localDateObj.getDay()];
    heroDate.textContent = _fmtHeroDate ? _fmtHeroDate.format(localDateObj) : `${localDateObj.getDate()} ${MONTH_NAMES[localDateObj.getMonth()]} ${localDateObj.getFullYear()}`;
    seasonDot.style.background = season.color;
    heroSeasonText.textContent = `${season.name} · ${state.hemisphere === "N" ? "Northern" : "Southern"} Hemisphere`;
  }

  function renderCalendar() {
    const weekdays = state.weekStart === 0 ? WEEKDAYS_SUN : WEEKDAYS_MON;
    weekdaysRow.innerHTML = weekdays.map(w => `<div>${w}</div>`).join("");

    calMonthName.textContent = MONTH_NAMES[state.viewMonth];
    calYearText.textContent = String(state.viewYear);

    const firstDay = new Date(state.viewYear, state.viewMonth, 1).getDay();
    const leading = (firstDay - state.weekStart + 7) % 7;
    const numDays = new Date(state.viewYear, state.viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(state.viewYear, state.viewMonth, 0).getDate();

    const selectedDt = dateFromDayOfYear(state.year, state.doyFloat);
    const selectedISO = toISODate(selectedDt.year, selectedDt.month, selectedDt.day);
    const todayISO = toISODate(today.year, today.month, today.day);

    const milestones = getYearMilestones(state.viewYear);
    const msMap = new Map();
    for (const m of milestones) {
      if (!msMap.has(m.iso)) msMap.set(m.iso, []);
      msMap.get(m.iso).push(m);
    }

    const evMap = new Map();
    for (const ev of state.events) {
      if (!evMap.has(ev.date)) evMap.set(ev.date, []);
      evMap.get(ev.date).push(ev);
    }

    const totalCells = Math.ceil((leading + numDays) / 7) * 7;
    let html = "";

    for (let i = 0; i < totalCells; i++) {
      let y = state.viewYear;
      let m = state.viewMonth;
      let d;
      let isOther = false;

      if (i < leading) {
        isOther = true;
        d = prevMonthDays - leading + i + 1;
        m -= 1;
        if (m < 0) { m = 11; y -= 1; }
      } else if (i >= leading + numDays) {
        isOther = true;
        d = i - leading - numDays + 1;
        m += 1;
        if (m > 11) { m = 0; y += 1; }
      } else {
        d = i - leading + 1;
      }

      const iso = toISODate(y, m, d);
      const classes = ["day-cell"];
      if (isOther) classes.push("other-month");
      if (iso === todayISO) classes.push("is-today");
      if (iso === selectedISO) classes.push("selected");

      const dayMilestones = msMap.get(iso) || [];
      const dayEvents = evMap.get(iso) || [];

      const dots = [];
      for (const dm of dayMilestones.slice(0, 1)) {
        dots.push(`<span class="dot" style="background:${dm.color}" title="${dm.label}"></span>`);
      }
      for (const de of dayEvents.slice(0, 3 - dots.length)) {
        dots.push(`<span class="dot" style="background:${de.color || "#5ea8ef"}" title="${escapeAttr(de.title)}"></span>`);
      }

      html += `
        <button type="button" class="${classes.join(" ")}" data-iso="${iso}" aria-label="${MONTH_NAMES[m]} ${d}, ${y}">
          <span>${d}</span>
          <span class="day-dots">${dots.join("")}</span>
        </button>
      `;
    }

    daysGrid.innerHTML = html;
    daysGrid.querySelectorAll(".day-cell").forEach(btn => {
      btn.addEventListener("click", () => {
        const [yy, mm, dd] = btn.dataset.iso.split("-").map(Number);
        selectDate(yy, mm - 1, dd, true);
      });
    });
  }

  function renderMilestones() {
    milestonesTitle.textContent = `${state.year} Astronomical Anchors`;
    const milestones = getYearMilestones(state.year);
    const selDt = dateFromDayOfYear(state.year, state.doyFloat);
    const selISO = toISODate(selDt.year, selDt.month, selDt.day);

    milestoneChips.innerHTML = milestones.map(m => `
      <button type="button" class="ms-chip ${m.iso === selISO ? "active" : ""}" data-iso="${m.iso}">
        <span class="ms-name" style="color:${m.iso === selISO ? "#fff" : m.color}">${m.short}</span>
        <span class="ms-date">${MONTH_SHORT[m.month]} ${m.day}</span>
      </button>
    `).join("");

    milestoneChips.querySelectorAll(".ms-chip").forEach(btn => {
      btn.addEventListener("click", () => {
        const [yy, mm, dd] = btn.dataset.iso.split("-").map(Number);
        selectDate(yy, mm - 1, dd, true);
      });
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/'/g, "&#39;");
  }

  function renderEvents() {
    const selDt = dateFromDayOfYear(state.year, state.doyFloat);
    const selISO = toISODate(selDt.year, selDt.month, selDt.day);
    eventsTitle.textContent = `Events · ${MONTH_SHORT[selDt.month]} ${selDt.day}`;

    const milestones = getYearMilestones(state.year).filter(m => m.iso === selISO);
    const dayEvents = state.events
      .filter(ev => ev.date === selISO)
      .sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99"));

    let html = "";

    for (const m of milestones) {
      const localTimeStr = formatLocalTime(m.dt);
      html += `
        <div class="event-item astro">
          <div class="event-body">
            <div class="event-title">${escapeHtml(m.label)}</div>
            <div class="event-meta">${escapeHtml(localTimeStr)} · ${m.desc} · ${m.rAU.toFixed(4)} AU</div>
          </div>
        </div>
      `;
    }

    for (const ev of dayEvents) {
      const metaParts = [];
      if (ev.time) metaParts.push(ev.time);
      if (ev.notes) metaParts.push(ev.notes);
      html += `
        <div class="event-item" style="border-left-color:${ev.color || "#5ea8ef"}">
          <div class="event-body">
            <div class="event-title">${escapeHtml(ev.title)}</div>
            ${metaParts.length ? `<div class="event-meta">${escapeHtml(metaParts.join(" · "))}</div>` : ""}
          </div>
          <div class="event-actions">
            <button class="event-action-btn" type="button" data-edit="${ev.id}" title="Edit event">✎</button>
            <button class="event-action-btn del" type="button" data-del="${ev.id}" title="Delete event">✕</button>
          </div>
        </div>
      `;
    }

    if (!html) {
      html = `<div class="empty-events">No events scheduled for ${MONTH_SHORT[selDt.month]} ${selDt.day}. Click <strong>+ Add Event</strong> to pin one on the orbit.</div>`;
    }

    eventsList.innerHTML = html;

    eventsList.querySelectorAll("[data-edit]").forEach(btn => {
      btn.addEventListener("click", () => openEditEvent(btn.dataset.edit));
    });
    eventsList.querySelectorAll("[data-del]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.del;
        state.events = state.events.filter(e => e.id !== id);
        saveEvents();
        refreshAllUI();
        showToast("Event removed");
      });
    });
  }

  function refreshAllUI() {
    updateReadouts();
    renderCalendar();
    renderMilestones();
    renderEvents();
    updatePrefButtons();
  }

  function updatePrefButtons() {
    document.body.setAttribute("data-theme", state.theme);
    viewSwitcher.querySelectorAll(".view-tab").forEach(btn => {
      const active = btn.dataset.view === state.view;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    themeGrid.querySelectorAll(".theme-chip").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.theme === state.theme);
    });
    toggleLabelsInput.checked = state.showLabels;
    visPlaybackToggle.checked = state.showPlayback;
    visMetricsToggle.checked = state.showMetrics;
    visAnchorsToggle.checked = state.showAnchors;

    playerFabWrap.classList.toggle("is-hidden", !state.showPlayback);
    if (!state.showPlayback) state.playerOpen = false;
    playbackRow.classList.toggle("is-collapsed", !state.showPlayback || !state.playerOpen);
    playerFabBtn.classList.toggle("open", state.showPlayback && state.playerOpen);
    playerFabBtn.setAttribute("aria-expanded", (state.showPlayback && state.playerOpen) ? "true" : "false");
    metricsStrip.classList.toggle("is-hidden", !state.showMetrics);
    telemetryDock.classList.remove("is-hidden");
    anchorsSection.classList.toggle("is-hidden", !state.showAnchors);

    toggleEccBtn.classList.toggle("active", state.exaggerateEcc);
    toggleEccBtn.textContent = state.exaggerateEcc ? "Exaggerated" : "True Orbit";
    toggleHemiBtn.textContent = state.hemisphere === "N" ? "North" : "South";
    toggleHemiBtn.classList.toggle("active", state.hemisphere === "S");
    toggleWeekStartBtn.textContent = state.weekStart === 0 ? "Sun–Sat" : "Mon–Sun";
    if (toggleClockFmtBtn) toggleClockFmtBtn.textContent = state.hour12 ? "12-hour" : "24-hour";
    if (toggleRenderQualityBtn) {
      const rqMap = { native: "Native", high: "High (2×)", ultra: "Ultra (3×)" };
      toggleRenderQualityBtn.textContent = rqMap[state.renderQuality] || "Native";
    }
    if (userNameSummary) userNameSummary.textContent = state.userName ? state.userName : "Your Name";
    if (editNameBtn) editNameBtn.textContent = state.userName ? "Edit" : "Set";
    if (state.userLocation) {
      const latStr = `${Math.abs(state.userLocation.lat).toFixed(2)}°${state.userLocation.lat >= 0 ? "N" : "S"}`;
      const lonStr = `${Math.abs(state.userLocation.lon).toFixed(2)}°${state.userLocation.lon >= 0 ? "E" : "W"}`;
      locCoordsLabel.textContent = `${latStr}, ${lonStr}`;
      useLocationBtn.textContent = "Update";
      useLocationBtn.classList.add("active");
      clearLocationBtn.classList.remove("is-hidden");
    } else {
      locCoordsLabel.textContent = "Coordinates";
      useLocationBtn.textContent = "Use GPS";
      useLocationBtn.classList.remove("active");
      clearLocationBtn.classList.add("is-hidden");
    }
  }

  function selectDate(y, m, d, syncViewMonth = false) {
    state.year = y;
    state.doyFloat = dayOfYearFromDate(y, m, d);
    if (syncViewMonth) {
      state.viewYear = y;
      state.viewMonth = m;
    }
    refreshAllUI();
  }

  function stepDays(delta) {
    const total = daysInYear(state.year);
    let next = state.doyFloat + delta;
    if (next >= total) {
      state.year += 1;
      next -= total;
    } else if (next < 0) {
      state.year -= 1;
      next += daysInYear(state.year);
    }
    state.doyFloat = next;
    const dt = dateFromDayOfYear(state.year, state.doyFloat);
    state.viewYear = dt.year;
    state.viewMonth = dt.month;
    refreshAllUI();
  }

  /* ----------------------------------------------------------
     Animation Loop (Smooth Year Revolution)
  ---------------------------------------------------------- */
  let rafId = null;
  let lastFrameTime = null;
  let lastUISyncDay = -1;

  function tick(nowMs) {
    if (lastFrameTime === null) lastFrameTime = nowMs;
    const dtSec = Math.min(0.1, (nowMs - lastFrameTime) / 1000);
    lastFrameTime = nowMs;

    if (state.playing) {
      const total = daysInYear(state.year);
      let next = state.doyFloat + state.speedDaysPerSec * dtSec;
      if (next >= total) {
        next -= total;
        state.year += 1;
      }
      state.doyFloat = next;

      const curDayInt = Math.floor(state.doyFloat);
      updateReadouts();
      if (curDayInt !== lastUISyncDay) {
        lastUISyncDay = curDayInt;
        const dObj = dateFromDayOfYear(state.year, state.doyFloat);
        if (dObj.month !== state.viewMonth || dObj.year !== state.viewYear) {
          state.viewMonth = dObj.month;
          state.viewYear = dObj.year;
        }
        renderCalendar();
        renderMilestones();
        renderEvents();
      }
    }

    renderOrbit(nowMs);
    rafId = requestAnimationFrame(tick);
  }

  function setPlaying(val) {
    state.playing = val;
    playIcon.style.display = val ? "none" : "block";
    pauseIcon.style.display = val ? "block" : "none";
  }

  /* ----------------------------------------------------------
     Controls & Modal Event Listeners
  ---------------------------------------------------------- */
  playPauseBtn.addEventListener("click", () => setPlaying(!state.playing));
  prevDayBtn.addEventListener("click", () => stepDays(-1));
  nextDayBtn.addEventListener("click", () => stepDays(1));

  speedSelect.addEventListener("change", () => {
    state.speedDaysPerSec = parseFloat(speedSelect.value) || 18.25;
  });

  yearSlider.addEventListener("input", () => {
    state.doyFloat = parseFloat(yearSlider.value) || 0;
    const dObj = dateFromDayOfYear(state.year, state.doyFloat);
    state.viewYear = dObj.year;
    state.viewMonth = dObj.month;
    refreshAllUI();
  });

  todayBtn.addEventListener("click", () => {
    const t = getTodayLocal();
    selectDate(t.year, t.month, t.day, true);
    showToast("Jumped to today");
  });

  prevMonthBtn.addEventListener("click", () => {
    state.viewMonth -= 1;
    if (state.viewMonth < 0) {
      state.viewMonth = 11;
      state.viewYear -= 1;
    }
    renderCalendar();
  });

  nextMonthBtn.addEventListener("click", () => {
    state.viewMonth += 1;
    if (state.viewMonth > 11) {
      state.viewMonth = 0;
      state.viewYear += 1;
    }
    renderCalendar();
  });

  prevYearBtn.addEventListener("click", () => {
    state.viewYear -= 1;
    state.year = state.viewYear;
    const maxD = daysInYear(state.year) - 1;
    if (state.doyFloat > maxD) state.doyFloat = maxD;
    refreshAllUI();
  });

  nextYearBtn.addEventListener("click", () => {
    state.viewYear += 1;
    state.year = state.viewYear;
    const maxD = daysInYear(state.year) - 1;
    if (state.doyFloat > maxD) state.doyFloat = maxD;
    refreshAllUI();
  });

  const menuViewport = document.getElementById("menuViewport");
  const menuPageRoot = document.getElementById("menuPageRoot");
  const menuPageDetail = document.getElementById("menuPageDetail");
  const menuBackBtn = document.getElementById("menuBackBtn");
  const menuDetailTitle = document.getElementById("menuDetailTitle");
  const menuSectionLabels = {
    theme: "Theme",
    visibility: "Show / Hide",
    solar: "Solar System",
    location: "Location & Time",
    backup: "Backup"
  };
  let activeMenuSection = null;
  let menuResetTimer = null;

  function syncMenuHeight(targetEl) {
    if (!menuViewport || !targetEl) return;
    const h = targetEl.offsetHeight;
    if (h > 0) menuViewport.style.height = `${h}px`;
  }

  function openMenuSection(key) {
    if (!settingsMenu || !menuPageDetail || !menuPageRoot) return;
    activeMenuSection = key;
    settingsMenu.querySelectorAll(".menu-section").forEach(sec => {
      sec.classList.toggle("is-active", sec.dataset.menuSection === key);
    });
    if (menuDetailTitle) menuDetailTitle.textContent = menuSectionLabels[key] || "Settings";
    if (menuViewport) menuViewport.style.height = `${menuPageRoot.offsetHeight}px`;
    menuPageDetail.setAttribute("aria-hidden", "false");
    menuPageRoot.setAttribute("aria-hidden", "true");
    if (menuViewport) void menuViewport.offsetHeight;
    settingsMenu.classList.add("is-detail");
    requestAnimationFrame(() => syncMenuHeight(menuPageDetail));
  }

  function closeMenuSection(instant = false) {
    if (!settingsMenu || !menuPageRoot || !menuPageDetail) return;
    activeMenuSection = null;
    if (instant) {
      settingsMenu.classList.add("is-dragging");
      settingsMenu.classList.remove("is-detail");
      menuPageDetail.style.transform = "";
      menuPageDetail.style.opacity = "";
      menuPageRoot.style.transform = "";
      menuPageRoot.style.opacity = "";
      if (menuViewport) menuViewport.style.height = "";
      menuPageDetail.setAttribute("aria-hidden", "true");
      menuPageRoot.setAttribute("aria-hidden", "false");
      void settingsMenu.offsetWidth;
      settingsMenu.classList.remove("is-dragging");
      return;
    }
    if (menuViewport) menuViewport.style.height = `${menuPageDetail.offsetHeight}px`;
    menuPageDetail.style.transform = "";
    menuPageDetail.style.opacity = "";
    menuPageRoot.style.transform = "";
    menuPageRoot.style.opacity = "";
    menuPageDetail.setAttribute("aria-hidden", "true");
    menuPageRoot.setAttribute("aria-hidden", "false");
    if (menuViewport) void menuViewport.offsetHeight;
    settingsMenu.classList.remove("is-detail");
    requestAnimationFrame(() => {
      syncMenuHeight(menuPageRoot);
      setTimeout(() => {
        if (!activeMenuSection && menuViewport) menuViewport.style.height = "";
      }, 360);
    });
  }

  function setMenuOpen(open) {
    if (menuResetTimer) {
      clearTimeout(menuResetTimer);
      menuResetTimer = null;
    }
    settingsMenu.classList.toggle("open", open);
    menuToggleBtn.classList.toggle("open", open);
    menuToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      if (menuViewport && menuPageRoot && !settingsMenu.classList.contains("is-detail")) {
        menuViewport.style.height = "";
      }
    } else {
      menuResetTimer = setTimeout(() => {
        if (!settingsMenu.classList.contains("open")) closeMenuSection(true);
      }, 260);
    }
  }

  settingsMenu.querySelectorAll(".menu-cat-row").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openMenuSection(btn.dataset.menuTarget);
    });
  });

  if (menuBackBtn) {
    menuBackBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeMenuSection(false);
    });
  }

  // Android-style swipe right inside detail view to slide smoothly back to root menu
  if (menuPageDetail) {
    let menuDrag = null;
    menuPageDetail.addEventListener("pointerdown", (e) => {
      if (!activeMenuSection || !settingsMenu.classList.contains("is-detail")) return;
      if (e.target.closest("input, button, select, textarea, .switch")) return;
      menuDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, active: false, dx: 0 };
    });
    menuPageDetail.addEventListener("pointermove", (e) => {
      if (!menuDrag || e.pointerId !== menuDrag.id) return;
      const dx = e.clientX - menuDrag.startX;
      const dy = e.clientY - menuDrag.startY;
      if (!menuDrag.active) {
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { menuDrag = null; return; }
        if (dx > 10 && Math.abs(dx) > Math.abs(dy)) {
          menuDrag.active = true;
          settingsMenu.classList.add("is-dragging");
        } else {
          return;
        }
      }
      const clamped = Math.max(0, dx);
      menuDrag.dx = clamped;
      const w = Math.max(200, menuViewport ? menuViewport.offsetWidth : 276);
      const frac = Math.min(1, clamped / w);
      menuPageDetail.style.transform = `translateX(${clamped}px)`;
      menuPageDetail.style.opacity = `${1 - frac * 0.55}`;
      menuPageRoot.style.transform = `translateX(${-28 + frac * 28}%) scale(${0.97 + frac * 0.03})`;
      menuPageRoot.style.opacity = `${frac}`;
    });
    const endMenuDrag = () => {
      if (!menuDrag) return;
      const wasActive = menuDrag.active;
      const dx = menuDrag.dx;
      menuDrag = null;
      if (!wasActive) return;
      settingsMenu.classList.remove("is-dragging");
      if (dx > 56) {
        closeMenuSection(false);
      } else {
        menuPageDetail.style.transform = "";
        menuPageDetail.style.opacity = "";
        menuPageRoot.style.transform = "";
        menuPageRoot.style.opacity = "";
      }
    };
    menuPageDetail.addEventListener("pointerup", endMenuDrag);
    menuPageDetail.addEventListener("pointercancel", endMenuDrag);
  }

  menuToggleBtn.addEventListener("click", e => {
    e.stopPropagation();
    setMenuOpen(!settingsMenu.classList.contains("open"));
  });

  viewSwitcher.querySelectorAll(".view-tab").forEach(btn => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  // Swipe-interactable view switching (touch, mouse drag, and trackpad horizontal swipe)
  canvas.addEventListener("pointerdown", e => {
    if (viewTransition.active) {
      viewTransition.active = false;
    }
    viewTransition.swiping = true;
    viewTransition.swipeStartX = e.clientX;
    viewTransition.swipeStartY = e.clientY;
    viewTransition.swipeOffsetPx = 0;
    viewTransition.swipeAxisLocked = null;
    canvas.classList.add("swiping");
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener("pointermove", e => {
    if (!viewTransition.swiping) return;
    const dx = e.clientX - viewTransition.swipeStartX;
    const dy = e.clientY - viewTransition.swipeStartY;
    if (!viewTransition.swipeAxisLocked && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      viewTransition.swipeAxisLocked = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    }
    if (viewTransition.swipeAxisLocked === "x") {
      viewTransition.swipeOffsetPx = dx;
    }
  });

  function finishSwipe(e) {
    if (!viewTransition.swiping) return;
    const dx = viewTransition.swipeOffsetPx;
    const span = swipeSpanPx();
    const currentP = Math.min(1, Math.abs(dx) / span);
    const threshold = Math.max(44, Math.min(96, width * 0.11));
    const curIdx = VIEW_ORDER.indexOf(state.view);

    viewTransition.swiping = false;
    viewTransition.swipeOffsetPx = 0;
    viewTransition.swipeAxisLocked = null;
    canvas.classList.remove("swiping");
    if (e && e.pointerId != null && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (dx <= -threshold && curIdx < VIEW_ORDER.length - 1) {
      // Hand off directly from exact drag progress -> 1.0 (zero flash/snap)
      const remaining = 1 - currentP;
      startTransition(state.view, VIEW_ORDER[curIdx + 1], 1, currentP, 1, 420 * remaining, true);
    } else if (dx >= threshold && curIdx > 0) {
      const remaining = 1 - currentP;
      startTransition(state.view, VIEW_ORDER[curIdx - 1], -1, currentP, 1, 420 * remaining, true);
    } else if (Math.abs(dx) > 2) {
      // Smoothly spring back from currentP -> 0.0
      const neighborIdx = dx < 0 ? curIdx + 1 : curIdx - 1;
      if (neighborIdx >= 0 && neighborIdx < VIEW_ORDER.length) {
        const dir = dx < 0 ? 1 : -1;
        startTransition(state.view, VIEW_ORDER[neighborIdx], dir, currentP, 0, 240 * currentP, false);
      }
    }
  }

  canvas.addEventListener("pointerup", finishSwipe);
  canvas.addEventListener("pointercancel", finishSwipe);

  canvas.addEventListener("wheel", e => {
    const now = performance.now();
    if (now < viewTransition.wheelCooldownUntil) return;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 26) {
      e.preventDefault();
      const curIdx = VIEW_ORDER.indexOf(state.view);
      if (e.deltaX > 0 && curIdx < VIEW_ORDER.length - 1) {
        switchView(VIEW_ORDER[curIdx + 1]);
        viewTransition.wheelCooldownUntil = now + 520;
      } else if (e.deltaX < 0 && curIdx > 0) {
        switchView(VIEW_ORDER[curIdx - 1]);
        viewTransition.wheelCooldownUntil = now + 520;
      }
    }
  }, { passive: false });

  themeGrid.querySelectorAll(".theme-chip").forEach(btn => {
    btn.addEventListener("click", () => {
      state.theme = btn.dataset.theme;
      savePrefs();
      updatePrefButtons();
      renderOrbit(performance.now());
    });
  });

  document.addEventListener("click", e => {
    if (settingsMenu.classList.contains("open") && !settingsMenu.contains(e.target) && !menuToggleBtn.contains(e.target)) {
      setMenuOpen(false);
    }
  });

  toggleLabelsInput.addEventListener("change", () => {
    state.showLabels = toggleLabelsInput.checked;
    savePrefs();
    updatePrefButtons();
    resizeCanvas();
  });

  playerFabBtn.addEventListener("click", () => {
    if (!state.showPlayback) return;
    state.playerOpen = !state.playerOpen;
    updatePrefButtons();
  });

  visPlaybackToggle.addEventListener("change", () => {
    state.showPlayback = visPlaybackToggle.checked;
    if (!state.showPlayback) state.playerOpen = false;
    savePrefs();
    updatePrefButtons();
  });

  visMetricsToggle.addEventListener("change", () => {
    state.showMetrics = visMetricsToggle.checked;
    savePrefs();
    updatePrefButtons();
    resizeCanvas();
  });

  visAnchorsToggle.addEventListener("change", () => {
    state.showAnchors = visAnchorsToggle.checked;
    savePrefs();
    updatePrefButtons();
  });

  toggleEccBtn.addEventListener("click", () => {
    state.exaggerateEcc = !state.exaggerateEcc;
    savePrefs();
    refreshAllUI();
  });

  toggleHemiBtn.addEventListener("click", () => {
    state.hemisphere = state.hemisphere === "N" ? "S" : "N";
    savePrefs();
    refreshAllUI();
  });

  let _lastBannerGreetingHour = -1;
  function updateBannerClock() {
    const now = new Date();
    if (todayBannerTime) todayBannerTime.textContent = formatBannerClock(now);
    const h = now.getHours();
    if (todayBannerGreeting && h !== _lastBannerGreetingHour) {
      _lastBannerGreetingHour = h;
      todayBannerGreeting.textContent = buildGreetingText();
    }
  }

  if (toggleClockFmtBtn) {
    toggleClockFmtBtn.addEventListener("click", () => {
      state.hour12 = !state.hour12;
      savePrefs();
      updatePrefButtons();
      updateBannerClock();
      updateReadouts();
    });
  }

  if (toggleRenderQualityBtn) {
    toggleRenderQualityBtn.addEventListener("click", () => {
      const order = ["native", "high", "ultra"];
      const nextIdx = (order.indexOf(state.renderQuality) + 1) % order.length;
      state.renderQuality = order[nextIdx];
      savePrefs();
      updatePrefButtons();
      resizeCanvas();
      renderOrbit(performance.now());
    });
  }

  toggleWeekStartBtn.addEventListener("click", () => {
    state.weekStart = state.weekStart === 0 ? 1 : 0;
    savePrefs();
    refreshAllUI();
  });

  useLocationBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      showToast("Geolocation is unavailable in this browser");
      return;
    }
    useLocationBtn.textContent = "Locating…";
    navigator.geolocation.getCurrentPosition(
      pos => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const acc = Math.round(pos.coords.accuracy || 0);
        state.userLocation = { lat, lon, acc };
        state.hemisphere = lat >= 0 ? "N" : "S";
        savePrefs();
        refreshAllUI();
        renderOrbit(performance.now());
        showToast(acc > 0 ? `Location updated (±${acc >= 1000 ? (acc / 1000).toFixed(1) + " km" : acc + " m"})` : "Location updated · Sunrise & pin active");
      },
      err => {
        updatePrefButtons();
        if (err && err.code === 1) {
          showToast("Location permission denied — using timezone only");
        } else if (err && err.code === 3) {
          showToast("GPS timed out — move near a window or retry");
        } else {
          showToast("Location unavailable — check device location settings");
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });

  clearLocationBtn.addEventListener("click", () => {
    state.userLocation = null;
    savePrefs();
    refreshAllUI();
    renderOrbit(performance.now());
    showToast("Coordinates cleared");
  });

  // Modal helpers
  function openNewEventModal() {
    state.editingEventId = null;
    modalTitle.textContent = "New Event";
    const dt = dateFromDayOfYear(state.year, state.doyFloat);
    evTitle.value = "";
    evDate.value = toISODate(dt.year, dt.month, dt.day);
    evTime.value = "";
    evNotes.value = "";
    setSwatchColor("#5ea8ef");
    eventModal.classList.add("open");
    setTimeout(() => evTitle.focus(), 40);
  }

  function openEditEvent(id) {
    const ev = state.events.find(e => e.id === id);
    if (!ev) return;
    state.editingEventId = id;
    modalTitle.textContent = "Edit Event";
    evTitle.value = ev.title;
    evDate.value = ev.date;
    evTime.value = ev.time || "";
    evNotes.value = ev.notes || "";
    setSwatchColor(ev.color || "#5ea8ef");
    eventModal.classList.add("open");
    setTimeout(() => evTitle.focus(), 40);
  }

  function closeModal() {
    eventModal.classList.remove("open");
  }

  function setSwatchColor(color) {
    state.selectedColor = color;
    colorPicker.querySelectorAll(".swatch-btn").forEach(btn => {
      btn.classList.toggle("selected", btn.dataset.color === color);
    });
  }

  colorPicker.querySelectorAll(".swatch-btn").forEach(btn => {
    btn.addEventListener("click", () => setSwatchColor(btn.dataset.color));
  });

  openAddEventBtn.addEventListener("click", openNewEventModal);
  closeModalBtn.addEventListener("click", closeModal);
  cancelModalBtn.addEventListener("click", closeModal);
  eventModal.addEventListener("click", e => {
    if (e.target === eventModal) closeModal();
  });

  eventForm.addEventListener("submit", e => {
    e.preventDefault();
    const title = evTitle.value.trim();
    const date = evDate.value;
    if (!title || !date) return;

    if (state.editingEventId) {
      const idx = state.events.findIndex(ev => ev.id === state.editingEventId);
      if (idx >= 0) {
        state.events[idx] = {
          ...state.events[idx],
          title,
          date,
          time: evTime.value,
          notes: evNotes.value.trim(),
          color: state.selectedColor
        };
      }
      showToast("Event updated");
    } else {
      state.events.push({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        date,
        time: evTime.value,
        notes: evNotes.value.trim(),
        color: state.selectedColor
      });
      showToast("Event pinned to orbit");
    }

    saveEvents();
    closeModal();
    const [yy, mm, dd] = date.split("-").map(Number);
    selectDate(yy, mm - 1, dd, true);
  });

  // Keyboard shortcuts (ignore while typing in inputs)
  window.addEventListener("keydown", e => {
    if (eventModal.classList.contains("open")) {
      if (e.key === "Escape") closeModal();
      return;
    }
    if (e.key === "Escape" && settingsMenu.classList.contains("open")) {
      setMenuOpen(false);
      return;
    }
    if (e.key === "Escape" && state.playerOpen) {
      state.playerOpen = false;
      updatePrefButtons();
      return;
    }
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.code === "Space") {
      e.preventDefault();
      setPlaying(!state.playing);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stepDays(e.shiftKey ? 7 : 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepDays(e.shiftKey ? -7 : -1);
    } else if (e.key === "1") {
      switchView("solar");
    } else if (e.key === "2") {
      switchView("orbit");
    } else if (e.key === "3") {
      switchView("earth");
    } else if (e.key.toLowerCase() === "t") {
      const t = getTodayLocal();
      selectDate(t.year, t.month, t.day, true);
      showToast("Jumped to today");
    }
  });

  /* ----------------------------------------------------------
     Cinematic Startup Sequence (runs fresh on every app open)
  ---------------------------------------------------------- */
  const startupPrompt = document.getElementById("startupPrompt");
  const startupSkip = document.getElementById("startupSkip");
  const startupAudio = document.getElementById("startupAudio");
  const jingleAudio = document.getElementById("jingleAudio");
  const newYearAudio = document.getElementById("newYearAudio");
  const namePromptOverlay = document.getElementById("namePromptOverlay");
  const namePromptForm = document.getElementById("namePromptForm");
  const namePromptEyebrow = document.getElementById("namePromptEyebrow");
  const namePromptTitle = document.getElementById("namePromptTitle");
  const namePromptInput = document.getElementById("namePromptInput");
  const namePromptSkip = document.getElementById("namePromptSkip");
  const greetingOverlay = document.getElementById("greetingOverlay");
  const greetingTitle = document.getElementById("greetingTitle");
  const greetingHint = document.getElementById("greetingHint");
  const todayBannerGreeting = document.getElementById("todayBannerGreeting");

  let namePromptMode = "onboarding"; // "onboarding" | "edit"

  function getTimeGreeting(dateObj) {
    let hour = dateObj.getHours();
    if (_fmtHour24) {
      try {
        const hStr = _fmtHour24.format(dateObj);
        const parsed = parseInt(hStr, 10);
        if (!Number.isNaN(parsed)) hour = parsed % 24;
      } catch (_) {}
    }
    if (hour >= 5 && hour < 12) return "Good morning";
    if (hour >= 12 && hour < 17) return "Good afternoon";
    if (hour >= 17 && hour < 21) return "Good evening";
    return "Good night";
  }

  function buildGreetingText() {
    const g = getTimeGreeting(new Date());
    return state.userName ? `${g}, ${state.userName}` : g;
  }

  function showOverlayFade(el) {
    if (!el) return;
    el.classList.remove("is-hidden");
    el.classList.remove("is-visible");
    void el.offsetWidth; // force reflow so opacity:0 commits before transition
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.classList.add("is-visible");
      });
    });
  }

  function hideOverlayFade(el, ms = 850) {
    if (!el || el.classList.contains("is-hidden")) return;
    el.classList.remove("is-visible");
    setTimeout(() => {
      if (!el.classList.contains("is-visible")) {
        el.classList.add("is-hidden");
      }
    }, ms);
  }

  function openNamePrompt(mode) {
    namePromptMode = mode;
    if (mode === "edit") {
      namePromptEyebrow.textContent = "Preferences";
      namePromptTitle.textContent = "Update your name";
      namePromptSkip.textContent = "Cancel";
    } else {
      namePromptEyebrow.textContent = "Welcome";
      namePromptTitle.textContent = "What should we call you?";
      namePromptSkip.textContent = "Skip";
    }
    namePromptInput.value = state.userName || "";
    showOverlayFade(namePromptOverlay);
    setTimeout(() => { try { namePromptInput.focus(); namePromptInput.select(); } catch (_) {} }, 250);
  }

  function closeNamePrompt() {
    hideOverlayFade(namePromptOverlay, 850);
  }

  function updateBannerGreeting() {
    if (!todayBannerGreeting) return;
    todayBannerGreeting.textContent = buildGreetingText();
  }

  function completeIntroReveal() {
    startupSkip.classList.add("is-hidden");
    hideOverlayFade(greetingOverlay, 750);
    fadeOutAudio(startupAudio, 650);
    playJingleNow();
    startupState.running = false;
    switchView("orbit", true);
    startupState.timers.push(setTimeout(() => {
      startupState.centered = false;
      startupState.recenterStartMs = performance.now();
      updateBannerGreeting();
      document.body.classList.remove("is-startup");
      switchView("earth", true);
      if (isNewYearDayNow()) {
        const curY = new Date().getFullYear();
        if ((state.lastNewYearYear || 0) < curY) {
          startupState.timers.push(setTimeout(() => {
            startNewYearCelebration(curY - 1, curY, { preview: false });
          }, 1400));
        }
      }
    }, 1100));
  }

  function submitNamePrompt(saveValue) {
    if (saveValue) {
      state.userName = (namePromptInput.value || "").trim().slice(0, 32);
    }
    updateBannerGreeting();
    if (namePromptMode === "onboarding") {
      state.hasCompletedIntro = true;
      savePrefs();
      updatePrefButtons();
      closeNamePrompt();
      // After name card fades out, finish cleanly with the jingle & reveal (At a Glance shows greeting)
      startupState.timers.push(setTimeout(() => {
        if (!startupState.running) return;
        completeIntroReveal();
      }, 550));
    } else {
      savePrefs();
      updatePrefButtons();
      closeNamePrompt();
    }
  }

  const startupState = {
    running: false,
    waitingForGesture: false,
    centered: false,
    recenterStartMs: 0,
    startMs: 0,
    timers: [],
    jinglePrimed: false,
    jinglePlayingRequested: false,
    jingleCtx: null,
    jingleBuffer: null,
    jingleDecoding: false,
    jingleSource: null
  };

  function clearStartupTimers() {
    for (const t of startupState.timers) clearTimeout(t);
    startupState.timers = [];
  }

  function decodeDataUriToArrayBuffer(dataUri) {
    if (!dataUri || !dataUri.startsWith("data:")) return null;
    const commaIdx = dataUri.indexOf(",");
    if (commaIdx === -1) return null;
    const binStr = atob(dataUri.slice(commaIdx + 1));
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = binStr.charCodeAt(i);
    return bytes.buffer;
  }

  // Mobile Safari & Chrome unlock audio per-element inside a direct user gesture.
  // Prime both the <audio id="jingleAudio"> element and a Web Audio fallback buffer.
  function primeJingleAudio() {
    if (startupState.jinglePrimed) return;
    startupState.jinglePrimed = true;

    if (jingleAudio) {
      jingleAudio.muted = true;
      jingleAudio.currentTime = 0;
      const p = jingleAudio.play();
      const finishPrime = () => {
        if (!startupState.jinglePlayingRequested) {
          jingleAudio.pause();
          jingleAudio.currentTime = 0;
        }
        jingleAudio.muted = false;
        jingleAudio.volume = 1;
      };
      if (p && typeof p.then === "function") {
        p.then(finishPrime).catch(() => {
          jingleAudio.muted = false;
          jingleAudio.volume = 1;
          startupState.jinglePrimed = false;
        });
      } else {
        finishPrime();
      }
    }

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        if (!startupState.jingleCtx) startupState.jingleCtx = new AudioCtx();
        if (startupState.jingleCtx.state === "suspended") {
          startupState.jingleCtx.resume().catch(() => {});
        }
        if (!startupState.jingleBuffer && !startupState.jingleDecoding && jingleAudio) {
          const jSrc = jingleAudio.getAttribute("src") || "";
          const decodeBuf = (ab) => {
            if (!ab) return;
            startupState.jingleDecoding = true;
            startupState.jingleCtx.decodeAudioData(ab, (buf) => {
              startupState.jingleBuffer = buf;
              startupState.jingleDecoding = false;
            }, () => {
              startupState.jingleDecoding = false;
            });
          };
          if (jSrc.startsWith("data:")) {
            decodeBuf(decodeDataUriToArrayBuffer(jSrc));
          } else if (window.location.protocol === "http:" || window.location.protocol === "https:") {
            startupState.jingleDecoding = true;
            fetch(jSrc)
              .then(r => (r.ok ? r.arrayBuffer() : null))
              .then(ab => {
                if (ab) {
                  startupState.jingleCtx.decodeAudioData(ab, (buf) => {
                    startupState.jingleBuffer = buf;
                    startupState.jingleDecoding = false;
                  }, () => {
                    startupState.jingleDecoding = false;
                  });
                } else {
                  startupState.jingleDecoding = false;
                }
              })
              .catch(() => { startupState.jingleDecoding = false; });
          }
        }
      }
    } catch (_) {}
  }

  function playJingleBufferFallback() {
    const ctx = startupState.jingleCtx;
    const buf = startupState.jingleBuffer;
    if (!ctx || !buf) return;
    try {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      if (startupState.jingleSource) {
        try { startupState.jingleSource.stop(); } catch (_) {}
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.onended = () => {
        if (startupState.jingleSource === src) startupState.jingleSource = null;
      };
      startupState.jingleSource = src;
      src.start(0);
    } catch (_) {}
  }

  function playJingleNow() {
    startupState.jinglePlayingRequested = true;
    if (jingleAudio) {
      jingleAudio.muted = false;
      jingleAudio.volume = 1;
      try { jingleAudio.currentTime = 0; } catch (_) {}
      const p = jingleAudio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          playJingleBufferFallback();
        });
      }
    } else {
      playJingleBufferFallback();
    }
  }

  function stopJingleNow() {
    startupState.jinglePlayingRequested = false;
    if (jingleAudio && !jingleAudio.paused) {
      jingleAudio.pause();
      try { jingleAudio.currentTime = 0; } catch (_) {}
    }
    if (startupState.jingleSource) {
      try { startupState.jingleSource.stop(); } catch (_) {}
      startupState.jingleSource = null;
    }
  }

  const _audioFadeTimers = new WeakMap();
  function fadeOutAudio(audioEl, ms = 600) {
    if (!audioEl || audioEl.paused) return;
    const prevIv = _audioFadeTimers.get(audioEl);
    if (prevIv) clearInterval(prevIv);
    const startVol = audioEl.volume;
    const steps = 12;
    let i = 0;
    const iv = setInterval(() => {
      i++;
      try { audioEl.volume = Math.max(0, startVol * (1 - i / steps)); } catch (_) {}
      if (i >= steps) {
        clearInterval(iv);
        _audioFadeTimers.delete(audioEl);
        audioEl.pause();
        try { audioEl.currentTime = 0; } catch (_) {}
        try { audioEl.volume = startVol; } catch (_) {}
      }
    }, Math.max(20, ms / steps));
    _audioFadeTimers.set(audioEl, iv);
  }

  function finishStartupInstant() {
    clearStartupTimers();
    startupState.running = false;
    startupState.waitingForGesture = false;
    if (startupState.centered) {
      startupState.centered = false;
      startupState.recenterStartMs = performance.now();
    }
    startupPrompt.classList.add("is-hidden");
    startupSkip.classList.add("is-hidden");
    if (namePromptOverlay) { namePromptOverlay.classList.remove("is-visible"); namePromptOverlay.classList.add("is-hidden"); }
    if (greetingOverlay) { greetingOverlay.classList.remove("is-visible"); greetingOverlay.classList.add("is-hidden"); }
    updateBannerGreeting();
    if (!state.hasCompletedIntro) state.hasCompletedIntro = true;
    fadeOutAudio(startupAudio, 300);
    stopJingleNow();
    document.body.classList.remove("is-startup");
    state.view = "earth";
    savePrefs();
    updatePrefButtons();
    updateReadouts();
    renderOrbit(performance.now());
  }

  function runStartupSequence(withAudio) {
    clearStartupTimers();
    startupState.waitingForGesture = false;
    startupState.running = true;
    startupState.jinglePlayingRequested = false;
    startupState.startMs = performance.now();
    startupPrompt.classList.add("is-hidden");
    startupSkip.classList.remove("is-hidden");

    // Start strictly on Solar System (View 1)
    state.view = "solar";
    updatePrefButtons();
    updateReadouts();

    if (withAudio && startupAudio) {
      startupAudio.currentTime = 0;
      startupAudio.volume = 1;
      startupAudio.play().catch(() => {});
    }
    if (withAudio) primeJingleAudio();

    if (!state.hasCompletedIntro) {
      // First visit: let solar system build (0-5.4s), then blur & fade in the name box
      startupState.timers.push(setTimeout(() => {
        if (!startupState.running) return;
        startupSkip.classList.add("is-hidden");
        openNamePrompt("onboarding");
      }, 5400));
    } else {
      // Returning visit (or Replay Intro): let solar system load (0-5.4s),
      // blur & fade in greeting (5.4s), hold, fade out (7.9s), then jingle & reveal (9.0s)
      if (greetingTitle) greetingTitle.textContent = buildGreetingText();
      if (greetingHint) greetingHint.classList.add("is-hidden");
      startupState.timers.push(setTimeout(() => {
        if (!startupState.running) return;
        showOverlayFade(greetingOverlay);
      }, 5400));
      startupState.timers.push(setTimeout(() => {
        if (!startupState.running) return;
        hideOverlayFade(greetingOverlay, 800);
      }, 7900));
      startupState.timers.push(setTimeout(() => {
        if (!startupState.running) return;
        completeIntroReveal();
      }, 9000));
    }
  }

  function beginFullIntro(forceReplay = false) {
    clearStartupTimers();
    if (greetingOverlay) { greetingOverlay.classList.remove("is-visible"); greetingOverlay.classList.add("is-hidden"); }
    if (namePromptOverlay) { namePromptOverlay.classList.remove("is-visible"); namePromptOverlay.classList.add("is-hidden"); }
    document.body.classList.add("is-startup");
    state.view = "solar";
    updatePrefButtons();
    updateReadouts();
    startupState.running = true;
    startupState.centered = true;
    startupState.recenterStartMs = 0;

    if (forceReplay) {
      runStartupSequence(true);
      return;
    }

    // Hold frame at t=0 (empty starfield waiting for gesture) unless autoplay succeeds immediately
    startupState.startMs = performance.now() + 9999999;
    if (startupAudio) {
      startupAudio.currentTime = 0;
      startupAudio.volume = 1;
      const p = startupAudio.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          runStartupSequence(false);
        }).catch(() => {
          startupState.waitingForGesture = true;
          startupPrompt.classList.remove("is-hidden");
        });
      } else {
        runStartupSequence(false);
      }
    } else {
      runStartupSequence(false);
    }
  }

  function beginStartupOnOpen() {
    updateBannerGreeting();
    beginFullIntro(false);
  }

  if (namePromptForm) {
    namePromptForm.addEventListener("submit", (e) => {
      e.preventDefault();
      submitNamePrompt(true);
    });
  }
  if (namePromptSkip) {
    namePromptSkip.addEventListener("click", () => {
      submitNamePrompt(false);
    });
  }
  if (editNameBtn) {
    editNameBtn.addEventListener("click", () => {
      setMenuOpen(false);
      openNamePrompt("edit");
    });
  }
  if (replayIntroBtn) {
    replayIntroBtn.addEventListener("click", () => {
      setMenuOpen(false);
      beginFullIntro(true);
    });
  }

  let nyConfetti = [];
  let nyConfettiRaf = 0;
  let nyConfettiLastMs = 0;

  function positionNewYearStageToDiagram() {
    if (!newYearStage || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      newYearStage.style.left = `${(rect.left + cx).toFixed(1)}px`;
      newYearStage.style.top = `${(rect.top + cy).toFixed(1)}px`;
    }
  }

  function resizeConfettiCanvas() {
    if (!newYearConfettiCanvas) return;
    const dprC = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    newYearConfettiCanvas.width = Math.max(1, Math.round(w * dprC));
    newYearConfettiCanvas.height = Math.max(1, Math.round(h * dprC));
    const cctx = newYearConfettiCanvas.getContext("2d");
    if (cctx) cctx.setTransform(dprC, 0, 0, dprC, 0, 0);
  }

  function getConfettiPalette() {
    return state.theme === "simple"
      ? ["#d97724", "#2f6690", "#3a8f72", "#c85555", "#7a63a8", "#e0a82e"]
      : ["#ffd278", "#7ab8ff", "#ff8fa3", "#7ef2c8", "#c8a2ff", "#ffffff"];
  }

  function spawnPartyPopper(side) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ox = side === "left" ? 18 : w - 18;
    const oy = h - 18;
    const cols = getConfettiPalette();
    for (let i = 0; i < 42; i++) {
      const spread = (Math.random() - 0.5) * 0.72;
      const baseAng = side === "left" ? -Math.PI * 0.34 : -Math.PI * 0.66;
      const ang = baseAng + spread;
      const spd = 340 + Math.random() * 480;
      nyConfetti.push({
        x: ox, y: oy,
        vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        w: 5 + Math.random() * 6, h: 3 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2, rotSpd: (Math.random() - 0.5) * 10,
        tilt: Math.random() * Math.PI * 2, tiltSpd: 3 + Math.random() * 5,
        col: cols[Math.floor(Math.random() * cols.length)],
        life: 0, maxLife: 4.5 + Math.random() * 2.5, drag: 0.982
      });
    }
  }

  function spawnAmbientConfetti(count) {
    const w = window.innerWidth;
    const cols = getConfettiPalette();
    for (let i = 0; i < count; i++) {
      nyConfetti.push({
        x: Math.random() * w, y: -14 - Math.random() * 80,
        vx: (Math.random() - 0.5) * 48, vy: 55 + Math.random() * 85,
        w: 5 + Math.random() * 5, h: 3 + Math.random() * 3.5,
        rot: Math.random() * Math.PI * 2, rotSpd: (Math.random() - 0.5) * 5,
        tilt: Math.random() * Math.PI * 2, tiltSpd: 2 + Math.random() * 4,
        col: cols[Math.floor(Math.random() * cols.length)],
        life: 0, maxLife: 7.5 + Math.random() * 4.5, drag: 0.996
      });
    }
  }

  function stepNewYearConfetti(nowMs) {
    if (!newYearConfettiCanvas) return;
    if (!nyConfettiLastMs) nyConfettiLastMs = nowMs;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - nyConfettiLastMs) / 1000));
    nyConfettiLastMs = nowMs;
    positionNewYearStageToDiagram();

    const w = window.innerWidth;
    const h = window.innerHeight;
    if (newYearState.active && nyConfetti.length < 130 && Math.random() < 0.45) {
      spawnAmbientConfetti(2);
    }

    const cctx = newYearConfettiCanvas.getContext("2d");
    if (!cctx) return;
    cctx.clearRect(0, 0, w, h);

    for (let i = nyConfetti.length - 1; i >= 0; i--) {
      const p = nyConfetti[i];
      p.life += dt;
      if (p.life >= p.maxLife || p.y > h + 40) {
        nyConfetti.splice(i, 1);
        continue;
      }
      p.vx *= Math.pow(p.drag, dt * 60);
      p.vy = p.vy * Math.pow(p.drag, dt * 60) + 260 * dt;
      p.x += p.vx * dt + Math.sin(p.life * 2.6 + p.rot) * 18 * dt;
      p.y += p.vy * dt;
      p.rot += p.rotSpd * dt;
      p.tilt += p.tiltSpd * dt;

      const fade = Math.min(1, p.life * 3) * Math.min(1, (p.maxLife - p.life) * 0.9);
      cctx.save();
      cctx.globalAlpha = Math.max(0, fade * 0.92);
      cctx.translate(p.x, p.y);
      cctx.rotate(p.rot);
      cctx.scale(1, Math.cos(p.tilt));
      cctx.fillStyle = p.col;
      cctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
      cctx.restore();
    }

    if (newYearState.active || nyConfetti.length > 0) {
      nyConfettiRaf = requestAnimationFrame(stepNewYearConfetti);
    } else {
      nyConfettiRaf = 0;
      newYearConfettiCanvas.classList.add("is-hidden");
    }
  }

  function clearNewYearTimers() {
    while (newYearState.timers.length) clearTimeout(newYearState.timers.pop());
    if (newYearState.rafId) {
      cancelAnimationFrame(newYearState.rafId);
      newYearState.rafId = 0;
    }
  }

  function showNewYearNode(el) {
    if (!newYearStage) return;
    positionNewYearStageToDiagram();
    newYearStage.innerHTML = "";
    newYearStage.appendChild(el);
    newYearStage.classList.add("has-aura");
    void el.offsetWidth;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => el.classList.add("is-visible"));
    });
  }

  function hideCurrentNewYearNode() {
    if (!newYearStage) return;
    newYearStage.classList.remove("has-aura");
    const child = newYearStage.firstElementChild;
    if (!child) return;
    child.classList.remove("is-visible");
    child.classList.add("is-exiting");
  }

  function finishNewYearCelebration(opts = {}) {
    clearNewYearTimers();
    hideCurrentNewYearNode();
    newYearState.active = false;
    newYearState.spinTargetVel = 0;
    newYearState.solarBoostDays = 0;
    if (!opts.keepFireworks && !isNewYearDayNow()) {
      newYearState.forceFireworks = false;
    }
    if (newYearSkipBtn) newYearSkipBtn.classList.add("is-hidden");
    if (newYearCredits) newYearCredits.classList.remove("is-visible");

    if (newYearConfettiCanvas) {
      newYearConfettiCanvas.classList.remove("is-visible");
      setTimeout(() => {
        if (!newYearState.active && newYearConfettiCanvas) {
          newYearConfettiCanvas.classList.add("is-hidden");
        }
      }, 1550);
    }

    // Smooth homogenous transition into normal View 3 (NO abrupt view re-switch when already in View 3!)
    document.body.classList.remove("is-startup");
    if (state.view !== "earth") {
      switchView("earth", true);
    }
    requestAnimationFrame(() => {
      resizeCanvas();
      positionNewYearStageToDiagram();
    });
    setTimeout(() => {
      if (!newYearState.active) {
        if (newYearStage) newYearStage.innerHTML = "";
        if (newYearOverlay) newYearOverlay.classList.add("is-hidden");
      }
    }, 1350);
  }

  function startNewYearCelebration(prevYear, nextYear, opts = {}) {
    if (!newYearOverlay || !newYearStage) return;
    if (newYearState.active) return;
    clearNewYearTimers();

    if (!opts.preview) {
      state.lastNewYearYear = nextYear;
      savePrefs();
    }

    // Sync New Year soundtrack:
    // - Live 23:59:26 -> 00:00:00 pre-roll already running: lock to 100% right on the drop.
    // - Preview or post-midnight login: start right at the 0:34 drop at 100% volume.
    if (typeof syncNewYearAudioOnStart === "function") {
      syncNewYearAudioOnStart(opts);
    }

    newYearState.active = true;
    newYearState.solarBoostDays = 0;
    newYearState.spinBoostAngle = 0;
    newYearState.spinVel = 0;
    newYearState.spinTargetVel = 0;
    newYearState.lastFrameMs = performance.now();
    newYearState.forceFireworks = true;
    newYearState.fireworks = [];
    newYearState.nextBurstMs = performance.now() + 200;

    nyConfetti = [];
    nyConfettiLastMs = 0;
    if (newYearConfettiCanvas) {
      resizeConfettiCanvas();
      newYearConfettiCanvas.classList.remove("is-hidden");
      requestAnimationFrame(() => newYearConfettiCanvas.classList.add("is-visible"));
      spawnAmbientConfetti(28);
      if (nyConfettiRaf) cancelAnimationFrame(nyConfettiRaf);
      nyConfettiRaf = requestAnimationFrame(stepNewYearConfetti);
    }

    document.body.classList.add("is-startup");
    if (startupSkip) startupSkip.classList.add("is-hidden");
    newYearOverlay.classList.remove("is-hidden");
    if (newYearSkipBtn) newYearSkipBtn.classList.remove("is-hidden");
    switchView("solar", true);
    requestAnimationFrame(() => positionNewYearStageToDiagram());

    const schedule = (ms, fn) => {
      newYearState.timers.push(setTimeout(() => { if (newYearState.active) fn(); }, ms));
    };

    const pStr = String(prevYear);
    const nStr = String(nextYear);
    const maxLen = Math.max(pStr.length, nStr.length);
    const pPad = pStr.padStart(maxLen, " ");
    const nPad = nStr.padStart(maxLen, " ");

    const yearEl = document.createElement("div");
    yearEl.className = "newyear-text newyear-year";
    const changingSlots = [];
    for (let i = 0; i < maxLen; i++) {
      const slot = document.createElement("span");
      slot.className = "ny-digit-slot";
      const oldD = document.createElement("span");
      oldD.className = "ny-digit ny-digit--old";
      oldD.textContent = pPad[i];
      slot.appendChild(oldD);
      if (pPad[i] !== nPad[i]) {
        const newD = document.createElement("span");
        newD.className = "ny-digit ny-digit--new";
        newD.textContent = nPad[i];
        slot.appendChild(newD);
        changingSlots.push({ oldD, newD });
      }
      yearEl.appendChild(slot);
    }

    if (newYearCredits) newYearCredits.classList.remove("is-visible");
    schedule(900, () => {
      showNewYearNode(yearEl);
      if (newYearCredits) newYearCredits.classList.add("is-visible");
    });
    schedule(3200, () => {
      spawnPartyPopper("left");
      spawnPartyPopper("right");
      changingSlots.forEach((pair, idx) => {
        setTimeout(() => {
          pair.oldD.classList.add("is-leaving");
          pair.newD.classList.add("is-entering");
        }, idx * 140);
      });
    });

    schedule(6000, () => hideCurrentNewYearNode());
    schedule(7300, () => {
      const congrats = document.createElement("div");
      congrats.className = "newyear-text newyear-phrase";
      congrats.textContent = state.userName ? `Congratulations, ${state.userName}` : "Congratulations";
      showNewYearNode(congrats);
      spawnPartyPopper("left");
      spawnPartyPopper("right");
    });

    schedule(10100, () => hideCurrentNewYearNode());
    schedule(10950, () => switchView("orbit", true));
    schedule(11750, () => {
      const lap = document.createElement("div");
      lap.className = "newyear-text newyear-phrase";
      lap.textContent = "One more lap around the sun";
      showNewYearNode(lap);
    });

    const revTarget = daysInYear(prevYear);
    schedule(14800, () => hideCurrentNewYearNode());
    schedule(15600, () => {
      switchView("earth", true);
      newYearState.spinTargetVel = 2.8;
    });
    schedule(16400, () => {
      const wrap = document.createElement("div");
      wrap.className = "newyear-text newyear-counter-wrap";
      const numEl = document.createElement("div");
      numEl.className = "newyear-counter-num";
      numEl.textContent = "0";
      const lblEl = document.createElement("div");
      lblEl.className = "newyear-counter-label";
      lblEl.textContent = "Rotations";
      wrap.appendChild(numEl);
      wrap.appendChild(lblEl);
      showNewYearNode(wrap);

      const startMs = performance.now();
      const durMs = 3800;
      const tick = (now) => {
        if (!newYearState.active) return;
        const p = Math.min(1, (now - startMs) / durMs);
        const eased = 1 - Math.pow(1 - p, 3);
        numEl.textContent = String(Math.round(eased * revTarget));
        if (p > 0.45) {
          const decel = (p - 0.45) / 0.55;
          newYearState.spinTargetVel = 2.8 * (1 - decel * decel * (3 - 2 * decel));
        }
        if (p < 1) {
          newYearState.rafId = requestAnimationFrame(tick);
        } else {
          newYearState.spinTargetVel = 0;
          spawnPartyPopper("left");
          spawnPartyPopper("right");
        }
      };
      newYearState.rafId = requestAnimationFrame(tick);
    });

    schedule(21200, () => hideCurrentNewYearNode());
    schedule(22500, () => {
      const more = document.createElement("div");
      more.className = "newyear-text newyear-phrase";
      more.textContent = "Here's to many more";
      showNewYearNode(more);
    });

    schedule(25800, () => finishNewYearCelebration({ keepFireworks: !!opts.preview }));
    // Keep fireworks persistently active on the Earth model for the whole session after Preview,
    // and strictly for the entire 24h of Jan 1 (stopping automatically at Jan 2 00:00:00).
    newYearState.isPreviewGlow = !!opts.preview;
  }

  window.addEventListener("resize", () => {
    if (newYearState.active) {
      resizeConfettiCanvas();
      positionNewYearStageToDiagram();
    }
  });

  // === New Year Soundtrack Controller ===
  // Starts at Dec 31 23:59:26 (34s before midnight), fades 30% -> 100% into 00:00:00,
  // hits full volume right as the New Year animation begins, then fades out naturally at the end.
  const NY_PRE_ROLL_MS = 34000;
  const NY_START_VOL = 0.30;
  const NY_DROP_VOL = 1.00;
  const NY_FADE_OUT_SEC = 12;
  const nyAudioState = {
    unlocked: false,
    preRollActive: false,
    preRollTargetYear: 0,
    manualFade: false,
    rampRaf: 0,
    preRollStartPerf: 0,
    preRollStartOffsetSec: 0
  };

  function unlockNewYearAudio() {
    if (!newYearAudio || nyAudioState.unlocked || nyAudioState.preRollActive || !newYearAudio.paused) return;
    nyAudioState.unlocked = true;
    try {
      newYearAudio.muted = true;
      const p = newYearAudio.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (!nyAudioState.preRollActive && !newYearState.active) {
            newYearAudio.pause();
            newYearAudio.currentTime = 0;
          }
          newYearAudio.muted = false;
        }).catch(() => {
          nyAudioState.unlocked = false;
          newYearAudio.muted = false;
        });
      } else {
        newYearAudio.muted = false;
      }
    } catch (_) {
      nyAudioState.unlocked = false;
    }
  }
  window.addEventListener("pointerdown", unlockNewYearAudio, { passive: true, once: true });
  window.addEventListener("keydown", unlockNewYearAudio, { passive: true, once: true });
  window.addEventListener("touchstart", unlockNewYearAudio, { passive: true, once: true });

  function stopNyRamp() {
    if (nyAudioState.rampRaf) {
      cancelAnimationFrame(nyAudioState.rampRaf);
      nyAudioState.rampRaf = 0;
    }
  }

  function stepNyPreRollRamp() {
    if (!nyAudioState.preRollActive || !newYearAudio || nyAudioState.manualFade) return;
    const elapsedSec = (performance.now() - nyAudioState.preRollStartPerf) / 1000 + nyAudioState.preRollStartOffsetSec;
    const p = Math.max(0, Math.min(1, elapsedSec / (NY_PRE_ROLL_MS / 1000)));
    newYearAudio.volume = NY_START_VOL + (NY_DROP_VOL - NY_START_VOL) * p;
    if (p < 1) {
      nyAudioState.rampRaf = requestAnimationFrame(stepNyPreRollRamp);
    } else {
      newYearAudio.volume = NY_DROP_VOL;
      nyAudioState.rampRaf = 0;
    }
  }

  function startNewYearPreRoll(targetYear, offsetSec = 0) {
    if (!newYearAudio) return;
    if (nyAudioState.preRollActive && nyAudioState.preRollTargetYear === targetYear) return;
    nyAudioState.preRollActive = true;
    nyAudioState.preRollTargetYear = targetYear;
    nyAudioState.manualFade = false;
    nyAudioState.preRollStartPerf = performance.now();
    nyAudioState.preRollStartOffsetSec = Math.max(0, Math.min(33.9, offsetSec));
    const p = nyAudioState.preRollStartOffsetSec / (NY_PRE_ROLL_MS / 1000);
    newYearAudio.muted = false;
    newYearAudio.volume = NY_START_VOL + (NY_DROP_VOL - NY_START_VOL) * p;
    try { newYearAudio.currentTime = nyAudioState.preRollStartOffsetSec; } catch (_) {}
    const playPromise = newYearAudio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {});
    }
    stopNyRamp();
    nyAudioState.rampRaf = requestAnimationFrame(stepNyPreRollRamp);
  }

  function syncNewYearAudioOnStart(opts = {}) {
    if (!newYearAudio) return;
    nyAudioState.manualFade = false;
    if (nyAudioState.preRollActive && !opts.preview) {
      // Live 23:59:26 -> 00:00:00 transition: hit 100% cleanly and keep playing without restarting
      stopNyRamp();
      nyAudioState.preRollActive = false;
      newYearAudio.muted = false;
      newYearAudio.volume = NY_DROP_VOL;
      if (newYearAudio.paused) {
        newYearAudio.play().catch(() => {});
      }
      return;
    }
    // Manual Preview or post-midnight Jan 1 login: drop straight into the 0:34 mark at 100%
    stopNyRamp();
    nyAudioState.preRollActive = false;
    newYearAudio.muted = false;
    newYearAudio.volume = NY_DROP_VOL;
    try { newYearAudio.currentTime = NY_PRE_ROLL_MS / 1000; } catch (_) {}
    const p = newYearAudio.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  }

  if (newYearAudio) {
    newYearAudio.addEventListener("timeupdate", () => {
      if (nyAudioState.preRollActive || nyAudioState.manualFade) return;
      const dur = newYearAudio.duration;
      if (!Number.isFinite(dur) || dur <= NY_FADE_OUT_SEC) return;
      const remaining = dur - newYearAudio.currentTime;
      if (remaining <= NY_FADE_OUT_SEC) {
        const ratio = Math.max(0, Math.min(1, remaining / NY_FADE_OUT_SEC));
        // Smooth quadratic fade-out to silence as the track ends
        newYearAudio.volume = ratio * ratio * NY_DROP_VOL;
      }
    });
    newYearAudio.addEventListener("ended", () => {
      stopNyRamp();
      nyAudioState.preRollActive = false;
      nyAudioState.manualFade = false;
      newYearAudio.volume = NY_DROP_VOL;
      try { newYearAudio.currentTime = 0; } catch (_) {}
    });
  }

  if (newYearSkipBtn) {
    newYearSkipBtn.addEventListener("click", () => {
      stopNyRamp();
      nyAudioState.preRollActive = false;
      nyAudioState.manualFade = true;
      if (newYearAudio && !newYearAudio.paused) {
        fadeOutAudio(newYearAudio, 900);
      }
      finishNewYearCelebration({ keepFireworks: isNewYearDayNow() });
    });
  }

  if (previewNewYearBtn) {
    previewNewYearBtn.addEventListener("click", () => {
      setMenuOpen(false);
      const y = new Date().getFullYear();
      const prevY = isNewYearDayNow() ? y - 1 : y;
      startNewYearCelebration(prevY, prevY + 1, { preview: true });
    });
  }

  // Live midnight rollover monitor (checks every 250ms for crisp 23:59:26 & 00:00:00 timing):
  // - At Dec 31 23:59:26, starts fading newyear.mp3 from 30% -> 100% into midnight.
  // - At Jan 1 00:00:00, hits 100% volume, launches celebration, and keeps fireworks on all day Jan 1.
  // - Stops fireworks immediately at Jan 2 00:00:00.
  setInterval(() => {
    const now = new Date();
    const curY = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();
    const jan1 = m === 0 && d === 1;

    // Dec 31 pre-roll window: 23:59:26.000 -> 23:59:59.999
    if (m === 11 && d === 31 && now.getHours() === 23 && now.getMinutes() >= 58 && !newYearState.active) {
      const midnightMs = new Date(curY + 1, 0, 1, 0, 0, 0, 0).getTime();
      const msUntil = midnightMs - now.getTime();
      if (msUntil <= NY_PRE_ROLL_MS && msUntil > 0 && nyAudioState.preRollTargetYear !== curY + 1) {
        const offsetSec = (NY_PRE_ROLL_MS - msUntil) / 1000;
        startNewYearPreRoll(curY + 1, offsetSec);
      }
    }

    newYearState.isJan1 = jan1;
    if (curY > newYearState.lastKnownYear) {
      const prevY = newYearState.lastKnownYear;
      newYearState.lastKnownYear = curY;
      newYearState.isJan1 = true;
      newYearState.forceFireworks = true;
      startNewYearCelebration(prevY, curY, { preview: false });
      return;
    }
    if (jan1) {
      newYearState.forceFireworks = true;
    } else if (!newYearState.active && !newYearState.isPreviewGlow && newYearState.forceFireworks) {
      newYearState.forceFireworks = false;
      newYearState.fireworks.length = 0;
    }
  }, 250);

  // URL flag ?newyear=1 for instant testing
  try {
    if (new URLSearchParams(window.location.search).get("newyear") === "1") {
      setTimeout(() => {
        const y = new Date().getFullYear();
        const prevY = isNewYearDayNow() ? y - 1 : y;
        startNewYearCelebration(prevY, prevY + 1, { preview: true });
      }, 900);
    }
  } catch (_) {}


  startupPrompt.addEventListener("click", () => {
    if (startupState.waitingForGesture) runStartupSequence(true);
  });
  startupPrompt.addEventListener("keydown", (e) => {
    if (startupState.waitingForGesture && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      runStartupSequence(true);
    }
  });
  startupSkip.addEventListener("click", finishStartupInstant);
  document.addEventListener("pointerdown", function unlockOnce() {
    if (startupState.running && !startupState.waitingForGesture) primeJingleAudio();
  }, { once: true, passive: true });

  /* ----------------------------------------------------------
     Initialize
  ---------------------------------------------------------- */
  function prewarmHyperRealTextures() {
    if (state.theme !== "hyperreal") return;
    initHyperGl();
    loadRealEarthTextures();
    const queue = ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune", "Sun", "Moon"];
    let idx = 0;
    const step = () => {
      if (idx >= queue.length) return;
      const name = queue[idx++];
      try {
        const tex = getHyperTex(name);
        if (!hyperGl.disabled && initHyperGl()) {
          getHyperGlEntry(name, tex);
        }
      } catch (_) {}
      setTimeout(step, 140);
    };
    setTimeout(step, 60);
  }

  loadState();
  refreshAllUI();
  updateBannerClock();
  setInterval(updateBannerClock, 1000);
  prewarmHyperRealTextures();
  beginStartupOnOpen();
  const calendarDrawerToggle = document.getElementById("calendarDrawerToggle");
  function applyCalendarCollapsed() {
    const collapsed = !!state.calendarCollapsed;
    document.body.classList.toggle("calendar-collapsed", collapsed);
    if (calendarDrawerToggle) {
      calendarDrawerToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
      calendarDrawerToggle.setAttribute("title", collapsed ? "Show calendar" : "Hide calendar");
      calendarDrawerToggle.setAttribute("aria-label", collapsed ? "Show calendar panel" : "Hide calendar panel");
    }
    if (typeof resizeCanvas === "function") requestAnimationFrame(() => resizeCanvas());
  }
  if (calendarDrawerToggle) {
    calendarDrawerToggle.addEventListener("click", () => {
      state.calendarCollapsed = !state.calendarCollapsed;
      savePrefs();
      applyCalendarCollapsed();
    });
  }

  // Right-edge swipe to open calendar (and swipe right on handle to close) on desktop & mobile landscape
  let calEdgeTouch = null;
  function isSideCalendarMode() {
    return window.innerWidth >= 981 || (window.innerWidth <= 980 && window.innerWidth > window.innerHeight);
  }
  window.addEventListener("touchstart", (e) => {
    if (!isSideCalendarMode() || document.body.classList.contains("is-startup")) return;
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const onHandle = calendarDrawerToggle && calendarDrawerToggle.contains(e.target);
    const nearRightEdge = (window.innerWidth - t.clientX) <= 28;
    if ((state.calendarCollapsed && (nearRightEdge || onHandle)) || (!state.calendarCollapsed && onHandle)) {
      calEdgeTouch = { x: t.clientX, y: t.clientY, mode: state.calendarCollapsed ? "open" : "close" };
    } else {
      calEdgeTouch = null;
    }
  }, { passive: true });
  window.addEventListener("touchmove", (e) => {
    if (!calEdgeTouch || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - calEdgeTouch.x;
    const dy = t.clientY - calEdgeTouch.y;
    if (Math.abs(dy) > Math.abs(dx) * 0.9 && Math.abs(dy) > 16) {
      calEdgeTouch = null;
      return;
    }
    if (calEdgeTouch.mode === "open" && dx < -42) {
      calEdgeTouch = null;
      state.calendarCollapsed = false;
      savePrefs();
      applyCalendarCollapsed();
    } else if (calEdgeTouch.mode === "close" && dx > 38) {
      calEdgeTouch = null;
      state.calendarCollapsed = true;
      savePrefs();
      applyCalendarCollapsed();
    }
  }, { passive: true });
  window.addEventListener("touchend", () => { calEdgeTouch = null; }, { passive: true });
  window.addEventListener("touchcancel", () => { calEdgeTouch = null; }, { passive: true });
  applyCalendarCollapsed();

  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("load", resizeCanvas);
  setTimeout(resizeCanvas, 120);
  if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
    new ResizeObserver(() => resizeCanvas()).observe(canvas.parentElement);
  }
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { renderOrbit(performance.now()); });
  }
  if ("serviceWorker" in navigator && (window.location.protocol === "http:" || window.location.protocol === "https:")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  /* ----------------------------------------------------------
     Backup: CSV (Void & Google) / ICS / JSON Import & Export
  ---------------------------------------------------------- */
  const importEventsBtn = document.getElementById("importEventsBtn");
  const exportEventsBtn = document.getElementById("exportEventsBtn");
  const exportIcsBtn = document.getElementById("exportIcsBtn");
  const exportJsonBtn = document.getElementById("exportJsonBtn");
  const importEventsInput = document.getElementById("importEventsInput");

  function closeMenuQuietly() {
    setMenuOpen(false);
  }

  function triggerDownload(content, mime, filename) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function normalizeImportDate(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slash) {
      const mm = slash[1].padStart(2, "0");
      const dd = slash[2].padStart(2, "0");
      return `${slash[3]}-${mm}-${dd}`;
    }
    const ymdSlash = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (ymdSlash) {
      return `${ymdSlash[1]}-${ymdSlash[2].padStart(2, "0")}-${ymdSlash[3].padStart(2, "0")}`;
    }
    const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
    return "";
  }

  function normalizeImportTime(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    const hm24 = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (hm24) {
      const hh = Number(hm24[1]);
      const mm = Number(hm24[2]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
      }
      return "";
    }
    const hm12 = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
    if (hm12) {
      let hh = Number(hm12[1]);
      const mm = Number(hm12[2]);
      const ap = hm12[3].toUpperCase();
      if (hh < 1 || hh > 12 || mm < 0 || mm > 59) return "";
      if (ap === "AM") hh = hh === 12 ? 0 : hh;
      else hh = hh === 12 ? 12 : hh + 12;
      return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    }
    return "";
  }

  function csvEscape(val) {
    const s = String(val ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function parseCsvRows(text) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    const src = text.replace(/^\uFEFF/, "");
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\r") {
          if (src[i + 1] === "\n") i++;
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else if (ch === "\n") {
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter(r => r.some(cell => cell.trim() !== ""));
  }

  function parseCsvEvents(text) {
    const rows = parseCsvRows(text);
    if (rows.length < 2) return [];
    const header = rows[0].map(h => h.trim().toLowerCase());
    const findCol = (aliases) => {
      for (const a of aliases) {
        const idx = header.indexOf(a);
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const iId = findCol(["id", "uid"]);
    const iTitle = findCol(["title", "subject", "summary", "event", "name"]);
    const iDate = findCol(["date", "start date", "start"]);
    const iTime = findCol(["time", "start time"]);
    const iColor = findCol(["color"]);
    const iNotes = findCol(["notes", "description", "memo"]);
    if (iTitle === -1 || iDate === -1) return null;

    const out = [];
    for (let r = 1; r < rows.length; r++) {
      const cols = rows[r];
      out.push({
        id: iId >= 0 ? (cols[iId] || "").trim() : "",
        title: (cols[iTitle] || "").trim(),
        date: normalizeImportDate(cols[iDate] || ""),
        time: iTime >= 0 ? normalizeImportTime(cols[iTime] || "") : "",
        color: iColor >= 0 ? (cols[iColor] || "").trim() : "",
        notes: iNotes >= 0 ? (cols[iNotes] || "").trim() : ""
      });
    }
    return out;
  }

  function icsUnescape(val) {
    return String(val || "")
      .replace(/\\[nN]/g, "\n")
      .replace(/\\,/g, ",")
      .replace(/\\;/g, ";")
      .replace(/\\\\/g, "\\");
  }

  function icsEscape(val) {
    return String(val || "")
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r?\n/g, "\\n");
  }

  function parseIcsDateTime(raw) {
    const s = String(raw || "").trim();
    const dateOnly = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (dateOnly) {
      return { date: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`, time: "" };
    }
    const dt = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i);
    if (!dt) return { date: "", time: "" };
    const yy = Number(dt[1]), mo = Number(dt[2]), dd = Number(dt[3]);
    const hh = Number(dt[4]), mi = Number(dt[5]), ss = Number(dt[6] || "0");
    if (dt[7]) {
      const d = new Date(Date.UTC(yy, mo - 1, dd, hh, mi, ss));
      return {
        date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
        time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
      };
    }
    return {
      date: `${dt[1]}-${dt[2]}-${dt[3]}`,
      time: `${dt[4]}:${dt[5]}`
    };
  }

  function parseIcsEvents(text) {
    const unfolded = String(text || "").replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "");
    const lines = unfolded.split(/\r?\n/);
    const out = [];
    let cur = null;
    for (const line of lines) {
      if (line === "BEGIN:VEVENT") {
        cur = {};
        continue;
      }
      if (line === "END:VEVENT") {
        if (cur && cur.title && cur.date) out.push(cur);
        cur = null;
        continue;
      }
      if (!cur) continue;
      const colon = line.indexOf(":");
      if (colon === -1) continue;
      const keyPart = line.slice(0, colon);
      const val = line.slice(colon + 1);
      const key = keyPart.split(";")[0].toUpperCase();
      if (key === "UID") cur.id = icsUnescape(val).trim();
      else if (key === "SUMMARY") cur.title = icsUnescape(val).trim();
      else if (key === "DESCRIPTION") cur.notes = icsUnescape(val).trim();
      else if (key === "DTSTART") {
        const parsed = parseIcsDateTime(val);
        cur.date = parsed.date;
        cur.time = parsed.time;
      }
    }
    return out;
  }

  function mergeImportedEvents(candidates) {
    const existingIds = new Set(state.events.map(e => e.id).filter(Boolean));
    const existingSigs = new Set(
      state.events.map(e => `${e.date}|${e.time || ""}|${(e.title || "").trim().toLowerCase()}`)
    );
    let added = 0;
    let skipped = 0;
    for (const item of candidates) {
      const title = String(item.title || "").trim().slice(0, 140);
      const date = normalizeImportDate(item.date || "");
      if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        skipped++;
        continue;
      }
      const time = normalizeImportTime(item.time || "");
      const rawColor = String(item.color || "").trim();
      const color = /^#[0-9a-fA-F]{3,8}$/.test(rawColor) ? rawColor : "#5ea8ef";
      const notes = String(item.notes || "").trim();
      const rawId = String(item.id || "").trim();
      const sig = `${date}|${time}|${title.toLowerCase()}`;
      if ((rawId && existingIds.has(rawId)) || existingSigs.has(sig)) {
        skipped++;
        continue;
      }
      const id = rawId || `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${added}`;
      state.events.push({ id, title, date, time, notes, color });
      existingIds.add(id);
      existingSigs.add(sig);
      added++;
    }
    return { added, skipped };
  }

  function restoreBackupPrefs(p) {
    if (!p || typeof p !== "object") return false;
    if (p.theme === "observatory" || p.theme === "surreal" || p.theme === "simple" || p.theme === "amoled" || p.theme === "hyperreal") state.theme = p.theme;
    if (typeof p.weekStart === "number") state.weekStart = p.weekStart === 1 ? 1 : 0;
    if (typeof p.hour12 === "boolean") state.hour12 = p.hour12;
    if (p.hemisphere === "north" || p.hemisphere === "south") state.hemisphere = p.hemisphere;
    if (typeof p.showLabels === "boolean") state.showLabels = p.showLabels;
    if (typeof p.showDegrees === "boolean") state.showDegrees = p.showDegrees;
    if (typeof p.trueEccentricity === "boolean") state.trueEccentricity = p.trueEccentricity;
    if (p.renderQuality === "native" || p.renderQuality === "high" || p.renderQuality === "ultra") state.renderQuality = p.renderQuality;
    if (typeof p.userName === "string") state.userName = p.userName.slice(0, 32);
    if (typeof p.userLat === "number" && typeof p.userLon === "number") {
      state.userLat = p.userLat;
      state.userLon = p.userLon;
    }
    if (typeof p.userLocationLabel === "string") state.userLocationLabel = p.userLocationLabel;
    if (typeof p.birthDate === "string") state.birthDate = p.birthDate;
    savePrefs();
    applyTheme();
    updatePrefButtons();
    updateBannerGreeting();
    updateBannerClock();
    resizeCanvas();
    return true;
  }

  function exportEventsToCsv() {
    if (!state.events || state.events.length === 0) {
      showToast("No events to export");
      return;
    }
    const header = ["id", "title", "date", "time", "color", "notes"];
    const lines = [header.join(",")];
    for (const ev of state.events) {
      lines.push([
        csvEscape(ev.id || ""),
        csvEscape(ev.title || ""),
        csvEscape(ev.date || ""),
        csvEscape(ev.time || ""),
        csvEscape(ev.color || "#5ea8ef"),
        csvEscape(ev.notes || "")
      ].join(","));
    }
    const todayIso = toISODate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    triggerDownload(lines.join("\r\n") + "\r\n", "text/csv;charset=utf-8;", `void-calendar-events-${todayIso}.csv`);
    closeMenuQuietly();
    showToast(`Exported ${state.events.length} event${state.events.length === 1 ? "" : "s"} (CSV)`);
  }

  function exportEventsToIcs() {
    if (!state.events || state.events.length === 0) {
      showToast("No events to export");
      return;
    }
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Void Calendar//EN",
      "CALSCALE:GREGORIAN"
    ];
    for (const ev of state.events) {
      const compactDate = String(ev.date || "").replace(/-/g, "");
      if (!/^\d{8}$/.test(compactDate)) continue;
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${icsEscape(ev.id || `ev_${compactDate}_${Math.random().toString(36).slice(2, 6)}`)}@void-calendar`);
      lines.push(`DTSTAMP:${stamp}`);
      const t = normalizeImportTime(ev.time || "");
      if (t) {
        lines.push(`DTSTART:${compactDate}T${t.replace(":", "")}00`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${compactDate}`);
      }
      lines.push(`SUMMARY:${icsEscape(ev.title || "Untitled Event")}`);
      if (ev.notes) lines.push(`DESCRIPTION:${icsEscape(ev.notes)}`);
      lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    const todayIso = toISODate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    triggerDownload(lines.join("\r\n") + "\r\n", "text/calendar;charset=utf-8;", `void-calendar-events-${todayIso}.ics`);
    closeMenuQuietly();
    showToast(`Exported ${state.events.length} event${state.events.length === 1 ? "" : "s"} (ICS)`);
  }

  function exportBackupToJson() {
    const payload = {
      app: "Void Calendar",
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      events: state.events || [],
      prefs: {
        theme: state.theme,
        weekStart: state.weekStart,
        hour12: !!state.hour12,
        hemisphere: state.hemisphere,
        showLabels: !!state.showLabels,
        showDegrees: !!state.showDegrees,
        trueEccentricity: !!state.trueEccentricity,
        renderQuality: state.renderQuality || "native",
        userName: state.userName || "",
        userLat: state.userLat,
        userLon: state.userLon,
        userLocationLabel: state.userLocationLabel || "",
        birthDate: state.birthDate || ""
      }
    };
    const todayIso = toISODate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    triggerDownload(JSON.stringify(payload, null, 2) + "\n", "application/json;charset=utf-8;", `void-calendar-backup-${todayIso}.json`);
    closeMenuQuietly();
    showToast("Exported full JSON backup");
  }

  async function importBackupFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const name = (file.name || "").toLowerCase();
      const trimmed = text.replace(/^\uFEFF/, "").trim();
      let candidates = null;
      let restoredPrefs = false;

      if (name.endsWith(".ics") || /^BEGIN:VCALENDAR/i.test(trimmed)) {
        candidates = parseIcsEvents(text);
      } else if (name.endsWith(".json") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          candidates = parsed;
        } else if (parsed && typeof parsed === "object") {
          candidates = Array.isArray(parsed.events) ? parsed.events : [];
          restoredPrefs = restoreBackupPrefs(parsed.prefs);
        } else {
          showToast("Invalid JSON backup");
          return;
        }
      } else {
        candidates = parseCsvEvents(text);
        if (candidates === null) {
          showToast("CSV needs Title/Subject and Date columns");
          return;
        }
      }

      const { added, skipped } = mergeImportedEvents(candidates || []);
      if (added > 0 || restoredPrefs) {
        saveEvents();
        refreshAllUI();
      }
      closeMenuQuietly();
      if (added > 0 && skipped > 0) {
        showToast(`Imported ${added} event${added === 1 ? "" : "s"} (${skipped} skipped)`);
      } else if (added > 0) {
        showToast(`Imported ${added} event${added === 1 ? "" : "s"}`);
      } else if (restoredPrefs) {
        showToast("Backup settings restored");
      } else {
        showToast("No new events imported");
      }
    } catch (_) {
      showToast("Could not read backup file");
    } finally {
      if (importEventsInput) importEventsInput.value = "";
    }
  }

  if (exportEventsBtn) exportEventsBtn.addEventListener("click", exportEventsToCsv);
  if (exportIcsBtn) exportIcsBtn.addEventListener("click", exportEventsToIcs);
  if (exportJsonBtn) exportJsonBtn.addEventListener("click", exportBackupToJson);
  if (importEventsBtn && importEventsInput) {
    importEventsBtn.addEventListener("click", () => importEventsInput.click());
    importEventsInput.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importBackupFile(file);
    });
  }

  // Ask browser to keep PWA storage persistent against automatic eviction
  if (navigator.storage && typeof navigator.storage.persist === "function" &&
      (window.location.protocol === "http:" || window.location.protocol === "https:")) {
    navigator.storage.persisted().then((already) => {
      if (!already) navigator.storage.persist().catch(() => {});
    }).catch(() => {});
  }
})();
