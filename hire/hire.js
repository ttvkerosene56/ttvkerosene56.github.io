/* Kerosene56 — Hire Me + Live Discord Ticket Portal (Client) */
(() => {
  'use strict';

  const DEFAULT_RELAY_URL = String(window.KERO_HIRE_CONFIG?.relayUrl || '').trim();

  const STORAGE_TICKETS = 'kero_hire_tickets_v1';
  const STORAGE_RELAY = 'kero_hire_relay_url_v1';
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
      if (u.origin === location.origin) return true;
      if (u.protocol === 'https:' && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/i.test(u.hostname)) return true;
      if (u.protocol === 'https:' && u.hostname.endsWith('.kerosene56.workers.dev')) return true;
      if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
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
    if (paramRelay && isSafeRelayUrl(paramRelay)) return paramRelay;
    if (DEFAULT_RELAY_URL) return normalizeBaseUrl(DEFAULT_RELAY_URL);
    try {
      const stored = normalizeBaseUrl(localStorage.getItem(STORAGE_RELAY) || '');
      if (stored) return stored;
    } catch {}
    return '';
  }

  let relayUrl = resolveRelayUrl();
  let currentTab = 'new';
  let activeTicket = null;
  let lastClientRenderSig = '';
  let pollTimer = null;

  /* --------------------------------------------------- DOM references */
  const relayPill = document.getElementById('relay-status');
  const relayText = document.getElementById('relay-status-text');
  const savedCountBadge = document.getElementById('saved-count');

  const tabBtns = [...document.querySelectorAll('[data-hub-tab]')];
  const panes = {
    new: document.getElementById('pane-new'),
    chat: document.getElementById('pane-chat'),
  };

  const servicePicker = document.getElementById('service-picker');
  const servicePreviewIco = document.getElementById('service-preview-ico');
  const servicePreviewTitle = document.getElementById('service-preview-title');
  const servicePreviewDesc = document.getElementById('service-preview-desc');
  const servicePreviewTags = document.getElementById('service-preview-tags');
  const servicePreviewApply = document.getElementById('service-preview-apply');
  const serviceInput = document.getElementById('f-service');

  const hireForm = document.getElementById('hire-form');
  const nameInput = document.getElementById('f-name');
  const contactInput = document.getElementById('f-contact');
  const detailsInput = document.getElementById('f-details');
  const errName = document.getElementById('err-f-name');
  const errContact = document.getElementById('err-f-contact');
  const errDetails = document.getElementById('err-f-details');
  const charCount = document.getElementById('char-count');
  const submitTicketBtn = document.getElementById('submit-ticket-btn');
  const formAlert = document.getElementById('form-alert');
  const fallbackBox = document.getElementById('direct-fallback-box');
  const briefPreview = document.getElementById('brief-preview-text');
  const copyBriefBtn = document.getElementById('copy-brief-btn');

  const savedBar = document.getElementById('saved-tickets-bar');
  const savedListEl = document.getElementById('saved-tickets-list');
  const lookupBox = document.getElementById('ticket-lookup-box');
  const lookupInput = document.getElementById('lookup-input');
  const errLookup = document.getElementById('err-lookup');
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
  const errClientReply = document.getElementById('err-client-reply');
  const clientSendBtn = document.getElementById('client-send-btn');
  const copyTicketLinkBtn = document.getElementById('copy-ticket-link-btn');
  const toggleLookupBtn = document.getElementById('toggle-lookup-btn');
  const refreshTicketBtn = document.getElementById('refresh-ticket-btn');

  /* --------------------------------------------------- Helpers */
  function toast(msg, title = 'Copied to clipboard!') {
    if (typeof window.keroToast === 'function') window.keroToast(msg, title);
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
    const prefix = kind === 'err' ? 'Error: ' : kind === 'warn' ? 'Notice: ' : '';
    const text = prefix && !msg.startsWith(prefix) && !msg.startsWith('Error:') ? `${prefix}${msg}` : msg;
    el.className = `alert-box ${kind}`;
    el.textContent = text;
    el.hidden = false;
  }

  function setFieldError(inputEl, errEl, message) {
    if (!inputEl || !errEl) return;
    if (!message) {
      inputEl.removeAttribute('aria-invalid');
      errEl.hidden = true;
      errEl.textContent = '';
      return;
    }
    inputEl.setAttribute('aria-invalid', 'true');
    errEl.textContent = message.startsWith('Error:') ? message : `Error: ${message}`;
    errEl.hidden = false;
  }

  [
    [nameInput, errName],
    [contactInput, errContact],
    [detailsInput, errDetails],
    [lookupInput, errLookup],
    [clientReplyInput, errClientReply],
  ].forEach(([inp, err]) => {
    if (inp && err) {
      inp.addEventListener('input', () => setFieldError(inp, err, ''));
    }
  });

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
    if (existingIdx >= 0) list[existingIdx] = { ...list[existingIdx], ...entry };
    else list.unshift(entry);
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
    if (!relayUrl) throw new Error('Discord relay URL is not configured yet.');
    const headers = { ...(options.headers || {}) };
    if (options.body) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${relayUrl}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Relay returned HTTP ${res.status}.`);
    return data;
  }

  /* --------------------------------------------------- Relay Health Check */
  async function checkRelayHealth() {
    if (!relayUrl) {
      if (relayPill && relayText) {
        relayPill.dataset.state = 'direct';
        relayText.textContent = 'Direct Discord Brief Mode';
      }
      return false;
    }
    try {
      const data = await apiFetch('/api/health');
      const online = Boolean(data.ok && data.configured);
      if (relayPill && relayText) {
        relayPill.dataset.state = online ? 'online' : 'direct';
        relayText.textContent = online ? 'Discord Live Relay Online' : 'Relay Pending Setup';
      }
      return online;
    } catch {
      if (relayPill && relayText) {
        relayPill.dataset.state = 'direct';
        relayText.textContent = 'Offline · Direct Brief Mode';
      }
      return false;
    }
  }

  /* --------------------------------------------------- Tabs & Service Selection */
  function switchTab(tabName) {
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
    if (tabName === 'chat') {
      renderSavedTicketsBar();
      if (activeTicket) fetchClientTicket(false);
    }
  }

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.hubTab));
  });

  const SERVICE_DETAILS = {
    'server-dev': {
      title: 'Plugin & Server Dev',
      ico: '../img/mc/command_block.png',
      desc: 'Custom Paper/Spigot plugins (PvP, FFA, DonutSMP-style economy, recording worlds), full server setups, tier-list platforms, and companion websites.',
      tags: ['Java Plugins', 'PvP & Economy', 'Tier Lists & Web'],
    },
    'moderation': {
      title: 'Discord Mod & Staff',
      ico: '../img/mc/writable_book.png',
      desc: 'High-staff management, moderation systems, bot/permission audits, and keeping 3,000+ member Minecraft communities organized and raid-safe.',
      tags: ['High Staff', 'Discord Setup', 'Moderation'],
    },
    'partnerships': {
      title: 'Partnerships & Events',
      ico: '../img/mc/ender_pearl.png',
      desc: 'Server growth partnerships (experience from MC Central & Beldum), hosted survival/PvP tournaments, and streamed creator collaborations.',
      tags: ['Partnerships', 'Live Events', 'Stream Collabs'],
    },
    'events': {
      title: 'Events & Content',
      ico: '../img/mc/netherite_sword.png',
      desc: 'Streamed Minecraft PvP tournaments, SMP events, and creator collaborations across Twitch, YouTube, and TikTok.',
      tags: ['Live Events', 'Twitch & YouTube', 'Stream Collabs'],
    },
    'other': {
      title: 'Custom / Other',
      ico: '../img/mc/emerald.png',
      desc: 'Have a unique Minecraft server, Discord, or creator project in mind? Share the details below and we can scope it out together.',
      tags: ['Custom Scope', 'Flexible', 'Direct Chat'],
    },
  };

  function selectService(svcKey, scrollToForm = false) {
    if (!SERVICE_LABELS[svcKey]) return;
    if (serviceInput) serviceInput.value = svcKey;
    if (servicePicker) servicePicker.value = svcKey;

    const info = SERVICE_DETAILS[svcKey];
    if (info) {
      if (servicePreviewIco) servicePreviewIco.src = info.ico;
      if (servicePreviewTitle) servicePreviewTitle.textContent = info.title;
      if (servicePreviewDesc) servicePreviewDesc.textContent = info.desc;
      if (servicePreviewTags) {
        servicePreviewTags.textContent = '';
        info.tags.forEach(t => {
          const li = document.createElement('li');
          li.textContent = t;
          servicePreviewTags.appendChild(li);
        });
      }
    }

    if (scrollToForm) {
      switchTab('new');
      document.getElementById('ticket-hub')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  if (servicePicker) {
    servicePicker.addEventListener('change', () => selectService(servicePicker.value, false));
  }
  if (serviceInput) {
    serviceInput.addEventListener('change', () => selectService(serviceInput.value, false));
  }
  if (servicePreviewApply) {
    servicePreviewApply.addEventListener('click', () => {
      selectService(servicePicker?.value || serviceInput?.value || 'server-dev', true);
    });
  }

  if (detailsInput && charCount) {
    detailsInput.addEventListener('input', () => {
      charCount.textContent = String(detailsInput.value.length);
    });
  }

  /* --------------------------------------------------- Chat Message Renderer */
  function renderMessagesInto(container, messages) {
    const sig = JSON.stringify(messages.map(m => [m.id, m.status, m.text]));
    if (sig === lastClientRenderSig) return;
    lastClientRenderSig = sig;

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
          avatar.src = '../img/head-skin.png';
          avatar.onerror = () => { avatar.onerror = null; avatar.src = '../img/head-flat.png'; };
        } else {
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
      setFieldError(nameInput, errName, '');
      setFieldError(contactInput, errContact, '');
      setFieldError(detailsInput, errDetails, '');

      const payload = {
        service: serviceInput?.value || 'server-dev',
        serviceLabel: SERVICE_LABELS[serviceInput?.value || 'server-dev'],
        name: nameInput?.value.trim() || '',
        contact: contactInput?.value.trim() || '',
        project: document.getElementById('f-project')?.value.trim() || '',
        budget: document.getElementById('f-budget')?.value.trim() || 'Open / Discuss',
        timeline: document.getElementById('f-timeline')?.value || '',
        details: detailsInput?.value.trim() || '',
        website_url: document.getElementById('f-website')?.value || '',
      };

      let firstInvalid = null;
      if (payload.name.length < 2) {
        setFieldError(nameInput, errName, 'Enter your name or Minecraft IGN (at least 2 characters).');
        firstInvalid = firstInvalid || nameInput;
      }
      if (payload.contact.length < 3) {
        setFieldError(contactInput, errContact, 'Enter your Discord @username or email address (at least 3 characters).');
        firstInvalid = firstInvalid || contactInput;
      }
      if (payload.details.length < 15) {
        setFieldError(detailsInput, errDetails, 'Describe what you need built or staffed (at least 15 characters).');
        firstInvalid = firstInvalid || detailsInput;
      }
      if (firstInvalid) {
        showAlert(formAlert, 'Please fix the highlighted fields below before opening your ticket.');
        firstInvalid.focus();
        return;
      }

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
        showAlert(formAlert, `${err.message} You can copy your formatted brief below to DM @ttvkerosene56 directly.`);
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

  /* --------------------------------------------------- Client Ticket View */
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
        if (item.relay && !relayUrl && isSafeRelayUrl(item.relay)) relayUrl = item.relay;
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
      history.replaceState(null, '', buildPrivateTicketUrl(activeTicket.id, activeTicket.key));
    }
    await fetchClientTicket(true);
  }

  async function fetchClientTicket(showErrors = true) {
    if (!activeTicket?.id || !activeTicket?.key) return;
    if (!relayUrl) {
      showAlert(chatAlert, 'Relay URL is not set on this browser yet. Paste your full private ticket link.');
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
        tStatus.textContent = `Status: ${t.status}`;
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

      renderMessagesInto(clientChatLog, data.messages || []);
    } catch (err) {
      if (showErrors) showAlert(chatAlert, err.message || 'Could not load ticket. Check your link and try again.');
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
      setFieldError(lookupInput, errLookup, '');
      const parsed = parseTicketLookupInput(lookupInput.value);
      if (!parsed) {
        setFieldError(lookupInput, errLookup, 'Paste a valid private ticket link (?ticket=...&key=...) or ID:Key code.');
        lookupInput.focus();
        return;
      }
      if (parsed.relay && !DEFAULT_RELAY_URL) relayUrl = parsed.relay;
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

  if (refreshTicketBtn) refreshTicketBtn.addEventListener('click', () => fetchClientTicket(true));

  if (copyTicketLinkBtn) {
    copyTicketLinkBtn.addEventListener('click', () => {
      if (!activeTicket?.id || !activeTicket?.key) return;
      const link = buildPrivateTicketUrl(activeTicket.id, activeTicket.key);
      copyText(link, `Ticket #${activeTicket.code || ''} link copied!`, 'Private Link Copied!');
    });
  }

  if (clientReplyForm && clientReplyInput) {
    const sendClientMessage = async () => {
      setFieldError(clientReplyInput, errClientReply, '');
      const text = clientReplyInput.value.trim();
      if (!text) {
        setFieldError(clientReplyInput, errClientReply, 'Type a message before pressing Send.');
        clientReplyInput.focus();
        return;
      }
      if (!activeTicket?.id || !activeTicket?.key) return;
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
        showAlert(chatAlert, err.message || 'Failed to send message. Please try again.');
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

  /* --------------------------------------------------- Background Poll Loop */
  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.hidden) return;
      if (currentTab === 'chat' && activeTicket?.id && relayUrl) {
        fetchClientTicket(false);
      }
    }, POLL_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && currentTab === 'chat' && activeTicket?.id) {
      fetchClientTicket(false);
    }
  });

  /* --------------------------------------------------- Client Vouches (no ticket required) */
  const vouchListEl = document.getElementById('vouch-list');
  const vouchScoreEl = document.getElementById('vouch-score');
  const vouchAvgStarsEl = document.getElementById('vouch-avg-stars');
  const vouchAvgTextEl = document.getElementById('vouch-avg-text');
  const vouchForm = document.getElementById('vouch-form');
  const vouchAlert = document.getElementById('vouch-alert');
  const vouchAuthorEl = document.getElementById('v-author');
  const vouchRoleEl = document.getElementById('v-role');
  const vouchServiceEl = document.getElementById('v-service');
  const vouchRatingEl = document.getElementById('v-rating');
  const vouchQuoteEl = document.getElementById('v-quote');
  const vouchCharCount = document.getElementById('v-char-count');
  const vouchSubmitBtn = document.getElementById('submit-vouch-btn');
  const starPicker = document.getElementById('v-star-picker');

  function showVouchAlert(msg, kind = 'err') {
    if (!vouchAlert) return;
    if (!msg) {
      vouchAlert.hidden = true;
      vouchAlert.textContent = '';
      return;
    }
    const prefix = kind === 'ok' ? 'Notice: ' : 'Error: ';
    vouchAlert.className = `alert-box ${kind}`;
    vouchAlert.textContent = msg.startsWith(prefix) ? msg : prefix + msg;
    vouchAlert.hidden = false;
  }

  function renderVouches(list, avg, count) {
    if (!vouchListEl) return;
    vouchListEl.innerHTML = '';
    if (!list || !list.length) {
      const p = document.createElement('p');
      p.style.cssText = 'color:var(--muted);font-size:14px;font-weight:500';
      p.textContent = 'No vouches yet — be the first past employer or client to leave one below.';
      vouchListEl.appendChild(p);
      if (vouchScoreEl) vouchScoreEl.hidden = true;
      return;
    }

    if (vouchScoreEl && vouchAvgStarsEl && vouchAvgTextEl) {
      const rounded = Math.round(avg || 5);
      vouchAvgStarsEl.textContent = '★'.repeat(rounded) + '☆'.repeat(5 - rounded);
      vouchAvgTextEl.textContent = `${Number(avg || 5).toFixed(1)} / 5 (${count} ${count === 1 ? 'vouch' : 'vouches'})`;
      vouchScoreEl.hidden = false;
    }

    list.forEach(v => {
      const card = document.createElement('article');
      card.className = 'panel vouch-card';

      const head = document.createElement('div');
      head.className = 'vouch-head';

      const who = document.createElement('div');
      const author = document.createElement('div');
      author.className = 'vouch-author';
      author.textContent = v.author;
      const role = document.createElement('div');
      role.className = 'vouch-role';
      role.textContent = v.role;
      who.appendChild(author);
      who.appendChild(role);

      const stars = document.createElement('span');
      stars.className = 'vouch-stars';
      stars.setAttribute('aria-label', `${v.rating} out of 5 stars`);
      stars.textContent = '★'.repeat(v.rating) + '☆'.repeat(5 - v.rating);

      head.appendChild(who);
      head.appendChild(stars);

      const quote = document.createElement('p');
      quote.className = 'vouch-quote';
      quote.textContent = `“${v.quote}”`;

      const foot = document.createElement('div');
      foot.className = 'vouch-foot';
      const svc = document.createElement('span');
      svc.textContent = v.service || 'Verified Vouch';
      const dt = document.createElement('span');
      if (v.createdAt) {
        const d = new Date(v.createdAt);
        if (!Number.isNaN(d.getTime())) {
          dt.textContent = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        }
      }
      foot.appendChild(svc);
      foot.appendChild(dt);

      card.appendChild(head);
      card.appendChild(quote);
      card.appendChild(foot);
      vouchListEl.appendChild(card);
    });
  }

  async function loadVouches() {
    if (!vouchListEl || !relayUrl) return;
    try {
      const res = await fetch(`${relayUrl}/api/vouches`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.ok) {
        renderVouches(data.vouches || [], data.averageRating || 0, data.count || 0);
      }
    } catch {
      if (vouchListEl) {
        vouchListEl.innerHTML = '<p style="color:var(--muted);font-size:14px;font-weight:500">Could not load vouches right now.</p>';
      }
    }
  }

  if (starPicker && vouchRatingEl) {
    starPicker.addEventListener('click', e => {
      const btn = e.target.closest('[data-star]');
      if (!btn) return;
      const val = parseInt(btn.dataset.star, 10) || 5;
      vouchRatingEl.value = String(val);
      starPicker.querySelectorAll('[data-star]').forEach(b => {
        const n = parseInt(b.dataset.star, 10);
        b.classList.toggle('active', n <= val);
        b.setAttribute('aria-checked', n === val ? 'true' : 'false');
      });
    });
  }

  if (vouchQuoteEl && vouchCharCount) {
    vouchQuoteEl.addEventListener('input', () => {
      vouchCharCount.textContent = String(vouchQuoteEl.value.length);
      setFieldError(vouchQuoteEl, 'err-v-quote', '');
    });
  }
  if (vouchAuthorEl) vouchAuthorEl.addEventListener('input', () => setFieldError(vouchAuthorEl, 'err-v-author', ''));
  if (vouchRoleEl) vouchRoleEl.addEventListener('input', () => setFieldError(vouchRoleEl, 'err-v-role', ''));

  if (vouchForm) {
    vouchForm.addEventListener('submit', async e => {
      e.preventDefault();
      showVouchAlert('');
      setFieldError(vouchAuthorEl, 'err-v-author', '');
      setFieldError(vouchRoleEl, 'err-v-role', '');
      setFieldError(vouchQuoteEl, 'err-v-quote', '');

      const author = (vouchAuthorEl?.value || '').trim();
      const role = (vouchRoleEl?.value || '').trim();
      const service = (vouchServiceEl?.value || '').trim();
      const rating = parseInt(vouchRatingEl?.value || '5', 10) || 5;
      const quote = (vouchQuoteEl?.value || '').trim();
      const website_url = (document.getElementById('v-website')?.value || '').trim();

      let firstBad = null;
      if (author.length < 2) {
        setFieldError(vouchAuthorEl, 'err-v-author', 'Enter your name or Discord tag (at least 2 characters).');
        firstBad = firstBad || vouchAuthorEl;
      }
      if (role.length < 2) {
        setFieldError(vouchRoleEl, 'err-v-role', 'Enter your server name or role (e.g. Owner @ CrystalPvP).');
        firstBad = firstBad || vouchRoleEl;
      }
      if (quote.length < 10) {
        setFieldError(vouchQuoteEl, 'err-v-quote', 'Write a short vouch of at least 10 characters.');
        firstBad = firstBad || vouchQuoteEl;
      }
      if (firstBad) {
        showVouchAlert('Fix the highlighted fields below before posting your vouch.', 'err');
        firstBad.focus();
        return;
      }

      if (!relayUrl) {
        showVouchAlert('Relay URL is not configured yet.', 'err');
        return;
      }

      if (vouchSubmitBtn) {
        vouchSubmitBtn.disabled = true;
        vouchSubmitBtn.textContent = 'Posting...';
      }

      try {
        const res = await fetch(`${relayUrl}/api/vouches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ author, role, service, rating, quote, website_url }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showVouchAlert(data.error || `Could not post vouch (HTTP ${res.status}).`, 'err');
          return;
        }
        vouchForm.reset();
        if (vouchRatingEl) vouchRatingEl.value = '5';
        if (vouchCharCount) vouchCharCount.textContent = '0';
        if (starPicker) {
          starPicker.querySelectorAll('[data-star]').forEach(b => {
            const n = parseInt(b.dataset.star, 10);
            b.classList.add('active');
            b.setAttribute('aria-checked', n === 5 ? 'true' : 'false');
          });
        }
        showVouchAlert('Thanks! Your vouch is now live above.', 'ok');
        await loadVouches();
      } catch {
        showVouchAlert('Could not reach the server. Please try again in a moment.', 'err');
      } finally {
        if (vouchSubmitBtn) {
          vouchSubmitBtn.disabled = false;
          vouchSubmitBtn.textContent = 'Post Vouch →';
        }
      }
    });
  }

  /* --------------------------------------------------- Quick Commission Estimator (capped at $15) */
  const estWrap = document.getElementById('commission-estimator');
  if (estWrap) {
    const MAX_ESTIMATE = 15;
    const estBaseSelect = document.getElementById('est-base-select');
    const estBaseDesc = document.getElementById('est-base-desc');
    const estAddonBtns = estWrap.querySelectorAll('[data-est-addon]');
    const estTotalEl = document.getElementById('est-total');
    const estEtaEl = document.getElementById('est-eta');
    const estSummaryEl = document.getElementById('est-summary');
    const estResetBtn = document.getElementById('est-reset');
    const estApplyBtn = document.getElementById('est-apply');

    function getSelectedBaseOption() {
      if (!estBaseSelect) return null;
      return estBaseSelect.options[estBaseSelect.selectedIndex] || estBaseSelect.options[0] || null;
    }

    function computeEstimate() {
      const opt = getSelectedBaseOption();
      const basePrice = parseInt(opt?.dataset.price || '0', 10) || 0;
      const baseLabel = opt?.dataset.label || 'Standard Plugin / Setup';
      const baseSvc = opt?.dataset.svc || 'server-dev';
      const baseDesc = opt?.dataset.desc || '';
      let eta = opt?.dataset.eta || 'Flexible';

      if (estBaseDesc) estBaseDesc.textContent = baseDesc;

      const pickedAddons = [];
      let addonsSum = 0;
      estAddonBtns.forEach(btn => {
        if (btn.getAttribute('aria-pressed') === 'true') {
          const p = parseInt(btn.dataset.price || '0', 10) || 0;
          addonsSum += p;
          pickedAddons.push(btn.dataset.label || btn.textContent.trim());
          if (btn.dataset.estAddon === 'rush') {
            eta = 'Priority (1–2 days)';
          }
        }
      });

      const total = Math.min(MAX_ESTIMATE, basePrice + addonsSum);
      const parts = [baseLabel, ...pickedAddons];
      const summary = `${parts.join(' + ')} · ${total === 0 ? 'Free / Collab' : `$${total}`}`;

      if (estTotalEl) estTotalEl.textContent = total === 0 ? '$0' : `$${total}`;
      if (estEtaEl) estEtaEl.textContent = eta;
      if (estSummaryEl) estSummaryEl.textContent = summary;

      return { total, eta, baseSvc, parts, summary };
    }

    if (estBaseSelect) {
      estBaseSelect.addEventListener('change', computeEstimate);
    }

    estAddonBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('aria-pressed') !== 'true';
        btn.setAttribute('aria-pressed', next ? 'true' : 'false');
        computeEstimate();
      });
    });

    if (estResetBtn) {
      estResetBtn.addEventListener('click', () => {
        if (estBaseSelect) estBaseSelect.value = 'standard';
        estAddonBtns.forEach(b => b.setAttribute('aria-pressed', 'false'));
        computeEstimate();
      });
    }

    if (estApplyBtn) {
      estApplyBtn.addEventListener('click', () => {
        const est = computeEstimate();
        selectService(est.baseSvc, false);
        switchTab('new');

        const budgetInput = document.getElementById('f-budget');
        if (budgetInput) {
          budgetInput.value = est.total === 0 ? '$0 (Collab / Volunteer)' : `~$${est.total} (${est.parts.join(' + ')})`.slice(0, 64);
        }

        const detailsInput = document.getElementById('f-details');
        if (detailsInput) {
          const tagLine = `Estimated scope: ${est.parts.join(' + ')} (~$${est.total}, ${est.eta})`;
          const existing = detailsInput.value.trim();
          if (!existing) {
            detailsInput.value = `${tagLine}\n\nDetails: `;
          } else if (/^Estimated scope:/i.test(existing)) {
            detailsInput.value = existing.replace(/^Estimated scope:[^\n]*/i, tagLine);
          } else {
            detailsInput.value = `${tagLine}\n\n${existing}`;
          }
          const cc = document.getElementById('char-count');
          if (cc) cc.textContent = String(detailsInput.value.length);
        }

        const hub = document.getElementById('ticket-hub');
        if (hub) hub.scrollIntoView({ behavior: 'smooth', block: 'start' });
        toast(`Applied ~$${est.total} estimate to ticket form`, 'Estimate Ready');
      });
    }

    computeEstimate();
  }

  /* --------------------------------------------------- Initial Boot */
  (async function init() {
    renderSavedTicketsBar();
    loadVouches();
    await checkRelayHealth();

    const params = new URLSearchParams(location.search);
    const urlService = params.get('service');
    if (urlService && SERVICE_LABELS[urlService]) selectService(urlService, false);

    const urlTicket = params.get('ticket');
    const urlKey = params.get('key');
    if (urlTicket && urlKey) {
      await openClientTicket(urlTicket, urlKey, false);
    } else if (location.hash === '#chat') {
      switchTab('chat');
      const saved = loadSavedTickets();
      if (saved.length > 0) openClientTicket(saved[0].id, saved[0].key, false);
    }

    startPolling();
  })();
})();
