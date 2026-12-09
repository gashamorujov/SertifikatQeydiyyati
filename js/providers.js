// Əlavə AI provayderləri: Gemini (Google) və Groq. Hər biri üçün açar + əl ilə yazılan model adı.
// DOM-dan asılı deyil. Şəkil artıq data-URL kimi verilir.
import { TEST_IMAGE } from "./config.js";
import { ORError, SYSTEM_PROMPT, USER_PROMPT, parseJson } from "./ai-common.js";

export const PROVIDERS = {
  gemini: {
    id: "gemini", name: "Gemini", abbr: "G", type: "gemini",
    base: "https://generativelanguage.googleapis.com/v1beta",
    keyPlaceholder: "AIza...", modelPlaceholder: "gemini-3.5-flash-lite",
    about: "Google Gemini API. Model adını özünüz yazırsınız.",
    keyUrl: "https://aistudio.google.com/apikey",
  },
  groq: {
    id: "groq", name: "Groq", abbr: "Q", type: "openai",
    base: "https://api.groq.com/openai/v1",
    keyPlaceholder: "gsk_...", modelPlaceholder: "qwen/qwen3.8-27b",
    about: "Groq API (OpenAI uyğun). Şəkil qəbul edən model yazın.",
    keyUrl: "https://console.groq.com/keys",
  },
};
export const PROVIDER_ORDER = ["gemini", "groq"];

/** Yapışdırılan açardakı artıq simvolları təmizləyir (boşluq, dırnaq, "Bearer "). */
export const cleanKey = (k) => String(k || "").trim().replace(/^["'`]+|["'`]+$/g, "").trim().replace(/^bearer\s+/i, "").replace(/\s+/g, "");
/** Model adı: boşluqlar və Gemini-nin "models/" prefiksi təmizlənir. */
export const cleanModel = (m) => String(m || "").trim().replace(/^models\//i, "");

// ----------------------------------------------------------------------------- xətalar
function errorFrom(p, status, data) {
  const msg = String(data?.error?.message || data?.message || (typeof data?.error === "string" ? data.error : "") || "").slice(0, 300);
  const tail = msg ? `: ${msg}` : "";
  const raw = (() => { try { return JSON.stringify(data || {}); } catch { return ""; } })();
  if (status === 401 || (status === 400 && /api[_ ]?key (not valid|invalid)|API_KEY_INVALID|invalid api key|incorrect api key/i.test(raw))) {
    return new ORError(`${p.name} API açarı yanlışdır və ya ləğv edilib (${status}).`, "auth", status);
  }
  if (status === 402) return new ORError(`${p.name} hesabında balans çatmır (402).`, "credits", status);
  if (status === 403) return new ORError(`${p.name} icazə vermədi (403)${tail}`, "auth", status);
  if (status === 429) {
    if (/per[- ]?day|daily|PerDay|tokens per day|requests per day/i.test(raw)) return new ORError(`${p.name} gündəlik limiti bitib (429).`, "quota", status);
    return new ORError(`${p.name} sorğu limiti aşıldı (429).`, "rate", status);
  }
  if (status === 413) return new ORError(`${p.name}: şəkil çox böyükdür (413).`, "model", status);
  if (status === 400 || status === 404 || status === 422) return new ORError(`${p.name}: model/sorğu xətası (${status})${tail}`, "model", status);
  return new ORError(`${p.name} xətası ${status}${tail}`, "error", status);
}

async function post(p, url, headers, body, timeout) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let res;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctl.signal });
  } catch (e) {
    throw new ORError(e?.name === "AbortError" ? `${p.name} cavab vermədi (vaxt bitdi).` : `${p.name}-ə qoşulmaq olmadı (şəbəkə).`, "network");
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* boş cavab */ }
  if (!res.ok) throw errorFrom(p, res.status, data);
  return data;
}

async function withRetry(fn, retries) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try { return await fn(); } catch (e) {
      last = e;
      const retryable = e.kind === "network" || (e.kind === "error" && e.status >= 500);
      if (!retryable || attempt === retries) throw e;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw last;
}

// ----------------------------------------------------------------------------- Gemini
function splitDataUrl(dataUrl) {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(String(dataUrl || ""));
  if (!m) throw new ORError("Şəkil formatı tanınmadı.", "parse");
  return { mime: m[1], data: m[2] };
}

async function geminiCall(p, key, model, { system, text, dataUrl, maxTokens, json, timeout, retries }) {
  const { mime, data } = splitDataUrl(dataUrl);
  const body = {
    contents: [{ role: "user", parts: [{ text }, { inlineData: { mimeType: mime, data } }] }],
    generationConfig: { temperature: 0, maxOutputTokens: maxTokens, ...(json ? { responseMimeType: "application/json" } : {}) },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const url = `${p.base}/models/${encodeURIComponent(model)}:generateContent`;
  const resp = await withRetry(() => post(p, url, { "x-goog-api-key": key }, body, timeout), retries);
  const block = resp?.promptFeedback?.blockReason;
  if (block) throw new ORError(`Gemini sorğunu blokladı (${block}).`, "model");
  const cand = resp?.candidates?.[0];
  const out = (cand?.content?.parts || []).filter((x) => x && !x.thought).map((x) => x.text || "").join("");
  return { text: out, finish: cand?.finishReason || "" };
}

// ----------------------------------------------------------------------------- OpenAI uyğun (Groq)
async function openaiCall(p, key, model, { system, text, dataUrl, maxTokens, json, timeout, retries }) {
  const messages = [
    ...(system ? [{ role: "system", content: system }] : []),
    { role: "user", content: [{ type: "text", text }, { type: "image_url", image_url: { url: dataUrl } }] },
  ];
  const base = { model, temperature: 0, max_tokens: maxTokens, messages };
  const send = (payload) => withRetry(() => post(p, `${p.base}/chat/completions`, { Authorization: `Bearer ${key}` }, payload, timeout), retries);
  let resp;
  try {
    resp = await send(json ? { ...base, response_format: { type: "json_object" } } : base);
  } catch (e) {
    if (!json || e.kind !== "model") throw e;
    resp = await send(base); // model JSON rejimini dəstəkləmir: adi sorğu
  }
  const msg = resp?.choices?.[0]?.message;
  if (!msg) throw new ORError(`${p.name} boş cavab qaytardı.`, "parse");
  const c = msg.content;
  return { text: Array.isArray(c) ? c.map((x) => x?.text || "").join("") : c || "", finish: resp.choices[0].finish_reason || "" };
}

const call = (p, key, model, opts) => (p.type === "gemini" ? geminiCall : openaiCall)(p, key, model, opts);

// ----------------------------------------------------------------------------- test
/** Açar + model + canlı şəkil sorğusu. Uğursuzluqda ORError atır. */
export async function testProvider({ provider, key, model }) {
  const p = PROVIDERS[provider];
  if (!p) throw new ORError("Naməlum provayder.", "model");
  key = cleanKey(key);
  model = cleanModel(model);
  if (!key) throw new ORError("API açarı daxil edilməyib.", "auth");
  if (!model) throw new ORError("Model adı yazılmayıb. Məsələn: " + p.modelPlaceholder, "model");
  const t = Date.now();
  try {
    await call(p, key, model, { text: "Reply with the single word OK.", dataUrl: TEST_IMAGE, maxTokens: 24, json: false, timeout: 40000, retries: 0 });
  } catch (e) {
    if (e.kind === "model") throw new ORError(`Model "${model}" qəbul edilmədi. Adın düzgün yazıldığını və modelin şəkil qəbul etdiyini yoxlayın. (${e.message})`, "model", e.status);
    throw e;
  }
  const ms = Date.now() - t;
  return {
    ok: true, provider, model, latency_ms: ms, total_ms: ms,
    steps: [{ name: "Açar", detail: "qəbul edildi" }, { name: "Model", detail: model }, { name: "Şəkil testi", detail: `${ms} ms` }],
  };
}

// ----------------------------------------------------------------------------- analiz
/** Bir provayder və bir model ilə bir şəklin analizi. */
export async function analyzeProviderOnce(provider, key, model, dataUrl) {
  const p = PROVIDERS[provider];
  if (!p) throw new ORError("Naməlum provayder.", "model");
  if (!model) throw new ORError(`${p.name}: model adı yazılmayıb.`, "model");
  const { text, finish } = await call(p, key, model, { system: SYSTEM_PROMPT, text: USER_PROMPT, dataUrl, maxTokens: 4096, json: true, timeout: 90000, retries: 1 });
  if (!text.trim()) throw new ORError(finish === "length" || finish === "MAX_TOKENS" ? `${p.name} cavabı yarımçıq kəsildi.` : `${p.name} boş cavab qaytardı.`, "parse");
  const obj = parseJson(text);
  const note = obj.image_quality_note ? ` · ${String(obj.image_quality_note).slice(0, 160)}` : "";
  obj.image_quality_note = `${p.name} AI (${model})${note}`;
  return obj;
}
