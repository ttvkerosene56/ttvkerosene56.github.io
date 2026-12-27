/* Kerosene56 — Unlisted Owner Admin Panel (/adminpanel/) */
(() => {
  'use strict';

  const DEFAULT_RELAY_URL = String(window.KERO_HIRE_CONFIG?.relayUrl || '').trim();
  const STORAGE_RELAY = 'kero_hire_relay_url_v1';
  const STORAGE_ADMIN = 'kero_hire_admin_session_v1';
  const POLL_MS = 4500;

  function normalizeBaseUrl(raw) {
    const s = String(raw || '').trim();
    if (s === 'same-origin') return location.origin;
    return s.replace(/\/+$/, '');
  }

  function resolveRelayUrl() {
    const params = new URLSearchParams(location.search);
    const paramRelay = normalizeBaseUrl(params.get('relay') || params.get('r') || '');
    if (paramRelay) return paramRelay;
    if (DEFAULT_RELAY_URL) return normalizeBaseUrl(DEFAULT_RELAY_URL);
    try {
      const stored = normalizeBaseUrl(localStorage.getItem(STORAGE_RELAY) || '');
      if (stored) return stored;
    } catch {}
    return '';
  }

  let relayUrl = resolveRelayUrl();
  let adminKey = '';
  let adminTickets = [];
  let adminFilter = 'ALL';
  let adminSelectedId = null;
  let adminSelectedClientKey = '';
  let lastAdminRenderSig = '';
  let pollTimer = null;

  const relayPill = document.getElementById('relay-status');
  const relayText = document.getElementById('relay-status-text');
  const adminAlert = document.getElementById('admin-alert');
  const adminLoginBox = document.getElementById('admin-login-box');
  const adminLoginForm = document.getElementById('admin-login-form');
  const adminRelayInput = document.getElementById('admin-relay-url');
  const adminKeyInput = document.getElementById('admin-key-input');
  const errAdminRelay = document.getElementById('err-admin-relay');
  const errAdminKey = document.getElementById('err-admin-key');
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
  const errAdminReply = document.getElementById('err-admin-reply');
  const adminSendBtn = document.getElementById('admin-send-btn');
  const adminCopyClientLink = document.getElementById('admin-copy-client-link');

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

  function showAlert(msg, kind = 'err') {
    if (!adminAlert) return;
    if (!msg) {
      adminAlert.hidden = true;
      adminAlert.textContent = '';
      return;
    }
    const prefix = kind === 'err' ? 'Error: ' : kind === 'warn' ? 'Notice: ' : '';
    const text = prefix && !msg.startsWith(prefix) && !msg.startsWith('Error:') ? `${prefix}${msg}` : msg;
    adminAlert.className = `alert-box ${kind}`;
    adminAlert.textContent = text;
    adminAlert.hidden = false;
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
    [adminRelayInput, errAdminRelay],
    [adminKeyInput, errAdminKey],
    [adminReplyInput, errAdminReply],
  ].forEach(([inp, err]) => {
    if (inp && err) inp.addEventListener('input', () => setFieldError(inp, err, ''));
  });

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function buildClientTicketUrl(id, key) {
    const hireUrl = new URL('../hire/', location.href);
    hireUrl.searchParams.set('ticket', id);
    hireUrl.searchParams.set('key', key);
    if (!DEFAULT_RELAY_URL && relayUrl) {
      hireUrl.searchParams.set('r', relayUrl);
    }
    return hireUrl.toString();
  }

  async function apiFetch(path, options = {}) {
    if (!relayUrl) throw new Error('Relay URL is not set.');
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

  async function checkRelayHealth() {
    if (!relayUrl) {
      if (relayPill && relayText) {
        relayPill.dataset.state = 'direct';
        relayText.textContent = 'Relay URL Not Set';
      }
      return;
    }
    try {
      const data = await apiFetch('/api/health');
      const online = Boolean(data.ok && data.configured);
      if (relayPill && relayText) {
        relayPill.dataset.state = online ? 'online' : 'direct';
        relayText.textContent = online ? 'Discord Live Relay Online' : 'Relay Needs Discord Setup';
      }
    } catch {
      if (relayPill && relayText) {
        relayPill.dataset.state = 'direct';
        relayText.textContent = 'Relay Unreachable';
      }
    }
  }

  function renderMessagesInto(container, messages) {
    const sig = JSON.stringify(messages.map(m => [m.id, m.status, m.text]));
    if (sig === lastAdminRenderSig) return;
    lastAdminRenderSig = sig;

    const wasNearBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight < 90;

    container.textContent = '';
    if (!messages || messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'msg-sys';
      empty.textContent = 'No messages in thread yet.';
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
      empty.style.cssText = 'color:var(--muted);font-size:13px;font-weight:500;padding:12px 4px';
      empty.textContent = 'No tickets match this filter yet.';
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
      showAlert('');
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
      if (showErrors) showAlert(err.message || 'Could not load admin inbox.');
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
        aStatus.textContent = `Status: ${t.status}`;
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

      const idx = adminTickets.findIndex(item => item.id === threadId);
      if (idx >= 0 && adminTickets[idx].status !== t.status) {
        adminTickets[idx].status = t.status;
        renderAdminInbox();
      }

      renderMessagesInto(adminChatLog, data.messages || []);
    } catch (err) {
      if (showErrors) showAlert(err.message);
    }
  }

  if (adminLoginForm) {
    if (adminRelayInput && relayUrl) adminRelayInput.value = relayUrl;
    adminLoginForm.addEventListener('submit', async e => {
      e.preventDefault();
      showAlert('');
      setFieldError(adminRelayInput, errAdminRelay, '');
      setFieldError(adminKeyInput, errAdminKey, '');

      const enteredUrl = normalizeBaseUrl(adminRelayInput?.value || '');
      const enteredKey = (adminKeyInput?.value || '').trim();
      let invalid = null;
      if (!enteredUrl) {
        setFieldError(adminRelayInput, errAdminRelay, 'Enter your Cloudflare Worker Relay URL.');
        invalid = adminRelayInput;
      }
      if (!enteredKey) {
        setFieldError(adminKeyInput, errAdminKey, 'Enter your ADMIN_KEY password.');
        invalid = invalid || adminKeyInput;
      }
      if (invalid) {
        showAlert('Please fill in the required sign-in fields below.');
        invalid.focus();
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
        loadAdminExtras();
        toast('Connected to Discord ticket inbox!', 'Admin Unlocked');
      } catch (err) {
        relayUrl = prevRelay;
        showAlert(err.message || 'Could not sign in. Check your Worker URL and Admin Key.');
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
        showAlert(err.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

  if (adminCopyClientLink) {
    adminCopyClientLink.addEventListener('click', () => {
      if (!adminSelectedId || !adminSelectedClientKey) return;
      const link = buildClientTicketUrl(adminSelectedId, adminSelectedClientKey);
      copyText(link, 'Client ticket URL copied!', 'Copied to clipboard!');
    });
  }

  if (adminReplyForm && adminReplyInput) {
    const sendAdminMessage = async () => {
      setFieldError(adminReplyInput, errAdminReply, '');
      const text = adminReplyInput.value.trim();
      if (!text) {
        setFieldError(adminReplyInput, errAdminReply, 'Type a reply message before pressing Send Reply.');
        adminReplyInput.focus();
        return;
      }
      if (!adminSelectedId || !adminKey) return;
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
        showAlert(err.message || 'Failed to send reply.');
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

  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!document.hidden && adminKey && adminSelectedId && relayUrl) {
        fetchAdminTicketDetail(adminSelectedId, false);
      }
    }, POLL_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && adminKey) refreshAdminInbox(false);
  });

  /* --------------------------------------------------- Availability & Vouches Moderation */
  const availPreview = document.getElementById('admin-avail-preview');
  const availPreviewLabel = document.getElementById('admin-avail-preview-label');
  const availNoteInput = document.getElementById('admin-avail-note');
  const availSaveBtn = document.getElementById('admin-avail-save');
  const availStateBtns = document.querySelectorAll('[data-avail-state]');
  const sectionTabs = document.querySelectorAll('[data-admin-section]');
  const ticketsView = document.getElementById('admin-tickets-view');
  const vouchesView = document.getElementById('admin-vouches-view');
  const vouchesListEl = document.getElementById('admin-vouches-list');
  const vouchesCountEl = document.getElementById('admin-vouches-count');
  const refreshVouchesBtn = document.getElementById('admin-refresh-vouches');

  let selectedAvailState = 'OPEN';
  const AVAIL_LABELS = {
    OPEN: 'Open for Commissions',
    LIMITED: 'Limited Slots',
    BUSY: 'Commissions Closed',
  };

  function syncAvailUI(state, label, note) {
    selectedAvailState = state || 'OPEN';
    availStateBtns.forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.availState === selectedAvailState ? 'true' : 'false');
    });
    if (availPreview) availPreview.dataset.state = selectedAvailState;
    if (availPreviewLabel) availPreviewLabel.textContent = label || AVAIL_LABELS[selectedAvailState] || 'Open for Commissions';
    if (availNoteInput && typeof note === 'string') availNoteInput.value = note;
  }

  availStateBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      syncAvailUI(btn.dataset.availState, null, undefined);
    });
  });

  if (availSaveBtn) {
    availSaveBtn.addEventListener('click', async () => {
      if (!relayUrl || !adminKey) return;
      availSaveBtn.disabled = true;
      availSaveBtn.textContent = 'Saving...';
      try {
        const res = await fetch(`${relayUrl}/api/admin/availability`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminKey}`,
          },
          body: JSON.stringify({
            state: selectedAvailState,
            note: (availNoteInput?.value || '').trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        syncAvailUI(data.state, data.label, data.note);
        toast(`Commission status updated to ${data.label}`, 'Status Saved');
      } catch (err) {
        showAlert(err.message || 'Could not save commission status.');
      } finally {
        availSaveBtn.disabled = false;
        availSaveBtn.textContent = 'Save Status';
      }
    });
  }

  sectionTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.adminSection;
      sectionTabs.forEach(t => {
        const active = t === tab;
        t.setAttribute('aria-selected', active ? 'true' : 'false');
        t.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      if (ticketsView) ticketsView.hidden = target !== 'tickets';
      if (vouchesView) vouchesView.hidden = target !== 'vouches';
      if (target === 'vouches') loadAdminVouches();
    });
  });

  async function loadAdminAvailability() {
    if (!relayUrl) return;
    try {
      const res = await fetch(`${relayUrl}/api/availability`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.ok) {
        syncAvailUI(data.state, data.label, data.note || '');
      }
    } catch {}
  }

  async function loadAdminVouches() {
    if (!relayUrl || !adminKey || !vouchesListEl) return;
    try {
      const res = await fetch(`${relayUrl}/api/admin/vouches`, {
        headers: { Authorization: `Bearer ${adminKey}` },
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) return;
      const list = data.vouches || [];
      if (vouchesCountEl) vouchesCountEl.textContent = String(list.length);
      vouchesListEl.innerHTML = '';
      if (!list.length) {
        vouchesListEl.innerHTML = '<p style="color:var(--muted);font-size:14px;font-weight:500">No vouches submitted yet.</p>';
        return;
      }
      list.forEach(v => {
        const item = document.createElement('article');
        item.className = `admin-vouch-item${v.visible ? '' : ' is-hidden'}`;

        const head = document.createElement('div');
        head.className = 'vouch-head';
        const who = document.createElement('div');
        const name = document.createElement('div');
        name.className = 'vouch-author';
        name.textContent = `${v.author} ${v.visible ? '' : '(Hidden)'}`;
        const role = document.createElement('div');
        role.className = 'vouch-role';
        role.textContent = [v.role, v.service].filter(Boolean).join(' · ');
        who.appendChild(name);
        who.appendChild(role);

        const stars = document.createElement('span');
        stars.className = 'vouch-stars';
        stars.textContent = '★'.repeat(v.rating) + '☆'.repeat(5 - v.rating);
        head.appendChild(who);
        head.appendChild(stars);

        const quote = document.createElement('p');
        quote.className = 'vouch-quote';
        quote.textContent = `“${v.quote}”`;

        const actions = document.createElement('div');
        actions.className = 'admin-vouch-actions';

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'btn sm ghost';
        toggleBtn.textContent = v.visible ? 'Hide' : 'Show';
        toggleBtn.addEventListener('click', async () => {
          toggleBtn.disabled = true;
          try {
            const r = await fetch(`${relayUrl}/api/admin/vouches/${encodeURIComponent(v.id)}`, {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminKey}`,
              },
              body: JSON.stringify({ visible: !v.visible }),
            });
            if (r.ok) {
              toast(v.visible ? 'Vouch hidden from public page.' : 'Vouch visible again.', 'Vouch Updated');
              await loadAdminVouches();
            }
          } finally {
            toggleBtn.disabled = false;
          }
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn sm red';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          try {
            const r = await fetch(`${relayUrl}/api/admin/vouches/${encodeURIComponent(v.id)}`, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${adminKey}` },
            });
            if (r.ok) {
              toast('Vouch deleted.', 'Vouch Removed');
              await loadAdminVouches();
            }
          } finally {
            delBtn.disabled = false;
          }
        });

        actions.appendChild(toggleBtn);
        actions.appendChild(delBtn);

        item.appendChild(head);
        item.appendChild(quote);
        item.appendChild(actions);
        vouchesListEl.appendChild(item);
      });
    } catch {}
  }

  if (refreshVouchesBtn) {
    refreshVouchesBtn.addEventListener('click', () => loadAdminVouches());
  }

  function loadAdminExtras() {
    loadAdminAvailability();
    loadAdminVouches();
  }

  (async function init() {
    await checkRelayHealth();
    try {
      const savedSession = JSON.parse(sessionStorage.getItem(STORAGE_ADMIN) || 'null');
      if (savedSession?.relayUrl && savedSession?.adminKey) {
        relayUrl = savedSession.relayUrl;
        adminKey = savedSession.adminKey;
        if (adminRelayInput) adminRelayInput.value = relayUrl;
        if (adminLoginBox) adminLoginBox.hidden = true;
        if (adminWorkspace) adminWorkspace.hidden = false;
        await refreshAdminInbox(false);
        loadAdminExtras();
      }
    } catch {}
    startPolling();
  })();
})();
