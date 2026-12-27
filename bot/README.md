# Kerosene56 Discord Gateway Bot

Keeps **Kerosene Helper Bot** showing **Online** in Discord and executes `!accept`, `!decline`, `!close`, `!reopen`, `!ping`, and `!help` immediately inside `#hiring-tickets` threads.

Zero external dependencies — runs on Node.js 22+ (including `bot-hosting.cloud`).

## Environment Variables

| Variable | Required | Value |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | Yes | Your Discord bot token |
| `ADMIN_KEY` | Yes | Same `ADMIN_KEY` secret set on the Cloudflare Worker |
| `RELAY_URL` | No | Defaults to `https://kerosene56-hire-relay.kerosene56.workers.dev` |
| `SITE_URL` | No | Defaults to `https://ttvkerosene56.github.io` |

## Run Locally or on bot-hosting.cloud

1. Upload `bot/index.js` and `bot/package.json` to your Node.js 22 server (or point your host at the `bot/` directory).
2. Set `DISCORD_BOT_TOKEN` and `ADMIN_KEY` in the server's environment variables.
3. Start with `node index.js` (or `npm start`).
