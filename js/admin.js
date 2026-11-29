// OpenRouter admin paneli: giriş kodu, çoxlu açar yuvaları (OpenRouter 1, 2, 3 ...), avtomatik test və canlı sinxronizasiya.
import { $, h, btn, chip, icon, toast, ask } from "./ui.js";
import { store, subscribe, setSlot, removeSlot, setAdminHash } from "./firebase.js";
import { testSlot, listModels, FALLBACK_MODELS, resetCooldowns } from "./openrouter.js";
import { sha256Hex } from "./hash.js";
import { DEFAULT_ADMIN_CODE, DEFAULT_MODEL } from "./config.js";

const root = () => $("#tab-ai");
const SESSION_KEY = "sr_admin";

const ui = {
  loginMsg: "", codeMsg: null, newCode: "", models: FALLBACK_MODELS, modelsLoaded: false,
  draftNs: [], slots: {}, wasUnlocked: false,
};
const su = (n) => (ui.slots[n] ||= { key: "", model: "", busy: false, msg: null });

let defaultHash = null;
const curHash = () => store.adminHash || defaultHash;
const session = { get: () => { try { return sessionStorage.getItem(SESSION_KEY); } catch { return null; } }, set: (v) => { try { sessionStorage.setItem(SESSION_KEY, v); } catch { /* private mode */ } }, clear: () => { try { sessionStorage.removeItem(SESSION_KEY); } catch { /* */ } } };
const unlocked = () => !!curHash() && session.get() === curHash();

// ----------------------------------------------------------------------------- əməliyyatlar
async function login(code) {
  const hash = await sha256Hex(String(code).trim());
  if (hash === curHash()) {
    session.set(hash);
    ui.loginMsg = "";
    loadModels();
  } else ui.loginMsg = "Giriş kodu yanlışdır.";
  render();
}

async function changeCode() {
  const code = ui.newCode.trim();
  if (code.length < 3 || code.length > 64) { ui.codeMsg = { kind: "err", text: "Kod 3-64 simvol olmalıdır." }; return render(); }
  try {
    const hash = await sha256Hex(code);
    const prev = session.get();
    session.set(hash); // canlı hadisə gəlməmişdən əvvəl: bu cihaz kilidlənməsin
    try { await setAdminHash(hash); } catch (err) { if (prev) session.set(prev); throw err; }
    ui.newCode = "";
    ui.codeMsg = { kind: "ok", text: "Giriş kodu dəyişdirildi. Bütün cihazlarda dərhal qüvvəyə mindi." };
  } catch (e) { ui.codeMsg = { kind: "err", text: e.message }; }
  render();
}

const stored = (s, patch = {}) => ({ key: s.key, active: s.active, mode: s.mode, model: s.model, freeModels: s.freeModels, testedAt: s.testedAt, latencyMs: s.latencyMs, working: s.working, total: s.total, lastError: s.lastError, ...patch });

async function activate(n) {
  const u = su(n);
  const saved = store.slots.find((s) => s.n === n);
  const key = u.key.trim() || saved?.key || "";
  const mode = n > 2 ? "pool" : "single";
  const model = u.model.trim() || saved?.model || DEFAULT_MODEL;
  u.busy = true;
  u.msg = { kind: "wait", text: mode === "pool" ? "Açar və pulsuz şəkil modelləri test olunur..." : "Açar, model və şəkil dəstəyi test olunur..." };
  render();
  try {
    const r = await testSlot({ key, mode, model });
    await setSlot(n, {
      key, active: true, mode, model: mode === "single" ? model : "", freeModels: r.freeModels || [],
      testedAt: Date.now(), latencyMs: r.latency_ms, working: r.working || 0, total: r.total || 0, lastError: "",
    });
    resetCooldowns();
    u.key = "";
    ui.draftNs = ui.draftNs.filter((x) => x !== n);
    u.msg = { kind: "ok", text: `Qoşuldu və aktivdir (${r.latency_ms} ms)`, steps: r.steps };
    toast(`OpenRouter ${n} aktivdir`);
  } catch (e) {
    u.msg = { kind: "err", text: e.message };
    if (saved) await setSlot(n, stored(saved, { active: false, lastError: e.message })).catch(() => {});
  }
  u.busy = false;
  render();
}

async function deactivate(n) {
  const saved = store.slots.find((s) => s.n === n);
  if (!saved) return;
  try {
    await setSlot(n, stored(saved, { active: false }));
    su(n).msg = { kind: "warn", text: n === 1 ? "OpenRouter 1 deaktiv edildi." : `OpenRouter ${n} deaktiv edildi, ehtiyat kimi istifadə olunmayacaq.` };
  } catch (e) { su(n).msg = { kind: "err", text: e.message }; }
  render();
}

async function removeKey(n) {
  const draft = ui.draftNs.includes(n);
  const pool = n > 2;
  const ok = draft || await ask(pool ? `OpenRouter ${n} tamamilə silinsin?` : `OpenRouter ${n} üçün saxlanılan açar silinsin?`, { title: "Silinsin?", ok: "Sil", danger: true });
  if (!ok) return;
  try {
    if (pool) await removeSlot(n).catch(() => {});
    else await setSlot(n, { key: "", active: false, mode: "single", model: "", freeModels: [], testedAt: 0, latencyMs: 0, working: 0, total: 0, lastError: "" });
    ui.draftNs = ui.draftNs.filter((x) => x !== n);
    delete ui.slots[n];
    toast("Silindi");
  } catch (e) { toast(e.message, "err"); }
  render();
}

function addSlot() {
  const n = Math.max(2, ...store.slots.map((s) => s.n), ...ui.draftNs) + 1;
  ui.draftNs.push(n);
  render();
}

function loadModels() {
  if (ui.modelsLoaded) return;
  ui.modelsLoaded = true;
  listModels().then((all) => { ui.models = all.filter((m) => m.vision).map((m) => m.id).sort(); render(); }).catch(() => {});
}

// ----------------------------------------------------------------------------- görünüş
const ago = (t) => {
  if (!t) return "";
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "indicə" : m < 60 ? `${m} dəq əvvəl` : m < 1440 ? `${Math.round(m / 60)} saat əvvəl` : `${Math.round(m / 1440)} gün əvvəl`;
};

function msgBox(msg) {
  if (!msg) return null;
  const kind = { ok: "ok", err: "err", warn: "warn", wait: "info" }[msg.kind] || "info";
  return h("div", { class: `note note-${kind}`, role: msg.kind === "err" ? "alert" : "status" },
    msg.kind === "wait" ? h("span", { class: "spin" }) : icon(msg.kind === "ok" ? "check" : "alert"),
    h("div", {}, h("div", {}, msg.text),
      msg.steps ? h("ul", { class: "steps" }, msg.steps.map((s) => h("li", {}, icon("check"), `${s.name}: ${s.detail}`))) : null));
}

function slotCard(n) {
  const saved = store.slots.find((s) => s.n === n);
  const u = su(n);
  const pool = n > 2;
  const state = saved?.active ? chip("Aktiv", "ok", "check") : saved?.lastError ? chip("Xəta", "err", "alert") : saved?.key ? chip("Deaktiv") : chip("Boşdur");
  const hint = saved?.key ? `•••• ${saved.key.slice(-4)}` : "";
  const keyInput = h("input", {
    class: "field mono", type: "password", "data-f": `key-${n}`, value: u.key, placeholder: saved?.key ? `Saxlanılıb: ${hint}` : "sk-or-v1-...",
    autocomplete: "off", autocapitalize: "off", spellcheck: "false", disabled: u.busy,
    oninput: (e) => { u.key = e.target.value; sync(); },
    onkeydown: (e) => { if (e.key === "Enter" && !u.busy && canAct()) activate(n); },
  });
  const canAct = () => !!(u.key.trim() || saved?.key);
  const sync = () => { if (actBtn) actBtn.disabled = u.busy || !canAct(); };
  let actBtn = null;
  const modelInput = pool ? null : h("input", {
    class: "field mono", type: "text", "data-f": `model-${n}`, list: "or-models", value: u.model || saved?.model || DEFAULT_MODEL,
    autocomplete: "off", autocapitalize: "off", spellcheck: "false", disabled: u.busy, oninput: (e) => { u.model = e.target.value; },
  });
  actBtn = btn(saved?.active ? "Yenidən test et" : pool ? "Əlavə et və aktiv et" : "Aktiv et", { variant: "primary", icon: saved?.active ? "refresh" : "check", disabled: u.busy || !canAct(), onclick: () => activate(n) });

  return h("section", { class: "card slot" },
    h("div", { class: "slot-head" },
      h("div", {}, h("h3", {}, `OpenRouter ${n}`), h("p", { class: "muted" }, n === 1 ? "Əsas açar. Şəkillər əvvəlcə bununla oxunur." : `Ehtiyat açar. OpenRouter ${n - 1} xəta verərsə avtomatik işə düşür.`)),
      state),
    h("div", { class: "slot-mode" }, icon(pool ? "bolt" : "key"), pool ? "Rejim: şəkil dəstəkləyən bütün pulsuz modellər (avtomatik)" : "Rejim: seçilmiş tək model"),
    h("label", { class: "lbl" }, "API açarı", keyInput),
    pool ? null : h("label", { class: "lbl" }, "Model (şəkil qəbul edən)", modelInput),
    pool && saved?.freeModels?.length ? h("p", { class: "muted" }, `${saved.freeModels.length} pulsuz şəkil modeli tapılıb, test zamanı ${saved.working} model işləyirdi (${ago(saved.testedAt)}).`) : null,
    !pool && saved?.testedAt && saved.active ? h("p", { class: "muted" }, `Son test: ${ago(saved.testedAt)}, ${saved.latencyMs} ms.`) : null,
    saved?.lastError && !saved.active ? h("div", { class: "note note-err" }, icon("alert"), h("div", {}, saved.lastError)) : null,
    msgBox(u.msg),
    h("div", { class: "actions" },
      actBtn,
      saved?.active ? btn("Deaktiv et", { variant: "secondary", disabled: u.busy, onclick: () => deactivate(n) }) : null,
      saved?.key || pool ? btn(pool ? "Sil" : "Açarı sil", { variant: "danger", icon: "trash", disabled: u.busy, onclick: () => removeKey(n) }) : null));
}

function summary() {
  const active = store.slots.filter((s) => s.active && s.key).sort((a, b) => a.n - b.n);
  return h("section", { class: "card" },
    h("div", { class: "slot-head" },
      h("div", {}, h("h3", {}, "İş qaydası"),
        h("p", { class: "muted" }, "Şəkil əvvəlcə aktiv olan ən kiçik nömrəli açarla oxunur. Limit, balans və ya şəbəkə xətası olarsa avtomatik növbəti aktiv açara keçir. Aktiv açar yoxdursa və ya hamısı uğursuz olarsa yerli OCR işləyir.")),
      active.length ? chip(`${active.length} aktiv`, "ok", "check") : chip("Aktiv açar yoxdur", "neutral")),
    active.length ? h("div", { class: "chain" }, active.flatMap((s, i) => [i ? icon("arrow") : null, chip(`OpenRouter ${s.n}`, "neutral")])) : null);
}

function lockView() {
  const input = h("input", {
    class: "field", type: "password", "data-f": "login", placeholder: "Giriş kodu", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    onkeydown: (e) => { if (e.key === "Enter") login(e.target.value); },
  });
  return h("section", { class: "card lock" },
    h("div", { class: "lock-ic" }, icon("lock")),
    h("h2", {}, "OpenRouter bölməsi"),
    h("p", { class: "muted" }, "Davam etmək üçün giriş kodunu daxil edin."),
    input,
    ui.loginMsg ? h("div", { class: "note note-err", role: "alert" }, icon("alert"), ui.loginMsg) : null,
    btn("Daxil ol", { variant: "primary", size: "lg", cls: "btn-block", onclick: () => login(input.value) }));
}

function adminView() {
  const nums = [...new Set([1, 2, ...store.slots.map((s) => s.n), ...ui.draftNs])].sort((a, b) => a - b);
  return h("div", { class: "admin" },
    h("div", { class: "admin-head" },
      h("div", {}, h("h2", {}, "OpenRouter"), h("p", { class: "muted" }, "Dəyişikliklər bütün istifadəçilərə dərhal tətbiq olunur.")),
      btn("Çıxış", { variant: "secondary", icon: "logout", onclick: () => { session.clear(); ui.wasUnlocked = false; render(); } })),
    summary(),
    ...nums.map(slotCard),
    btn("Yeni OpenRouter əlavə et", { variant: "secondary", icon: "plus", size: "lg", cls: "btn-block", onclick: addSlot }),
    h("section", { class: "card" },
      h("h3", {}, "Giriş kodu"),
      h("p", { class: "muted" }, "Bu bölməyə daxil olmaq üçün kod. Dəyişdikdə bütün cihazlarda yeni kod tələb olunur."),
      h("div", { class: "inline" },
        h("input", { class: "field", type: "text", "data-f": "newcode", value: ui.newCode, placeholder: "Yeni giriş kodu", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
          oninput: (e) => { ui.newCode = e.target.value; }, onkeydown: (e) => { if (e.key === "Enter") changeCode(); } }),
        btn("Kodu dəyiş", { variant: "primary", onclick: changeCode })),
      msgBox(ui.codeMsg)),
    h("div", { class: "note note-warn" }, icon("shield"),
      h("div", {}, "Açarlar bütün istifadəçilər üçün canlı bazada saxlanılır, saytı açan hər kəs onları texniki olaraq oxuya bilər. Kredit limiti qoyulmuş və ya yalnız pulsuz modellərdən istifadə edən açarlar tövsiyə olunur.")),
    h("datalist", { id: "or-models" }, ui.models.map((m) => h("option", { value: m }))));
}

export function render() {
  const el = root();
  if (!el) return;
  const active = document.activeElement;
  const focus = el.contains(active) && active.dataset?.f ? { f: active.dataset.f, s: active.selectionStart, e: active.selectionEnd } : null;
  const isOpen = unlocked();
  if (ui.wasUnlocked && !isOpen && curHash()) toast("Giriş kodu dəyişdirilib, yenidən daxil olun.");
  ui.wasUnlocked = isOpen;
  el.replaceChildren(isOpen ? adminView() : lockView());
  if (focus) {
    const next = el.querySelector(`[data-f="${focus.f}"]`);
    if (next) { next.focus(); try { next.setSelectionRange(focus.s, focus.e); } catch { /* password/number */ } }
  }
}

export function initAdmin() {
  sha256Hex(DEFAULT_ADMIN_CODE).then((hsh) => { defaultHash = hsh; render(); if (unlocked()) loadModels(); });
  subscribe((what) => { if (what === "settings" || what === "online") render(); });
  render();
}
