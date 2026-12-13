/*
 * Page controller (index.html, projects.html): motion, Moscow clock, weather strip
 *
 * Progressive enhancement: the page is complete without this file. style.css
 * applies "before" states only under html.js, and the inline <head> script
 * removes that class if this file never reports in.
 *
 * Performance contract:
 *   - compositor-only properties (transform / opacity)
 *   - IntersectionObserver instead of scroll events, no requestAnimationFrame loops
 *   - no layout reads after init (one measurement for the rail marquee)
 *   - one small network request, started after `load` and cached
 *   - motion is skipped for prefers-reduced-motion
 */
(() => {
  "use strict";

  const root = document.documentElement;
  root.classList.add("motion-ready");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const motionOK = () => !reduceMotion.matches;

  /* Runs a feature so that a failure in one of them cannot block the others. */
  const safe = (fn) => {
    try {
      fn();
    } catch (error) {
      console.error(error);
    }
  };

  /* Time zone of the clock. The weather has its own list of cities in the HTML. */
  const CLOCK_TIME_ZONE = "Europe/Moscow";
  const WEATHER_TTL = 10 * 60 * 1000; // reuse a stored forecast for 10 minutes
  const WEATHER_MAX_AGE = 3 * 60 * 60 * 1000; // never show a stored forecast older than this

  /* 1. <h1 data-split>: split the title into masked words and characters. */
  const initTitles = () => {
    const START = 200; // ms before the first character
    const STEP = 45; // ms between characters
    const DURATION = 900; // must match `char-in` in style.css

    document.querySelectorAll("h1[data-split]").forEach((title) => {
      const text = title.textContent.trim();

      if (!text || !motionOK()) {
        title.classList.add("is-split", "is-done");
        return;
      }

      // Screen readers get one plain string, the split copy is decorative.
      const sr = document.createElement("span");
      sr.className = "sr-only";
      sr.textContent = text;

      const visual = document.createElement("span");
      visual.className = "split";
      visual.setAttribute("aria-hidden", "true");

      let index = 0;
      const words = text.split(/\s+/);
      words.forEach((word, w) => {
        const mask = document.createElement("span");
        mask.className = "w";
        for (const char of word) {
          const letter = document.createElement("span");
          letter.className = "c";
          letter.style.setProperty("--i", index);
          letter.textContent = char;
          index += 1;
          mask.appendChild(letter);
        }
        visual.appendChild(mask);
        if (w < words.length - 1) {
          visual.appendChild(document.createTextNode(" "));
        }
      });

      title.textContent = "";
      title.append(sr, visual);
      title.classList.add("is-split");

      // Once the intro is over, the entrance animation is detached so that the
      // random glitch (feature 4) can animate the same characters cleanly.
      window.setTimeout(
        () => title.classList.add("is-done"),
        START + index * STEP + DURATION + 100
      );
    });
  };

  /* 2. Hero image: release the compositor layer once the CRT intro is over. */
  const initHero = () => {
    const art = document.querySelector(".hero-art");
    if (!art) return;

    if (!motionOK()) {
      art.classList.add("is-settled");
      return;
    }
    window.setTimeout(() => art.classList.add("is-settled"), 300 + 1100 + 100);
  };

  /* 3. Scroll reveal: elements animate in as a staggered batch when they enter the viewport. */
  const initReveal = () => {
    const items = document.querySelectorAll(".reveal");
    if (!items.length) return;

    if (!motionOK() || !("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("is-in"));
      return;
    }

    let firstBatch = true;
    const io = new IntersectionObserver(
      (entries) => {
        entries
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
          .forEach((entry, i) => {
            const el = entry.target;
            el.style.setProperty("--i", i);
            // The first batch waits for the hero intro to start.
            if (firstBatch) el.style.setProperty("--base", "450ms");
            el.classList.add("is-in");
            io.unobserve(el);
          });
        firstBatch = false;
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.1 }
    );

    items.forEach((el) => io.observe(el));
  };

  /* 4. Random letter glitch on the title: one small span per tick. */
  const initGlitch = () => {
    const letters = document.querySelectorAll(".is-split .c");
    if (!letters.length) return;

    const tick = () => {
      if (motionOK() && !document.hidden) {
        const letter = letters[Math.floor(Math.random() * letters.length)];
        letter.classList.add("is-glitch");
        letter.addEventListener("animationend", () => letter.classList.remove("is-glitch"), {
          once: true,
        });
      }
      window.setTimeout(tick, 2400 + Math.random() * 2800);
    };
    window.setTimeout(tick, 2800);
  };

  /* 5. Rail marquee: the track gets two identical halves, so translateY(-50%) loops seamlessly. */
  const initRail = () => {
    const box = document.querySelector(".rail-text");
    const track = box && box.querySelector(".rail-track");
    if (!track) return;

    const SPEED = 35; // px per second

    const build = () => {
      const first = track.firstElementChild;
      if (!first || !motionOK()) return;

      const unit = first.getBoundingClientRect().height; // one word incl. its gap
      const height = Math.max(box.clientHeight, window.innerHeight);
      if (!unit || !height) return; // the rail is display:none on mobile

      // Each half must be taller than the visible rail.
      const perHalf = Math.ceil(height / unit) + 1;
      while (track.children.length < perHalf * 2) {
        track.appendChild(first.cloneNode(true));
      }
      track.style.animationDuration = `${Math.round((unit * perHalf) / SPEED)}s`;
    };

    let timer = 0;
    window.addEventListener("resize", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(build, 200);
    });
    build();
    // Web fonts change the word height: measure once more when they are ready.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(build);
    }
  };

  /* 6. Clock: one formatter and one timer that follows the second boundary
         and pauses while the tab is hidden. The date is written only when it changes. */
  const initClock = () => {
    const clock = document.getElementById("clock");
    const date = document.getElementById("status-date");
    if (!clock) return;

    const timeFmt = new Intl.DateTimeFormat("ru-RU", {
      timeZone: CLOCK_TIME_ZONE,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const dateFmt = new Intl.DateTimeFormat("ru-RU", {
      timeZone: CLOCK_TIME_ZONE,
      weekday: "short",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    const isoFmt = new Intl.DateTimeFormat("en-CA", {
      // YYYY-MM-DD for the <time datetime> attribute
      timeZone: CLOCK_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });

    const pad = (value) => String(value).padStart(2, "0");
    const field = (parts, type) => parts.find((part) => part.type === type).value;

    let lastDate = "";
    const render = () => {
      const now = new Date();
      const parts = timeFmt.formatToParts(now);

      clock.textContent = `${pad(field(parts, "hour"))}:${pad(field(parts, "minute"))}:${pad(
        field(parts, "second")
      )}`;

      if (date) {
        const label = dateFmt.format(now);
        if (label !== lastDate) {
          lastDate = label;
          date.textContent = label;
          date.dateTime = isoFmt.format(now);
        }
      }
    };

    let timer = 0;
    const stop = () => {
      window.clearTimeout(timer);
      timer = 0;
    };
    const tick = () => {
      stop();
      render();
      timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 20);
    };

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
      else tick();
    });
    tick();
  };

  /* 7. Weather: Open-Meteo current forecast (free, no API key) for the city picked in
         #weather-city. The "geo" option asks the browser for the visitor's position.
         Rules:
         - the first request starts on `load` with low priority
         - every answer is cached in sessionStorage for WEATHER_TTL
         - the chosen city is remembered in localStorage
         - the browser is asked for a position only after an explicit choice; on later
           visits it is asked again only if permission was already granted */
  const WEATHER_LABELS = {
    0: "ясно",
    1: "малооблачно",
    2: "облачно",
    3: "пасмурно",
    45: "туман",
    48: "туман",
    51: "морось",
    53: "морось",
    55: "морось",
    56: "морось",
    57: "морось",
    61: "дождь",
    63: "дождь",
    65: "ливень",
    66: "дождь",
    67: "дождь",
    71: "снег",
    73: "снег",
    75: "снегопад",
    77: "снег",
    80: "ливень",
    81: "ливень",
    82: "ливень",
    85: "снегопад",
    86: "снегопад",
    95: "гроза",
    96: "гроза",
    99: "гроза",
  };

  const initWeather = () => {
    const select = document.getElementById("weather-city");
    const temp = document.getElementById("weather-temp");
    const desc = document.getElementById("weather-desc");
    const box = temp && temp.closest(".status-cell");
    if (!select || !box) return;

    const GEO = "geo";
    const NEAR_CITY_KM = 40; // a detected position this close to a listed city selects that city
    const MESSAGE_MS = 4000;

    /* localStorage may be blocked (private mode): then the choice lasts for this page only. */
    const memory = {};
    const store = {
      get(key) {
        try {
          return localStorage.getItem(key);
        } catch (error) {
          return memory[key] || null;
        }
      },
      set(key, value) {
        memory[key] = value;
        try {
          localStorage.setItem(key, value);
        } catch (error) {
          /* memory only */
        }
      },
    };
    const readCache = (key) => {
      try {
        const data = JSON.parse(sessionStorage.getItem(key));
        return data && typeof data.t === "number" ? data : null;
      } catch (error) {
        return null;
      }
    };
    const writeCache = (key, t, code) => {
      try {
        sessionStorage.setItem(key, JSON.stringify({ t, code, at: Date.now() }));
      } catch (error) {
        /* no cache: the next visit simply refetches */
      }
    };

    /* Cities come from the <option> list: value="latitude,longitude". */
    const options = Array.from(select.options);
    const parseCoords = (value) => {
      const [lat, lon] = String(value).split(",").map(Number);
      return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    };
    const cities = options
      .filter((option) => option.value !== GEO)
      .map((option) => ({ value: option.value, ...parseCoords(option.value) }))
      .filter((city) => Number.isFinite(city.lat));
    const defaultCity = (options.find((option) => option.selected) || cities[0]).value;

    const distanceKm = (a, b) => {
      const rad = (deg) => (deg * Math.PI) / 180;
      const h =
        Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
        Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
      return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    };

    let onScreen = null; // key of the forecast on screen; null while a placeholder or message is shown
    let messageTimer = 0;

    const showWeather = (t, code, key) => {
      window.clearTimeout(messageTimer);
      messageTimer = 0;
      const degrees = Math.round(t);
      const sign = degrees > 0 ? "+" : degrees < 0 ? "\u2212" : ""; // typographic minus
      temp.textContent = `${sign}${Math.abs(degrees)}°`;
      desc.textContent = WEATHER_LABELS[code] || "";
      box.classList.add("is-ready");
      onScreen = key;
    };

    const showStatus = (text) => {
      temp.textContent = "––°";
      desc.textContent = text;
      box.classList.remove("is-ready");
      onScreen = null;
    };

    /* A message stays for MESSAGE_MS, then the forecast of the selected place returns. */
    const flashStatus = (text) => {
      showStatus(text);
      window.clearTimeout(messageTimer);
      messageTimer = window.setTimeout(() => {
        messageTimer = 0;
        loadSelected();
      }, MESSAGE_MS);
    };

    let currentKey = null; // the place the strip is showing right now
    const inflight = new Set(); // forecasts already being requested

    const requestWeather = (lat, lon) => {
      const key = `${lat},${lon}`;
      const cacheKey = `weather:${key}`;
      const cached = readCache(cacheKey);
      const age = cached ? Date.now() - cached.at : Infinity;

      currentKey = key;
      if (age < WEATHER_MAX_AGE) showWeather(cached.t, cached.code, key); // instant, even when stale
      else showStatus("");

      if (age < WEATHER_TTL || inflight.has(key)) return; // fresh enough or already on its way

      inflight.add(key);
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      const query = `latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code`;

      fetch(`https://api.open-meteo.com/v1/forecast?${query}`, {
        priority: "low",
        signal: controller.signal,
      })
        .then((response) => {
          if (!response.ok) throw new Error(`weather: HTTP ${response.status}`);
          return response.json();
        })
        .then((data) => {
          const current = data && data.current;
          if (!current || typeof current.temperature_2m !== "number") {
            throw new Error("weather: unexpected response");
          }
          writeCache(cacheKey, current.temperature_2m, current.weather_code);
          if (key === currentKey) showWeather(current.temperature_2m, current.weather_code, key);
        })
        .catch(() => {
          // Offline or the API is down, and nothing is on screen or being said.
          if (key === currentKey && onScreen === null && messageTimer === 0) showStatus("нет данных");
        })
        .finally(() => {
          inflight.delete(key);
          window.clearTimeout(timeout);
        });
    };

    let lastCity = defaultCity; // where to return if detecting the position fails

    const readCoords = () => {
      if (select.value === GEO) {
        try {
          const saved = JSON.parse(store.get("weather:geo"));
          return saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lon) ? saved : null;
        } catch (error) {
          return null;
        }
      }
      return parseCoords(select.value);
    };

    const loadSelected = () => {
      const coords = readCoords();
      if (coords) {
        requestWeather(coords.lat, coords.lon);
        return;
      }
      const fallback = parseCoords(defaultCity); // nothing is known about this place yet
      select.value = defaultCity;
      lastCity = defaultCity;
      requestWeather(fallback.lat, fallback.lon);
    };

    let detectId = 0; // a pending detection must not override a later manual choice

    const getPosition = () =>
      new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
          reject(new Error("unsupported"));
          return;
        }
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          timeout: 10000,
          maximumAge: 300000, // a position the browser cached a few minutes ago is good enough
        });
      });

    const applyPosition = (coords) => {
      // ~1 km is plenty for a forecast and gives away less than the raw fix.
      const here = {
        lat: Math.round(coords.latitude * 100) / 100,
        lon: Math.round(coords.longitude * 100) / 100,
      };

      let nearest = null;
      let best = NEAR_CITY_KM;
      cities.forEach((city) => {
        const distance = distanceKm(here, city);
        if (distance <= best) {
          best = distance;
          nearest = city;
        }
      });

      store.set("weather:auto", "1");
      if (nearest) {
        store.set("weather:city", nearest.value);
        select.value = nearest.value;
        lastCity = nearest.value;
      } else {
        store.set("weather:city", GEO);
        store.set("weather:geo", JSON.stringify(here));
        select.value = GEO;
      }
      loadSelected();
    };

    /* Explicit choice of "Моя геолокация": the browser shows its own permission prompt. */
    const detectLocation = () => {
      const id = ++detectId;

      showStatus("определяю…");
      getPosition()
        .then((position) => {
          if (id === detectId) applyPosition(position.coords);
        })
        .catch((error) => {
          if (id !== detectId) return;
          select.value = lastCity;
          loadSelected();
          const reason =
            error.message === "unsupported"
              ? "не поддерживается"
              : error.code === 1
              ? "нет доступа"
              : "не определено";
          flashStatus(reason);
        });
    };

    /* Quiet update for "auto" mode on later visits: the browser is asked only when
       permission was granted before, so loading a page never shows a prompt. */
    const refreshLocation = () => {
      const id = ++detectId;
      const locate = () =>
        getPosition()
          .then((position) => {
            if (id === detectId) applyPosition(position.coords);
          })
          .catch(() => {});

      if (!navigator.permissions || !navigator.permissions.query) {
        locate();
        return;
      }
      try {
        navigator.permissions
          .query({ name: "geolocation" })
          .then((status) => {
            if (status.state === "granted") locate();
          })
          // Browsers that cannot answer: permission was granted when auto mode was turned on.
          .catch(locate);
      } catch (error) {
        locate();
      }
    };

    select.addEventListener("change", () => {
      window.clearTimeout(messageTimer);
      messageTimer = 0;

      if (select.value === GEO) {
        detectLocation();
        return;
      }
      detectId += 1;
      lastCity = select.value;
      store.set("weather:auto", "0");
      store.set("weather:city", select.value);
      loadSelected();
    });

    const saved = store.get("weather:city");
    if (saved && options.some((option) => option.value === saved)) select.value = saved;
    if (select.value !== GEO) lastCity = select.value;

    const start = () => {
      loadSelected();
      if (store.get("weather:auto") === "1") refreshLocation();
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
  };

  [initTitles, initHero, initReveal, initGlitch, initRail, initClock, initWeather].forEach(safe);
})();
