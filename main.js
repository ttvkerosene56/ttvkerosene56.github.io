/* Kerosene56 — shared interactions */
(() => {
  'use strict';

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------------------------------------------------------- nav */
  const menuBtn = document.getElementById('menu-btn');
  const header = document.querySelector('header');
  if (menuBtn && header) {
    const setOpen = open => {
      header.classList.toggle('nav-open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    };
    menuBtn.addEventListener('click', () => setOpen(!header.classList.contains('nav-open')));
    header.querySelectorAll('.top-links a').forEach(a => a.addEventListener('click', () => setOpen(false)));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') setOpen(false); });
    document.addEventListener('click', e => {
      if (header.classList.contains('nav-open') && !e.target.closest('header')) setOpen(false);
    });
  }

  /* ---------------------------------------------------- copy to clipboard */
  document.querySelectorAll('[data-copy]').forEach(btn => {
    const src = document.getElementById(btn.dataset.copy);
    if (!src) return;
    const label = btn.textContent;
    btn.addEventListener('click', async () => {
      const text = src.textContent.trim();
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const r = document.createRange();
        r.selectNodeContents(src);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        try { document.execCommand('copy'); } catch {}
      }
      btn.textContent = 'Copied!';
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(() => { btn.textContent = label; }, 1600);
    });
  });

  /* ------------------------------------------------------------ footer year */
  document.querySelectorAll('[data-year]').forEach(el => {
    el.textContent = new Date().getFullYear();
  });

  /* ------------------------------------------------------- scroll spy nav */
  const navLinks = [...document.querySelectorAll('.top-links a[href^="#"]')];
  if (navLinks.length && 'IntersectionObserver' in window) {
    const map = new Map(navLinks.map(a => [a.getAttribute('href').slice(1), a]));
    const spy = new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (!en.isIntersecting) return;
        navLinks.forEach(a => a.removeAttribute('aria-current'));
        const link = map.get(en.target.id);
        if (link) link.setAttribute('aria-current', 'true');
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    map.forEach((_, id) => {
      const section = document.getElementById(id);
      if (section) spy.observe(section);
    });
  }

  /* ------------------------------------------------------- scroll reveal */
  const revealTargets = document.querySelectorAll('[data-reveal]');
  if (!reduceMotion && 'IntersectionObserver' in window && revealTargets.length) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (en.isIntersecting) {
          en.target.classList.add('in');
          io.unobserve(en.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    revealTargets.forEach(el => {
      el.classList.add('reveal');
      io.observe(el);
    });
  }

  /* ------------------------------------------------------- skin showcase */
  const stage = document.getElementById('skin-stage');
  if (stage) {
    stage.addEventListener('click', () => stage.classList.toggle('turned'));
  }

  /* ------------------------------------------------- rubber-band overscroll */
  // Past the top or bottom, the page stretches with increasing resistance
  // and springs back instead of stopping dead.
  if (!reduceMotion) {
    const el = document.getElementById('elastic');
    if (el) {
      const LIMIT = 160;
      let offset = 0, velocity = 0, releasing = false, idleTimer, raf;

      const atTop = () => scrollY <= 1;
      const atBottom = () => Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2;
      const render = () => { el.style.transform = offset ? `translate3d(0,${offset.toFixed(2)}px,0)` : ''; };

      function pull(delta) {
        const resistance = 1 - Math.min(Math.abs(offset) / LIMIT, 1);
        offset = Math.max(-LIMIT, Math.min(LIMIT, offset - delta * 0.45 * resistance * resistance));
        cancelAnimationFrame(raf);
        releasing = false;
        render();
      }
      function release() {
        if (releasing) return;
        releasing = true;
        velocity = 0;
        const step = () => {
          velocity = (velocity - offset * 0.12) * 0.72;
          offset += velocity;
          if (Math.abs(offset) < 0.3 && Math.abs(velocity) < 0.3) {
            offset = 0;
            releasing = false;
            render();
            return;
          }
          render();
          raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      }

      // When scrolling slams into the top or bottom, overshoot slightly and
      // spring back so the edge feels resistant, not abrupt.
      let lastY = scrollY, lastT = performance.now(), scrollV = 0;
      addEventListener('scroll', () => {
        const now = performance.now(), dt = Math.max(now - lastT, 1);
        scrollV = (scrollY - lastY) / dt;
        lastY = scrollY;
        lastT = now;
        if (offset !== 0 || releasing) return;
        const hitBottom = scrollV > 0.4 && atBottom();
        const hitTop = scrollV < -0.4 && atTop();
        if (hitBottom || hitTop) {
          const kick = Math.min(Math.abs(scrollV) * 22, 70);
          offset = hitBottom ? -kick : kick;
          render();
          release();
        }
      }, { passive: true });

      addEventListener('keydown', e => {
        const down = ['ArrowDown', 'PageDown', 'End', ' '].includes(e.key) && !e.shiftKey;
        const up = ['ArrowUp', 'PageUp', 'Home'].includes(e.key) || (e.key === ' ' && e.shiftKey);
        if (e.target.closest('input,textarea,button')) return;
        if ((down && atBottom()) || (up && atTop())) {
          e.preventDefault();
          pull(down ? 60 : -60);
          clearTimeout(idleTimer);
          idleTimer = setTimeout(release, 120);
        }
      });

      const shouldStretch = d => (d > 0 && atBottom()) || (d < 0 && atTop());
      addEventListener('wheel', e => {
        const d = e.deltaY;
        if (offset !== 0 || shouldStretch(d)) {
          e.preventDefault();
          const before = offset;
          pull(d);
          if (before !== 0 && Math.sign(offset) !== Math.sign(before)) { offset = 0; render(); }
          clearTimeout(idleTimer);
          idleTimer = setTimeout(release, 140);
        }
      }, { passive: false });
    }
  }
})();
