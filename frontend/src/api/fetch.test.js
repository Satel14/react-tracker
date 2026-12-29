import { describe, it, expect, vi, afterEach } from "vitest";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
import openNotification from "../component/Notification";
import { post, get } from "./fetch";

const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; vi.clearAllMocks(); });

describe("fetch helpers", () => {
  it("post resolves the JSON body on ok", async () => {
    global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: 1 }) }));
    await expect(post("/x", { a: 1 })).resolves.toEqual({ data: 1 });
  });

  it("get throws an Error carrying status and payload on non-ok", async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ message: "down" }) }));
    await expect(get("/y")).rejects.toMatchObject({ message: "down", status: 503, payload: { message: "down" } });
    expect(openNotification).not.toHaveBeenCalled();
  });

  it("notifies on non-ok only when notificationErr is true", async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ message: "boom" }) }));
    await expect(post("/z", {}, true)).rejects.toThrow("boom");
    expect(openNotification).toHaveBeenCalledTimes(1);
  });

  // The server's own message is English and written for us; it stays on the error.
  it.each([
    ["en", en, 429, "tooMany"],
    ["ua", ua, 429, "tooMany"],
    ["en", en, 500, "failed"],
    ["ua", ua, 502, "failed"],
    ["ua", ua, 422, "failed"],
    ["en", en, 503, "dailyLimit", "daily_limit"],
    ["ua", ua, 503, "dailyLimit", "daily_limit"],
  ])("notifies in the visitor's language: %s", async (language, words, status, reason, code) => {
    setTranslations({ en, ua });
    setDefaultLanguage("en");
    setLanguage(language);
    try {
      global.fetch = vi.fn(async () => ({ ok: false, status, json: async () => ({ message: "Too many requests", code }) }));
      expect(words.other.request[reason]).toEqual(expect.any(String));
      await expect(get("/z", true)).rejects.toMatchObject({ message: "Too many requests", status });
      expect(openNotification).toHaveBeenCalledWith("error", words.other.request.title, words.other.request[reason]);
    } finally {
      setTranslations({});
    }
  });
});

describe("a request the page gives up itself", () => {
  const waits = (_url, { signal }) => new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason));
  });

  it("ends at once, and is not taken for one that got no answer in time", async () => {
    global.fetch = vi.fn(waits);
    const visit = new AbortController();
    const asked = get("/match", false, { signal: visit.signal }).catch((error) => error);
    visit.abort();
    const error = await asked;
    expect(error.name).toBe("AbortError");
    expect(error.timeout).toBeUndefined();
  });

  it("is not even sent when the page is gone by then", async () => {
    global.fetch = vi.fn(waits);
    await expect(get("/match", false, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });
});

// The wait used to be unbounded. A stalled connection that never answers and
// never fails left a skeleton on screen with no error and no retry -- the
// failure mode a visitor reads as "the site is broken".
describe("the request timeout", () => {
  it.each(["get", "post"])("%s times out while an HTTP 200 JSON body is still streaming", async (method) => {
    vi.useFakeTimers();
    let stream;
    try {
      global.fetch = vi.fn(async (_url, { signal }) => new Response(new ReadableStream({
        start(controller) {
          stream = controller;
          controller.enqueue(new TextEncoder().encode('{"data":'));
          signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      }), { status: 200, headers: { "content-type": "application/json" } }));
      let outcome;
      const pending = (method === "get" ? get("/stream") : post("/stream", {}))
        .then((value) => { outcome = value; }, (error) => { outcome = error; });
      await vi.advanceTimersByTimeAsync(45_000);
      expect(outcome).toMatchObject({ timeout: true });
      await pending;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      if (stream) { try { stream.close(); } catch { /* already aborted */ } }
      vi.useRealTimers();
    }
  });

  it("passes an abort signal to fetch", async () => {
    global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    await get("/x");
    expect(global.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(false);
  });

  it("gives up on a request that never answers, and says that is what happened", async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn((_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason ?? new Error("aborted")));
        })
      );
      const pending = get("/never");
      const assertion = expect(pending).rejects.toMatchObject({ timeout: true });
      await vi.advanceTimersByTimeAsync(45_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  // Well clear of the 22.9 s cold start this API has been measured at: a
  // tighter bound would turn a slow first load into an error on a request that
  // was going to succeed.
  it("waits longer than the API takes to wake up", async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn(
        (_url, { signal }) =>
          new Promise((resolve, reject) => {
            setTimeout(() => resolve({ ok: true, status: 200, json: async () => ({ woke: true }) }), 25_000);
            signal.addEventListener("abort", () => reject(new Error("aborted")));
          })
      );
      const pending = get("/slow");
      await vi.advanceTimersByTimeAsync(25_000);
      await expect(pending).resolves.toEqual({ woke: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves no timer running behind a request that finished", async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
      await post("/done", {});
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the timer even when the request fails", async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn(async () => { throw new Error("network down"); });
      await expect(get("/broken")).rejects.toThrow("network down");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
