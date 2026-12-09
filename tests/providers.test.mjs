import test from "node:test";
import assert from "node:assert/strict";
import * as or from "../js/openrouter.js";
import * as pv from "../js/providers.js";

const GOOD = { certificates: [{ number: "SA-0145-25", holder_full: "A B C oğlu", issue_date: "01.05.2025", birth_date: null, certificate_text: null, uncertain_fields: [] }], image_quality_note: "ok" };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const geminiOk = (payload) => json(200, { candidates: [{ content: { parts: [{ text: typeof payload === "string" ? payload : JSON.stringify(payload) }] }, finishReason: "STOP" }] });
const openaiOk = (payload) => json(200, { choices: [{ message: { content: typeof payload === "string" ? payload : JSON.stringify(payload) }, finish_reason: "stop" }] });
const IMG = "data:image/jpeg;base64,/9j/AAAA";

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    return handler(call);
  };
  return calls;
}

test("cleanKey / cleanModel strip pasted noise", () => {
  assert.equal(pv.cleanKey('  "Bearer abc 123"\n'), "abc123");
  assert.equal(pv.cleanModel(" models/gemini-3.5-flash-lite "), "gemini-3.5-flash-lite");
  assert.equal(pv.cleanModel("qwen/qwen3.8-27b"), "qwen/qwen3.8-27b");
});

test("Gemini: user-typed model goes into the URL, key into x-goog-api-key, image as inlineData", async () => {
  const calls = mockFetch(() => geminiOk("OK"));
  const r = await pv.testProvider({ provider: "gemini", key: " AIzaKEY ", model: "models/gemini-3.5-flash-lite" });
  assert.equal(r.ok, true);
  assert.equal(r.model, "gemini-3.5-flash-lite");
  assert.match(calls[0].url, /\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(calls[0].headers["x-goog-api-key"], "AIzaKEY");
  assert.equal(calls[0].body.contents[0].parts[1].inlineData.mimeType, "image/jpeg");
});

test("Gemini: invalid key (400 API key not valid) is classified as auth", async () => {
  mockFetch(() => json(400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }));
  await assert.rejects(pv.testProvider({ provider: "gemini", key: "bad", model: "m" }), (e) => e.kind === "auth" && /Gemini/.test(e.message));
});

test("Groq: OpenAI-compatible request with the typed model; a text-only model is rejected with a clear message", async () => {
  const calls = mockFetch((c) => c.body.model === "text-only" ? json(400, { error: { message: "unknown variant `image_url`" } }) : openaiOk("OK"));
  const g = await pv.testProvider({ provider: "groq", key: "gsk_x", model: "qwen/qwen3.8-27b" });
  assert.equal(g.ok, true);
  assert.equal(calls[0].url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(calls[0].headers.Authorization, "Bearer gsk_x");
  assert.equal(calls[0].body.model, "qwen/qwen3.8-27b");
  assert.equal(calls[0].body.messages[0].content[1].type, "image_url");
  await assert.rejects(pv.testProvider({ provider: "groq", key: "gsk_x", model: "text-only" }), (e) => e.kind === "model" && /şəkil qəbul/.test(e.message));
  assert.equal(pv.PROVIDERS.deepseek, undefined);
  assert.deepEqual(pv.PROVIDER_ORDER, ["gemini", "groq"]);
});

test("testProvider requires key and model", async () => {
  await assert.rejects(pv.testProvider({ provider: "groq", key: "", model: "m" }), /açarı daxil/);
  await assert.rejects(pv.testProvider({ provider: "groq", key: "k", model: "  " }), /Model adı yazılmayıb/);
});

test("analyzeProviderOnce parses Gemini JSON (also fenced) and labels the source", async () => {
  mockFetch(() => geminiOk("```json\n" + JSON.stringify(GOOD) + "\n```"));
  const r = await pv.analyzeProviderOnce("gemini", "k", "gemini-3.5-flash-lite", IMG);
  assert.equal(r.certificates[0].number, "SA-0145-25");
  assert.match(r.image_quality_note, /Gemini AI \(gemini-3\.5-flash-lite\)/);
});

test("OpenAI-compatible: falls back to a plain request when json_object is rejected", async () => {
  const calls = mockFetch((c) => c.body.response_format ? json(400, { error: { message: "response_format unsupported" } }) : openaiOk(GOOD));
  const r = await pv.analyzeProviderOnce("groq", "k", "m/x", IMG);
  assert.equal(r.certificates.length, 1);
  assert.deepEqual(calls.map((c) => !!c.body.response_format), [true, false]);
});

test("chain: OpenRouter first, then Gemini and Groq in order; failures fall through", async () => {
  or.resetCooldowns();
  const calls = mockFetch((c) => c.url.includes("openrouter") ? json(429, { error: { message: "rate" } })
    : c.url.includes("generativelanguage") ? (c.headers["x-goog-api-key"] === "g2" ? geminiOk(GOOD) : json(503, {}))
    : json(402, { error: { message: "Insufficient" } }));
  const slots = [
    { n: 3, provider: "gemini", key: "g2", model: "gm2", active: true },
    { n: 1, provider: "gemini", key: "g", model: "gm", active: true },
    { n: 2, provider: "groq", key: "q", model: "gq", active: true },
    { n: 1, key: "o", model: "a/b", active: true, mode: "single" },
  ];
  const r = await or.analyzeChain(IMG, slots);
  assert.equal(r.via.provider, "gemini");
  assert.equal(r.via.model, "gm2");
  const hosts = [...new Set(calls.map((c) => new URL(c.url).hostname))];
  assert.deepEqual(hosts, ["openrouter.ai", "generativelanguage.googleapis.com", "api.groq.com"]);
  assert.match(or.describeTrail(r.trail), /OpenRouter 1: limit → Gemini: .+ → Groq: balans bitib/);
});

test("chain: inactive provider is never called; all failing -> exhausted with labels", async () => {
  or.resetCooldowns();
  const calls = mockFetch(() => json(401, { error: { message: "bad" } }));
  const slots = [{ n: 1, provider: "gemini", key: "g", model: "gm", active: false }, { n: 2, provider: "groq", key: "q", model: "gq", active: true }];
  await assert.rejects(or.analyzeChain(IMG, slots), (e) => e.kind === "exhausted" && /Groq: açar xətası/.test(e.message) && !/Gemini/.test(e.message));
  assert.ok(calls.every((c) => c.url.includes("groq")));
});
