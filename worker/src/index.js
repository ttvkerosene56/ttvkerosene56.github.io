/**
 * Kerosene56 Hiring Ticket Relay — Cloudflare Worker
 *
 * Bridges the static portfolio site (/hire/) with a private Discord channel
 * (Forum or Text channel) using Discord's HTTP REST API v10.
 *
 * Required Worker Secrets / Variables:
 *   DISCORD_BOT_TOKEN   - Bot token from Discord Developer Portal
 *   DISCORD_CHANNEL_ID  - Target Forum or Text channel ID for hiring tickets
 *   TICKET_SECRET       - Random secret string used to HMAC-sign client ticket keys
 *   ADMIN_KEY           - Secret passphrase for Kerosene's Web Admin Console (/hire/#admin)
 *
 * Optional Worker Variables:
 *   DISCORD_OWNER_ID    - Kerosene's Discord user ID (to @ping on new tickets)
 *   DISCORD_PUBLIC_KEY  - Discord Application Public Key (only if using Slash Commands)
 *   DISCORD_APP_ID      - Discord Application ID (only if registering Slash Commands)
 *   SITE_HIRE_URL       - Public URL to /hire/ (e.g. https://ttvkerosene56.github.io/hire/)
 *   ALLOWED_ORIGINS     - Comma-separated allowed CORS origins (defaults to * if unset)
 */

const DISCORD_API = 'https://discord.com/api/v10';

const STATUS_META = {
  OPEN:     { emoji: '🟢', color: 0x4de8e0, label: 'OPEN' },
  ACCEPTED: { emoji: '✅', color: 0x7cc70f, label: 'ACCEPTED' },
  DECLINED: { emoji: '🔴', color: 0xff4d4d, label: 'DECLINED' },
  CLOSED:   { emoji: '🔒', color: 0x9a9aa3, label: 'CLOSED' },
};

const SERVICE_SHORT = {
  'server-dev':   'Plugin & Server Dev',
  'moderation':   'Discord Mod & Staff',
  'partnerships': 'Partnerships',
  'events':       'Events & Content',
  'other':        'Custom Request',
};

// Best-effort per-isolate rate limiter (protects Discord from spam bursts)
const rateBuckets = new Map();
function checkRateLimit(ip, bucket, limit, windowMs) {
  const now = Date.now();
  const key = `${bucket}:${ip}`;
  const hits = (rateBuckets.get(key) || []).filter(t => now - t < windowMs);
  if (hits.length >= limit) return false;
  hits.push(now);
  rateBuckets.set(key, hits);
  if (rateBuckets.size > 2000) {
    for (const [k, arr] of rateBuckets) {
      if (!arr.length || now - arr[arr.length - 1] > windowMs) rateBuckets.delete(k);
    }
  }
  return true;
}

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  let allowOrigin = '*';
  if (env.ALLOWED_ORIGINS && env.ALLOWED_ORIGINS.trim() !== '*') {
    const allowed = env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean);
    if (allowed.includes(origin)) {
      allowOrigin = origin;
    } else if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      allowOrigin = origin;
    } else if (allowed.length) {
      allowOrigin = allowed[0];
    }
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonResponse(data, status = 200, cors = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...cors,
    },
  });
}

function cleanText(val, maxLen) {
  return String(val ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function randomCode() {
  const bytes = new Uint8Array(2);
  crypto.getRandomValues(bytes);
  return 'K-' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function hexEncode(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function hexDecode(hex) {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function signTicketKey(secret, threadId) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`ticket:${threadId}`));
  return hexEncode(sig).slice(0, 28);
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a ?? ''));
  const bb = enc.encode(String(b ?? ''));
  if (ba.length !== bb.length || ba.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

async function verifyTicketKey(env, threadId, candidateKey) {
  if (!env.TICKET_SECRET || !candidateKey || !/^\d{15,22}$/.test(threadId)) return false;
  const expected = await signTicketKey(env.TICKET_SECRET, threadId);
  return timingSafeEqualStr(expected, String(candidateKey).trim().toLowerCase());
}

function verifyAdminAuth(request, env) {
  if (!env.ADMIN_KEY) return false;
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return timingSafeEqualStr(token, String(env.ADMIN_KEY).trim());
}

async function discordFetch(env, path, options = {}) {
  const base = env.DISCORD_API_BASE || DISCORD_API;
  const res = await fetch(`${base}${path}`, {
    method: options.method || 'GET',
    headers: {
      'Authorization': `Bot ${env.DISCORD_BOT_TOKEN}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.message || `Discord API HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.discord = data;
    throw err;
  }
  return data;
}

function buildThreadName(status, code, serviceLabel, clientName) {
  const meta = STATUS_META[status] || STATUS_META.OPEN;
  const raw = `${meta.emoji} ${code} · [${serviceLabel}] ${clientName}`;
  return raw.slice(0, 98);
}

function buildStarterEmbed({ code, status, name, contact, project, serviceLabel, budget, timeline, details, ticketUrl, adminUrl }) {
  const meta = STATUS_META[status] || STATUS_META.OPEN;
  const fields = [
    { name: 'Client', value: name || 'Unknown', inline: true },
    { name: 'Contact', value: contact || 'Not provided', inline: true },
    { name: 'Service', value: serviceLabel, inline: true },
    { name: 'Budget / Terms', value: budget || 'Let\'s discuss', inline: true },
    { name: 'Timeline', value: timeline || 'Flexible', inline: true },
    { name: 'Status', value: `${meta.emoji} **${meta.label}**`, inline: true },
  ];
  if (project) {
    fields.push({ name: 'Server / Project', value: project, inline: false });
  }
  if (ticketUrl) {
    const links = adminUrl
      ? `[Open Web Ticket](${ticketUrl}) · [Admin Panel](${adminUrl})`
      : `[Open Web Ticket](${ticketUrl})`;
    fields.push({ name: 'Live Ticket Link', value: links, inline: false });
  }
  return {
    author: { name: 'KEROSENE56 · HIRING REQUEST' },
    title: `Ticket #${code} — ${serviceLabel}`,
    description: details,
    color: meta.color,
    fields,
    footer: {
      text: `kero-ticket:v1|code=${code}|status=${meta.label}`,
    },
    timestamp: new Date().toISOString(),
  };
}

function parseStarterEmbed(embed) {
  if (!embed) return null;
  const footer = embed.footer?.text || '';
  if (!footer.startsWith('kero-ticket:v1|')) return null;
  const meta = {};
  footer.split('|').slice(1).forEach(part => {
    const eq = part.indexOf('=');
    if (eq > 0) meta[part.slice(0, eq)] = part.slice(eq + 1);
  });
  const fieldMap = {};
  for (const f of embed.fields || []) {
    fieldMap[f.name] = f.value;
  }
  return {
    code: meta.code || 'K-0000',
    initialStatus: STATUS_META[meta.status] ? meta.status : 'OPEN',
    name: fieldMap['Client'] || 'Client',
    contact: fieldMap['Contact'] || '',
    service: fieldMap['Service'] || 'Hiring Request',
    budget: fieldMap['Budget / Terms'] || '',
    timeline: fieldMap['Timeline'] || '',
    project: fieldMap['Server / Project'] || '',
    details: embed.description || '',
    createdAt: embed.timestamp || null,
  };
}

function parseThreadHeadline(threadName) {
  // Format: "🟢 K-8F3A · [Plugin & Server Dev] Steve"
  const str = String(threadName || '');
  let status = 'OPEN';
  if (str.startsWith('✅')) status = 'ACCEPTED';
  else if (str.startsWith('🔴')) status = 'DECLINED';
  else if (str.startsWith('🔒')) status = 'CLOSED';

  const m = str.match(/(K-[0-9A-F]{4})\s*·\s*\[([^\]]+)\]\s*(.+)$/i);
  if (m) {
    return {
      status,
      code: m[1].toUpperCase(),
      service: m[2].trim(),
      clientName: m[3].trim(),
    };
  }
  return {
    status,
    code: 'TICKET',
    service: 'Hiring Request',
    clientName: str.replace(/^[^\w\[]+\s*/, '') || 'Client',
  };
}

let cachedTicketChannel = null;
let cachedTicketChannelAt = 0;

/**
 * Resolves the target Discord hiring channel:
 * - Uses DISCORD_CHANNEL_ID directly when set to a numeric channel ID.
 * - When DISCORD_CHANNEL_ID is 'AUTO' or omitted, discovers #hiring-tickets
 *   in the bot's server (or creates a private #hiring-tickets channel locked
 *   to @everyone=deny, owner+bot=allow).
 */
async function resolveTicketChannel(env, { createIfMissing = true } = {}) {
  const rawId = String(env.DISCORD_CHANNEL_ID || '').trim();
  if (/^\d{15,22}$/.test(rawId)) {
    return await discordFetch(env, `/channels/${rawId}`);
  }

  const now = Date.now();
  if (cachedTicketChannel && now - cachedTicketChannelAt < 60_000) {
    return cachedTicketChannel;
  }

  const guilds = await discordFetch(env, '/users/@me/guilds');
  if (!Array.isArray(guilds) || guilds.length === 0) {
    const err = new Error('Kerosene Helper Bot has not been added to your Discord server yet.');
    err.status = 503;
    err.code = 'BOT_NOT_IN_GUILD';
    throw err;
  }

  let targetGuild = guilds[0];
  const ownerId = String(env.DISCORD_OWNER_ID || '').trim();
  if (guilds.length > 1 && /^\d{15,22}$/.test(ownerId)) {
    for (const g of guilds) {
      const hasOwner = await discordFetch(env, `/guilds/${g.id}/members/${ownerId}`)
        .then(() => true)
        .catch(() => false);
      if (hasOwner) {
        targetGuild = g;
        break;
      }
    }
  }

  const channels = await discordFetch(env, `/guilds/${targetGuild.id}/channels`);
  const existing = (channels || []).find(c =>
    (c.type === 15 || c.type === 16 || c.type === 0 || c.type === 5) &&
    (c.name === 'hiring-tickets' || c.name === 'hire-tickets')
  );
  if (existing) {
    cachedTicketChannel = existing;
    cachedTicketChannelAt = now;
    return existing;
  }

  if (!createIfMissing) {
    const err = new Error('Channel #hiring-tickets not found yet.');
    err.status = 503;
    throw err;
  }

  const botMe = await discordFetch(env, '/users/@me');
  const allowBits = String(
    1024n | 2048n | 16384n | 65536n | (1n << 34n) | (1n << 35n) | (1n << 36n) | (1n << 38n)
  );
  const overwrites = [
    { id: targetGuild.id, type: 0, allow: '0', deny: '1024' }, // Hide from @everyone
    { id: botMe.id, type: 1, allow: allowBits, deny: '0' },
  ];
  if (/^\d{15,22}$/.test(ownerId)) {
    overwrites.push({ id: ownerId, type: 1, allow: allowBits, deny: '0' });
  }

  const created = await discordFetch(env, `/guilds/${targetGuild.id}/channels`, {
    method: 'POST',
    body: {
      name: 'hiring-tickets',
      type: 0,
      topic: 'Live hiring tickets from Kerosene56 portfolio (/hire/). Reply in threads to chat live on the site, or use !accept, !decline, !close, // private note.',
      permission_overwrites: overwrites,
    },
  });
  cachedTicketChannel = created;
  cachedTicketChannelAt = now;
  return created;
}

/**
 * Ensures the requested thread actually belongs to the resolved hiring tickets channel
 * so no token can ever read or post outside the designated tickets channel.
 */
async function fetchVerifiedThread(env, threadId) {
  const [parent, thread] = await Promise.all([
    resolveTicketChannel(env),
    discordFetch(env, `/channels/${threadId}`),
  ]);
  if (!thread || String(thread.parent_id) !== String(parent.id)) {
    const err = new Error('Ticket not found');
    err.status = 404;
    throw err;
  }
  return thread;
}

/**
 * Parses a Discord thread and its messages into a clean ticket + chat transcript.
 */
function parseThreadTranscript(thread, rawMessages, includePrivateNotes = false) {
  // Discord returns newest-first; sort oldest-first by snowflake / timestamp
  const chronological = [...(rawMessages || [])].sort((a, b) => {
    try {
      const ia = BigInt(a.id);
      const ib = BigInt(b.id);
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    } catch {
      return new Date(a.timestamp) - new Date(b.timestamp);
    }
  });

  const headline = parseThreadHeadline(thread.name);
  let starterInfo = null;
  let starterMsg = null;
  let status = headline.status;
  let missingMessageContentIntent = false;
  const messages = [];

  for (const msg of chronological) {
    // Check if this is the starter ticket embed
    const firstEmbed = msg.embeds?.[0];
    const parsedStarter = parseStarterEmbed(firstEmbed);
    if (parsedStarter && !starterInfo) {
      starterInfo = parsedStarter;
      starterMsg = msg;
      status = parsedStarter.initialStatus;
      messages.push({
        id: msg.id,
        sender: 'client',
        author: parsedStarter.name,
        text: parsedStarter.details,
        timestamp: msg.timestamp || parsedStarter.createdAt,
        isInitialBrief: true,
      });
      continue;
    }

    const footerTag = firstEmbed?.footer?.text || '';

    // Client reply posted via the Worker
    if (msg.author?.bot && footerTag === 'kero-msg:client') {
      messages.push({
        id: msg.id,
        sender: 'client',
        author: (firstEmbed.author?.name || starterInfo?.name || 'Client').replace(/^Client\s*·\s*/, ''),
        text: firstEmbed.description || '',
        timestamp: msg.timestamp,
      });
      continue;
    }

    // Admin reply posted via Web Admin Console
    if (msg.author?.bot && footerTag === 'kero-msg:admin') {
      messages.push({
        id: msg.id,
        sender: 'admin',
        author: 'Kerosene56',
        text: firstEmbed.description || '',
        timestamp: msg.timestamp,
      });
      continue;
    }

    // Status change event posted via Web Admin Console or Slash Command
    if (msg.author?.bot && footerTag.startsWith('kero-status:')) {
      const nextStatus = footerTag.slice('kero-status:'.length).trim().toUpperCase();
      if (STATUS_META[nextStatus]) {
        status = nextStatus;
        messages.push({
          id: msg.id,
          sender: 'system',
          author: 'System',
          status: nextStatus,
          text: firstEmbed.description || `Ticket marked as ${nextStatus}.`,
          timestamp: msg.timestamp,
        });
      }
      continue;
    }

    // Ignore other bot/system messages (e.g., thread rename system notifications)
    if (msg.author?.bot || (msg.type !== 0 && msg.type !== 19)) {
      continue;
    }

    // Human message typed directly in the Discord thread (Kerosene!)
    let content = String(msg.content || '').replace(/^<@!?\d+>\s*/, '').trim();
    const attachments = (msg.attachments || [])
      .map(a => a?.url)
      .filter(Boolean);

    if (!content && attachments.length === 0) {
      // Non-bot user sent a message, but Discord returned empty content -> Privileged Intent is off
      missingMessageContentIntent = true;
      continue;
    }

    // Private staff note inside Discord: "// note to self"
    if (content.startsWith('//')) {
      if (includePrivateNotes) {
        messages.push({
          id: msg.id,
          sender: 'note',
          author: msg.author?.global_name || msg.author?.username || 'Kerosene56',
          text: content.slice(2).trim(),
          timestamp: msg.timestamp,
        });
      }
      continue;
    }

    // Quick status command inside Discord: !accept / !decline / !close / !reopen [optional message]
    const cmdMatch = content.match(/^!(accept|accepted|decline|declined|close|closed|reopen|open)(?:\s+([\s\S]*))?$/i);
    if (cmdMatch) {
      const verb = cmdMatch[1].toLowerCase();
      const trailing = (cmdMatch[2] || '').trim();
      const mapped =
        verb.startsWith('accept') ? 'ACCEPTED' :
        verb.startsWith('decline') ? 'DECLINED' :
        verb.startsWith('close') ? 'CLOSED' : 'OPEN';
      status = mapped;
      messages.push({
        id: `${msg.id}-status`,
        sender: 'system',
        author: 'Kerosene56',
        status: mapped,
        text: `Kerosene updated ticket status to ${mapped}.`,
        timestamp: msg.timestamp,
      });
      if (trailing) {
        messages.push({
          id: msg.id,
          sender: 'admin',
          author: msg.author?.global_name || msg.author?.username || 'Kerosene56',
          text: trailing,
          attachments,
          timestamp: msg.timestamp,
        });
      }
      continue;
    }

    if (attachments.length && content) {
      content = `${content}\n${attachments.join('\n')}`;
    } else if (attachments.length) {
      content = attachments.join('\n');
    }

    messages.push({
      id: msg.id,
      sender: 'admin',
      author: msg.author?.global_name || msg.author?.username || 'Kerosene56',
      text: content,
      attachments,
      timestamp: msg.timestamp,
    });
  }

  if (thread.thread_metadata?.locked && status === 'OPEN') {
    status = 'CLOSED';
  }

  const ticket = {
    id: thread.id,
    code: starterInfo?.code || headline.code,
    status,
    name: starterInfo?.name || headline.clientName,
    contact: starterInfo?.contact || '',
    service: starterInfo?.service || headline.service,
    budget: starterInfo?.budget || '',
    timeline: starterInfo?.timeline || '',
    project: starterInfo?.project || '',
    createdAt: starterInfo?.createdAt || messages[0]?.timestamp || null,
    archived: Boolean(thread.thread_metadata?.archived),
    locked: Boolean(thread.thread_metadata?.locked),
  };

  return {
    ticket,
    messages,
    starterMsg,
    starterInfo,
    headline,
    missingMessageContentIntent,
  };
}

/**
 * Syncs the Discord thread title emoji (🟢/✅/🔴/🔒) and starter embed status badge
 * whenever status changes via Discord `!accept` command or Web Admin Console.
 */
async function syncDiscordThreadStatus(env, thread, parsed, newStatus) {
  const meta = STATUS_META[newStatus] || STATUS_META.OPEN;
  const desiredName = buildThreadName(
    newStatus,
    parsed.ticket.code,
    parsed.ticket.service,
    parsed.ticket.name
  );

  // Unarchive first if needed so edits succeed
  if (thread.thread_metadata?.archived) {
    try {
      await discordFetch(env, `/channels/${thread.id}`, {
        method: 'PATCH',
        body: { archived: false },
      });
    } catch {}
  }

  if (thread.name !== desiredName) {
    try {
      await discordFetch(env, `/channels/${thread.id}`, {
        method: 'PATCH',
        body: { name: desiredName },
      });
    } catch {}
  }

  if (parsed.starterMsg && parsed.starterMsg.embeds?.[0]) {
    const oldEmbed = parsed.starterMsg.embeds[0];
    const currentFooter = oldEmbed.footer?.text || '';
    const desiredFooter = `kero-ticket:v1|code=${parsed.ticket.code}|status=${meta.label}`;
    if (currentFooter !== desiredFooter) {
      const updatedFields = (oldEmbed.fields || []).map(f =>
        f.name === 'Status'
          ? { ...f, value: `${meta.emoji} **${meta.label}**` }
          : f
      );
      try {
        await discordFetch(env, `/channels/${thread.id}/messages/${parsed.starterMsg.id}`, {
          method: 'PATCH',
          body: {
            embeds: [{
              ...oldEmbed,
              color: meta.color,
              fields: updatedFields,
              footer: { text: desiredFooter },
            }],
          },
        });
      } catch {}
    }
  }
}

/* ============================================================================
   Route Handlers
   ============================================================================ */

async function handleCreateTicket(request, env, cors) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (!checkRateLimit(ip, 'create', 4, 10 * 60 * 1000)) {
    return jsonResponse({ error: 'Too many ticket requests. Please wait a few minutes and try again.' }, 429, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400, cors);
  }

  // Honeypot field check — silently reject bots
  if (body.website_url && String(body.website_url).trim() !== '') {
    return jsonResponse({ error: 'Spam check failed.' }, 400, cors);
  }

  const name = cleanText(body.name, 64);
  const contact = cleanText(body.contact, 96);
  const project = cleanText(body.project, 80);
  const serviceKey = cleanText(body.service, 32);
  const serviceLabel = SERVICE_SHORT[serviceKey] || cleanText(body.serviceLabel || serviceKey, 40) || 'Hiring Request';
  const budget = cleanText(body.budget, 64);
  const timeline = cleanText(body.timeline, 48);
  const details = cleanText(body.details, 2500);

  if (name.length < 2) {
    return jsonResponse({ error: 'Please enter your name or Minecraft IGN.' }, 400, cors);
  }
  if (contact.length < 3) {
    return jsonResponse({ error: 'Please include a Discord tag or email so Kerosene has a backup contact.' }, 400, cors);
  }
  if (details.length < 15) {
    return jsonResponse({ error: 'Please share at least a couple sentences about what you need built or staffed.' }, 400, cors);
  }

  const code = randomCode();
  const threadName = buildThreadName('OPEN', code, serviceLabel, name);

  // Inspect or auto-create target channel so Forum (15/16) and Text (0/5) channels work seamlessly
  const parentChannel = await resolveTicketChannel(env);
  const isForum = parentChannel.type === 15 || parentChannel.type === 16;

  const ownerMention = env.DISCORD_OWNER_ID && /^\d{15,22}$/.test(env.DISCORD_OWNER_ID.trim())
    ? `<@${env.DISCORD_OWNER_ID.trim()}> `
    : '';
  const notifyLine = `${ownerMention}New hiring ticket **#${code}** from **${name}**! *(Reply directly in this thread to chat live on the site, or use \`!accept\`, \`!decline\`, \`!close\`, \`// private note\`.)*`;
  const allowedMentions = ownerMention
    ? { users: [env.DISCORD_OWNER_ID.trim()] }
    : { parse: [] };

  let thread;
  let starterMessageId = null;

  if (isForum) {
    const starterEmbed = buildStarterEmbed({
      code,
      status: 'OPEN',
      name,
      contact,
      project,
      serviceLabel,
      budget,
      timeline,
      details,
      ticketUrl: '',
    });
    thread = await discordFetch(env, `/channels/${parentChannel.id}/threads`, {
      method: 'POST',
      body: {
        name: threadName,
        auto_archive_duration: 10080,
        message: {
          content: notifyLine,
          embeds: [starterEmbed],
          allowed_mentions: allowedMentions,
        },
      },
    });
    starterMessageId = thread.message?.id || thread.id;
  } else {
    // Text channel: create thread first so we already know thread.id + signed web link!
    thread = await discordFetch(env, `/channels/${parentChannel.id}/threads`, {
      method: 'POST',
      body: {
        name: threadName,
        type: 11, // GUILD_PUBLIC_THREAD inside the (private) hiring channel
        auto_archive_duration: 10080,
      },
    });
  }

  const accessKey = await signTicketKey(env.TICKET_SECRET, thread.id);
  const baseHireUrl = (env.SITE_HIRE_URL || '').trim().replace(/\/+$/, '');
  const ticketUrl = baseHireUrl
    ? `${baseHireUrl}/?ticket=${encodeURIComponent(thread.id)}&key=${encodeURIComponent(accessKey)}`
    : '';
  const adminUrl = baseHireUrl ? baseHireUrl.replace(/\/hire$/i, '/adminpanel/') : '';

  const finalEmbed = buildStarterEmbed({
    code,
    status: 'OPEN',
    name,
    contact,
    project,
    serviceLabel,
    budget,
    timeline,
    details,
    ticketUrl,
    adminUrl,
  });

  if (isForum && ticketUrl && starterMessageId) {
    // Patch the forum starter embed to include the signed live ticket URL
    try {
      await discordFetch(env, `/channels/${thread.id}/messages/${starterMessageId}`, {
        method: 'PATCH',
        body: { embeds: [finalEmbed] },
      });
    } catch {}
  } else if (!isForum) {
    await discordFetch(env, `/channels/${thread.id}/messages`, {
      method: 'POST',
      body: {
        content: notifyLine,
        embeds: [finalEmbed],
        allowed_mentions: allowedMentions,
      },
    });
  }

  return jsonResponse({
    ok: true,
    ticket: {
      id: thread.id,
      key: accessKey,
      code,
      status: 'OPEN',
      name,
      contact,
      project,
      service: serviceLabel,
      budget,
      timeline,
      createdAt: new Date().toISOString(),
    },
  }, 201, cors);
}

async function handleGetTicket(request, env, ctx, cors, threadId) {
  const url = new URL(request.url);
  const key = url.searchParams.get('key') || '';
  const isAdmin = verifyAdminAuth(request, env);
  const isClient = !isAdmin && await verifyTicketKey(env, threadId, key);

  if (!isAdmin && !isClient) {
    return jsonResponse({ error: 'Invalid or missing ticket access key.' }, 403, cors);
  }

  const thread = await fetchVerifiedThread(env, threadId);
  const rawMessages = await discordFetch(env, `/channels/${threadId}/messages?limit=100`);
  const parsed = parseThreadTranscript(thread, rawMessages, isAdmin);

  // Keep Discord thread title emoji & starter embed synced if Kerosene used !accept / !close in Discord
  if (parsed.ticket.status !== parsed.headline.status) {
    const syncPromise = syncDiscordThreadStatus(env, thread, parsed, parsed.ticket.status);
    if (ctx?.waitUntil) ctx.waitUntil(syncPromise);
    else await syncPromise;
  }

  const payload = {
    ok: true,
    ticket: parsed.ticket,
    messages: parsed.messages,
  };
  if (isAdmin) {
    payload.clientKey = await signTicketKey(env.TICKET_SECRET, threadId);
    payload.diagnostics = {
      missingMessageContentIntent: parsed.missingMessageContentIntent,
    };
  }
  return jsonResponse(payload, 200, cors);
}

async function handlePostClientMessage(request, env, cors, threadId) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (!checkRateLimit(ip, `msg:${threadId}`, 12, 60 * 1000)) {
    return jsonResponse({ error: 'Sending messages too fast. Give it a few seconds.' }, 429, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400, cors);
  }

  const key = cleanText(body.key, 64);
  if (!(await verifyTicketKey(env, threadId, key))) {
    return jsonResponse({ error: 'Invalid ticket access key.' }, 403, cors);
  }

  const text = cleanText(body.text, 1800);
  if (!text) {
    return jsonResponse({ error: 'Message cannot be empty.' }, 400, cors);
  }

  const thread = await fetchVerifiedThread(env, threadId);
  if (thread.thread_metadata?.locked) {
    return jsonResponse({ error: 'This ticket has been locked/closed. Open a new request if you need more help.' }, 409, cors);
  }

  const headline = parseThreadHeadline(thread.name);
  if (headline.status === 'CLOSED') {
    return jsonResponse({ error: 'This ticket is closed. Feel free to submit a new ticket anytime!' }, 409, cors);
  }

  if (thread.thread_metadata?.archived) {
    try {
      await discordFetch(env, `/channels/${threadId}`, {
        method: 'PATCH',
        body: { archived: false },
      });
    } catch {}
  }

  const authorName = cleanText(body.author, 64) || headline.clientName || 'Client';
  const sent = await discordFetch(env, `/channels/${threadId}/messages`, {
    method: 'POST',
    body: {
      content: `💬 **${authorName}** sent a message:`,
      embeds: [{
        author: { name: `Client · ${authorName}` },
        description: text,
        color: 0x4de8e0,
        footer: { text: 'kero-msg:client' },
        timestamp: new Date().toISOString(),
      }],
      allowed_mentions: { parse: [] },
    },
  });

  return jsonResponse({
    ok: true,
    message: {
      id: sent.id,
      sender: 'client',
      author: authorName,
      text,
      timestamp: sent.timestamp || new Date().toISOString(),
    },
  }, 201, cors);
}

async function handleAdminListTickets(request, env, cors) {
  if (!verifyAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized. Check your Admin Key.' }, 401, cors);
  }

  const parent = await resolveTicketChannel(env);
  const guildId = parent.guild_id;

  const [activeData, archivedData] = await Promise.all([
    guildId
      ? discordFetch(env, `/guilds/${guildId}/threads/active`).catch(() => ({ threads: [] }))
      : Promise.resolve({ threads: [] }),
    discordFetch(env, `/channels/${parent.id}/threads/archived/public?limit=50`).catch(() => ({ threads: [] })),
  ]);

  const byId = new Map();
  for (const t of [...(activeData.threads || []), ...(archivedData.threads || [])]) {
    if (String(t.parent_id) === String(parent.id)) {
      byId.set(t.id, t);
    }
  }

  const sorted = [...byId.values()].sort((a, b) => {
    try {
      const sa = BigInt(a.last_message_id || a.id);
      const sb = BigInt(b.last_message_id || b.id);
      return sa < sb ? 1 : sa > sb ? -1 : 0;
    } catch {
      return 0;
    }
  });

  const tickets = await Promise.all(sorted.map(async t => {
    const h = parseThreadHeadline(t.name);
    const status = t.thread_metadata?.locked && h.status === 'OPEN' ? 'CLOSED' : h.status;
    return {
      id: t.id,
      code: h.code,
      status,
      service: h.service,
      name: h.clientName,
      archived: Boolean(t.thread_metadata?.archived),
      locked: Boolean(t.thread_metadata?.locked),
      messageCount: t.total_message_sent ?? t.message_count ?? 0,
      updatedAt: t.thread_metadata?.archive_timestamp || null,
      clientKey: await signTicketKey(env.TICKET_SECRET, t.id),
    };
  }));

  return jsonResponse({
    ok: true,
    channelName: parent.name || 'hiring-tickets',
    tickets,
  }, 200, cors);
}

async function handleAdminReply(request, env, cors, threadId) {
  if (!verifyAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400, cors);
  }

  const text = cleanText(body.text, 2000);
  if (!text) {
    return jsonResponse({ error: 'Reply cannot be empty.' }, 400, cors);
  }

  const thread = await fetchVerifiedThread(env, threadId);
  if (thread.thread_metadata?.archived) {
    try {
      await discordFetch(env, `/channels/${threadId}`, {
        method: 'PATCH',
        body: { archived: false },
      });
    } catch {}
  }

  const sent = await discordFetch(env, `/channels/${threadId}/messages`, {
    method: 'POST',
    body: {
      embeds: [{
        author: { name: 'Kerosene56 · Owner Reply' },
        description: text,
        color: 0xa970ff,
        footer: { text: 'kero-msg:admin' },
        timestamp: new Date().toISOString(),
      }],
      allowed_mentions: { parse: [] },
    },
  });

  return jsonResponse({
    ok: true,
    message: {
      id: sent.id,
      sender: 'admin',
      author: 'Kerosene56',
      text,
      timestamp: sent.timestamp || new Date().toISOString(),
    },
  }, 201, cors);
}

async function handleAdminUpdateStatus(request, env, cors, threadId) {
  if (!verifyAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400, cors);
  }

  const nextStatus = cleanText(body.status, 16).toUpperCase();
  if (!STATUS_META[nextStatus]) {
    return jsonResponse({ error: 'Invalid status. Use OPEN, ACCEPTED, DECLINED, or CLOSED.' }, 400, cors);
  }
  const note = cleanText(body.note, 500);

  const thread = await fetchVerifiedThread(env, threadId);
  const rawMessages = await discordFetch(env, `/channels/${threadId}/messages?limit=100`);
  const parsed = parseThreadTranscript(thread, rawMessages, true);
  const meta = STATUS_META[nextStatus];

  await syncDiscordThreadStatus(env, thread, parsed, nextStatus);

  const statusLine = note
    ? `${meta.emoji} Ticket marked as **${meta.label}** — ${note}`
    : `${meta.emoji} Ticket marked as **${meta.label}**.`;

  await discordFetch(env, `/channels/${threadId}/messages`, {
    method: 'POST',
    body: {
      embeds: [{
        description: statusLine,
        color: meta.color,
        footer: { text: `kero-status:${meta.label}` },
        timestamp: new Date().toISOString(),
      }],
      allowed_mentions: { parse: [] },
    },
  });

  return jsonResponse({ ok: true, status: nextStatus }, 200, cors);
}

/* ============================================================================
   Twitch Live Status Endpoint (GET /api/twitch/live)
   ============================================================================ */

async function handleTwitchLive(env, cors) {
  const login = (env.TWITCH_LOGIN || 'ttvkerosene56').trim().toLowerCase();
  try {
    const res = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: {
        'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: 'query ($login: String!) { user(login: $login) { login displayName stream { id title viewersCount createdAt game { name } } } }',
        variables: { login },
      }),
    });
    if (!res.ok) {
      return jsonResponse({ ok: false, live: false, channel: login }, 200, cors);
    }
    const payload = await res.json();
    const user = payload?.data?.user;
    const stream = user?.stream || null;
    const body = stream
      ? {
          ok: true,
          live: true,
          channel: user.login || login,
          displayName: user.displayName || login,
          url: `https://twitch.tv/${encodeURIComponent(user.login || login)}`,
          title: stream.title || 'Live on Twitch',
          game: stream.game?.name || '',
          viewers: typeof stream.viewersCount === 'number' ? stream.viewersCount : 0,
          startedAt: stream.createdAt || null,
        }
      : {
          ok: true,
          live: false,
          channel: user?.login || login,
          displayName: user?.displayName || login,
          url: `https://twitch.tv/${encodeURIComponent(user?.login || login)}`,
        };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=45',
        ...cors,
      },
    });
  } catch {
    return jsonResponse({ ok: false, live: false, channel: login }, 200, cors);
  }
}

/* ============================================================================
   YouTube & Twitch Clips Auto-Feed (GET /api/content/feed)
   ============================================================================ */

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function parseYouTubeRss(xml, limit = 4) {
  const items = [];
  const entryRe = /<entry>([\s\S]*?)<\/entry>/g;
  let m;
  while ((m = entryRe.exec(xml)) !== null && items.length < limit) {
    const block = m[1];
    const idMatch = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
    const pubMatch = block.match(/<published>([^<]+)<\/published>/);
    const linkMatch = block.match(/<link[^>]+href="([^"]+)"/);
    const id = idMatch ? idMatch[1].trim() : '';
    if (!id) continue;
    items.push({
      id,
      platform: 'youtube',
      title: decodeXmlEntities(titleMatch ? titleMatch[1].trim() : 'YouTube Video'),
      url: linkMatch ? linkMatch[1] : `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`,
      thumbnail: `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`,
      publishedAt: pubMatch ? pubMatch[1].trim() : null,
    });
  }
  return items;
}

async function handleContentFeed(env, cors) {
  const ytChannelId = (env.YOUTUBE_CHANNEL_ID || 'UCm3jHAXXQIDCvHc-n3QihMw').trim();
  const twitchLogin = (env.TWITCH_LOGIN || 'ttvkerosene56').trim().toLowerCase();

  const [ytResult, clipsResult] = await Promise.allSettled([
    fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(ytChannelId)}`)
      .then(r => (r.ok ? r.text() : ''))
      .then(xml => (xml ? parseYouTubeRss(xml, 4) : [])),
    fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: {
        'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: 'query ($login: String!) { user(login: $login) { clips(first: 4) { edges { node { id slug title viewCount createdAt durationSeconds thumbnailURL url } } } } }',
        variables: { login: twitchLogin },
      }),
    })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        const edges = data?.data?.user?.clips?.edges || [];
        return edges
          .map(e => e?.node)
          .filter(Boolean)
          .map(n => ({
            id: n.id || n.slug,
            platform: 'twitch',
            title: n.title || 'Twitch Clip',
            url: n.url || `https://clips.twitch.tv/${encodeURIComponent(n.slug || '')}`,
            thumbnail: n.thumbnailURL || '',
            views: typeof n.viewCount === 'number' ? n.viewCount : 0,
            duration: typeof n.durationSeconds === 'number' ? Math.round(n.durationSeconds) : 0,
            publishedAt: n.createdAt || null,
          }));
      }),
  ]);

  const youtube = ytResult.status === 'fulfilled' ? ytResult.value : [];
  const clips = clipsResult.status === 'fulfilled' ? clipsResult.value : [];

  return new Response(JSON.stringify({ ok: true, youtube, clips }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      ...cors,
    },
  });
}

/* ============================================================================
   Commission Availability Status (GET /api/availability, POST /api/admin/availability)
   Stored as a single pinned bot embed in #hiring-tickets (footer: kero-config:availability)
   ============================================================================ */

const AVAILABILITY_PRESETS = {
  OPEN: { state: 'OPEN', label: 'Open for Commissions', defaultNote: 'Accepting new servers & commissions', color: 0x7cc70f },
  LIMITED: { state: 'LIMITED', label: 'Limited Slots', defaultNote: 'A couple of slots open this week', color: 0xffcc33 },
  BUSY: { state: 'BUSY', label: 'Commissions Closed', defaultNote: 'Booked right now — still happy to chat for later', color: 0xff4d4d },
};

function parseAvailabilityEmbed(embed) {
  if (!embed || !String(embed.footer?.text || '').startsWith('kero-config:availability')) return null;
  const fieldMap = {};
  for (const f of embed.fields || []) fieldMap[f.name] = f.value;
  const rawState = String(fieldMap['State'] || 'OPEN').trim().toUpperCase();
  const preset = AVAILABILITY_PRESETS[rawState] || AVAILABILITY_PRESETS.OPEN;
  return {
    state: preset.state,
    label: fieldMap['Label'] || preset.label,
    note: embed.description || preset.defaultNote,
    updatedAt: embed.timestamp || null,
  };
}

function buildAvailabilityEmbed(state, note) {
  const preset = AVAILABILITY_PRESETS[state] || AVAILABILITY_PRESETS.OPEN;
  const finalNote = cleanText(note, 140) || preset.defaultNote;
  return {
    title: `Commission Status — ${preset.label}`,
    description: finalNote,
    color: preset.color,
    fields: [
      { name: 'State', value: preset.state, inline: true },
      { name: 'Label', value: preset.label, inline: true },
    ],
    footer: { text: 'kero-config:availability' },
    timestamp: new Date().toISOString(),
  };
}

async function readAvailabilityMessage(env) {
  const parent = await resolveTicketChannel(env, { createIfMissing: false });
  const isConfig = m =>
    m.author?.bot &&
    Array.isArray(m.embeds) &&
    m.embeds[0]?.footer?.text === 'kero-config:availability';
  try {
    const pins = await discordFetch(env, `/channels/${parent.id}/pins`);
    const pinned = (pins || []).find(isConfig);
    if (pinned) return { parent, message: pinned };
  } catch {}
  const msgs = await discordFetch(env, `/channels/${parent.id}/messages?limit=30`);
  const found = (msgs || []).find(isConfig);
  return { parent, message: found || null };
}

async function handleGetAvailability(env, cors) {
  const fallback = {
    ok: true,
    state: 'OPEN',
    label: AVAILABILITY_PRESETS.OPEN.label,
    note: AVAILABILITY_PRESETS.OPEN.defaultNote,
    updatedAt: null,
  };
  if (!env.DISCORD_BOT_TOKEN) {
    return jsonResponse(fallback, 200, cors);
  }
  try {
    const { message } = await readAvailabilityMessage(env);
    const parsed = message ? parseAvailabilityEmbed(message.embeds[0]) : null;
    const payload = parsed ? { ok: true, ...parsed } : fallback;
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=30',
        ...cors,
      },
    });
  } catch {
    return jsonResponse(fallback, 200, cors);
  }
}

async function handleSetAvailability(request, env, cors) {
  if (!verifyAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401, cors);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400, cors);
  }
  const raw = cleanText(body.state, 20).toUpperCase();
  const mapped =
    raw === 'OPEN' || raw === 'AVAILABLE' ? 'OPEN' :
    raw === 'LIMITED' || raw === 'FEW' ? 'LIMITED' :
    raw === 'BUSY' || raw === 'CLOSED' || raw === 'FULL' ? 'BUSY' : '';
  if (!mapped) {
    return jsonResponse({ error: 'Invalid state. Use OPEN, LIMITED, or BUSY.' }, 400, cors);
  }
  const note = cleanText(body.note, 140);
  const embed = buildAvailabilityEmbed(mapped, note);
  const { parent, message } = await readAvailabilityMessage(env);

  if (message) {
    await discordFetch(env, `/channels/${parent.id}/messages/${message.id}`, {
      method: 'PATCH',
      body: { embeds: [embed] },
    });
  } else {
    const created = await discordFetch(env, `/channels/${parent.id}/messages`, {
      method: 'POST',
      body: { embeds: [embed], allowed_mentions: { parse: [] } },
    });
    try {
      await discordFetch(env, `/channels/${parent.id}/pins/${created.id}`, { method: 'PUT' });
    } catch {}
  }

  const parsed = parseAvailabilityEmbed(embed);
  return jsonResponse({ ok: true, ...parsed }, 200, cors);
}

/* ============================================================================
   Public Client Vouches (GET/POST /api/vouches, Admin moderation endpoints)
   Stored in private #hire-vouches channel (auto-created in same guild)
   ============================================================================ */

let cachedVouchesChannel = null;
let cachedVouchesChannelAt = 0;

async function resolveVouchesChannel(env, { createIfMissing = true } = {}) {
  const now = Date.now();
  if (cachedVouchesChannel && now - cachedVouchesChannelAt < 60_000) {
    return cachedVouchesChannel;
  }
  const parent = await resolveTicketChannel(env, { createIfMissing: true });
  const guildId = parent.guild_id;
  const channels = await discordFetch(env, `/guilds/${guildId}/channels`);
  const existing = (channels || []).find(c => c.type === 0 && c.name === 'hire-vouches');
  if (existing) {
    cachedVouchesChannel = existing;
    cachedVouchesChannelAt = now;
    return existing;
  }
  if (!createIfMissing) return null;

  const botMe = await discordFetch(env, '/users/@me');
  const ownerId = (env.DISCORD_OWNER_ID || '').trim();
  const allowBits = String(1024n | 2048n | 8192n | 16384n | 65536n);
  const overwrites = [
    { id: guildId, type: 0, allow: '0', deny: '1024' },
    { id: botMe.id, type: 1, allow: allowBits, deny: '0' },
  ];
  if (/^\d{15,22}$/.test(ownerId)) {
    overwrites.push({ id: ownerId, type: 1, allow: allowBits, deny: '0' });
  }
  const created = await discordFetch(env, `/guilds/${guildId}/channels`, {
    method: 'POST',
    body: {
      name: 'hire-vouches',
      type: 0,
      topic: 'Client vouches submitted from /hire/ (no ticket required). Manage visibility in /adminpanel/.',
      permission_overwrites: overwrites,
    },
  });
  cachedVouchesChannel = created;
  cachedVouchesChannelAt = now;
  return created;
}

function buildVouchEmbed({ author, role, service, rating, quote, visible = true }) {
  const stars = '★'.repeat(rating) + '☆'.repeat(5 - rating);
  const fields = [
    { name: 'Author', value: author, inline: true },
    { name: 'Role / Server', value: role, inline: true },
    { name: 'Rating', value: `${stars} (${rating}/5)`, inline: true },
  ];
  if (service) {
    fields.push({ name: 'Service', value: service, inline: true });
  }
  return {
    author: { name: 'KEROSENE56 · CLIENT VOUCH' },
    description: quote,
    color: visible ? 0xffcc33 : 0x5c5c66,
    fields,
    footer: { text: `kero-vouch:v1|rating=${rating}|visible=${visible ? '1' : '0'}` },
    timestamp: new Date().toISOString(),
  };
}

function parseVouchMessage(msg) {
  const embed = Array.isArray(msg.embeds) ? msg.embeds[0] : null;
  const footer = String(embed?.footer?.text || '');
  if (!msg.author?.bot || !footer.startsWith('kero-vouch:v1|')) return null;
  const meta = {};
  footer.split('|').slice(1).forEach(part => {
    const eq = part.indexOf('=');
    if (eq > 0) meta[part.slice(0, eq)] = part.slice(eq + 1);
  });
  const fieldMap = {};
  for (const f of embed.fields || []) fieldMap[f.name] = f.value;
  const rating = Math.min(5, Math.max(1, parseInt(meta.rating || '5', 10) || 5));
  return {
    id: msg.id,
    author: fieldMap['Author'] || 'Client',
    role: fieldMap['Role / Server'] || '',
    service: fieldMap['Service'] || '',
    rating,
    quote: embed.description || '',
    visible: meta.visible !== '0',
    createdAt: embed.timestamp || msg.timestamp || null,
  };
}

async function handleListVouches(env, cors, includeHidden = false) {
  try {
    const ch = await resolveVouchesChannel(env, { createIfMissing: false });
    if (!ch) {
      return jsonResponse({ ok: true, vouches: [], count: 0, averageRating: 0 }, 200, cors);
    }
    const msgs = await discordFetch(env, `/channels/${ch.id}/messages?limit=50`);
    const all = (msgs || []).map(parseVouchMessage).filter(Boolean);
    const list = includeHidden ? all : all.filter(v => v.visible);
    const count = list.length;
    const averageRating = count
      ? Math.round((list.reduce((s, v) => s + v.rating, 0) / count) * 10) / 10
      : 0;
    return new Response(JSON.stringify({ ok: true, vouches: list, count, averageRating }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': includeHidden ? 'no-store' : 'public, max-age=30',
        ...cors,
      },
    });
  } catch {
    return jsonResponse({ ok: true, vouches: [], count: 0, averageRating: 0 }, 200, cors);
  }
}

async function handleCreateVouch(request, env, cors) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!checkRateLimit(ip, 'vouch', 2, 15 * 60 * 1000)) {
    return jsonResponse({ error: 'Too many vouches submitted recently. Please wait a few minutes.' }, 429, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400, cors);
  }
  if (body.website_url && String(body.website_url).trim() !== '') {
    return jsonResponse({ ok: true, vouch: { id: 'ignored' } }, 201, cors);
  }

  const author = cleanText(body.author, 60);
  const role = cleanText(body.role, 80);
  const service = cleanText(body.service, 48);
  const quote = cleanText(body.quote, 500);
  const rating = Math.min(5, Math.max(1, parseInt(body.rating, 10) || 5));

  if (author.length < 2) {
    return jsonResponse({ error: 'Please enter your name or Discord tag (at least 2 characters).' }, 400, cors);
  }
  if (role.length < 2) {
    return jsonResponse({ error: 'Please enter your server name or role (e.g. Owner @ CrystalPvP).' }, 400, cors);
  }
  if (quote.length < 10) {
    return jsonResponse({ error: 'Please write a short vouch of at least 10 characters.' }, 400, cors);
  }

  const ch = await resolveVouchesChannel(env, { createIfMissing: true });
  const embed = buildVouchEmbed({ author, role, service, rating, quote, visible: true });
  const created = await discordFetch(env, `/channels/${ch.id}/messages`, {
    method: 'POST',
    body: {
      embeds: [embed],
      allowed_mentions: { parse: [] },
    },
  });

  const vouch = parseVouchMessage(created) || {
    id: created.id,
    author,
    role,
    service,
    rating,
    quote,
    visible: true,
    createdAt: new Date().toISOString(),
  };

  return jsonResponse({ ok: true, vouch }, 201, cors);
}

async function handleModerateVouch(request, env, cors, msgId) {
  if (!verifyAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401, cors);
  }
  const ch = await resolveVouchesChannel(env, { createIfMissing: false });
  if (!ch) {
    return jsonResponse({ error: 'Vouches channel not found.' }, 404, cors);
  }
  if (request.method === 'DELETE') {
    await discordFetch(env, `/channels/${ch.id}/messages/${msgId}`, { method: 'DELETE' });
    return jsonResponse({ ok: true, deleted: true }, 200, cors);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400, cors);
  }
  const existing = await discordFetch(env, `/channels/${ch.id}/messages/${msgId}`);
  const parsed = parseVouchMessage(existing);
  if (!parsed) {
    return jsonResponse({ error: 'Vouch not found.' }, 404, cors);
  }
  const nextVisible = Boolean(body.visible);
  const embed = buildVouchEmbed({ ...parsed, visible: nextVisible });
  await discordFetch(env, `/channels/${ch.id}/messages/${msgId}`, {
    method: 'PATCH',
    body: { embeds: [embed] },
  });
  return jsonResponse({ ok: true, vouch: { ...parsed, visible: nextVisible } }, 200, cors);
}

/* ============================================================================
   Optional Discord Slash Commands (/ticket accept | decline | close | reopen)
   ============================================================================ */

async function verifyDiscordSignature(request, publicKeyHex, rawBody) {
  const sigHex = request.headers.get('X-Signature-Ed25519') || '';
  const timestamp = request.headers.get('X-Signature-Timestamp') || '';
  const pubBytes = hexDecode(publicKeyHex);
  const sigBytes = hexDecode(sigHex);
  if (!pubBytes || !sigBytes || !timestamp) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    pubBytes,
    { name: 'Ed25519' },
    false,
    ['verify']
  );
  const payload = new TextEncoder().encode(timestamp + rawBody);
  return crypto.subtle.verify('Ed25519', key, sigBytes, payload);
}

async function handleDiscordInteraction(request, env, ctx) {
  if (!env.DISCORD_PUBLIC_KEY) {
    return jsonResponse({ error: 'DISCORD_PUBLIC_KEY not configured.' }, 501);
  }
  const rawBody = await request.text();
  const valid = await verifyDiscordSignature(request, env.DISCORD_PUBLIC_KEY.trim(), rawBody).catch(() => false);
  if (!valid) {
    return new Response('Invalid request signature', { status: 401 });
  }

  const interaction = JSON.parse(rawBody);
  // Type 1: PING
  if (interaction.type === 1) {
    return jsonResponse({ type: 1 });
  }

  // Type 2: APPLICATION_COMMAND (/ticket <subcommand>)
  if (interaction.type === 2 && interaction.data?.name === 'ticket') {
    const channelId = interaction.channel_id;
    const sub = interaction.data.options?.[0];
    const subName = sub?.name || '';
    const noteOpt = sub?.options?.find(o => o.name === 'note')?.value || '';

    const map = { accept: 'ACCEPTED', decline: 'DECLINED', close: 'CLOSED', reopen: 'OPEN' };
    const nextStatus = map[subName];
    if (!nextStatus) {
      return jsonResponse({
        type: 4,
        data: { content: 'Unknown subcommand.', flags: 64 },
      });
    }

    let thread;
    try {
      thread = await fetchVerifiedThread(env, channelId);
    } catch {
      return jsonResponse({
        type: 4,
        data: { content: 'Run `/ticket` inside a hiring ticket thread.', flags: 64 },
      });
    }

    const meta = STATUS_META[nextStatus];
    const note = cleanText(noteOpt, 500);
    const statusLine = note
      ? `${meta.emoji} Ticket marked as **${meta.label}** — ${note}`
      : `${meta.emoji} Ticket marked as **${meta.label}**.`;

    const bgWork = (async () => {
      const rawMessages = await discordFetch(env, `/channels/${channelId}/messages?limit=100`);
      const parsed = parseThreadTranscript(thread, rawMessages, true);
      await syncDiscordThreadStatus(env, thread, parsed, nextStatus);
    })();
    if (ctx?.waitUntil) ctx.waitUntil(bgWork);
    else await bgWork;

    return jsonResponse({
      type: 4,
      data: {
        embeds: [{
          description: statusLine,
          color: meta.color,
          footer: { text: `kero-status:${meta.label}` },
          timestamp: new Date().toISOString(),
        }],
      },
    });
  }

  return jsonResponse({ type: 4, data: { content: 'Unsupported interaction.', flags: 64 } });
}

async function handleRegisterSlashCommands(request, env, cors) {
  if (!verifyAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401, cors);
  }
  if (!env.DISCORD_APP_ID) {
    return jsonResponse({ error: 'Set DISCORD_APP_ID on the Worker first to register slash commands.' }, 400, cors);
  }
  const commands = [
    {
      name: 'ticket',
      description: 'Update the status of a Kerosene56 hiring ticket thread',
      options: ['accept', 'decline', 'close', 'reopen'].map(action => ({
        type: 1,
        name: action,
        description: `Mark this hiring ticket as ${action.toUpperCase()}`,
        options: [
          {
            type: 3,
            name: 'note',
            description: 'Optional note visible to the client on the ticket page',
            required: false,
          },
        ],
      })),
    },
  ];
  const registered = await discordFetch(env, `/applications/${env.DISCORD_APP_ID.trim()}/commands`, {
    method: 'PUT',
    body: commands,
  });
  return jsonResponse({ ok: true, registered }, 200, cors);
}

/* ============================================================================
   Worker Entrypoint
   ============================================================================ */

export default {
  async fetch(request, env, ctx) {
    const cors = getCorsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (request.method === 'GET' && (path === '/' || path === '/api/health')) {
        const hasSecrets = Boolean(env.DISCORD_BOT_TOKEN && env.TICKET_SECRET);
        if (!hasSecrets) {
          return jsonResponse({
            ok: true,
            service: 'kerosene56-hire-relay',
            configured: false,
            reason: 'missing_secrets',
            adminEnabled: Boolean(env.ADMIN_KEY),
          }, 200, cors);
        }
        if (/^\d{15,22}$/.test(String(env.DISCORD_CHANNEL_ID || '').trim())) {
          return jsonResponse({
            ok: true,
            service: 'kerosene56-hire-relay',
            configured: true,
            channelName: cachedTicketChannel?.name || 'hiring-tickets',
            adminEnabled: Boolean(env.ADMIN_KEY),
          }, 200, cors);
        }
        try {
          const ch = await resolveTicketChannel(env, { createIfMissing: true });
          return jsonResponse({
            ok: true,
            service: 'kerosene56-hire-relay',
            configured: true,
            channelName: ch.name || 'hiring-tickets',
            adminEnabled: Boolean(env.ADMIN_KEY),
          }, 200, cors);
        } catch (e) {
          return jsonResponse({
            ok: true,
            service: 'kerosene56-hire-relay',
            configured: false,
            reason: e.code || 'channel_unavailable',
            detail: e.message,
            adminEnabled: Boolean(env.ADMIN_KEY),
          }, 200, cors);
        }
      }

      if (path === '/api/twitch/live' && request.method === 'GET') {
        return await handleTwitchLive(env, cors);
      }

      if (path === '/api/content/feed' && request.method === 'GET') {
        return await handleContentFeed(env, cors);
      }

      if (path === '/api/availability' && request.method === 'GET') {
        return await handleGetAvailability(env, cors);
      }

      if (path === '/api/discord/interactions' && request.method === 'POST') {
        return await handleDiscordInteraction(request, env, ctx);
      }

      if (!env.DISCORD_BOT_TOKEN || !env.TICKET_SECRET) {
        return jsonResponse({
          error: 'Worker secrets (DISCORD_BOT_TOKEN, TICKET_SECRET) are not configured yet.',
        }, 503, cors);
      }

      if (path === '/api/vouches' && request.method === 'GET') {
        return await handleListVouches(env, cors, false);
      }

      if (path === '/api/vouches' && request.method === 'POST') {
        return await handleCreateVouch(request, env, cors);
      }

      if (path === '/api/admin/availability' && (request.method === 'POST' || request.method === 'PATCH')) {
        return await handleSetAvailability(request, env, cors);
      }

      if (path === '/api/admin/vouches' && request.method === 'GET') {
        if (!verifyAdminAuth(request, env)) {
          return jsonResponse({ error: 'Unauthorized.' }, 401, cors);
        }
        return await handleListVouches(env, cors, true);
      }

      const adminVouchMatch = path.match(/^\/api\/admin\/vouches\/(\d{15,22})$/);
      if (adminVouchMatch && (request.method === 'PATCH' || request.method === 'DELETE')) {
        return await handleModerateVouch(request, env, cors, adminVouchMatch[1]);
      }

      if (path === '/api/tickets' && request.method === 'POST') {
        return await handleCreateTicket(request, env, cors);
      }

      const ticketMatch = path.match(/^\/api\/tickets\/(\d{15,22})$/);
      if (ticketMatch && request.method === 'GET') {
        return await handleGetTicket(request, env, ctx, cors, ticketMatch[1]);
      }

      const msgMatch = path.match(/^\/api\/tickets\/(\d{15,22})\/messages$/);
      if (msgMatch && request.method === 'POST') {
        return await handlePostClientMessage(request, env, cors, msgMatch[1]);
      }

      if (path === '/api/admin/tickets' && request.method === 'GET') {
        return await handleAdminListTickets(request, env, cors);
      }

      const adminTicketMatch = path.match(/^\/api\/admin\/tickets\/(\d{15,22})$/);
      if (adminTicketMatch && request.method === 'GET') {
        return await handleGetTicket(request, env, ctx, cors, adminTicketMatch[1]);
      }

      const adminReplyMatch = path.match(/^\/api\/admin\/tickets\/(\d{15,22})\/reply$/);
      if (adminReplyMatch && request.method === 'POST') {
        return await handleAdminReply(request, env, cors, adminReplyMatch[1]);
      }

      const adminStatusMatch = path.match(/^\/api\/admin\/tickets\/(\d{15,22})\/status$/);
      if (adminStatusMatch && (request.method === 'POST' || request.method === 'PATCH')) {
        return await handleAdminUpdateStatus(request, env, cors, adminStatusMatch[1]);
      }

      if (path === '/api/admin/register-commands' && request.method === 'POST') {
        return await handleRegisterSlashCommands(request, env, cors);
      }

      return jsonResponse({ error: 'Endpoint not found.' }, 404, cors);
    } catch (err) {
      const status = err.status >= 400 && err.status < 600 ? err.status : 500;
      return jsonResponse({
        error: status === 404 ? 'Ticket not found.' : (err.message || 'Unexpected relay error.'),
      }, status, cors);
    }
  },
};
