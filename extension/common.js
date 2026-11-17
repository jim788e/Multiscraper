// Shared helpers + unified schema. Runs in the content-script isolated world.
// All platform adapters normalize into MS.SCHEMA_KEYS so the exported JSON keeps
// the exact field names used by the original tool export (plus real likes/comments).
(function () {
  const MS = (window.MS = window.MS || {});

  MS.SCHEMA_KEYS = [
    "id",
    "Post Author",
    "Post Author Full Name",
    "Post Author Image",
    "Post Author URL",
    "Post Author Is Verified",
    "Post Type",
    "Post Text",
    "Post Image",
    "Post Video",
    "Post Likes",
    "Post Comments Count",
    "Post Views",
    "Post Shares",
    "Post Saves",
    "Post URL",
    "Post Date",
    "Is Comments Disabled",
    "Post Accessibility Caption",
  ];

  MS.sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Buffer that inject.js (MAIN world) feeds via window.postMessage. Platform
  // adapters read from it when using the scroll-and-capture strategy.
  MS.captureBuffer = [];
  MS.flushBuffer = () => {
    MS.captureBuffer = [];
  };

  // How many responses the interceptor matched, whether or not their body was
  // usable. When a scrape captures nothing, the difference between "the page
  // made no feed calls" and "it made them and we could not read them" is the
  // entire diagnosis, so adapters put this number in their error message.
  MS.captureSeen = 0;

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    const payload = event.data;
    if (!payload) return;

    if (payload.__ms === "seen") {
      MS.captureSeen++;
      return;
    }
    if (payload.__ms !== "capture") return;

    // Limit buffer size to prevent memory leaks during passive browsing
    if (MS.captureBuffer.length >= 100) {
      MS.captureBuffer.shift();
    }
    // Tag the page it was captured on: the buffer outlives a client-side
    // navigation, and exporting the previous profile's posts would be worse
    // than exporting none.
    MS.captureBuffer.push({
      url: payload.url,
      body: payload.body,
      page: (window.location && window.location.pathname) || "",
    });
  });

  // Ask the MAIN-world interceptor to replay what it captured before this
  // listener existed — it starts at document_start, we only run at
  // document_idle, and the first page of posts lands in between.
  MS.replayCaptures = () => {
    try {
      window.postMessage({ __ms: "ready" }, window.location.origin);
    } catch (_) {}
  };

  // Inject the MAIN-world network interceptor exactly once.
  MS.ensureInterceptor = function () {
    if (MS._injected) return;
    MS._injected = true;
    // The manifest already loads inject.js into the MAIN world at
    // document_start; this <script> tag is the fallback for when that did not
    // happen. Either way, ask for a replay of what was captured before now.
    MS.replayCaptures();
    try {
      const s = document.createElement("script");
      s.src = chrome.runtime.getURL("inject.js");
      s.onload = () => {
        s.remove();
        MS.replayCaptures();
      };
      (document.head || document.documentElement).appendChild(s);
    } catch (e) {
      console.warn("[Multiscraper] interceptor injection failed", e);
    }
  };

  // Reduce a full post record to just the export schema (drops internal _media).
  MS.toExportRow = function (post, keys) {
    const row = {};
    for (const k of keys || MS.SCHEMA_KEYS) row[k] = post[k] != null ? post[k] : "Not Available";
    return row;
  };

  MS.toCSV = function (posts) {
    const esc = (v) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [MS.SCHEMA_KEYS.map(esc).join(",")];
    for (const p of posts) {
      lines.push(MS.SCHEMA_KEYS.map((k) => esc(p[k])).join(","));
    }
    return lines.join("\n");
  };

  // Flatten every downloadable media URL across all posts, tagged for filenames.
  MS.mediaManifest = function (result) {
    const files = [];
    for (const p of result.posts) {
      const list = p._media || [];
      list.forEach((m, i) => {
        files.push({
          url: m.url,
          shortcode: p._shortcode || p.id,
          index: i,
          kind: m.kind, // "image" | "video"
        });
      });
    }
    return files;
  };
})();
