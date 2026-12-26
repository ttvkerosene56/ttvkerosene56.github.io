# Kerosene56 Hiring Relay (Cloudflare Worker + Discord Bot)

Zero-dependency Cloudflare Worker that connects the static `/hire/` page on GitHub Pages with a private Discord channel (`#hiring-tickets`).

No external database or 24/7 VPS is needed:
- Each hiring request opens a dedicated **Discord Thread** (works with both **Forum** and **Text** channels) and pings you.
- Any normal message you type inside that Discord thread appears live in the client's web ticket chat (`/hire/?ticket=...&key=...`).
- Start a message with `//` in Discord (e.g. `// check schedule`) to leave a **private staff note** hidden from the client.
- Type `!accept`, `!decline`, `!close`, or `!reopen` (optionally followed by a reply, e.g. `!accept Sounds great, let's build it!`) in the thread to update the ticket status badge on both Discord and the website.
- You can also log into the **Web Admin Console** directly on `/hire/#admin` using your `ADMIN_KEY` to browse all tickets, filter by status, change status, and reply from the browser.

---

## 1. Create the Discord Bot (2 minutes)

1. Open [Discord Developer Portal](https://discord.com/developers/applications) and click **New Application** (e.g. `Kerosene56 Hire Relay`).
2. Go to the **Bot** tab:
   - Click **Reset Token** and copy your **Bot Token** (`DISCORD_BOT_TOKEN`).
   - Scroll down to **Privileged Gateway Intents** and toggle **Message Content Intent → ON** (required so the Worker can read replies you type directly inside ticket threads), then click **Save Changes**.
3. Go to **OAuth2 → URL Generator**:
   - Scopes: check `bot` (and `applications.commands` if you want `/ticket` slash commands).
   - Bot Permissions: check **View Channels**, **Send Messages**, **Send Messages in Threads**, **Create Public Threads**, **Manage Threads**, **Embed Links**, and **Read Message History**.
   - Open the generated invite URL and add the bot to your Discord server.
4. Create a private **Forum** or **Text** channel (e.g. `#hiring-tickets`) visible only to you and the bot.
   - Right-click the channel → **Copy Channel ID** (`DISCORD_CHANNEL_ID`). *(Enable Developer Mode in Discord Settings → Advanced if you don't see Copy ID.)*
   - Optional: right-click your own Discord profile → **Copy User ID** (`DISCORD_OWNER_ID`) so new tickets `@ping` you.

---

## 2. Deploy the Free Cloudflare Worker (2 minutes)

### Option A — Paste in Cloudflare Dashboard (No CLI needed)
1. Go to [dash.cloudflare.com](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Create Worker**.
2. Name it `kerosene56-hire-relay` and click **Deploy**, then click **Edit code**.
3. Replace the editor contents with [`src/index.js`](./src/index.js) and click **Deploy**.
4. Go to the Worker's **Settings → Variables and Secrets** and add:
   - `DISCORD_BOT_TOKEN` *(Secret)* — your Discord Bot Token
   - `DISCORD_CHANNEL_ID` *(Secret)* — your `#hiring-tickets` channel ID
   - `TICKET_SECRET` *(Secret)* — any long random string (signs client ticket links)
   - `ADMIN_KEY` *(Secret)* — password you'll use to sign into `/hire/#admin`
   - `DISCORD_OWNER_ID` *(Text, optional)* — your Discord user ID for `@pings`
   - `SITE_HIRE_URL` *(Text)* — `https://ttvkerosene56.github.io/ttvkerosene56/hire`
5. Copy your Worker URL (e.g. `https://kerosene56-hire-relay.<your-subdomain>.workers.dev`) and set `DEFAULT_RELAY_URL` at the top of [`../hire/hire.js`](../hire/hire.js).

### Option B — Deploy via Wrangler CLI
```sh
cd worker
npx wrangler login
npx wrangler secret put DISCORD_BOT_TOKEN
npx wrangler secret put DISCORD_CHANNEL_ID
npx wrangler secret put TICKET_SECRET
npx wrangler secret put ADMIN_KEY
npx wrangler secret put DISCORD_OWNER_ID
npx wrangler deploy
```
