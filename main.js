/*
 * Motion controller (index.html, projects.html)
 *
 * Progressive enhancement: the page is complete without this file. style.css
 * applies "before" states only under html.js, and the inline <head> script
 * removes that class if this file never reports in.
 *
 * Performance contract:
 *   - compositor-only properties (transform / opacity)
 *   - IntersectionObserver instead of scroll events, no requestAnimationFrame loops
 *   - no layout reads after init (one measurement for the rail marquee)
 *   - everything is skipped for prefers-reduced-motion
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

  /* City used by the clock and the weather strip. Labels live in the HTML. */
  const CITY = {
    timeZone: "Europe/Moscow",
    latitude: 55.7522,
    longitude: 37.6156,
  };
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
      timeZone: CITY.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const dateFmt = new Intl.DateTimeFormat("ru-RU", {
      timeZone: CITY.timeZone,
      weekday: "short",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    const isoFmt = new Intl.DateTimeFormat("en-CA", {
      // YYYY-MM-DD for the <time datetime> attribute
      timeZone: CITY.timeZone,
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

  /* 7. Weather: Open-Meteo current forecast (free, no API key).
         The request never competes with page load: it starts on `load`, runs with
         low priority and the answer is stored in sessionStorage for WEATHER_TTL. */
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
    const temp = document.getElementById("weather-temp");
    const desc = document.getElementById("weather-desc");
    const box = temp && temp.closest(".status-cell");
    if (!box) return;

    const KEY = `weather:${CITY.timeZone}`;
    const readCache = () => {
      try {
        const data = JSON.parse(sessionStorage.getItem(KEY));
        return data && typeof data.t === "number" ? data : null;
      } catch (error) {
        return null;
      }
    };
    const writeCache = (t, code) => {
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ t, code, at: Date.now() }));
      } catch (error) {
        /* storage is unavailable (private mode): the strip just refetches next time */
      }
    };

    const render = (t, code) => {
      const degrees = Math.round(t);
      const sign = degrees > 0 ? "+" : degrees < 0 ? "\u2212" : ""; // typographic minus
      temp.textContent = `${sign}${Math.abs(degrees)}°`;
      desc.textContent = WEATHER_LABELS[code] || "";
      box.classList.add("is-ready");
    };

    const cached = readCache();
    const age = cached ? Date.now() - cached.at : Infinity;

    if (age < WEATHER_MAX_AGE) render(cached.t, cached.code); // instant paint, even when stale
    if (age < WEATHER_TTL) return; // fresh enough: no request at all

    const load = () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      const query = `latitude=${CITY.latitude}&longitude=${CITY.longitude}&current=temperature_2m,weather_code`;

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
          render(current.temperature_2m, current.weather_code);
          writeCache(current.temperature_2m, current.weather_code);
        })
        .catch(() => {
          // Offline or the API is down: drop the cell unless a stored value is on screen.
          if (!box.classList.contains("is-ready")) box.hidden = true;
        })
        .finally(() => window.clearTimeout(timeout));
    };

    if (document.readyState === "complete") load();
    else window.addEventListener("load", load, { once: true });
  };

  [initTitles, initHero, initReveal, initGlitch, initRail, initClock, initWeather].forEach(safe);
})();
