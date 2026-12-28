# Chrome Web Store listing

Copy for the Developer Dashboard. Paste each field verbatim; the permission
justifications in particular are what reviewers read, and vague ones get
rejected.

---

## Store listing tab

**Name** (45 max)

```
Sherpa — Local Help Search
```

**Summary** (132 max — must match `manifest.description`)

```
Crawl a documentation site, index it entirely in your browser, and answer questions from that index — no servers, no per-query cost.
```

**Category:** Productivity
**Language:** English (United States)

**Description**

```
Sherpa turns any help centre or documentation site into a searchable, question-answering index that lives entirely on your computer.

Point it at a docs site. It crawls the pages you can already see, builds a search index in your browser, and answers questions from that index — with a citation on every answer, linked to the exact passage.

WHY IT IS DIFFERENT

• Nothing leaves your machine. The embedding model and its runtime are bundled inside the extension, so even the first index needs no download. No server, no account, no telemetry, no per-query cost.

• It reaches pages other AI tools cannot. Sherpa crawls as you, reusing your existing browser session, so an internal wiki or a customer-gated help centre works the same as a public one. Your credentials are never seen or stored.

• Answers are grounded, or it says so. Every answer comes from the pages it indexed. When the index does not cover your question, Sherpa tells you and shows the nearest pages instead of guessing.

HOW IT WORKS

1. Open the side panel and choose a site to index.
2. Sherpa shows how many pages are in scope, how long it will take and how much disk it needs — before it fetches anything.
3. It crawls politely: honouring robots.txt and Crawl-delay, one request per second by default, resumable if you close the browser.
4. Ask questions. Answers stream in with numbered citations you can click through to the source passage.

FEATURES

• Answers with citations, and a "copy answer with citations" button for pasting into a ticket reply
• Multiple indexed sites with a switcher, and saved conversation history
• Incremental refresh — only changed pages are re-fetched and re-indexed
• Ask while it is still indexing: the first pages are searchable within seconds
• A list of the questions your docs could not answer, exportable as CSV or Markdown
• Share an index as a file, so a colleague can skip the crawl
• Three answer modes: search results (no model, works everywhere), Chrome's built-in Gemini Nano, or your own API key
• One-click delete of everything Sherpa has stored

PRIVACY

Sherpa has no backend. The only network traffic is fetching the site you asked it to crawl. There is no analytics, no accounts, and no data collection of any kind.

The single exception is opt-in: if you configure your own API key for answering, your question, the site name and the retrieved passages go to that provider. The interface says so before you enable it, and it is off by default.
```

---

## Privacy practices tab

**Single purpose**

```
Sherpa indexes a documentation site the user selects and answers their questions from that index, entirely on the user's device.
```

**Permission justifications**

| Permission | Justification to paste |
|---|---|
| `storage` | Stores the user's settings — which site is active, the answering mode, and the refusal threshold. No user content and no identifiers. |
| `unlimitedStorage` | A single indexed documentation site produces roughly 50 MB of page text and vectors in IndexedDB, which exceeds the default quota. The index is the product; without this the extension cannot hold one. |
| `sidePanel` | The entire user interface is a Chrome side panel, so it stays open while the user reads the documentation they are asking about. |
| `offscreen` | Crawling and embedding take far longer than the 30-second MV3 service worker lifetime. The offscreen document hosts the crawl loop and the on-device model so long work is not killed mid-way. |
| `scripting` | Some documentation sites render their content with JavaScript, so a plain fetch returns an empty shell. When that is detected, the page is opened in a background tab and `document.documentElement.outerHTML` is read from it so the real text can be indexed. Used only on the site the user chose to crawl. |
| `alarms` | Wakes the extension periodically to check whether any indexed site is older than the user's chosen refresh cadence (30 days by default, changeable, and switchable off in Settings). The alarm carries no data and only ever triggers a refresh of a site the user already indexed. |
| `idle` | A scheduled refresh only starts once the machine has been idle for five minutes, and stops as soon as the user returns, so background indexing never competes with them for CPU or network. Reports only idle/active/locked state — no activity is recorded or stored. |
| `optional_host_permissions` (`http://*/*`, `https://*/*`) | Sherpa holds **no host access at install**. Both patterns are declared only so a narrow grant can be requested later, and every grant is for one specific origin. Two cases, both user-initiated: (1) the documentation site the user chooses to index — Sherpa must read its pages to build the local index, and asks at the moment the user starts that crawl; (2) the API of the AI provider the user configures under "Bring your own key" — one of `api.openai.com`, `api.anthropic.com` or `generativelanguage.googleapis.com`, requested from a button in Settings only if the user opts into that feature, which is off by default. The wildcards are required because Chrome validates a requested pattern against a single declared pattern rather than a union of them; the extension never requests or receives access to `*/*` itself. No host access is used for anything else, and none is retained for sites the user has not indexed. |

**Are you using remote code?**

```
No. All JavaScript and WebAssembly is included in the package. The ONNX runtime
and the embedding model weights are bundled rather than fetched from a CDN,
specifically so that no remote code is executed and no data leaves the device.
```

**Data usage — declare the following**

Sherpa collects **none** of the listed categories. Tick nothing, and confirm all three certifications:

- ✅ I do not sell or transfer user data to third parties, outside of the approved use cases
- ✅ I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- ✅ I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL** — required. Host `store/PRIVACY.md` somewhere public and
link it. It must be reachable without logging in.

---

## Assets

| Asset | Spec | Status |
|---|---|---|
| Store icon | 128×128 | ✅ `public/icons/icon-128.png`, also inside the package |
| Small promo tile | 440×280 | ✅ `store/assets/promo-small-440x280.png` (`npm run assets`) |
| Marquee promo tile | 1400×560 | ✅ `store/assets/promo-marquee-1400x560.png` (`npm run assets`) |
| Screenshots (1–5) | 1280×800 or 640×400 | ⛔ **You must capture these** — see SUBMISSION.md |
| Screenshot previews | 1280×800 | ⚠️ `store/screenshots/preview/` (`npm run capture:screenshots`) — mocked content, **not uploadable** |

Screenshots have to show the real running extension. Do not mock them up: the
store requires them to represent actual functionality, and a reviewer comparing
them against the installed extension is routine. `npm run shots:fit` handles the
exact-dimension requirement for you once you've captured them.

`npm run capture:screenshots` renders the `design/` mockups at the exact store
size so you can settle order and captions before capturing. Those go to
`store/screenshots/preview/`, a separate folder from the fitted real captures, and
they show an invented `acme.test` help centre — useful for a design review or a
deck, never for the listing.

### Screenshot order and captions

Upload in this order. The answer goes first because it is the only screen that
shows what the product *is*; everything else is setup for it. The refusal goes
last because it reads as a weakness in a feature list and as the whole point once
you've seen an answer — an index that declines to guess is the differentiator
against every "AI search" box.

| # | Surface | Caption |
|---|---|---|
| 1 | Side panel, answer with citations | Answers from your own documentation, with every claim cited to the page it came from. |
| 2 | Crawl setup, scope estimate | Point it at a docs site. It estimates pages, time and disk before it starts. |
| 3 | Index list | Several sites indexed side by side, each refreshable on its own. |
| 4 | Unanswered questions | See what people asked that your documentation could not answer. |
| 5 | Panel refusal | When the answer is not in the index, it says so instead of guessing. |

These captions are duplicated in `scripts/capture-screenshots.mjs` so the preview
filenames and the listing stay in step. Change one, change the other.
