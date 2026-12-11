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

  [initTitles, initHero, initReveal, initGlitch, initRail].forEach(safe);
})();
