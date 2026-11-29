import test from "node:test";
import assert from "node:assert/strict";
import * as or from "../js/openrouter.js";

const GOOD = { certificates: [{ number: "SA-0145-25", holder_full: "A B C oğlu", issue_date: "01.05.2025", birth_date: null, certificate_text: null, uncertain_fields: [] }], image_quality_note: "ok" };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const okChat = (payload = GOOD) => json(200, { choices: [{ message: { content: JSON.stringify(payload) } }] });

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    const call = { url: String(url), method: init.method, key: (init.headers?.Authorization || "").replace("Bearer ", ""), body };
    calls.push(call);
    return handler(call);
  };
  return calls;
}
const models = { data: [
  { id: "a/vision", architecture: { input_modalities: ["text", "image"] }, pricing: { prompt: "0.1", completion: "0.2" } },
  { id: "a/text", architecture: { input_modalities: ["text"] }, pricing: { prompt: "0.1", completion: "0.2" } },
  { id: "f/gemini:free", architecture: { input_modalities: ["text", "image"] }, pricing: { prompt: "0", completion: "0" } },
  { id: "f/qwen-vl:free", architecture: { input_modalities: ["text", "image"] }, pricing: { prompt: "0", completion: "0" } },
  { id: "f/text:free", architecture: { input_modalities: ["text"] }, pricing: { prompt: "0", completion: "0" } },
] };
const reset = () => { or.resetCooldowns(); or.resetModelsCache(); };

test("testSlot single: ok, wrong key, text-only model, unknown model", async () => {
  reset();
  mockFetch((c) => c.url.endsWith("/key") ? (c.key === "good" ? json(200, { data: { label: "demo" } }) : json(401, { error: { message: "no" } }))
    : c.url.endsWith("/models") ? json(200, models) : json(200, { choices: [{ message: { content: "OK" } }] }));
  const r = await or.testSlot({ key: "good", mode: "single", model: "a/vision" });
  assert.equal(r.ok, true); assert.equal(r.label, "demo");
  await assert.rejects(or.testSlot({ key: "bad", model: "a/vision" }), (e) => e.kind === "auth");
  await assert.rejects(or.testSlot({ key: "good", model: "a/text" }), /şəkil qəbul etmir/);
  await assert.rejects(or.testSlot({ key: "good", model: "nope/x" }), /tapılmadı/);
});

test("testSlot pool finds free vision models and keeps the working ones first", async () => {
  reset();
  mockFetch((c) => c.url.endsWith("/key") ? json(200, { data: {} }) : c.url.endsWith("/models") ? json(200, models)
    : c.body.model === "f/gemini:free" ? json(429, { error: { message: "rate" } }) : json(200, { choices: [{ message: { content: "OK" } }] }));
  const r = await or.testSlot({ key: "k", mode: "pool" });
  assert.equal(r.total, 2); assert.equal(r.working, 1);
  assert.deepEqual(r.freeModels, ["f/qwen-vl:free", "f/gemini:free"]);
});

test("chain: slot 1 rate limited -> slot 2 used, then slot 1 is skipped while cooling", async () => {
  reset();
  const calls = mockFetch((c) => c.key === "k1" ? json(429, { error: { message: "rate limit" } }) : okChat());
  const slots = [{ n: 1, key: "k1", active: true, mode: "single", model: "a/vision" }, { n: 2, key: "k2", active: true, mode: "single", model: "a/vision" }];
  const r = await or.analyzeChain("data:image/jpeg;base64,xx", slots);
  assert.equal(r.via.slot, 2);
  assert.equal(r.raw.certificates.length, 1);
  assert.match(or.describeTrail(r.trail), /OpenRouter 1: limit/);
  const before = calls.length;
  const r2 = await or.analyzeChain("data:image/jpeg;base64,xx", slots);
  assert.equal(r2.via.slot, 2);
  assert.equal(calls.slice(before).filter((c) => c.key === "k1").length, 0);
});

test("chain: inactive slot is never used; only slot 1 when 2 is inactive", async () => {
  reset();
  const calls = mockFetch(() => okChat());
  const slots = [{ n: 1, key: "k1", active: true, mode: "single", model: "m" }, { n: 2, key: "k2", active: false, mode: "single", model: "m" }];
  const r = await or.analyzeChain("data:x", slots);
  assert.equal(r.via.slot, 1);
  assert.ok(calls.every((c) => c.key === "k1"));
});

test("chain: pool slot walks free models until one works", async () => {
  reset();
  const calls = mockFetch((c) => c.body.model === "p/1" ? json(404, { error: { message: "no endpoint" } }) : c.body.model === "p/2" ? json(503, {}) : okChat());
  const slots = [{ n: 3, key: "k3", active: true, mode: "pool", freeModels: ["p/1", "p/2", "p/3"] }];
  const r = await or.analyzeChain("data:x", slots);
  assert.equal(r.via.model, "p/3");
  assert.ok(calls.some((c) => c.body.model === "p/1"));
});

test("chain: auth failure skips the whole slot; all failing throws exhausted", async () => {
  reset();
  mockFetch(() => json(401, { error: { message: "bad" } }));
  const slots = [{ n: 1, key: "k1", active: true, mode: "single", model: "m" }, { n: 3, key: "k3", active: true, mode: "pool", freeModels: ["p/1", "p/2"] }];
  await assert.rejects(or.analyzeChain("data:x", slots), (e) => e.kind === "exhausted" && /OpenRouter 1: açar xətası/.test(e.message));
});

test("analyzeOnce falls back to plain request when json_schema unsupported; parses fenced JSON", async () => {
  reset();
  const calls = mockFetch((c) => c.body.response_format ? json(400, { error: { message: "response_format unsupported" } })
    : json(200, { choices: [{ message: { content: "```json\n" + JSON.stringify(GOOD) + "\n```" } }] }));
  const r = await or.analyzeOnce("k", "m/x", "data:x");
  assert.equal(r.certificates[0].number, "SA-0145-25");
  assert.match(r.image_quality_note, /OpenRouter AI \(m\/x\)/);
  assert.deepEqual(calls.map((c) => !!c.body.response_format), [true, false]);
});
