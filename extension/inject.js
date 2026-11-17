// MAIN-world network interceptor. Patches fetch + XHR so the page's own feed
// responses (which the site signs for us) can be harvested by the content
// script. This is the primary path for both Instagram and TikTok: neither site
// answers a request the extension builds itself any more.
//
// Declared in the manifest as a `world: "MAIN"` content script at
// document_start, so the patch is in place before the site's own bundle makes
// its first request. common.js also injects this file by <script> tag as a
// fallback; __msPatched keeps the two from double-patching.
(function () {
  if (window.__msPatched) return;
  window.__msPatched = true;

  // URL gate, deliberately wide. Instagram keeps moving the profile grid
  // between endpoints (/graphql/query, /api/graphql/, /api/v1/feed/user/) and
  // renames the connection inside it, so pinning one exact path is exactly how
  // capture stops working without anyone noticing. The body gate below is what
  // actually keeps unrelated traffic out of the buffer.
  const INTERESTING =
    /(graphql|\/api\/v1\/feed\/|\/api\/v1\/clips\/|\/api\/post\/item_list|xdt_api__v1__)/i;

  // Cheap pre-parse shape test: a payload worth keeping always carries a list
  // of nodes, either a GraphQL connection or a legacy items array.
  const HAS_LIST = /"(edges|items)"\s*:\s*\[/;

  const xhrUrlMap = new WeakMap();

  const post = (msg) => {
    try {
      window.postMessage(msg, window.location.origin);
    } catch (_) {}
  };

  // Meta sometimes streams a GraphQL reply as several newline-delimited JSON
  // objects (@defer). JSON.parse() on the whole body throws, which used to
  // discard the entire page of posts without a trace.
  function parseLoose(text) {
    try {
      return [JSON.parse(text)];
    } catch (_) {}
    const out = [];
    for (const line of text.split("\n")) {
      const s = line.trim();
      if (!s || (s[0] !== "{" && s[0] !== "[")) continue;
      try {
        out.push(JSON.parse(s));
      } catch (_) {}
    }
    return out;
  }

  // Replay buffer. The isolated-world listener in common.js is only installed
  // at document_idle, long after this script starts capturing, so without a
  // replay everything the page loaded on first paint would be lost.
  const backlog = [];

  const forward = (url, text) => {
    try {
      if (!INTERESTING.test(url)) return;
      // Tell the content script we saw a matching call even when the body is
      // unusable — that difference is the whole diagnosis when capture fails.
      post({ __ms: "seen", url: String(url) });
      if (!text || !HAS_LIST.test(text)) return;
      for (const body of parseLoose(text)) {
        const msg = { __ms: "capture", url: String(url), body };
        if (backlog.length >= 60) backlog.shift();
        backlog.push(msg);
        post(msg);
      }
    } catch (_) {
      /* not JSON or not relevant */
    }
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.__ms !== "ready") return;
    for (const msg of backlog) post(msg);
  });

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    return origFetch.apply(this, args).then((res) => {
      try {
        const url = res.url || (args[0] && args[0].url) || String(args[0]);
        if (INTERESTING.test(url)) {
          res.clone().text().then((t) => forward(url, t)).catch(() => {});
        }
      } catch (_) {}
      return res;
    });
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    xhrUrlMap.set(this, url);
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener("load", function () {
      try {
        const savedUrl = xhrUrlMap.get(this);
        if (!savedUrl) return;
        if (!INTERESTING.test(savedUrl)) return;
        forward(savedUrl, this.responseText);
      } catch (_) {}
    });
    return origSend.apply(this, arguments);
  };
})();
