/**
 * Kerosene56 Discord Gateway Companion Bot
 *
 * Keeps the Discord bot Online (green status) and immediately executes
 * `!accept`, `!decline`, `!close`, `!reopen`, `!ping`, and `!help` commands
 * in #hiring-tickets threads via the Cloudflare Worker relay.
 *
 * Zero external dependencies — requires Node.js 22+ (built-in WebSocket + fetch).
 *
 * Required env vars:
 *   DISCORD_BOT_TOKEN  - Discord bot token
 *   ADMIN_KEY          - Same ADMIN_KEY secret configured on the Cloudflare Worker
 * Optional env vars:
 *   RELAY_URL          - Defaults to https://kerosene56-hire-relay.kerosene56.workers.dev
 *   SITE_URL           - Defaults to https://ttvkerosene56.github.io
 */

const TOKEN = (process.env.DISCORD_BOT_TOKEN || '').trim();
const ADMIN_KEY = (process.env.ADMIN_KEY || '').trim();
const OWNER_ID = (process.env.DISCORD_OWNER_ID || '1479930044263432336').trim();
const RELAY_URL = (process.env.RELAY_URL || 'https://kerosene56-hire-relay.kerosene56.workers.dev').replace(/\/+$/, '');
const SITE_URL = (process.env.SITE_URL || 'https://ttvkerosene56.github.io').replace(/\/+$/, '');

if (!TOKEN) {
  console.error('[bot] Missing DISCORD_BOT_TOKEN environment variable.');
  process.exit(1);
}

const DISCORD_API = 'https://discord.com/api/v10';
const GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';
// GUILDS (1 << 0) | GUILD_MESSAGES (1 << 9) | MESSAGE_CONTENT (1 << 15)
const INTENTS = (1 << 0) | (1 << 9) | (1 << 15);

const STATUS_EMOJI = {
  OPEN: '🟢',
  ACCEPTED: '✅',
  DECLINED: '🔴',
  CLOSED: '🔒',
};

let ws = null;
let heartbeatTimer = null;
let lastSeq = null;
let sessionId = null;
let resumeGatewayUrl = null;
let reconnectDelay = 2000;

async function discordApi(path, options = {}) {
  const res = await fetch(`${DISCORD_API}${path}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bot ${TOKEN}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Discord ${res.status} on ${path}: ${text.slice(0, 200)}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

async function replyToMessage(channelId, messageId, content) {
  await discordApi(`/channels/${channelId}/messages`, {
    method: 'POST',
    body: {
      content,
      message_reference: { message_id: messageId, fail_if_not_exists: false },
      allowed_mentions: { replied_user: false, parse: [] },
    },
  });
}

async function reactToMessage(channelId, messageId, emoji) {
  try {
    await discordApi(`/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/@me`, {
      method: 'PUT',
    });
  } catch {
    // Non-fatal if reaction permission is missing
  }
}

async function handleBangCommand(msg) {
  const raw = String(msg.content || '').trim();
  if (!raw.startsWith('!')) return;

  if (/^!ping\b/i.test(raw)) {
    let relayNote = '';
    try {
      const r = await fetch(`${RELAY_URL}/api/health`);
      const data = await r.json();
      relayNote = data.ok ? ` Relay healthy (#${data.channelName || 'hiring-tickets'}).` : ' Relay returned an error.';
    } catch {
      relayNote = ' Could not reach relay.';
    }
    await replyToMessage(msg.channel_id, msg.id, `Pong! Bot is online.${relayNote}`);
    return;
  }

  if (/^!(help|commands)\b/i.test(raw)) {
    const lines = [
      '**Kerosene56 Ticket Commands**',
      '`!accept [message]` — Accept the ticket (updates status + sends optional reply)',
      '`!decline [message]` — Decline the ticket',
      '`!close [message]` — Close & lock the ticket thread',
      '`!reopen [message]` — Reopen the ticket',
      '`!status open|limited|busy [note]` — Update commission availability badge on the site',
      '`// note` — Private staff note (hidden from client)',
      `Hire Page: ${SITE_URL}/hire/ · Admin Panel: ${SITE_URL}/adminpanel/`,
    ];
    await replyToMessage(msg.channel_id, msg.id, lines.join('\n'));
    return;
  }

  const statusCmd = raw.match(/^!status\s+(open|available|limited|few|busy|closed|full)(?:\s+([\s\S]*))?$/i);
  if (statusCmd) {
    if (OWNER_ID && String(msg.author?.id || '') !== OWNER_ID) {
      await replyToMessage(msg.channel_id, msg.id, 'Only Kerosene can change commission status.');
      return;
    }
    if (!ADMIN_KEY) return;
    const state = statusCmd[1].toUpperCase();
    const note = (statusCmd[2] || '').trim();
    try {
      const res = await fetch(`${RELAY_URL}/api/admin/availability`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_KEY}`,
        },
        body: JSON.stringify({ state, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        await replyToMessage(msg.channel_id, msg.id, `Could not update status (${data.error || res.status}).`);
        return;
      }
      const emoji = data.state === 'OPEN' ? '🟢' : data.state === 'LIMITED' ? '🟡' : '🔴';
      await reactToMessage(msg.channel_id, msg.id, emoji);
      await replyToMessage(msg.channel_id, msg.id, `${emoji} Site commission status set to **${data.label}** — ${data.note}`);
    } catch (err) {
      console.error('[bot] Error updating availability:', err.message);
    }
    return;
  }

  const cmdMatch = raw.match(/^!(accept|accepted|decline|declined|close|closed|reopen|open)(?:\s+([\s\S]*))?$/i);
  if (!cmdMatch) return;

  const verb = cmdMatch[1].toLowerCase();
  const nextStatus =
    verb.startsWith('accept') ? 'ACCEPTED' :
    verb.startsWith('decline') ? 'DECLINED' :
    verb.startsWith('close') ? 'CLOSED' : 'OPEN';

  if (!ADMIN_KEY) {
    console.warn('[bot] Received ticket command but ADMIN_KEY is not set.');
    return;
  }

  // Trigger the Worker's GET /api/tickets/:id as admin, which verifies this is a
  // #hiring-tickets thread, parses the !command from the thread history, and syncs
  // the thread title emoji, starter embed status, and lock state without duplicates.
  try {
    const res = await fetch(`${RELAY_URL}/api/tickets/${encodeURIComponent(msg.channel_id)}`, {
      headers: { Authorization: `Bearer ${ADMIN_KEY}` },
    });
    if (res.status === 404) {
      // Not a #hiring-tickets thread — ignore silently
      return;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error(`[bot] Relay sync failed (${res.status}): ${errText.slice(0, 200)}`);
      await replyToMessage(msg.channel_id, msg.id, `Could not update ticket status (relay returned ${res.status}).`);
      return;
    }
    const data = await res.json();
    const code = data?.ticket?.code || 'ticket';
    const emoji = STATUS_EMOJI[nextStatus] || '✅';
    await reactToMessage(msg.channel_id, msg.id, emoji);
    await replyToMessage(msg.channel_id, msg.id, `${emoji} Ticket **#${code}** updated to **${nextStatus}**.`);
  } catch (err) {
    console.error('[bot] Error syncing ticket command:', err.message);
  }
}

function sendGateway(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function startHeartbeat(intervalMs) {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  // First heartbeat with jitter per Discord Gateway spec
  const firstDelay = Math.max(1000, Math.floor(intervalMs * Math.random()));
  setTimeout(() => {
    sendGateway({ op: 1, d: lastSeq });
    heartbeatTimer = setInterval(() => {
      sendGateway({ op: 1, d: lastSeq });
    }, intervalMs);
  }, firstDelay);
}

function identify() {
  sendGateway({
    op: 2,
    d: {
      token: TOKEN,
      intents: INTENTS,
      properties: {
        os: process.platform,
        browser: 'kerosene56-bot',
        device: 'kerosene56-bot',
      },
      presence: {
        status: 'online',
        afk: false,
        activities: [
          {
            name: 'hiring tickets · ttvkerosene56.github.io',
            type: 3, // Watching
          },
        ],
      },
    },
  });
}

function connect(useResume = false) {
  const url = useResume && resumeGatewayUrl ? `${resumeGatewayUrl}/?v=10&encoding=json` : GATEWAY_URL;
  console.log(`[bot] Connecting to Discord Gateway (${useResume ? 'resume' : 'fresh'})...`);
  ws = new WebSocket(url);

  ws.addEventListener('open', () => {
    reconnectDelay = 2000;
  });

  ws.addEventListener('message', (event) => {
    let packet;
    try {
      packet = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString());
    } catch {
      return;
    }

    const { op, t, s, d } = packet;
    if (typeof s === 'number') lastSeq = s;

    switch (op) {
      case 10: // HELLO
        startHeartbeat(d.heartbeat_interval);
        if (useResume && sessionId && lastSeq !== null) {
          sendGateway({ op: 6, d: { token: TOKEN, session_id: sessionId, seq: lastSeq } });
        } else {
          identify();
        }
        break;
      case 1: // Heartbeat request
        sendGateway({ op: 1, d: lastSeq });
        break;
      case 7: // RECONNECT
        console.log('[bot] Gateway requested reconnect.');
        ws.close(4000, 'Reconnect');
        break;
      case 9: // INVALID_SESSION
        console.log('[bot] Invalid session; re-identifying.');
        sessionId = null;
        resumeGatewayUrl = null;
        setTimeout(() => identify(), 2000);
        break;
      case 0: // DISPATCH
        if (t === 'READY') {
          sessionId = d.session_id;
          resumeGatewayUrl = d.resume_gateway_url;
          console.log(`[bot] Online as ${d.user.username}#${d.user.discriminator} (${d.user.id})`);
        } else if (t === 'RESUMED') {
          console.log('[bot] Gateway session resumed.');
        } else if (t === 'MESSAGE_CREATE') {
          if (!d.author?.bot && d.content) {
            handleBangCommand(d).catch((err) => console.error('[bot] Command error:', err));
          }
        }
        break;
      default:
        break;
    }
  });

  ws.addEventListener('close', (event) => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    const nonResumable = [4004, 4010, 4011, 4012, 4013, 4014];
    if (nonResumable.includes(event.code)) {
      console.error(`[bot] Fatal Gateway close code ${event.code}: ${event.reason || 'check token/intents'}`);
      process.exit(1);
    }
    const canResume = Boolean(sessionId && event.code !== 1000);
    console.log(`[bot] Disconnected (${event.code}). Reconnecting in ${reconnectDelay}ms...`);
    setTimeout(() => connect(canResume), reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 30000);
  });

  ws.addEventListener('error', (err) => {
    console.error('[bot] WebSocket error:', err?.message || err);
  });
}

connect(false);
