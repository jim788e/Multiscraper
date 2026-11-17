// Offline verification of the MAIN-world interceptor (extension/inject.js).
// This is the only thing standing between the extension and "no posts": it
// patches fetch/XHR, decides which responses are worth keeping, and replays
// what it caught before the content script was listening. The bugs it has to
// survive are all silent ones — a renamed endpoint, a streamed reply, a page
// that loads its posts before document_idle — so each gets a test.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const INJECT = path.join(__dirname, "..", "extension", "inject.js");

function response(url, text) {
  return {
    url,
    clone: () => ({ text: () => Promise.resolve(text) }),
  };
}

function load() {
  const messages = [];
  const listeners = [];
  const sandbox = {
    console,
    window: {
      location: { origin: "https://www.instagram.com" },
      postMessage: (m) => messages.push(m),
      addEventListener: (type, fn) => {
        if (type === "message") listeners.push(fn);
      },
      fetch: (url, text) => Promise.resolve(response(url, text)),
    },
  };
  // A fetch stub the patched wrapper can drive: fetch(url, body-as-text).
  sandbox.XMLHttpRequest = function () {};
  sandbox.XMLHttpRequest.prototype = { open() {}, send() {}, addEventListener() {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(INJECT, "utf8"), sandbox, { filename: "inject.js" });
  return { win: sandbox.window, messages, listeners };
}

// Let the fetch wrapper's .then/.clone().text() chain settle.
const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));

const connection = (code) => ({
  data: { xdt_api__v1__feed__user_timeline_graphql_connection: { edges: [{ node: { code, media_type: 1 } }] } },
});

let pass = 0, fail = 0;
function assert(cond, label) {
  if (cond) pass++;
  else { fail++; console.log("  FAIL:", label); }
}

(async () => {
  // --- A plain GraphQL reply is captured ---
  {
    const { win, messages } = load();
    await win.fetch("https://www.instagram.com/graphql/query", JSON.stringify(connection("AAA")));
    await settle();
    const caps = messages.filter((m) => m.__ms === "capture");
    assert(caps.length === 1 && caps[0].body.data, "captures a /graphql/query reply");
    assert(messages.some((m) => m.__ms === "seen"), "reports every matching call, so a failed scrape can say why");
  }

  // --- The endpoint Instagram moved to is still matched ---
  // The profile grid has lived on /graphql/query, /api/graphql/ and
  // /api/v1/feed/user/; pinning one path is how capture dies silently.
  for (const url of [
    "https://www.instagram.com/api/graphql/",
    "https://www.instagram.com/api/v1/feed/user/123/?count=33",
    "https://www.instagram.com/graphql/query?doc_id=987",
  ]) {
    const { win, messages } = load();
    await win.fetch(url, JSON.stringify(connection("BBB")));
    await settle();
    assert(messages.some((m) => m.__ms === "capture"), "captures posts from " + url);
  }

  // --- Unrelated traffic stays out of the buffer ---
  {
    const { win, messages } = load();
    await win.fetch("https://www.instagram.com/graphql/query", JSON.stringify({ data: { viewer: { id: "1" } } }));
    await win.fetch("https://www.instagram.com/ajax/bz", JSON.stringify(connection("CCC")));
    await settle();
    assert(!messages.some((m) => m.__ms === "capture"), "ignores replies that carry no list of nodes, and non-feed URLs");
  }

  // --- Meta streams some GraphQL replies as newline-delimited chunks ---
  // JSON.parse() on the whole body throws, which used to drop a whole page of
  // posts without leaving a trace.
  {
    const { win, messages } = load();
    const streamed = JSON.stringify(connection("D1")) + "\n" + JSON.stringify(connection("D2"));
    await win.fetch("https://www.instagram.com/graphql/query", streamed);
    await settle();
    const caps = messages.filter((m) => m.__ms === "capture");
    assert(caps.length === 2, "reads a streamed, multi-chunk reply (got " + caps.length + " of 2)");
  }

  // --- Replay: the page loads its first posts before anyone is listening ---
  // inject.js runs at document_start, the content script only at document_idle.
  {
    const { win, messages, listeners } = load();
    await win.fetch("https://www.instagram.com/graphql/query", JSON.stringify(connection("EEE")));
    await settle();
    const before = messages.filter((m) => m.__ms === "capture").length;
    assert(listeners.length === 1, "listens for the content script's ready ping");
    listeners[0]({ source: win, data: { __ms: "ready" } });
    const after = messages.filter((m) => m.__ms === "capture").length;
    assert(after === before * 2, "replays what it captured before the content script was listening");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
