# Changelog

All notable changes to the Multiscraper project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-11-17

Minor bump, not a patch: the interceptor now loads from the manifest as a
MAIN-world content script at `document_start`, which changes how the extension
attaches to a page, and the legacy `/api/v1` path is no longer part of a scrape
at all.

### Fixed
- **`Instagram request failed: HTTP 404`** ([`extension/platforms/instagram.js`](file:///d:/dev/Multiscraper/extension/platforms/instagram.js), [`extension/inject.js`](file:///d:/dev/Multiscraper/extension/inject.js), [`extension/manifest.json`](file:///d:/dev/Multiscraper/extension/manifest.json)). Scroll-and-capture came back empty, and the scrape then fell through to the legacy `/api/v1` path, which now answers **404** on every endpoint it uses — `users/web_profile_info`, `web/search/topsearch` and `feed/user` alike. So the one message the user got named a dead fallback instead of the real failure. Four changes, each of which makes capture survive a different way Instagram can break it:
  - **The interceptor now loads at `document_start` in the MAIN world**, declared in the manifest instead of injected by `<script>` tag at `document_idle`. It is patched in before Instagram's own bundle makes its first request. Because the content script only starts listening at `document_idle`, [`inject.js`](file:///d:/dev/Multiscraper/extension/inject.js) keeps a replay buffer and re-sends it when the content script pings `__ms: "ready"` — otherwise the first page of posts, fetched during page load, was captured and then thrown away.
  - **The URL filter is no longer pinned to one path.** Instagram has moved the profile grid between `/graphql/query`, `/api/graphql/` and `/api/v1/feed/user/`; matching one of them is how capture stops working with no error anywhere. The filter is wide, and a cheap body check (`"edges"` / `"items"`) keeps unrelated traffic out of the buffer.
  - **Streamed replies are parsed.** Meta sends some GraphQL responses as several newline-delimited JSON objects (`@defer`); `JSON.parse()` on the whole body throws, and a full page of posts was dropped silently.
  - **The posts the page already loaded are read from its preloaded JSON.** Relay leaves the first batch in the document's `script[type="application/json"]` blobs, wrapped several levels deep in its cache envelope. `itemsFromCapture()` now matches a connection by shape at any depth rather than at a fixed path, so the same parser reads both captured responses and the page's own payload. This is the one source no endpoint change can take away.
- **The capture buffer is no longer flushed when a scrape starts.** The first page of posts is fetched when the profile loads, long before the popup is opened; discarding it meant an already-scrolled profile yielded nothing. Captures are tagged with the page they were recorded on, so a response from a previously-viewed profile still cannot leak into the export.
- **Scrolling steps down the page** (a screen and a half at a time, jumping to the bottom only when a round brings nothing new) instead of always teleporting to `scrollHeight`, which does not reliably trip Instagram's "load more" sentinel.

### Changed
- **The legacy `/api/v1` path is no longer wired into `scrape()`.** It is kept, with its tests, for the day Instagram restores those endpoints, but running it could only replace a real explanation with a status code. When nothing can be read, the error now says what to do — reload the profile, let the grid appear, run the export again — and reports how many feed responses Instagram actually sent, which is the difference between "the page made no request we could read" and "it did, and the format changed again".
- **A short export is flagged.** If fewer posts come back than the profile's own post count, the result carries a warning instead of looking complete.

### Added
- [`tests/test-intercept.js`](file:///d:/dev/Multiscraper/tests/test-intercept.js): covers [`inject.js`](file:///d:/dev/Multiscraper/extension/inject.js) directly — the URL gate across all three endpoints Instagram has used, the body gate, multi-chunk streamed replies, and the ready/replay handshake.
- [`tests/test-capture.js`](file:///d:/dev/Multiscraper/tests/test-capture.js): reading posts out of Relay's preloaded JSON with no network capture at all, keeping captures from before the scrape started, dropping captures recorded on another profile, the short-export warning, and the no-posts error (asserted *not* to mention an HTTP status).

## [0.4.0] - 2026-09-21

Version bump only — no code changes since 0.3.3. The minor bump marks the
Instagram rewrite in 0.3.3 as the new baseline: it changed how the extension
works from the user's point of view (the profile tab must be open and is
auto-scrolled, rather than posts being fetched silently in the background),
which is more than a patch-level change. Confirmed working against a live
profile before tagging.

## [0.3.3] - 2026-09-21

### Changed
- **Instagram now uses scroll-and-capture instead of direct API calls** ([`extension/platforms/instagram.js`](file:///d:/dev/Multiscraper/extension/platforms/instagram.js)). Instagram blocked the `/api/v1` endpoints this adapter was built on — verified from inside a live logged-in tab: `web_profile_info` answers **429** on the very first call, and `feed/user` answers **200 with an HTML block page**. No amount of backoff fixes that. The profile page itself pages posts with `POST /graphql/query`, and replaying that by hand returns **403** without the page's full session parameters. So Instagram now does what TikTok already did: auto-scroll the profile and harvest the page's own responses through [`inject.js`](file:///d:/dev/Multiscraper/extension/inject.js). The extension sends no request of its own, so there is nothing to fingerprint or throttle.
  - The GraphQL connection is matched by **shape**, not by name (`xdt_api__v1__feed__user_timeline_graphql_connection`), because Instagram renames it regularly.
  - `normalize()` is unchanged: GraphQL nodes use the same field layout as the old v1 feed items.
  - Posts belonging to another account (suggested-post connections on the same page) are dropped.
  - The scrape aborts with guidance if the tab is not showing the profile being exported, instead of silently capturing the wrong account.
  - The legacy API path is kept as `scrapeViaApi` and still runs if nothing is captured.
- The interceptor is now primed on instagram.com as well as tiktok.com, so the page's first responses aren't missed.

### Added
- [`tests/test-capture.js`](file:///d:/dev/Multiscraper/tests/test-capture.js): covers the capture path end to end against a real captured GraphQL shape — pagination, deduplication, `maxPosts`, Stop, wrong-tab refusal, shape-based connection matching, and stray-account filtering. Its stub `fetch` rejects, so the test fails if the adapter ever calls Instagram directly again.

## [0.3.2] - 2026-09-21

### Fixed
- **`Unexpected token '<', "<!DOCTYPE "... is not valid JSON`** ([`extension/platforms/instagram.js`](file:///d:/dev/Multiscraper/extension/platforms/instagram.js)): Instagram answers `200` with an HTML page — not JSON — when it soft-blocks a session, shows the login wall, or has a pending security checkpoint. `res.json()` turned that into a raw parser error. Responses are now read as text and classified:
  - **soft block** → treated as the throttle it is (backoff, cooldown, retry), and any posts already collected are still exported;
  - **login page** → "open instagram.com, make sure you're still signed in";
  - **checkpoint / challenge** → "confirm it's you on instagram.com, then try again".
- A login wall or checkpoint now aborts immediately instead of dragging the whole lookup fallback chain through the same wall.

## [0.3.1] - 2026-09-21

### Added
- Version number in the bottom-left corner of the popup, read from the manifest — makes it obvious which build is loaded after a reload, and gives bug reports something to quote.

### Fixed
- **Instagram HTTP 429 handling** ([`extension/platforms/instagram.js`](file:///d:/dev/Multiscraper/extension/platforms/instagram.js)): a rate-limited `web_profile_info` lookup no longer burns a two-minute retry ladder and then repeats it on every fallback. Retries now honour `Retry-After`, a single session-wide cooldown is shared by all requests, and while throttled the profile-page HTML lookup runs before the equally throttled search API.
- **Rate limits mid-run no longer discard the scrape**: if paging is throttled after the first page, the posts already collected are exported with a warning instead of failing the whole run.

### Changed
- **Stop** now interrupts a rate-limit wait instead of being ignored until the countdown ends; a user-initiated stop keeps the posts collected so far and is no longer shown as an error.
- Scrape progress now carries a `status` string, so a rate-limit wait shows a countdown in the popup instead of a frozen "Starting…". Paging slows down after each 429.
- Added [`tests/test-ratelimit.js`](file:///d:/dev/Multiscraper/tests/test-ratelimit.js) to the `npm test` suite, covering the 429 fallback chain, partial export, and status reporting on a virtual clock.

## [0.3.0] - 2026-08-15

### Added
- **Google Business Adapter** ([`extension/platforms/google.js`](file:///d:/dev/Multiscraper/extension/platforms/google.js)):
  - Feature ID (FID) auto-discovery from Search knowledge panel DOM (`[data-fid]`), Maps place URLs (`!1s...`), and raw page HTML.
  - Integration with Google's `GetLocalBoqProxy` RPC endpoint for paginated review extraction beyond DOM limits.
  - Multi-language subtitle parser for business metadata (rating, review count, category, price range, address, hours, website).
  - Review translation and source language extraction.
  - Markdown business audit report generator (`markdownReport`) rendering business metadata, review summary tables, and full review logs.
- **Google Adapter Test Suite** ([`tests/test-google.js`](file:///d:/dev/Multiscraper/tests/test-google.js)): Offline Node.js `vm` sandbox test verifying RPC normalization, owner reply disambiguation, date conversions, and schema formatting.
- **Dedicated Export Schema** for Google Reviews (`EXPORT_KEYS`), decoupling business review schemas from social post schemas.

### Changed
- Updated [`manifest.json`](file:///d:/dev/Multiscraper/extension/manifest.json) to include `https://www.google.com/*` in `host_permissions` and `content_scripts`.
- Updated popup UI ([`popup.html`](file:///d:/dev/Multiscraper/extension/popup.html), [`popup.js`](file:///d:/dev/Multiscraper/extension/popup.js)) with contextual button toggling between **Export Performance Stats** (for social platforms) and **Export Markdown Report** (for Google Business).
- Enhanced download folder sanitization to support localized Greek and Unicode business titles.

---

## [0.2.0] - 2026-07-20

### Added
- **TikTok Platform Adapter** ([`extension/platforms/tiktok.js`](file:///d:/dev/Multiscraper/extension/platforms/tiktok.js)):
  - Auto-scroll engine with progress tracking and termination triggers.
  - Interception buffer drainage for native signed `item_list` API calls.
  - Extraction of video URLs, animated covers, like counts, comment counts, share counts, play counts, and collect counts.
- **MAIN-World Network Interceptor** ([`extension/inject.js`](file:///d:/dev/Multiscraper/extension/inject.js)):
  - Patched `window.fetch` and `XMLHttpRequest.prototype.send` inside the host page execution context.
  - Origin-restricted `window.postMessage` bridge forwarding intercepted API responses to the isolated content script.
  - `WeakMap` instance mapping for native XHR URLs to prevent prototype pollution.
- **Declarative Net Request Dynamic Rule** (Rule ID `9001`): Injects `Referer: https://www.tiktok.com/` on TikTok CDN requests to bypass anti-hotlinking protections.
- **In-Page Video Blob Proxy**: Downloads TikTok video streams in the page context via session-authenticated fetch and converts them to data URLs to preserve `tt_chain_token` cookies.

---

## [0.1.0] - 2026-06-10

### Added
- **Instagram Platform Adapter** ([`extension/platforms/instagram.js`](file:///d:/dev/Multiscraper/extension/platforms/instagram.js)):
  - Resolves profile user IDs from DOM and web profile info endpoints.
  - Paginates `/api/v1/feed/user/{user_id}/` using first-party session cookies and `X-IG-App-ID`.
  - Exponential backoff with random jitter on HTTP `429` and `500+` error codes.
  - Normalizes photos, videos, carousels, accessibility captions, and hidden engagement counts.
- **Background Download Manager** ([`extension/background.js`](file:///d:/dev/Multiscraper/extension/background.js)):
  - Sequential file downloads via `chrome.downloads` into customizable `Downloads/multiscraper/<username>` folders.
  - Real-time disk write tracking using `chrome.downloads.onChanged`.
  - Automatic failed file collection with one-click retry support.
- **Multi-Format Exporters** ([`extension/common.js`](file:///d:/dev/Multiscraper/extension/common.js), [`extension/popup.js`](file:///d:/dev/Multiscraper/extension/popup.js)):
  - Full JSON export matching standard schema.
  - Standard CSV export with RFC 4180 escaping.
  - Performance Stats CSV export calculating absolute engagement and engagement percentage against views.
- **Offline Test Suite** ([`tests/test-normalizer.js`](file:///d:/dev/Multiscraper/tests/test-normalizer.js), [`tests/test-download.js`](file:///d:/dev/Multiscraper/tests/test-download.js)):
  - Zero-dependency unit testing via Node.js `vm`.
- **Icon Generator Tool** ([`tools/generate-icons.js`](file:///d:/dev/Multiscraper/tools/generate-icons.js)): Dependency-free PNG generator for extension toolbar assets.
