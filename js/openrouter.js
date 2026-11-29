// OpenRouter klienti: açar/model testi, pulsuz şəkil modellərinin tapılması və çoxlu açar arasında avtomatik keçid (failover).
// DOM-dan asılı deyil. Şəkil artıq data-URL kimi verilir.
import { OPENROUTER_BASE as BASE, DEFAULT_MODEL, TEST_IMAGE } from "./config.js";

export class ORError extends Error {
  /** kind: auth | credits | quota | rate | model | network | parse | error | exhausted */
  constructor(message, kind = "error", status = 0) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export const FALLBACK_MODELS = ["google/gemini-2.5-flash", "google/gemini-2.5-pro", "openai/gpt-4o-mini", "openai/gpt-4o", "anthropic/claude-sonnet-4.5"];
const MAX_POOL_TRIES = 6;

export const SYSTEM_PROMPT = `You are a meticulous OCR and data-extraction engine for Azerbaijani maritime training certificates (issued by the State Maritime and Port Agency). A photo may contain ONE or SEVERAL certificates (rotated, overlapping, with glare, lying on any surface). Locate EVERY distinct certificate and call the tool once with all of them in reading order.

For each certificate extract:
- number: printed next to "SERTİFİKAT / CERTIFICATE №", format LL-NNNN-YY (e.g. SA-0145-25).
- holder_full: the holder's full name from the AZERBAIJANI line right after "Bununla təsdiq edilir ki," exactly as printed, including the patronymic word "oğlu"/"qızı". Never use the English transliteration line.
- issue_date: from "Verilmə tarixi / Issued on", as DD.MM.YYYY. This is NOT the date of birth.
- birth_date: from "Doğum tarixi / Date of Birth", DD.MM.YYYY, or null.
- certificate_text: the course/training title if one is printed on the certificate, otherwise null. "Vəzifəsi / Capacity" is the holder's job rank, not the course title.

Rules: copy characters exactly; keep Azerbaijani letters Ə ə İ ı Ö ö Ü ü Ç ç Ş ş Ğ ğ; never translate, transliterate or autocorrect. Never invent data: if something is illegible set it to null and list it in uncertain_fields. List every field you are not fully sure about in uncertain_fields. If no certificate is visible, return an empty list and explain in image_quality_note.`;

const USER_PROMPT =
  'Analyze every certificate visible in this image and answer with ONLY one JSON object {"certificates":[{"number","holder_full","issue_date","birth_date","certificate_text","uncertain_fields"}],"image_quality_note"} — no markdown, no commentary.';

const nullableStr = { type: ["string", "null"] };
export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    certificates: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          number: nullableStr, holder_full: nullableStr, issue_date: nullableStr, birth_date: nullableStr, certificate_text: nullableStr,
          uncertain_fields: { type: "array", items: { type: "string" } },
        },
        required: ["number", "holder_full", "issue_date", "birth_date", "certificate_text", "uncertain_fields"],
      },
    },
    image_quality_note: { type: "string" },
  },
  required: ["certificates", "image_quality_note"],
};

// ----------------------------------------------------------------------------- HTTP
function errorFrom(status, data, fallbackText = "") {
  const msg = data?.error?.message || data?.message || fallbackText || "";
  if (status === 401) return new ORError("API açarı yanlışdır və ya ləğv edilib (401).", "auth", status);
  if (status === 402) return new ORError("OpenRouter hesabında balans/kredit çatmır (402).", "credits", status);
  if (status === 403) return new ORError(`OpenRouter icazə vermədi (403)${msg ? ": " + msg : ""}`, "auth", status);
  if (status === 429) {
    if (/per-day|per day|daily/i.test(msg)) return new ORError("Pulsuz modellərin gündəlik limiti bitib (429).", "quota", status);
    return new ORError("OpenRouter sorğu limiti aşıldı (429).", "rate", status);
  }
  if (status === 400 || status === 404) return new ORError(`Model/sorğu xətası (${status})${msg ? ": " + msg : ""}`, "model", status);
  return new ORError(`OpenRouter xətası ${status}${msg ? ": " + msg : ""}`, "error", status);
}

async function http(method, path, { key, body, timeout = 60000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
  } catch (e) {
    throw new ORError(e?.name === "AbortError" ? "OpenRouter cavab vermədi (vaxt bitdi)." : "OpenRouter-ə qoşulmaq olmadı (şəbəkə).", "network");
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* boş cavab */ }
  if (!res.ok) throw errorFrom(res.status, data);
  return data;
}

async function chat(key, payload, { timeout = 60000, retries = 1 } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const data = await http("POST", "/chat/completions", { key, body: payload, timeout });
      if (data?.error && !data.choices) {
        const code = Number(data.error.code) || 0;
        throw code ? errorFrom(code, data) : new ORError(`Model xətası: ${data.error.message || "naməlum"}`, "model");
      }
      return data;
    } catch (e) {
      last = e;
      const retryable = e.kind === "network" || (e.kind === "error" && e.status >= 500);
      if (!retryable || attempt === retries) throw e;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw last;
}

// ----------------------------------------------------------------------------- modellər
let modelsCache = { t: 0, data: null };

/** OpenRouter /models (açarsız, 1 saat keşlənir): [{id, name, vision, free}] */
export async function listModels(force = false) {
  if (!force && modelsCache.data && Date.now() - modelsCache.t < 3600_000) return modelsCache.data;
  const j = await http("GET", "/models", { timeout: 20000 });
  const data = (j?.data || []).filter((m) => m?.id).map((m) => {
    const mods = m.architecture?.input_modalities || [];
    const p = m.pricing || {};
    const free = String(m.id).endsWith(":free") || (Number(p.prompt) === 0 && Number(p.completion) === 0 && p.prompt !== undefined);
    return { id: m.id, name: m.name || m.id, vision: mods.includes("image"), free };
  });
  modelsCache = { t: Date.now(), data };
  return data;
}
export const resetModelsCache = () => { modelsCache = { t: 0, data: null }; };

const PREFERRED = ["gemini", "qwen", "llama", "gemma", "mistral", "pixtral", "nemotron", "phi"];
const rank = (id) => { const i = PREFERRED.findIndex((p) => id.toLowerCase().includes(p)); return i < 0 ? PREFERRED.length : i; };
export const preferOrder = (ids) => [...ids].sort((a, b) => rank(a) - rank(b));

// ----------------------------------------------------------------------------- test
async function ping(key, model) {
  const t = Date.now();
  await chat(key, {
    model, temperature: 0, max_tokens: 12,
    messages: [{ role: "user", content: [{ type: "text", text: "Reply with the single word OK." }, { type: "image_url", image_url: { url: TEST_IMAGE } }] }],
  }, { timeout: 40000, retries: 0 });
  return Date.now() - t;
}

async function checkKey(key) {
  try {
    const j = await http("GET", "/key", { key, timeout: 15000 });
    return { ok: true, label: String(j?.data?.label || "") };
  } catch (e) {
    if (e.kind === "auth" || e.kind === "network") throw e;
    return { ok: true, label: "" }; // /key dəstəklənmirsə, canlı testə güvənirik
  }
}

/**
 * Açarı yoxlayır.
 *  mode "single": açar + model + canlı şəkil sorğusu.
 *  mode "pool":   açar + bütün pulsuz şəkil modelləri tapılır, bir hissəsi paralel test olunur; işləyənlər öndə saxlanılır.
 * Uğursuzluqda ORError atır.
 */
export async function testSlot({ key, mode = "single", model = "" }) {
  key = String(key || "").trim();
  if (!key) throw new ORError("API açarı daxil edilməyib.", "auth");
  const t0 = Date.now();
  const steps = [];
  const k = await checkKey(key);
  steps.push({ name: "Açar", detail: k.label || "etibarlıdır" });

  if (mode === "pool") {
    const free = (await listModels()).filter((m) => m.vision && m.free).map((m) => m.id);
    if (!free.length) throw new ORError("Pulsuz şəkil modeli tapılmadı.", "model");
    steps.push({ name: "Pulsuz modellər", detail: `${free.length} şəkil modeli tapıldı` });
    const ordered = preferOrder(free);
    const probe = ordered.slice(0, 5);
    const results = await Promise.allSettled(probe.map((m) => ping(key, m)));
    const working = probe.filter((_, i) => results[i].status === "fulfilled");
    if (!working.length) {
      const err = results.find((r) => r.status === "rejected")?.reason;
      throw new ORError(`Test olunan pulsuz modellərin heç biri cavab vermədi${err ? ": " + err.message : ""}`, err?.kind || "model");
    }
    const lat = Math.min(...results.filter((r) => r.status === "fulfilled").map((r) => r.value));
    steps.push({ name: "Model testi", detail: `${working.length}/${probe.length} model işləyir` });
    const freeModels = [...working, ...ordered.filter((m) => !working.includes(m))].slice(0, 40);
    return { ok: true, mode, label: k.label, latency_ms: lat, total_ms: Date.now() - t0, steps, freeModels, working: working.length, total: free.length };
  }

  model = String(model || "").trim() || DEFAULT_MODEL;
  let known = null;
  try { known = await listModels(); } catch { /* siyahı alınmadısa canlı test həll edər */ }
  if (known?.length) {
    const info = known.find((m) => m.id === model);
    if (!info) throw new ORError(`Model OpenRouter siyahısında tapılmadı: ${model}`, "model");
    if (!info.vision) throw new ORError(`Bu model şəkil qəbul etmir: ${model}`, "model");
  }
  steps.push({ name: "Model", detail: model });
  const ms = await ping(key, model);
  steps.push({ name: "Şəkil testi", detail: `${ms} ms` });
  return { ok: true, mode, label: k.label, model, latency_ms: ms, total_ms: Date.now() - t0, steps };
}

// ----------------------------------------------------------------------------- analiz
export function parseJson(text) {
  let t = String(text || "").trim().replace(/^```(?:json)?\s*|\s*```$/gi, "").trim();
  let obj;
  try { obj = JSON.parse(t); } catch {
    const m = /\{[\s\S]*\}/.exec(t);
    if (!m) throw new ORError("AI cavabı JSON deyil.", "parse");
    try { obj = JSON.parse(m[0]); } catch { throw new ORError("AI cavabı oxunmadı (JSON xətası).", "parse"); }
  }
  if (Array.isArray(obj)) obj = { certificates: obj };
  if (!obj || typeof obj !== "object") throw new ORError("AI cavabı gözlənilən formatda deyil.", "parse");
  obj.certificates = Array.isArray(obj.certificates) ? obj.certificates.filter((c) => c && typeof c === "object") : [];
  return obj;
}

function contentText(resp) {
  const msg = resp?.choices?.[0]?.message;
  if (!msg) throw new ORError("AI boş cavab qaytardı.", "parse");
  const c = msg.content;
  return Array.isArray(c) ? c.map((p) => p?.text || "").join("") : c || "";
}

/** Bir model ilə bir şəklin analizi (əvvəl json_schema, model dəstəkləmirsə adi sorğu). */
export async function analyzeOnce(key, model, dataUrl) {
  const base = {
    model, temperature: 0, max_tokens: 2200,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: [{ type: "text", text: USER_PROMPT }, { type: "image_url", image_url: { url: dataUrl } }] },
    ],
  };
  let resp;
  try {
    resp = await chat(key, { ...base, response_format: { type: "json_schema", json_schema: { name: "certificates", strict: true, schema: SCHEMA } } });
  } catch (e) {
    if (e.kind !== "model") throw e;
    resp = await chat(key, base);
  }
  const obj = parseJson(contentText(resp));
  const note = obj.image_quality_note ? ` · ${String(obj.image_quality_note).slice(0, 160)}` : "";
  obj.image_quality_note = `OpenRouter AI (${model})${note}`;
  return obj;
}

// Müvəqqəti "soyuma" müddətləri: problemli açar/model bir müddət atlanır ki, hər şəkil eyni xətanı gözləməsin.
const cooldowns = new Map();
const isCool = (k) => (cooldowns.get(k) || 0) > Date.now();
const cool = (k, ms) => cooldowns.set(k, Date.now() + ms);
export const resetCooldowns = () => cooldowns.clear();

export const KIND_LABEL = { skipped: "müvəqqəti atlandı", auth: "açar xətası", credits: "balans bitib", quota: "gündəlik limit", rate: "limit", model: "model xətası", network: "şəbəkə", parse: "oxunmayan cavab", error: "xəta" };

/** slots: [{n, key, active, mode:"single"|"pool", model, freeModels}] — n artan sırada: 1 əsas, qalanları ehtiyat. */
export async function analyzeChain(dataUrl, slots) {
  const ordered = slots.filter((s) => s.active && s.key).sort((a, b) => a.n - b.n);
  if (!ordered.length) throw new ORError("Aktiv OpenRouter açarı yoxdur.", "auth");
  const trail = [];
  for (const slot of ordered) {
    const sk = `s${slot.n}`;
    if (isCool(sk)) { trail.push({ slot: slot.n, kind: "skipped", message: "müvəqqəti atlandı" }); continue; }
    const pool = slot.mode === "pool";
    const models = pool ? preferOrder(slot.freeModels || []) : [slot.model || DEFAULT_MODEL];
    let tries = 0, rateHits = 0;
    for (const model of models) {
      const mk = `m${slot.n}|${model}`;
      if (isCool(mk)) continue;
      if (tries++ >= MAX_POOL_TRIES) break;
      try {
        const raw = await analyzeOnce(slot.key, model, dataUrl);
        return { raw, via: { slot: slot.n, model }, trail };
      } catch (e) {
        const kind = e.kind || "error";
        trail.push({ slot: slot.n, model, kind, message: e.message });
        if (kind === "auth" || kind === "credits") { cool(sk, 600_000); break; }
        if (kind === "quota") { cool(sk, 1_800_000); break; }
        if (kind === "rate") {
          cool(mk, 60_000);
          if (!pool || ++rateHits >= 3) { cool(sk, pool ? 300_000 : 60_000); break; }
        } else if (kind === "model") cool(mk, 600_000);
        else cool(mk, 30_000);
      }
    }
  }
  const err = new ORError("Bütün OpenRouter açarları cavab vermədi: " + describeTrail(trail), "exhausted");
  err.trail = trail;
  throw err;
}

/** "OpenRouter 1: limit → OpenRouter 2: şəbəkə" */
export function describeTrail(trail) {
  const bySlot = new Map();
  for (const t of trail) if (!bySlot.has(t.slot)) bySlot.set(t.slot, KIND_LABEL[t.kind] || t.kind);
  return [...bySlot].map(([n, why]) => `OpenRouter ${n}: ${why}`).join(" → ");
}
