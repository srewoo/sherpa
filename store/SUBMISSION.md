# Submitting Sherpa to the Chrome Web Store

## Build the artifact

```bash
npm test          # gates: unit tests, the eval gate, perf budgets
npm run build     # → dist/, verifies the bundle, writes artifacts/sherpa-<version>.zip
```

`npm run build` refuses to produce a package that would be broken on install: it
runs `verify-bundle.mjs` first, which checks the CSP still allows WebAssembly,
that the ONNX runtime and model weights actually ship, and that nothing will be
fetched from a CDN at runtime. Those three are invisible to unit tests and fatal
in the browser.

Upload `artifacts/sherpa-<version>.zip` at
<https://chrome.google.com/webstore/devconsole>.

## Before you upload

- [ ] Bump `version` in `package.json` — the manifest reads it, and the store
      rejects a re-upload of an existing version.
- [ ] Load `dist/` unpacked and do one real crawl end to end. The package can be
      structurally valid and still not work.
- [ ] Capture screenshots (see below).
- [ ] Host `PRIVACY.md` at a public URL and have it ready for the listing.

## Listing content

All the copy is in [`listing.md`](./listing.md): name, summary, description,
single-purpose statement, per-permission justifications, and the data-usage
declarations.

## Graphic assets

```bash
npm run assets                # promo tiles + extension icons, from SVG
npm run capture:screenshots   # preview renders of the design mockups (NOT uploadable)
npm run shots:fit             # pads real captures to the exact store size
```

**Generated for you** — these are artwork, so they're produced from
`store/assets/*.svg` using the product's own mark and palette:

| Asset | File | Spec |
|---|---|---|
| Small promo tile | `store/assets/promo-small-440x280.png` | 440×280 |
| Marquee promo tile | `store/assets/promo-marquee-1400x560.png` | 1400×560 |
| Store icon | `public/icons/icon-128.png` (in the package) | 128×128 |

Edit the `.svg` and re-run `npm run assets` to change them.

**Screenshots you have to take.** Required, 1–5 at exactly 1280×800 or 640×400.
The submission assets are deliberately *not* generated: the store requires
screenshots to show real functionality, and anything rendered from this repo
without a live index shows mocked content — a fabricated product image.

Capture from the extension you have loaded, against a real index. Order and
captions are in [`listing.md`](./listing.md#screenshot-order-and-captions):

1. The side panel with a real answer, its numbered citations and source cards.
2. Crawl setup showing the scope estimate — pages, duration, disk.
3. The index list with a couple of indexed sites.
4. The unanswered questions page.
5. The panel refusing a question the index cannot answer.

On macOS, `⌘⇧4` then `Space` captures a single window cleanly. Drop the PNGs in
`store/screenshots/raw/` and run `npm run shots:fit` — it pads each one onto a
1280×800 canvas in the product's paper colour, never stretching or cropping, so
the pixels stay exactly what was on screen. Fitted captures land in
`store/screenshots/`, which is what you upload.

**Previews, to plan the listing.** `npm run capture:screenshots` renders the five
surfaces from the `design/` mockups at 1280×800 into
`store/screenshots/preview/`. Use them to settle which screens to show, in what
order, with what captions — before you spend time capturing and re-capturing.

They are **not uploadable**. The content is invented (a `northwind`/`acme.test`
help centre, a fabricated conversation), so they misrepresent the product to
anyone reading the listing and risk rejection when a reviewer compares them to
the installed extension. The separate folder is the safeguard: previews can never
be confused with the fitted captures in `store/screenshots/`.

Rendering is offline and deterministic — it uses your local Chrome (override with
`CHROME_BIN`) and the Inter woff2 already bundled in `public/fonts/`, and never
modifies `design/`.

**One caveat on the previews.** They render the *mockups*, not the live React. The
mockups are documented as a visual reference that the implementation has moved
past (`design/README.md`), so treat any divergence from the running extension as
stale documentation, not as a product bug — and never as a reason to skip the
real capture.

> `store/` and `design/` are both in `.gitignore`, so none of this — listing copy,
> promo tiles, previews — is version-controlled. Back it up outside the repo
> before you rely on it for a submission.

## What review will likely ask about

Three things in this extension attract scrutiny. Better to have the answers
ready than to be surprised.

**Broad optional host permissions.** The manifest requests
`optional_host_permissions` for `http://*/*` and `https://*/*`, which looks
alarming in isolation. The mitigating fact — and it is a real one — is that
none of it is granted at install. Access is requested per-site through
`chrome.permissions.request()` at the moment the user starts a crawl, so a user
who indexes one docs site has granted access to exactly that site. This is
`src/permissions/host.ts`, and it is the reason the install prompt is minimal.

There is a second, smaller use of the same declaration: the API origin of the AI
provider a user configures under "Bring your own key" — one of
`api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com`.
An extension fetch to an origin it holds no grant for is an ordinary
cross-origin request and dies on CORS, so BYOK needs the grant to work at all.
It is requested from a button in Settings, only if the user opts into that
feature, which is off by default. These three origins were briefly declared as
*required* `host_permissions`; that was wrong — it made every installer accept
access to three AI providers for a feature most never enable — and they are
requested at runtime instead. Nothing is granted at install.

If review asks why the patterns are wildcards rather than a fixed list: Chrome
validates a requested pattern against a *single* declared pattern rather than
the union of them, so a per-site request can only be made if a pattern
containing it is declared. The crawl host is chosen by the user at runtime and
cannot be enumerated in advance.

**Crawling behaviour.** Sherpa fetches many pages from one host. It honours
`robots.txt` including `Crawl-delay`, respects `noindex` and `X-Robots-Tag`,
defaults to one request per second, backs off on 429/503, and stops after
repeated failures. Point at `src/crawl/engine.ts` if asked.

**The package is ~83 MB zipped.** That is the embedding model and the ONNX
runtime. Check the figure `npm run build` prints rather than quoting this one.
The trade is deliberate: bundling them is what lets
the extension execute no remote code and send no data anywhere, which is the whole
privacy claim. Say so plainly — it turns the size from a red flag into the reason
for the design.

## Unresolved before public distribution

The PRD (§8.4) flags this and it is still open: **the legal position on crawling
third-party help sites has not had a proper review.** Local-only storage,
single-user scope and honouring robots.txt make it defensible, but "defensible"
is not "cleared". Crawling first-party or internal documentation is unambiguous.

If that review has not happened, consider publishing **unlisted** first, or
limiting the initial audience to internal use, rather than making it publicly
installable.
