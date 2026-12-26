/* Kerosene56 — Hire Me + Live Discord Ticket Portal */
(() => {
  'use strict';

  /**
   * Paste your deployed Cloudflare Worker URL below once deployed, e.g.:
   *   const DEFAULT_RELAY_URL = 'https://kerosene56-hire-relay.your-subdomain.workers.dev';
   */
  const DEFAULT_RELAY_URL = '';

  const STORAGE_TICKETS = 'kero_hire_tickets_v1';
  const STORAGE_RELAY = 'kero_hire_relay_url_v1';
  const STORAGE_ADMIN = 'kero_hire_admin_session_v1';
  const POLL_MS = 4500;

  const SERVICE_LABELS = {
    'server-dev': 'Plugin & Server Dev',
    'moderation': 'Discord Mod & Staff',
    'partnerships': 'Partnerships',
    'events': 'Events & Content',
    'other': 'Custom / Other',
  };

  function isSafeRelayUrl(raw) {
    if (!raw) return false;
    try {
      const u = new URL(raw, location.origin);
      if (u.origin === location.origin) {
        return true;
      }
      if (u.protocol === 'https:' && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/i.test(u.hostname)) {
        return true;
      }
      if (u.protocol === 'https:' && u.hostname.endsWith('.kerosene56.workers.dev')) {
        return true;
      }
      if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function normalizeBaseUrl(raw) {
    const s = String(raw || '').trim();
    if (s === 'same-origin') return location.origin;
    return s.replace(/\/+$/, '');
  }

  function resolveRelayUrl() {
    const params = new URLSearchParams(location.search);
    const paramRelay = normalizeBaseUrl(params.get('relay') || params.get('r') || '');
    if (paramRelay && isSafeRelayUrl(paramRelay)) {
      return paramRelay;
    }
    if (DEFAULT_RELAY_URL) {
      return normalizeBaseUrl(DEFAULT_RELAY_URL);
    }
    try {
      const stored = normalizeBaseUrl(localStorage.getItem(STORAGE_RELAY) || '');
      if (stored) return stored;
    } catch {}
    return '';
  }

  let relayUrl = resolveRelayUrl();
  let relayOnline = false;
  let currentTab = 'new';

  // Client active ticket state
  let activeTicket = null; // { id, key, code, status, name, service, ... }
  let lastClientRenderSig = '';
  let pollTimer = null;

  // Admin state
  let adminKey = '';
  let adminTickets = [];
  let adminFilter = 'ALL';
  let adminSelectedId = null;
  let adminSelectedClientKey = '';
  let lastAdminRenderSig = '';

  /* --------------------------------------------------- DOM references */
  const relayPill = document.getElementById('relay-status');
  const relayText = document.getElementById('relay-status-text');
  const savedCountBadge = document.getElementById('saved-count');

  const tabBtns = [...document.querySelectorAll('[data-hub-tab]')];
  const panes = {
    new: document.getElementById('pane-new'),
    chat: document.getElementById('pane-chat'),
    admin: document.getElementById('pane-admin'),
  };

  const serviceCards = [...document.querySelectorAll('[data-service-card]')];
  const pickServiceBtns = [...document.querySelectorAll('[data-pick-service]')];
  const svcChips = [...document.querySelectorAll('.svc-chip[data-svc]')];
  const serviceInput = document.getElementById('f-service');

  const hireForm = document.getElementById('hire-form');
  const detailsInput = document.getElementById('f-details');
  const charCount = document.getElementById('char-count');
  const submitTicketBtn = document.getElementById('submit-ticket-btn');
  const formAlert = document.getElementById('form-alert');
  const fallbackBox = document.getElementById('direct-fallback-box');
  const briefPreview = document.getElementById('brief-preview-text');
  const copyBriefBtn = document.getElementById('copy-brief-btn');

  // Client chat elements
  const savedBar = document.getElementById('saved-tickets-bar');
  const savedListEl = document.getElementById('saved-tickets-list');
  const lookupBox = document.getElementById('ticket-lookup-box');
  const lookupInput = document.getElementById('lookup-input');
  const lookupBtn = document.getElementById('lookup-btn');
  const chatAlert = document.getElementById('chat-alert');
  const activeTicketView = document.getElementById('active-ticket-view');
  const tCode = document.getElementById('t-code');
  const tStatus = document.getElementById('t-status');
  const tService = document.getElementById('t-service');
  const tName = document.getElementById('t-name');
  const tContact = document.getElementById('t-contact');
  const tBudget = document.getElementById('t-budget');
  const tTimeline = document.getElementById('t-timeline');
  const clientChatLog = document.getElementById('client-chat-log');
  const clientReplyForm = document.getElementById('client-reply-form');
  const clientReplyInput = document.getElementById('client-reply-input');
  const clientSendBtn = document.getElementById('client-send-btn');
  const copyTicketLinkBtn = document.getElementById('copy-ticket-link-btn');
  const toggleLookupBtn = document.getElementById('toggle-lookup-btn');
  const refreshTicketBtn = document.getElementById('refresh-ticket-btn');

  // Admin elements
  const adminAlert = document.getElementById('admin-alert');
  const adminLoginBox = document.getElementById('admin-login-box');
  const adminLoginForm = document.getElementById('admin-login-form');
  const adminRelayInput = document.getElementById('admin-relay-url');
  const adminKeyInput = document.getElementById('admin-key-input');
  const adminConnectBtn = document.getElementById('admin-connect-btn');
  const adminWorkspace = document.getElementById('admin-workspace');
  const adminChannelBadge = document.getElementById('admin-channel-badge');
  const adminRefreshBtn = document.getElementById('admin-refresh-btn');
  const adminLogoutBtn = document.getElementById('admin-logout-btn');
  const adminFilterBtns = [...document.querySelectorAll('[data-admin-filter]')];
  const adminInboxList = document.getElementById('admin-inbox-list');
  const adminEmptyHint = document.getElementById('admin-empty-hint');
  const adminTicketDetail = document.getElementById('admin-ticket-detail');
  const adminIntentWarn = document.getElementById('admin-intent-warn');
  const aCode = document.getElementById('a-code');
  const aStatus = document.getElementById('a-status');
  const aService = document.getElementById('a-service');
  const aName = document.getElementById('a-name');
  const aContact = document.getElementById('a-contact');
  const aBudget = document.getElementById('a-budget');
  const aTimeline = document.getElementById('a-timeline');
  const aProject = document.getElementById('a-project');
  const adminChatLog = document.getElementById('admin-chat-log');
  const adminReplyForm = document.getElementById('admin-reply-form');
  const adminReplyInput = document.getElementById('admin-reply-input');
  const adminSendBtn = document.getElementById('admin-send-btn');
  const adminCopyClientLink = document.getElementById('admin-copy-client-link');

  /* --------------------------------------------------- Helpers */
  function toast(msg, title = 'Copied to clipboard!') {
    if (typeof window.keroToast === 'function') {
      window.keroToast(msg, title);
    }
  }

  async function copyText(text, toastLabel, toastTitle) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
    toast(toastLabel || text, toastTitle || 'Copied to clipboard!');
  }

  function showAlert(el, msg, kind = 'err') {
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.className = `alert-box ${kind}`;
    el.textContent = msg;
    el.hidden = false;
  }

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function loadSavedTickets() {
    try {
      const raw = localStorage.getItem(STORAGE_TICKETS);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(t => t && t.id && t.key) : [];
    } catch {
      return [];
    }
  }

  function saveTicketLocal(ticketObj) {
    if (!ticketObj?.id || !ticketObj?.key) return;
    const list = loadSavedTickets();
    const existingIdx = list.findIndex(t => t.id === ticketObj.id);
    const entry = {
      id: ticketObj.id,
      key: ticketObj.key,
      code: ticketObj.code || 'TICKET',
      service: ticketObj.service || 'Hiring Request',
      status: ticketObj.status || 'OPEN',
      name: ticketObj.name || '',
      relay: relayUrl || '',
    };
    if (existingIdx >= 0) {
      list[existingIdx] = { ...list[existingIdx], ...entry };
    } else {
      list.unshift(entry);
    }
    try {
      localStorage.setItem(STORAGE_TICKETS, JSON.stringify(list.slice(0, 15)));
    } catch {}
    renderSavedTicketsBar();
  }

  function buildPrivateTicketUrl(id, key) {
    const u = new URL(location.href);
    u.hash = '';
    u.search = '';
    u.searchParams.set('ticket', id);
    u.searchParams.set('key', key);
    if (!DEFAULT_RELAY_URL && relayUrl && isSafeRelayUrl(relayUrl)) {
      u.searchParams.set('r', relayUrl);
    }
    return u.toString();
  }

  async function apiFetch(path, options = {}) {
    if (!relayUrl) {
      throw new Error('Discord relay URL is not configured yet.');
    }
    const headers = { ...(options.headers || {}) };
    if (options.body) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${relayUrl}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Relay HTTP ${res.status}`);
    }
    return data;
  }

  /* --------------------------------------------------- Relay Health Check */
  async function checkRelayHealth() {
    if (!relayUrl) {
      relayOnline = false;
      if (relayPill && relayText) {
        relayPill.dataset.state = 'direct';
        relayText.textContent = 'Direct Discord Brief Mode';
      }
      return false;
    }
    try {
      const data = await apiFetch('/api/health');
      relayOnline = Boolean(data.ok && data.configured);
      if (relayPill && relayText) {
        relayPill.dataset.state = relayOnline ? 'online' : 'direct';
        relayText.textContent = relayOnline
          ? 'Discord Live Relay Online'
          : 'Relay Needs Discord Secrets';
      }
      return relayOnline;
    } catch {
      relayOnline = false;
      if (relayPill && relayText) {
        relayPill.dataset.state = 'direct';
        relayText.textContent = 'Relay Offline · Direct Brief Mode';
      }
      return false;
    }
  }

  /* --------------------------------------------------- Tabs & Service Selection */
  function switchTab(tabName, updateHash = false) {
    if (!panes[tabName]) return;
    currentTab = tabName;
    tabBtns.forEach(btn => {
      const active = btn.dataset.hubTab === tabName;
      btn.setAttribute('aria-selected', String(active));
      btn.setAttribute('aria-pressed', String(active));
    });
    Object.entries(panes).forEach(([k, el]) => {
      if (el) el.hidden = k !== tabName;
    });
    if (updateHash && history.replaceState) {
      const newHash = tabName === 'admin' ? '#admin' : '';
      history.replaceState(null, '', location.pathname + location.search + newHash);
    }
    if (tabName === 'chat') {
      renderSavedTicketsBar();
      if (activeTicket) fetchClientTicket(false);
    } else if (tabName === 'admin' && adminKey) {
      refreshAdminInbox(false);
    }
  }

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.hubTab, true));
  });

  function selectService(svcKey, scrollToForm = false) {
    if (!SERVICE_LABELS[svcKey]) return;
    if (serviceInput) serviceInput.value = svcKey;
    svcChips.forEach(chip => {
      chip.setAttribute('aria-checked', String(chip.dataset.svc === svcKey));
    });
    serviceCards.forEach(card => {
      const match = card.dataset.serviceCard === svcKey;
      card.classList.toggle('selected', match);
      const btn = card.querySelector('[data-pick-service]');
      if (btn) btn.innerHTML = match ? 'Selected &check;' : 'Select Service &rarr;';
    });
    if (scrollToForm) {
      switchTab('new');
      document.getElementById('ticket-hub')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  svcChips.forEach(chip => {
    chip.addEventListener('click', () => selectService(chip.dataset.svc, false));
  });
  pickServiceBtns.forEach(btn => {
    btn.addEventListener('click', () => selectService(btn.dataset.pickService, true));
  });

  if (detailsInput && charCount) {
    detailsInput.addEventListener('input', () => {
      charCount.textContent = String(detailsInput.value.length);
    });
  }

  /* --------------------------------------------------- Chat Message Renderer (XSS-safe) */
  function renderMessagesInto(container, messages, viewerRole) {
    const sig = JSON.stringify(messages.map(m => [m.id, m.status, m.text]));
    if (viewerRole === 'client' && sig === lastClientRenderSig) return;
    if (viewerRole === 'admin' && sig === lastAdminRenderSig) return;
    if (viewerRole === 'client') lastClientRenderSig = sig;
    if (viewerRole === 'admin') lastAdminRenderSig = sig;

    const wasNearBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight < 90;

    container.textContent = '';
    if (!messages || messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'msg-sys';
      empty.textContent = 'Ticket opened! Waiting for messages...';
      container.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const m of messages) {
      if (m.sender === 'system') {
        const sys = document.createElement('div');
        sys.className = 'msg-sys';
        sys.textContent = m.text;
        frag.appendChild(sys);
        continue;
      }

      const row = document.createElement('div');
      row.className = `msg ${m.sender}`;

      if (m.sender === 'admin' || m.sender === 'client') {
        const avatar = document.createElement('img');
        avatar.className = 'msg-avatar';
        avatar.width = 34;
        avatar.height = 34;
        avatar.alt = '';
        if (m.sender === 'admin') {
          avatar.src = 'https://mc-heads.net/avatar/kerosene56/64';
          avatar.onerror = () => { avatar.onerror = null; avatar.src = '../img/head-flat.png'; };
        } else {
          // Use mc-heads avatar for Minecraft IGNs or clean fallback head
          const cleanIgn = /^[a-zA-Z0-9_]{3,16}$/.test(m.author || '') ? m.author : 'MHF_Steve';
          avatar.src = `https://mc-heads.net/avatar/${encodeURIComponent(cleanIgn)}/64`;
          avatar.onerror = () => { avatar.onerror = null; avatar.src = '../img/head-3d.png'; };
        }
        row.appendChild(avatar);
      }

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';

      const top = document.createElement('div');
      top.className = 'msg-top';

      const authorEl = document.createElement('b');
      authorEl.className = 'msg-author';
      authorEl.textContent = m.sender === 'admin' ? 'Kerosene56' : (m.author || 'Client');
      top.appendChild(authorEl);

      const badge = document.createElement('span');
      badge.className = 'msg-badge';
      if (m.sender === 'admin') badge.textContent = 'Owner';
      else if (m.sender === 'note') badge.textContent = 'Private Discord Note';
      else if (m.isInitialBrief) badge.textContent = 'Project Brief';
      else badge.textContent = 'Client';
      top.appendChild(badge);

      const timeStr = formatTime(m.timestamp);
      if (timeStr) {
        const timeEl = document.createElement('span');
        timeEl.className = 'msg-time';
        timeEl.textContent = timeStr;
        top.appendChild(timeEl);
      }

      const bodyEl = document.createElement('div');
      bodyEl.className = 'msg-text';
      bodyEl.textContent = m.text || '';

      bubble.appendChild(top);
      bubble.appendChild(bodyEl);
      row.appendChild(bubble);
      frag.appendChild(row);
    }

    container.appendChild(frag);
    if (wasNearBottom || messages.length <= 2) {
      container.scrollTop = container.scrollHeight;
    }
  }

  /* --------------------------------------------------- Form Submission */
  function buildFormattedBrief(payload) {
    return [
      `=== HIRING REQUEST · KEROSENE56 ===`,
      `Service:  ${SERVICE_LABELS[payload.service] || payload.service}`,
      `Client:   ${payload.name}`,
      `Contact:  ${payload.contact}`,
      payload.project ? `Project:  ${payload.project}` : null,
      `Budget:   ${payload.budget}`,
      `Timeline: ${payload.timeline}`,
      `-----------------------------------`,
      payload.details,
    ].filter(Boolean).join('\n');
  }

  if (hireForm) {
    hireForm.addEventListener('submit', async e => {
      e.preventDefault();
      showAlert(formAlert, '');

      const payload = {
        service: serviceInput?.value || 'server-dev',
        serviceLabel: SERVICE_LABELS[serviceInput?.value || 'server-dev'],
        name: document.getElementById('f-name')?.value.trim() || '',
        contact: document.getElementById('f-contact')?.value.trim() || '',
        project: document.getElementById('f-project')?.value.trim() || '',
        budget: document.getElementById('f-budget')?.value || '',
        timeline: document.getElementById('f-timeline')?.value || '',
        details: detailsInput?.value.trim() || '',
        website_url: document.getElementById('f-website')?.value || '',
      };

      if (payload.name.length < 2) {
        showAlert(formAlert, 'Please enter your name or Minecraft IGN.');
        document.getElementById('f-name')?.focus();
        return;
      }
      if (payload.contact.length < 3) {
        showAlert(formAlert, 'Please enter your Discord @username or email so I have a backup way to reach you.');
        document.getElementById('f-contact')?.focus();
        return;
      }
      if (payload.details.length < 15) {
        showAlert(formAlert, 'Please share a bit more detail (at least 15 characters) about your project or staff role.');
        detailsInput?.focus();
        return;
      }

      // If no live Worker relay is configured yet, provide immediate 1-click formatted Discord brief!
      if (!relayUrl) {
        const formatted = buildFormattedBrief(payload);
        if (briefPreview) briefPreview.textContent = formatted;
        if (fallbackBox) fallbackBox.hidden = false;
        await copyText(formatted, 'Hiring brief copied — DM @ttvkerosene56!', 'Brief Ready!');
        return;
      }

      const origText = submitTicketBtn.textContent;
      submitTicketBtn.disabled = true;
      submitTicketBtn.textContent = 'Opening Ticket...';

      try {
        const data = await apiFetch('/api/tickets', {
          method: 'POST',
          body: payload,
        });
        const created = data.ticket;
        saveTicketLocal(created);
        hireForm.reset();
        if (charCount) charCount.textContent = '0';
        selectService('server-dev', false);

        toast(`Ticket #${created.code} opened!`, 'Sent to Kerosene!');
        await openClientTicket(created.id, created.key, true);
      } catch (err) {
        showAlert(formAlert, `${err.message} — You can also copy your formatted brief below to DM @ttvkerosene56 directly.`);
        const formatted = buildFormattedBrief(payload);
        if (briefPreview) briefPreview.textContent = formatted;
        if (fallbackBox) fallbackBox.hidden = false;
      } finally {
        submitTicketBtn.disabled = false;
        submitTicketBtn.textContent = origText;
      }
    });
  }

  if (copyBriefBtn && briefPreview) {
    copyBriefBtn.addEventListener('click', () => {
      copyText(briefPreview.textContent, 'Formatted brief copied!', 'Copied to clipboard!');
    });
  }

  /* --------------------------------------------------- Client Ticket View & Live Polling */
  function renderSavedTicketsBar() {
    const list = loadSavedTickets();
    if (savedCountBadge) savedCountBadge.textContent = String(list.length);
    if (!savedBar || !savedListEl) return;

    if (!list.length) {
      savedBar.hidden = true;
      return;
    }
    savedBar.hidden = false;
    savedListEl.textContent = '';

    list.forEach(item => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'saved-pill' + (activeTicket?.id === item.id ? ' active' : '');
      btn.textContent = `#${item.code} · ${item.status}`;
      btn.addEventListener('click', () => {
        if (item.relay && !relayUrl && isSafeRelayUrl(item.relay)) {
          relayUrl = item.relay;
        }
        openClientTicket(item.id, item.key, true);
      });
      savedListEl.appendChild(btn);
    });
  }

  async function openClientTicket(id, key, pushUrl = true) {
    activeTicket = { id: String(id).trim(), key: String(key).trim() };
    lastClientRenderSig = '';
    switchTab('chat');
    if (lookupBox) lookupBox.hidden = true;
    if (activeTicketView) activeTicketView.hidden = false;

    if (pushUrl && history.replaceState) {
      const nextUrl = buildPrivateTicketUrl(activeTicket.id, activeTicket.key);
      history.replaceState(null, '', nextUrl);
    }

    await fetchClientTicket(true);
  }

  async function fetchClientTicket(showErrors = true) {
    if (!activeTicket?.id || !activeTicket?.key) return;
    if (!relayUrl) {
      showAlert(chatAlert, 'Relay URL is not set on this browser. Paste your full private ticket link or configure the relay URL.');
      return;
    }

    try {
      const data = await apiFetch(
        `/api/tickets/${encodeURIComponent(activeTicket.id)}?key=${encodeURIComponent(activeTicket.key)}`
      );
      showAlert(chatAlert, '');
      const t = data.ticket;
      activeTicket = { ...activeTicket, ...t };
      saveTicketLocal(activeTicket);

      if (tCode) tCode.textContent = `#${t.code}`;
      if (tStatus) {
        tStatus.textContent = t.status;
        tStatus.dataset.status = t.status;
      }
      if (tService) tService.textContent = t.service + (t.project ? ` · ${t.project}` : '');
      if (tName) tName.textContent = t.name || '—';
      if (tContact) tContact.textContent = t.contact || '—';
      if (tBudget) tBudget.textContent = t.budget || '—';
      if (tTimeline) tTimeline.textContent = t.timeline || '—';

      const closed = t.status === 'CLOSED' || t.locked;
      if (clientReplyInput) {
        clientReplyInput.disabled = closed;
        clientReplyInput.placeholder = closed
          ? 'This ticket is closed. Open a new hiring request anytime!'
          : 'Write a message to Kerosene (press Enter to send, Shift+Enter for new line)...';
      }
      if (clientSendBtn) clientSendBtn.disabled = closed;

      renderMessagesInto(clientChatLog, data.messages || [], 'client');
    } catch (err) {
      if (showErrors) {
        showAlert(chatAlert, err.message || 'Could not load ticket.');
      }
    }
  }

  function parseTicketLookupInput(raw) {
    const str = String(raw || '').trim();
    if (!str) return null;
    try {
      const u = new URL(str);
      const id = u.searchParams.get('ticket');
      const key = u.searchParams.get('key');
      const r = u.searchParams.get('r') || u.searchParams.get('relay');
      if (id && key) return { id, key, relay: r && isSafeRelayUrl(r) ? normalizeBaseUrl(r) : '' };
    } catch {}
    const colon = str.match(/^(\d{15,22})\s*[:|/\s]\s*([0-9a-fA-F]{16,64})$/);
    if (colon) return { id: colon[1], key: colon[2].toLowerCase(), relay: '' };
    return null;
  }

  if (lookupBtn && lookupInput) {
    const runLookup = () => {
      const parsed = parseTicketLookupInput(lookupInput.value);
      if (!parsed) {
        showAlert(chatAlert, 'Paste the full private ticket link (?ticket=...&key=...) or ID:Key.');
        return;
      }
      if (parsed.relay && !DEFAULT_RELAY_URL) {
        relayUrl = parsed.relay;
      }
      lookupInput.value = '';
      openClientTicket(parsed.id, parsed.key, true);
    };
    lookupBtn.addEventListener('click', runLookup);
    lookupInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runLookup();
      }
    });
  }

  if (toggleLookupBtn && lookupBox) {
    toggleLookupBtn.addEventListener('click', () => {
      lookupBox.hidden = !lookupBox.hidden;
      if (!lookupBox.hidden) lookupInput?.focus();
    });
  }

  if (refreshTicketBtn) {
    refreshTicketBtn.addEventListener('click', () => fetchClientTicket(true));
  }

  if (copyTicketLinkBtn) {
    copyTicketLinkBtn.addEventListener('click', () => {
      if (!activeTicket?.id || !activeTicket?.key) return;
      const link = buildPrivateTicketUrl(activeTicket.id, activeTicket.key);
      copyText(link, `Ticket #${activeTicket.code || ''} link copied!`, 'Private Link Copied!');
    });
  }

  if (clientReplyForm && clientReplyInput) {
    const sendClientMessage = async () => {
      const text = clientReplyInput.value.trim();
      if (!text || !activeTicket?.id || !activeTicket?.key) return;
      clientSendBtn.disabled = true;
      try {
        await apiFetch(`/api/tickets/${encodeURIComponent(activeTicket.id)}/messages`, {
          method: 'POST',
          body: {
            key: activeTicket.key,
            author: activeTicket.name || 'Client',
            text,
          },
        });
        clientReplyInput.value = '';
        await fetchClientTicket(false);
      } catch (err) {
        showAlert(chatAlert, err.message || 'Failed to send message.');
      } finally {
        clientSendBtn.disabled = false;
        clientReplyInput.focus();
      }
    };

    clientReplyForm.addEventListener('submit', e => {
      e.preventDefault();
      sendClientMessage();
    });
    clientReplyInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendClientMessage();
      }
    });
  }

  /* --------------------------------------------------- Web Admin Console */
  function renderAdminInbox() {
    if (!adminInboxList) return;
    adminInboxList.textContent = '';

    const filtered = adminTickets.filter(t => {
      if (adminFilter === 'ALL') return true;
      if (adminFilter === 'CLOSED') return t.status === 'CLOSED' || t.status === 'DECLINED';
      return t.status === adminFilter;
    });

    if (!filtered.length) {
      const empty = document.createElement('p');
      empty.style.cssText = 'color:var(--muted);font-size:13px;padding:12px 4px';
      empty.textContent = 'No tickets in this filter yet.';
      adminInboxList.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const t of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'inbox-item' + (adminSelectedId === t.id ? ' active' : '');

      const top = document.createElement('div');
      top.className = 'inbox-item-top';

      const codeSpan = document.createElement('span');
      codeSpan.className = 'inbox-item-code';
      codeSpan.textContent = `#${t.code} · ${t.name}`;

      const badge = document.createElement('span');
      badge.className = 'status-badge';
      badge.dataset.status = t.status;
      badge.textContent = t.status;

      top.appendChild(codeSpan);
      top.appendChild(badge);

      const sub = document.createElement('div');
      sub.className = 'inbox-item-sub';

      const svc = document.createElement('span');
      svc.textContent = t.service;
      sub.appendChild(svc);

      btn.appendChild(top);
      btn.appendChild(sub);
      btn.addEventListener('click', () => selectAdminTicket(t.id));
      frag.appendChild(btn);
    }
    adminInboxList.appendChild(frag);
  }

  async function refreshAdminInbox(showErrors = true) {
    if (!adminKey || !relayUrl) return;
    try {
      const data = await apiFetch('/api/admin/tickets', {
        headers: { Authorization: `Bearer ${adminKey}` },
      });
      showAlert(adminAlert, '');
      adminTickets = data.tickets || [];
      if (adminChannelBadge && data.channelName) {
        adminChannelBadge.textContent = `#${data.channelName}`;
      }
      renderAdminInbox();
      if (adminSelectedId) {
        await fetchAdminTicketDetail(adminSelectedId, false);
      } else if (adminTickets.length > 0) {
        await selectAdminTicket(adminTickets[0].id);
      }
    } catch (err) {
      if (showErrors) {
        showAlert(adminAlert, err.message || 'Could not load admin inbox.');
      }
    }
  }

  async function selectAdminTicket(threadId) {
    adminSelectedId = threadId;
    lastAdminRenderSig = '';
    renderAdminInbox();
    await fetchAdminTicketDetail(threadId, true);
  }

  async function fetchAdminTicketDetail(threadId, showErrors = true) {
    if (!adminKey || !threadId) return;
    try {
      const data = await apiFetch(`/api/admin/tickets/${encodeURIComponent(threadId)}`, {
        headers: { Authorization: `Bearer ${adminKey}` },
      });
      if (adminEmptyHint) adminEmptyHint.hidden = true;
      if (adminTicketDetail) adminTicketDetail.hidden = false;

      const t = data.ticket;
      adminSelectedClientKey = data.clientKey || '';

      if (aCode) aCode.textContent = `#${t.code}`;
      if (aStatus) {
        aStatus.textContent = t.status;
        aStatus.dataset.status = t.status;
      }
      if (aService) aService.textContent = t.service;
      if (aName) aName.textContent = t.name || '—';
      if (aContact) aContact.textContent = t.contact || '—';
      if (aBudget) aBudget.textContent = t.budget || '—';
      if (aTimeline) aTimeline.textContent = t.timeline || '—';
      if (aProject) aProject.textContent = t.project || '—';

      if (adminIntentWarn) {
        adminIntentWarn.hidden = !data.diagnostics?.missingMessageContentIntent;
      }

      // Sync status back into the inbox sidebar item
      const idx = adminTickets.findIndex(item => item.id === threadId);
      if (idx >= 0 && adminTickets[idx].status !== t.status) {
        adminTickets[idx].status = t.status;
        renderAdminInbox();
      }

      renderMessagesInto(adminChatLog, data.messages || [], 'admin');
    } catch (err) {
      if (showErrors) showAlert(adminAlert, err.message);
    }
  }

  if (adminLoginForm) {
    if (adminRelayInput && relayUrl) {
      adminRelayInput.value = relayUrl;
    }
    adminLoginForm.addEventListener('submit', async e => {
      e.preventDefault();
      showAlert(adminAlert, '');
      const enteredUrl = normalizeBaseUrl(adminRelayInput?.value || '');
      const enteredKey = (adminKeyInput?.value || '').trim();
      if (!enteredUrl || !enteredKey) {
        showAlert(adminAlert, 'Enter both your Cloudflare Worker URL and ADMIN_KEY.');
        return;
      }

      adminConnectBtn.disabled = true;
      const prevRelay = relayUrl;
      relayUrl = enteredUrl;

      try {
        const data = await apiFetch('/api/admin/tickets', {
          headers: { Authorization: `Bearer ${enteredKey}` },
        });
        adminKey = enteredKey;
        try {
          localStorage.setItem(STORAGE_RELAY, relayUrl);
          sessionStorage.setItem(STORAGE_ADMIN, JSON.stringify({ relayUrl, adminKey }));
        } catch {}

        adminLoginBox.hidden = true;
        adminWorkspace.hidden = false;
        adminTickets = data.tickets || [];
        if (adminChannelBadge && data.channelName) {
          adminChannelBadge.textContent = `#${data.channelName}`;
        }
        checkRelayHealth();
        renderAdminInbox();
        if (adminTickets.length > 0) {
          await selectAdminTicket(adminTickets[0].id);
        }
        toast('Connected to Discord ticket inbox!', 'Admin Unlocked');
      } catch (err) {
        relayUrl = prevRelay;
        showAlert(adminAlert, err.message || 'Could not authenticate with Worker.');
      } finally {
        adminConnectBtn.disabled = false;
      }
    });
  }

  if (adminLogoutBtn) {
    adminLogoutBtn.addEventListener('click', () => {
      adminKey = '';
      adminSelectedId = null;
      adminTickets = [];
      try { sessionStorage.removeItem(STORAGE_ADMIN); } catch {}
      if (adminWorkspace) adminWorkspace.hidden = true;
      if (adminLoginBox) adminLoginBox.hidden = false;
      if (adminKeyInput) adminKeyInput.value = '';
    });
  }

  if (adminRefreshBtn) {
    adminRefreshBtn.addEventListener('click', () => refreshAdminInbox(true));
  }

  adminFilterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      adminFilter = btn.dataset.adminFilter;
      adminFilterBtns.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      renderAdminInbox();
    });
  });

  document.querySelectorAll('[data-set-status]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!adminSelectedId || !adminKey) return;
      const status = btn.dataset.setStatus;
      btn.disabled = true;
      try {
        await apiFetch(`/api/admin/tickets/${encodeURIComponent(adminSelectedId)}/status`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminKey}` },
          body: { status },
        });
        toast(`Status updated to ${status}`, 'Ticket Updated');
        await fetchAdminTicketDetail(adminSelectedId, false);
      } catch (err) {
        showAlert(adminAlert, err.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

  if (adminCopyClientLink) {
    adminCopyClientLink.addEventListener('click', () => {
      if (!adminSelectedId || !adminSelectedClientKey) return;
      const link = buildPrivateTicketUrl(adminSelectedId, adminSelectedClientKey);
      copyText(link, 'Client ticket URL copied!', 'Copied to clipboard!');
    });
  }

  if (adminReplyForm && adminReplyInput) {
    const sendAdminMessage = async () => {
      const text = adminReplyInput.value.trim();
      if (!text || !adminSelectedId || !adminKey) return;
      adminSendBtn.disabled = true;
      try {
        await apiFetch(`/api/admin/tickets/${encodeURIComponent(adminSelectedId)}/reply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminKey}` },
          body: { text },
        });
        adminReplyInput.value = '';
        await fetchAdminTicketDetail(adminSelectedId, false);
      } catch (err) {
        showAlert(adminAlert, err.message || 'Failed to send reply.');
      } finally {
        adminSendBtn.disabled = false;
        adminReplyInput.focus();
      }
    };

    adminReplyForm.addEventListener('submit', e => {
      e.preventDefault();
      sendAdminMessage();
    });
    adminReplyInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendAdminMessage();
      }
    });
  }

  /* --------------------------------------------------- Background Poll Loop */
  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.hidden) return;
      if (currentTab === 'chat' && activeTicket?.id && relayUrl) {
        fetchClientTicket(false);
      } else if (currentTab === 'admin' && adminKey && adminSelectedId && relayUrl) {
        fetchAdminTicketDetail(adminSelectedId, false);
      }
    }, POLL_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (currentTab === 'chat' && activeTicket?.id) fetchClientTicket(false);
      if (currentTab === 'admin' && adminKey) refreshAdminInbox(false);
    }
  });

  /* --------------------------------------------------- Initial Boot */
  (async function init() {
    renderSavedTicketsBar();
    await checkRelayHealth();

    // Restore active admin session if user refreshed inside #admin
    try {
      const savedSession = JSON.parse(sessionStorage.getItem(STORAGE_ADMIN) || 'null');
      if (savedSession?.relayUrl && savedSession?.adminKey) {
        relayUrl = savedSession.relayUrl;
        adminKey = savedSession.adminKey;
        if (adminRelayInput) adminRelayInput.value = relayUrl;
        if (adminLoginBox) adminLoginBox.hidden = true;
        if (adminWorkspace) adminWorkspace.hidden = false;
      }
    } catch {}

    const params = new URLSearchParams(location.search);
    const urlService = params.get('service');
    if (urlService && SERVICE_LABELS[urlService]) {
      selectService(urlService, false);
    }

    const urlTicket = params.get('ticket');
    const urlKey = params.get('key');
    if (urlTicket && urlKey) {
      await openClientTicket(urlTicket, urlKey, false);
    } else if (location.hash === '#admin') {
      switchTab('admin', false);
      if (adminKey) refreshAdminInbox(false);
    } else if (location.hash === '#chat') {
      switchTab('chat', false);
      const saved = loadSavedTickets();
      if (saved.length > 0) {
        openClientTicket(saved[0].id, saved[0].key, false);
      }
    }

    startPolling();
  })();
})();
