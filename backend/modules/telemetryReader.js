const { StringDecoder } = require("node:string_decoder");

const MARK = '"_T":"';
const CUT_CHARS = 256 * 1024;
const FEED_BYTES = 1024 * 1024;
// The largest real event, the list of players, is about 100 KB. No mark in ten
// times that means another layout, and anything far beyond it a damaged file.
const LOST_CHARS = 1024 * 1024;
const MAX_EVENT_CHARS = 8 * 1024 * 1024;

const [QUOTE, BACKSLASH, OPEN_LIST, CLOSE_LIST, OPEN, CLOSE] = [...'"\\[]{}'].map((c) => c.charCodeAt(0));

// Reads a telemetry file while it downloads and parses only the events asked for:
// the `lobby` types for everybody, the `own` types where accountId is mentioned.
// The 25 MB are never in memory whole: one allocation that size can end the process.
function createTelemetryReader({ lobby, own = new Set(), accountId = null }, cutChars = CUT_CHARS) {
  const decoder = new StringDecoder("utf8");
  const events = [];
  let waiting = "";
  let text = ""; // from the first event not taken yet
  let opened = false;
  let typeFirst = false;
  let byMarks = false;
  let at = 0;
  let depth = 0;
  let quoted = false;
  let escaped = false;

  const wants = (type, source) =>
    lobby.has(type) || (accountId !== null && own.has(type) && source.includes(accountId));

  function open() {
    text = text.trimStart();
    if (!text) return;
    if (text[0] !== "[") throw new Error("Telemetry is not a list of events");
    opened = true;
    text = text.slice(1);
    typeFirst = text.startsWith(`{${MARK}`);
    byMarks = text[0] === "{";
  }

  // PUBG writes the type of an event first or last, and that mark alone tells the
  // events apart. From the first one laid out otherwise the braces are counted.
  function takeByMarks() {
    const wanted = [];
    let start = 0;
    for (;;) {
      const mark = text.indexOf(MARK, typeFirst ? start + 2 : start);
      const typeAt = typeFirst ? start + 1 + MARK.length : mark + MARK.length;
      const typeEnd = text.indexOf('"', typeAt);
      const next = typeFirst ? mark - 1 : typeEnd + 3;
      if (mark < 0 || typeEnd < 0 || next >= text.length) {
        if (text.length - start > LOST_CHARS) byMarks = false;
        break;
      }
      if (!text.startsWith("},{", next - 2)) {
        byMarks = false;
        break;
      }
      const source = text.slice(start, next - 1);
      if (wants(text.slice(typeAt, typeEnd), source)) wanted.push(source);
      start = next;
    }

    try {
      events.push(...JSON.parse(`[${wanted.join(",")}]`));
      text = text.slice(start);
    } catch {
      byMarks = false; // a mark inside an event
    }
  }

  function takeByBraces() {
    let start = 0;
    for (; at < text.length && depth >= 0; at += 1) {
      const c = text.charCodeAt(at);
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === BACKSLASH) escaped = true;
        else if (c === QUOTE) quoted = false;
      } else if (c === QUOTE) quoted = true;
      else if (c === OPEN || c === OPEN_LIST) {
        if (depth === 0) start = at;
        depth += 1;
      } else if (c === CLOSE || c === CLOSE_LIST) {
        depth -= 1;
        if (depth !== 0) continue;
        const source = text.slice(start, at + 1);
        const event = JSON.parse(source);
        if (wants(event?._T, source)) events.push(event);
        start = at + 1;
      }
    }
    text = text.slice(start);
    at -= start;
  }

  function take() {
    text += waiting;
    waiting = "";
    if (!opened) open();
    if (!opened) return;
    if (byMarks) takeByMarks();
    if (!byMarks) takeByBraces();
    if (text.length > MAX_EVENT_CHARS) throw new Error("Telemetry holds an event of impossible size");
  }

  function push(bytes) {
    for (let from = 0; from < bytes.length; from += FEED_BYTES) {
      waiting += decoder.write(bytes.subarray(from, from + FEED_BYTES));
      if (waiting.length >= cutChars) take();
    }
  }

  function end() {
    waiting += decoder.end();
    take();
    // What the marks leave over is the last event and the end of the list.
    byMarks = false;
    take();
    if (depth >= 0) throw new Error("Telemetry ends in the middle");
    return events;
  }

  return { push, end };
}

module.exports = { createTelemetryReader };
