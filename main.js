/* Kerosene56 — shared interactions */
(() => {
  'use strict';

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarsePointer = matchMedia('(pointer: coarse)').matches;

  /* --------------------------------------------------- start at top on reload */
  // Prevent mid-scroll mobile jumps: only reset scroll synchronously before the
  // user interacts, never on late window.load image callbacks.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  if (!location.hash) {
    let userInteracted = false;
    const markInteracted = () => { userInteracted = true; };
    addEventListener('touchstart', markInteracted, { passive: true, once: true });
    addEventListener('wheel', markInteracted, { passive: true, once: true });
    addEventListener('keydown', markInteracted, { passive: true, once: true });

    const jumpTop = () => {
      if (userInteracted) return;
      const root = document.documentElement;
      const prev = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      scrollTo(0, 0);
      root.style.scrollBehavior = prev;
    };
    jumpTop();
    if (document.readyState === 'loading') {
      addEventListener('DOMContentLoaded', jumpTop, { once: true });
    }
  }

  /* ---------------------------------------------------------- page loader */
  const loader = document.getElementById('page-loader');
  if (loader) {
    const hideLoader = () => loader.classList.add('done');
    if (document.readyState !== 'loading') {
      if (document.fonts && document.fonts.ready) {
        Promise.race([
          document.fonts.ready,
          new Promise(r => setTimeout(r, 450)),
        ]).then(hideLoader);
      } else {
        hideLoader();
      }
    } else {
      addEventListener('DOMContentLoaded', () => {
        if (document.fonts && document.fonts.ready) {
          Promise.race([
            document.fonts.ready,
            new Promise(r => setTimeout(r, 450)),
          ]).then(hideLoader);
        } else {
          hideLoader();
        }
      }, { once: true });
      setTimeout(hideLoader, 900);
    }
  }

  /* ------------------------------------------------ clean URLs & scroll top */
  if (location.hash === '#top' && history.replaceState) {
    history.replaceState(null, '', location.pathname.replace(/\/index\.html$/, '/') + location.search);
  }
  document.querySelectorAll('[data-scroll-top]').forEach(el => {
    el.addEventListener('click', e => {
      e.preventDefault();
      scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
      if (location.hash && history.replaceState) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    });
  });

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

  /* ---------------------------------------------------------- sky starfield */
  const starBox = document.getElementById('sky-stars');
  if (starBox && !reduceMotion) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 28; i++) {
      const star = document.createElement('i');
      const x = ((i * 37 + 13) % 97) + 1;
      const y = ((i * 53 + 7) % 92) + 2;
      const dur = 3.6 + (i % 5) * 0.9;
      const delay = -((i * 0.7) % 4);
      star.style.left = `${x}%`;
      star.style.top = `${y}%`;
      star.style.setProperty('--t', `${dur.toFixed(1)}s`);
      star.style.setProperty('--dl', `${delay.toFixed(1)}s`);
      frag.appendChild(star);
    }
    starBox.appendChild(frag);
  }

  /* ---------------------------------------------------- scroll progress bar */
  const progressBar = document.getElementById('scroll-progress');
  if (progressBar) {
    const updateProgress = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const pct = max > 0 ? Math.min(100, Math.max(0, (scrollY / max) * 100)) : 0;
      progressBar.style.width = `${pct.toFixed(2)}%`;
    };
    addEventListener('scroll', updateProgress, { passive: true });
    addEventListener('resize', updateProgress, { passive: true });
    updateProgress();
  }

  /* ---------------------------------------------------- toast notification */
  const toastEl = document.getElementById('toast');
  const toastTitle = toastEl ? toastEl.querySelector('.toast-text b') : null;
  const toastMsg = document.getElementById('toast-msg');
  let toastTimer;
  function showToast(message, title = 'Copied to clipboard!') {
    if (!toastEl || !toastMsg) return;
    if (toastTitle) toastTitle.textContent = title;
    toastMsg.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }
  window.keroToast = showToast;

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
      showToast(text);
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
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.05 });
    revealTargets.forEach(el => {
      el.classList.add('reveal');
      io.observe(el);
    });
  }

  /* -------------------------------------------------- animated stat counters */
  const counters = document.querySelectorAll('[data-count]');
  if (!reduceMotion && 'IntersectionObserver' in window && counters.length) {
    const countIO = new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (!en.isIntersecting) return;
        const el = en.target;
        countIO.unobserve(el);
        const target = parseInt(el.dataset.count, 10);
        const suffix = el.dataset.suffix || '';
        if (Number.isNaN(target) || target <= 0) return;
        const start = performance.now();
        const duration = 680;
        const tick = now => {
          const t = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - t, 3);
          el.textContent = `${Math.round(target * eased)}${suffix}`;
          if (t < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }, { threshold: 0.3 });
    counters.forEach(el => countIO.observe(el));
  }

  /* --------------------------------------------------- 3D skin showcase */
  const stage = document.getElementById('skin-stage');
  const canvas = document.getElementById('skin-canvas');
  const poseBadge = document.getElementById('pose-badge');
  if (stage && canvas && window.skinview3d) {
    try {
      const wrap = canvas.parentElement;
      const viewer = new window.skinview3d.SkinViewer({
        canvas,
        width: wrap.clientWidth || 320,
        height: wrap.clientHeight || 320,
        skin: 'https://mc-heads.net/skin/kerosene56',
      });
      viewer.fov = 40;
      viewer.zoom = 0.88;
      viewer.playerObject.rotation.y = 0.35;
      viewer.controls.enableRotate = true;
      viewer.controls.enableZoom = false;
      viewer.controls.enablePan = false;
      viewer.controls.enableDamping = true;
      viewer.controls.dampingFactor = 0.08;

      const modes = [
        { label: 'IDLE', make: () => new window.skinview3d.IdleAnimation() },
        { label: 'WALK', make: () => new window.skinview3d.WalkingAnimation() },
        { label: 'STATIC', make: () => null },
      ];
      let modeIdx = reduceMotion ? 2 : 0;
      const applyMode = () => {
        viewer.animation = modes[modeIdx].make();
        if (poseBadge) poseBadge.textContent = modes[modeIdx].label;
      };
      applyMode();

      if (poseBadge) {
        poseBadge.addEventListener('click', () => {
          modeIdx = (modeIdx + 1) % modes.length;
          applyMode();
        });
      }

      if ('ResizeObserver' in window) {
        new ResizeObserver(() => {
          if (wrap.clientWidth && wrap.clientHeight) {
            viewer.setSize(wrap.clientWidth, wrap.clientHeight);
          }
        }).observe(wrap);
      }

      stage.classList.add('is-3d');
    } catch {
      canvas.hidden = true;
    }
  } else if (canvas) {
    canvas.hidden = true;
  }

  /* ------------------------------------------------ experience filter tabs */
  const filterBtns = [...document.querySelectorAll('.filter-btn[data-filter]')];
  const xpCards = [...document.querySelectorAll('#xp-grid .xp-card[data-cats]')];
  if (filterBtns.length && xpCards.length) {
    filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const filter = btn.dataset.filter;
        filterBtns.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        xpCards.forEach(card => {
          const cats = (card.dataset.cats || '').split(/\s+/);
          const match = filter === 'all' || cats.includes(filter);
          card.hidden = !match;
          if (match) card.classList.add('in');
        });
      });
    });
  }

  /* ----------------------------------------- desktop wheel overscroll only */
  // Disabled on touch/phone pointers so mobile scrolling stays locked and
  // never jumps or fights native touch momentum.
  if (!reduceMotion && !coarsePointer) {
    const el = document.getElementById('elastic');
    if (el) {
      const LIMIT = 120;
      let offset = 0, velocity = 0, releasing = false, idleTimer, raf;

      const atTop = () => scrollY <= 1;
      const atBottom = () => Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2;
      const render = () => { el.style.transform = offset ? `translate3d(0,${offset.toFixed(2)}px,0)` : ''; };

      function pull(delta) {
        const resistance = 1 - Math.min(Math.abs(offset) / LIMIT, 1);
        offset = Math.max(-LIMIT, Math.min(LIMIT, offset - delta * 0.38 * resistance * resistance));
        cancelAnimationFrame(raf);
        releasing = false;
        render();
      }
      function release() {
        if (releasing) return;
        releasing = true;
        velocity = 0;
        const step = () => {
          velocity = (velocity - offset * 0.14) * 0.72;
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

      const shouldStretch = d => (d > 0 && atBottom()) || (d < 0 && atTop());
      addEventListener('wheel', e => {
        if (e.target.closest('[data-scrollable]')) return;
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

  /* ==========================================================================
     Relay-powered Widgets: Twitch Live + Player, Availability Pill, Content Feed
     ========================================================================== */
  const RELAY_BASE = 'https://kerosene56-hire-relay.kerosene56.workers.dev';

  // 1. Live Commission Availability Pill (works on landing page + /hire/)
  const availPills = document.querySelectorAll('[data-avail-pill]');
  if (availPills.length) {
    fetch(`${RELAY_BASE}/api/availability`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!data || !data.ok) return;
        const state = data.state || 'OPEN';
        const label = data.label || 'Open for Commissions';
        const note = data.note || '';
        availPills.forEach(pill => {
          pill.dataset.state = state;
          const lbl = pill.querySelector('[data-avail-label]');
          if (lbl) lbl.textContent = label;
          if (note) pill.title = note;
        });
        const noteEl = document.getElementById('avail-note-text');
        if (noteEl && note) noteEl.textContent = note;
      })
      .catch(() => {});
  }

  // 2. Twitch Live Banner + Inline Stream Player Drawer
  const liveBanner = document.getElementById('twitch-live-banner');
  const liveTitleEl = document.getElementById('twitch-live-title');
  const liveLinkEl = document.getElementById('twitch-live-link');
  const liveExtEl = document.getElementById('twitch-live-ext');
  const embedToggle = document.getElementById('twitch-embed-toggle');
  const embedDrawer = document.getElementById('twitch-embed-drawer');
  const embedClose = document.getElementById('twitch-embed-close');
  const embedMount = document.getElementById('twitch-embed-mount');

  if (liveBanner && liveTitleEl) {
    const topLiveLink = document.querySelector('.topbar .live');
    let liveChannel = 'ttvkerosene56';
    let playerOpen = false;

    function buildTwitchParents() {
      const hosts = new Set(['ttvkerosene56.github.io', 'kerosene56.apps.bot-hosting.cloud']);
      if (location.hostname) hosts.add(location.hostname);
      return Array.from(hosts).map(h => `parent=${encodeURIComponent(h)}`).join('&');
    }

    function setPlayerOpen(open) {
      if (!embedDrawer || !embedMount || !embedToggle) return;
      playerOpen = open;
      embedDrawer.hidden = !open;
      embedToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      embedToggle.textContent = open ? 'Hide Stream' : 'Watch Here';
      if (open) {
        const parents = buildTwitchParents();
        const ch = encodeURIComponent(liveChannel);
        embedMount.innerHTML =
          `<div class="live-embed-player">` +
          `<iframe src="https://player.twitch.tv/?channel=${ch}&${parents}&muted=false" allowfullscreen title="Kerosene56 Twitch stream"></iframe>` +
          `</div>` +
          `<div class="live-embed-chat">` +
          `<iframe src="https://www.twitch.tv/embed/${ch}/chat?darkpopout&${parents}" title="Kerosene56 Twitch chat"></iframe>` +
          `</div>`;
      } else {
        embedMount.innerHTML = '';
      }
    }

    if (embedToggle) {
      embedToggle.addEventListener('click', () => setPlayerOpen(!playerOpen));
    }
    if (embedClose) {
      embedClose.addEventListener('click', () => setPlayerOpen(false));
    }

    async function refreshTwitchLive() {
      try {
        const res = await fetch(`${RELAY_BASE}/api/twitch/live`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.live) {
          liveChannel = data.channel || 'ttvkerosene56';
          const url = data.url || 'https://twitch.tv/ttvkerosene56';
          if (liveLinkEl) liveLinkEl.href = url;
          if (liveExtEl) liveExtEl.href = url;
          liveTitleEl.textContent = data.title || 'Live on Twitch';
          liveBanner.hidden = false;
          if (topLiveLink) {
            topLiveLink.innerHTML = '<i aria-hidden="true"></i>LIVE';
            topLiveLink.setAttribute('aria-label', 'Watch Kerosene56 live on Twitch');
          }
        } else {
          if (playerOpen) setPlayerOpen(false);
          liveBanner.hidden = true;
          if (topLiveLink) {
            topLiveLink.innerHTML = '<i aria-hidden="true"></i>Twitch';
            topLiveLink.removeAttribute('aria-label');
          }
        }
      } catch {
        // Keep hidden silently if offline or network blocked
      }
    }

    refreshTwitchLive();
    setInterval(refreshTwitchLive, 90000);
  }

  // 3. YouTube & Twitch Clips Auto-Feed
  const feedBlock = document.getElementById('content-feed-block');
  const feedGrid = document.getElementById('content-feed-grid');
  const feedFilterBar = document.getElementById('feed-filter-bar');
  if (feedBlock && feedGrid) {
    let allItems = [];
    let activeFeedFilter = 'all';

    function formatShortDate(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }

    function renderFeed() {
      const filtered = activeFeedFilter === 'all'
        ? allItems.slice(0, 4)
        : allItems.filter(i => i.platform === activeFeedFilter).slice(0, 4);

      feedGrid.innerHTML = '';
      filtered.forEach(item => {
        const a = document.createElement('a');
        a.className = 'panel feed-card';
        a.href = item.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';

        const thumbWrap = document.createElement('div');
        thumbWrap.className = 'feed-thumb';

        if (item.thumbnail) {
          const img = document.createElement('img');
          img.src = item.thumbnail;
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          thumbWrap.appendChild(img);
        }

        const badge = document.createElement('span');
        badge.className = `feed-badge ${item.platform}`;
        badge.textContent = item.platform === 'youtube' ? 'YouTube' : 'Twitch Clip';
        thumbWrap.appendChild(badge);

        const body = document.createElement('div');
        body.className = 'feed-body';

        const title = document.createElement('div');
        title.className = 'feed-title';
        title.textContent = item.title;

        const meta = document.createElement('div');
        meta.className = 'feed-meta';
        const parts = [];
        if (item.platform === 'twitch' && typeof item.views === 'number') {
          parts.push(`${item.views.toLocaleString()} views`);
        }
        const dateStr = formatShortDate(item.publishedAt);
        if (dateStr) parts.push(dateStr);
        meta.textContent = parts.join(' · ') || (item.platform === 'youtube' ? 'YouTube' : 'Twitch');

        body.appendChild(title);
        body.appendChild(meta);
        a.appendChild(thumbWrap);
        a.appendChild(body);
        feedGrid.appendChild(a);
      });
    }

    if (feedFilterBar) {
      feedFilterBar.addEventListener('click', e => {
        const btn = e.target.closest('[data-feed-filter]');
        if (!btn) return;
        activeFeedFilter = btn.dataset.feedFilter || 'all';
        feedFilterBar.querySelectorAll('[data-feed-filter]').forEach(b => {
          b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        });
        renderFeed();
      });
    }

    fetch(`${RELAY_BASE}/api/content/feed`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!data || !data.ok) return;
        const yt = Array.isArray(data.youtube) ? data.youtube : [];
        const clips = Array.isArray(data.clips) ? data.clips : [];
        // Interleave YouTube + Twitch clips so "All" shows both platforms
        const merged = [];
        const maxLen = Math.max(yt.length, clips.length);
        for (let i = 0; i < maxLen; i++) {
          if (yt[i]) merged.push(yt[i]);
          if (clips[i]) merged.push(clips[i]);
        }
        if (!merged.length) return;
        allItems = merged;
        renderFeed();
        feedBlock.hidden = false;
      })
      .catch(() => {});
  }
})();
