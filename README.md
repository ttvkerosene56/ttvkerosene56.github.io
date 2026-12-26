## Kerosene56

Hi! I'm Kerosene 56, but you can call me Kerosene or Kero for short! I make streams and content on Minecraft PvP and Survival, I also own Letwyn Events!

This repo is my personal portfolio website.

### Pages

| File | What it is |
| --- | --- |
| `index.html` | Main portfolio: hero, current experience, content links, about, contact |
| `experiences/` | Full list of past roles and communities |
| `hire/` | Hire Me page: services, live hiring ticket chat, and Web Admin Console (`#admin`) |
| `worker/` | Zero-dependency Cloudflare Worker that bridges `/hire/` tickets two-way with Discord threads |
| `styles.css` | Shared styles across pages (self-hosted Silkscreen + Press Start 2P fonts) |
| `main.js` | Shared interactions: mobile menu, copy Discord tag, scroll reveal, scroll-spy nav, rubber-band overscroll, 3D skin viewer |
| `img/` | Logos, Minecraft skin renders, hero artwork |
| `fonts/` | Self-hosted pixel fonts (with their OFL licenses) |

### Run locally

No build step needed. Either open `index.html` directly, or serve the folder:

```sh
python -m http.server 8000
# then open http://localhost:8000
```

### Editing tips

- **Add a past experience:** copy an `<article class="panel xp-card">` block in `experiences.html` (there is a commented template at the top of the grid) and change the title, role, logo path, and description.
- **Colors:** all theme colors live in `:root` at the top of `styles.css` (`--red`, `--cyan`, `--gold`, `--purple`, ...).
- **Animations:** everything respects `prefers-reduced-motion`.
- **Fonts:** pixel fonts are self-hosted from `fonts/`; there are no external font requests.
