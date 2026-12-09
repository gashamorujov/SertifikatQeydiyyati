// AI admin paneli: giriş kodu, OpenRouter açarları, Gemini və Groq açarları, avtomatik test və canlı sinxronizasiya.
import { $, h, btn, chip, icon, toast, ask } from "./ui.js";
import { store, subscribe, aiSlots, setSlot, removeSlot, setProvider, removeProvider, setAdminHash } from "./firebase.js";
import { testSlot, listModels, FALLBACK_MODELS, resetCooldowns, slotMeta } from "./openrouter.js";
import { PROVIDERS, PROVIDER_ORDER, testProvider, cleanKey, cleanModel } from "./providers.js";
import { sha256Hex } from "./hash.js";
import { DEFAULT_ADMIN_CODE, DEFAULT_MODEL } from "./config.js";

const root = () => $("#tab-ai");
const SESSION_KEY = "sr_admin";

const ui = {
  loginMsg: "", loginDraft: "", codeMsg: null, newCode: "", models: FALLBACK_MODELS, modelsLoaded: false, wasUnlocked: false,
  draftNs: [],     // əlavə edilməkdə olan OpenRouter nömrələri
  auto: {},        // provayder -> avtomatik boş kartın nömrəsi
  extra: [],       // [{provider, n}] "Yeni açar" ilə açılmış boş kartlar
  slots: {},       // kart id -> {key, model, mode, busy, msg, show}
  cleaned: new Set(),
};
const su = (id) => (ui.slots[id] ||= { key: "", model: null, mode: null, busy: false, msg: null, show: false });

let defaultHash = null;
const ready = () => !!defaultHash && store.settingsReady;     // kodu yalnız bazadakı cari hash məlum olduqda yoxlayırıq
const curHash = () => store.adminHash || defaultHash;

/**
 * Giriş yadda saxlanılır (localStorage): səhifə yenilənəndə, sayt bağlanıb yenidən açılanda kod soruşulmur.
 * Kod dəyişdirildikdə saxlanılan hash artıq uyğun gəlmir və kod yenidən tələb olunur.
 * localStorage bağlıdırsa (gizli rejim) sessionStorage ilə işləyir.
 */
const STORES = ["localStorage", "sessionStorage"];
const session = {
  get() {
    for (const s of STORES) { try { const v = window[s].getItem(SESSION_KEY); if (v) return v; } catch { /* bloklanıb */ } }
    return null;
  },
  set(v) {
    for (const s of STORES) { try { window[s].setItem(SESSION_KEY, v); return; } catch { /* növbəti */ } }
  },
  clear() {
    for (const s of STORES) { try { window[s].removeItem(SESSION_KEY); } catch { /* */ } }
  },
};
const unlocked = () => ready() && !!curHash() && session.get() === curHash();

// ----------------------------------------------------------------------------- kart identifikatorları
const isOr = (ref) => !ref.provider || ref.provider === "openrouter";
const idOf = (ref) => (isOr(ref) ? `s${ref.n}` : `p${ref.n}`);
const savedOf = (ref) => (isOr(ref) ? store.slots : store.providers).find((s) => s.n === ref.n && (isOr(ref) || s.provider === ref.provider));
const labelOf = (ref) => (isOr(ref) ? `OpenRouter ${ref.n}` : savedOf(ref)?.label || PROVIDERS[ref.provider].name);

/** OpenRouter kartının rejimi: saxlanılıbsa saxlanılan, yoxsa seçilən (ilkin: 1-2 tək model, 3+ pulsuz modellər). */
function orMode(ref) {
  const saved = savedOf(ref);
  if (saved?.key) return saved.mode;
  return su(idOf(ref)).mode ?? (ref.n > 2 ? "pool" : "single");
}

function allocN() {
  return Math.max(0, ...store.providers.map((p) => p.n), ...Object.values(ui.auto), ...ui.extra.map((d) => d.n)) + 1;
}
/** Provayderin kartları: saxlanılanlar + (yoxdursa) avtomatik boş kart + əl ilə açılmış boş kartlar. */
function refsOf(provider) {
  const saved = store.providers.filter((p) => p.provider === provider).map((p) => ({ provider, n: p.n, draft: false }));
  const extras = ui.extra.filter((d) => d.provider === provider && !saved.some((s) => s.n === d.n)).map((d) => ({ ...d, draft: true, removable: true }));
  const out = [...saved, ...extras];
  if (!out.length && store.settingsReady) {
    ui.auto[provider] ||= allocN();
    out.push({ provider, n: ui.auto[provider], draft: true, removable: false });
  }
  return out.sort((a, b) => a.n - b.n);
}
/** OpenRouter kartlarının nömrələri: açarı olanlar + əlavə edilənlər. Heç biri yoxdursa 1 nömrəli boş kart. */
function orNumbers() {
  const nums = new Set([...store.slots.filter((s) => s.key).map((s) => s.n), ...ui.draftNs]);
  if (!nums.size) nums.add(1);
  return [...nums].sort((a, b) => a - b);
}

// ----------------------------------------------------------------------------- giriş kodu
async function login(code) {
  if (!ready()) return;
  const hash = await sha256Hex(String(code).trim());
  if (hash === curHash()) {
    session.set(hash);
    ui.loginMsg = "";
    ui.loginDraft = "";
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
    ui.codeMsg = { kind: "ok", text: "Kod dəyişdirildi. Digər cihazlarda yenidən tələb olunacaq." };
  } catch (e) { ui.codeMsg = { kind: "err", text: e.message }; }
  render();
}

// ----------------------------------------------------------------------------- əməliyyatlar
const orStored = (s, patch = {}) => ({ key: s.key, active: s.active, mode: s.mode, model: s.model, freeModels: s.freeModels, testedAt: s.testedAt, latencyMs: s.latencyMs, working: s.working, total: s.total, lastError: s.lastError, ...patch });
const provStored = (s, patch = {}) => ({ provider: s.provider, key: s.key, model: s.model, active: s.active, testedAt: s.testedAt, latencyMs: s.latencyMs, lastError: s.lastError, ...patch });

async function activate(ref) {
  const id = idOf(ref);
  const u = su(id);
  const saved = savedOf(ref);
  const ext = !isOr(ref);
  const key = (ext ? cleanKey(u.key) : u.key.trim()) || saved?.key || "";
  const mode = ext ? "single" : orMode(ref);
  const model = ext ? cleanModel(u.model ?? saved?.model ?? "") : (u.model ?? saved?.model ?? "").trim() || DEFAULT_MODEL;
  u.busy = true;
  u.msg = { kind: "wait", text: "Test olunur..." };
  render();
  try {
    let r;
    if (ext) {
      r = await testProvider({ provider: ref.provider, key, model });
      await setProvider(ref.n, { provider: ref.provider, key, model, active: true, testedAt: Date.now(), latencyMs: r.latency_ms, lastError: "" });
    } else {
      r = await testSlot({ key, mode, model });
      await setSlot(ref.n, {
        key, active: true, mode, model: mode === "single" ? model : "", freeModels: r.freeModels || [],
        testedAt: Date.now(), latencyMs: r.latency_ms, working: r.working || 0, total: r.total || 0, lastError: "",
      });
    }
    resetCooldowns();
    u.key = "";
    u.model = null;
    u.mode = null;
    u.show = false;
    u.msg = null;
    if (!ext) ui.draftNs = ui.draftNs.filter((x) => x !== ref.n);
    toast(`${labelOf(ref)} aktivdir`);
  } catch (e) {
    u.msg = { kind: "err", text: e.message };
    if (saved?.key) {
      const patch = { active: false, lastError: e.message };
      await (ext ? setProvider(ref.n, provStored(saved, patch)) : setSlot(ref.n, orStored(saved, patch))).catch(() => {});
    }
  }
  u.busy = false;
  render();
}

async function deactivate(ref) {
  const saved = savedOf(ref);
  if (!saved) return;
  try {
    await (isOr(ref) ? setSlot(ref.n, orStored(saved, { active: false })) : setProvider(ref.n, provStored(saved, { active: false })));
    resetCooldowns();
    su(idOf(ref)).msg = null;
    toast(`${labelOf(ref)} deaktiv edildi`);
  } catch (e) { su(idOf(ref)).msg = { kind: "err", text: e.message }; }
  render();
}

/** Kartı silir: saxlanılmış açar bazadan silinir (təsdiqlə), boş kart sadəcə götürülür. */
async function removeKey(ref) {
  const ext = !isOr(ref);
  const saved = savedOf(ref);
  const stored = ext ? !!saved : !!saved?.key;
  if (stored && !(await ask(`${labelOf(ref)} silinsin?`, { title: "Silinsin?", ok: "Sil", danger: true }))) return;
  try {
    if (ext) {
      if (saved) await removeProvider(ref.n);
      ui.extra = ui.extra.filter((d) => !(d.provider === ref.provider && d.n === ref.n));
    } else {
      if (saved) await removeSlot(ref.n);
      ui.draftNs = ui.draftNs.filter((x) => x !== ref.n);
    }
    delete ui.slots[idOf(ref)];
    resetCooldowns();
    if (stored) toast("Silindi");
  } catch (e) { toast(e.message, "err"); }
  render();
}

function addOrSlot() {
  const n = Math.max(2, ...store.slots.map((s) => s.n), ...ui.draftNs) + 1;
  ui.draftNs.push(n);
  render();
}
function addProviderCard(provider) {
  ui.extra.push({ provider, n: allocN() });
  render();
}

/** Açarı olmayan köhnə OpenRouter qeydləri (əvvəlki "sil" onları boş saxlayırdı) bazadan təmizlənir. */
function cleanupBlankSlots() {
  if (!unlocked()) return;
  for (const s of store.slots) {
    if (s.key || s.active || ui.cleaned.has(s.n)) continue;
    ui.cleaned.add(s.n);
    removeSlot(s.n).catch(() => {});
  }
}

function loadModels() {
  if (ui.modelsLoaded) return;
  ui.modelsLoaded = true;
  listModels().then((all) => { ui.models = all.filter((m) => m.vision).map((m) => m.id).sort(); render(); }).catch(() => {});
}

// ----------------------------------------------------------------------------- ümumi görünüş hissələri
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
    h("div", { class: "note-body" }, msg.text));
}

const stateChip = (saved) => saved?.active ? chip("Aktiv", "ok", "check") : saved?.lastError ? chip("Xəta", "err", "alert") : saved?.key ? chip("Deaktiv") : null;

/** API açarı sahəsi: göstər/gizlət düyməsi ilə. */
function keyField(id, u, saved, placeholder, onEnter, sync) {
  const input = h("input", {
    class: "field mono", type: u.show ? "text" : "password", "data-f": `key-${id}`, value: u.key,
    placeholder: saved?.key ? `Saxlanılıb: •••• ${saved.key.slice(-4)}` : placeholder,
    autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false", disabled: u.busy,
    oninput: (e) => { u.key = e.target.value; sync(); },
    onkeydown: (e) => { if (e.key === "Enter") onEnter(); },
  });
  const eye = h("button", {
    type: "button", class: "input-eye", "data-f": `eye-${id}`, title: u.show ? "Gizlət" : "Göstər", "aria-label": u.show ? "Açarı gizlət" : "Açarı göstər", "aria-pressed": String(u.show),
    onclick: () => { u.show = !u.show; render(); },
  }, icon(u.show ? "eye-off" : "eye"));
  return h("label", { class: "lbl" }, h("span", { class: "lbl-t" }, "API açarı"), h("span", { class: "input-wrap" }, input, eye));
}

/** Kartın ümumi çərçivəsi: başlıq, vəziyyət və səliqəli sil düyməsi (sağ yuxarı küncdə). */
function slotShell(ref, { title, meta, state, removable, busy, children }) {
  return h("article", { class: "card slot", "data-id": idOf(ref) },
    h("div", { class: "slot-head" },
      h("div", { class: "slot-title" }, h("h4", {}, title), meta ? h("p", { class: "muted" }, meta) : null),
      state,
      removable ? h("button", { type: "button", class: "icon-del", title: "Sil", "aria-label": `${title} sil`, disabled: busy, onclick: () => removeKey(ref) }, icon("trash")) : null),
    ...children);
}

const errNote = (saved) => saved?.lastError && !saved.active ? h("div", { class: "note note-err" }, icon("alert"), h("div", { class: "note-body" }, saved.lastError)) : null;

// ----------------------------------------------------------------------------- OpenRouter kartı
function orCard(n) {
  const ref = { provider: "openrouter", n };
  const saved = savedOf(ref)?.key ? savedOf(ref) : null;
  const u = su(idOf(ref));
  const pool = orMode(ref) === "pool";
  const canAct = () => !!(u.key.trim() || saved?.key);
  let actBtn = null;
  const sync = () => { if (actBtn) actBtn.disabled = u.busy || !canAct(); };
  const go = () => { if (!u.busy && canAct()) activate(ref); };

  actBtn = btn(saved?.active ? "Yenidən test et" : "Aktiv et", { variant: "primary", icon: saved?.active ? "refresh" : "check", disabled: u.busy || !canAct(), onclick: go });

  const modeBtn = (value, text) => h("button", {
    type: "button", class: "seg-b", "aria-pressed": String((pool ? "pool" : "single") === value), disabled: u.busy,
    onclick: () => { u.mode = value; render(); },
  }, text);

  const meta = pool
    ? (saved?.freeModels?.length ? `Pulsuz modellər, ${saved.freeModels.length} model` : saved ? "Pulsuz modellər" : "")
    : saved?.active && saved.testedAt ? `Son test ${ago(saved.testedAt)}, ${saved.latencyMs} ms` : "";

  return slotShell(ref, {
    title: `OpenRouter ${n}`, meta, state: stateChip(saved), busy: u.busy,
    removable: !!saved || ui.draftNs.includes(n),
    children: [
      saved ? null : h("div", { class: "seg", role: "group", "aria-label": "Rejim" }, modeBtn("pool", "Pulsuz modellər"), modeBtn("single", "Tək model")),
      keyField(`s${n}`, u, saved, "sk-or-v1-...", go, sync),
      pool ? null : h("label", { class: "lbl" }, h("span", { class: "lbl-t" }, "Model"),
        h("input", {
          class: "field mono", type: "text", "data-f": `model-s${n}`, list: "or-models", value: u.model ?? saved?.model ?? DEFAULT_MODEL,
          autocomplete: "off", autocapitalize: "off", spellcheck: "false", disabled: u.busy, oninput: (e) => { u.model = e.target.value; },
          onkeydown: (e) => { if (e.key === "Enter") go(); },
        })),
      errNote(saved),
      msgBox(u.msg),
      h("div", { class: "slot-actions" },
        actBtn,
        saved?.active ? btn("Deaktiv et", { variant: "ghost", disabled: u.busy, onclick: () => deactivate(ref) }) : null),
    ],
  });
}

// ----------------------------------------------------------------------------- Gemini / Groq kartı
function providerCard(ref, idx = 0, total = 1) {
  const p = PROVIDERS[ref.provider];
  const id = idOf(ref);
  const saved = savedOf(ref);
  const u = su(id);
  const curModel = () => cleanModel(u.model ?? saved?.model ?? "");
  const canAct = () => !!(cleanKey(u.key) || saved?.key) && !!curModel();
  let actBtn = null;
  const sync = () => { if (actBtn) actBtn.disabled = u.busy || !canAct(); };
  const go = () => { if (!u.busy && canAct()) activate(ref); };

  actBtn = btn(saved?.active ? "Yenidən test et" : "Aktiv et", { variant: "primary", icon: saved?.active ? "refresh" : "check", disabled: u.busy || !canAct(), onclick: go });

  return slotShell(ref, {
    title: total > 1 ? `${p.name} ${idx + 1}` : p.name,
    meta: saved?.active && saved.testedAt ? `Son test ${ago(saved.testedAt)}, ${saved.latencyMs} ms` : "",
    state: stateChip(saved), busy: u.busy,
    removable: !!saved || !!ref.removable,
    children: [
      keyField(id, u, saved, p.keyPlaceholder, go, sync),
      h("label", { class: "lbl" }, h("span", { class: "lbl-t" }, "Model"),
        h("input", {
          class: "field mono", type: "text", "data-f": `model-${id}`, value: u.model ?? saved?.model ?? "", placeholder: p.modelPlaceholder,
          autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false", disabled: u.busy,
          oninput: (e) => { u.model = e.target.value; sync(); },
          onkeydown: (e) => { if (e.key === "Enter") go(); },
        })),
      errNote(saved),
      msgBox(u.msg),
      h("div", { class: "slot-actions" },
        actBtn,
        saved?.active ? btn("Deaktiv et", { variant: "ghost", disabled: u.busy, onclick: () => deactivate(ref) }) : null),
    ],
  });
}

// ----------------------------------------------------------------------------- bölmələr
function section({ id, badge, title, addBtn, cards }) {
  return h("section", { class: "prov", "aria-labelledby": `sec-${id}` },
    h("div", { class: "prov-head" },
      h("span", { class: "badge", "data-p": badge.p }, badge.t),
      h("h3", { id: `sec-${id}` }, title),
      addBtn),
    h("div", { class: "slots" }, cards));
}

function summary() {
  const active = aiSlots().map((s) => ({ ...s, ...slotMeta(s) })).sort((a, b) => a.order - b.order);
  return h("section", { class: "card order" },
    h("h3", {}, "İş qaydası"),
    active.length
      ? h("div", { class: "chain", "aria-label": "Aktiv açarların sırası" }, active.flatMap((s, i) => [i ? icon("arrow") : null, chip(s.label, "neutral")]))
      : h("p", { class: "muted" }, "Aktiv açar yoxdur, yerli OCR işləyir."),
    h("p", { class: "muted" }, "Xəta olarsa növbəti açara keçilir."));
}

function loadingView() {
  return h("section", { class: "card lock" },
    store.error
      ? [h("div", { class: "lock-ic" }, icon("alert")), h("h2", {}, "Bazaya qoşulmaq olmadı"), h("p", { class: "muted" }, "İnternet bağlantısını yoxlayın."),
        btn("Yenidən yüklə", { variant: "secondary", icon: "refresh", onclick: () => location.reload() })]
      : [h("span", { class: "spin" }), h("p", { class: "muted" }, "Yüklənir...")]);
}

function lockView() {
  const input = h("input", {
    class: "field", type: "password", "data-f": "login", value: ui.loginDraft, placeholder: "Giriş kodu", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    oninput: (e) => { ui.loginDraft = e.target.value; },
    onkeydown: (e) => { if (e.key === "Enter") login(e.target.value); },
  });
  return h("section", { class: "card lock" },
    h("div", { class: "lock-ic" }, icon("lock")),
    h("h2", {}, "AI ayarları"),
    input,
    ui.loginMsg ? h("div", { class: "note note-err", role: "alert" }, icon("alert"), ui.loginMsg) : null,
    btn("Daxil ol", { variant: "primary", size: "lg", cls: "btn-block", onclick: () => login(input.value) }));
}

function adminView() {
  const sections = [
    section({
      id: "openrouter", badge: { p: "openrouter", t: "OR" }, title: "OpenRouter",
      addBtn: btn("Yeni açar", { variant: "ghost", size: "sm", icon: "plus", onclick: addOrSlot }),
      cards: orNumbers().map(orCard),
    }),
    ...PROVIDER_ORDER.map((pid) => {
      const p = PROVIDERS[pid];
      const refs = refsOf(pid);
      const hasDraft = refs.some((r) => r.draft);
      return section({
        id: pid, badge: { p: pid, t: p.abbr }, title: p.name,
        addBtn: btn("Yeni açar", { variant: "ghost", size: "sm", icon: "plus", disabled: hasDraft, onclick: () => addProviderCard(pid) }),
        cards: refs.map((r, i) => providerCard(r, i, refs.length)),
      });
    }),
  ];

  return h("div", { class: "admin" },
    h("div", { class: "admin-head" },
      h("h2", {}, "AI ayarları"),
      btn("Çıxış", { variant: "secondary", size: "sm", icon: "logout", onclick: () => { session.clear(); ui.wasUnlocked = false; render(); } })),
    summary(),
    ...sections,
    h("section", { class: "card code-card" },
      h("div", { class: "slot-title" }, h("h3", {}, "Giriş kodu"), h("p", { class: "muted" }, "Dəyişdikdən sonra bütün cihazlarda yenidən tələb olunur.")),
      h("div", { class: "inline" },
        h("input", { class: "field", type: "text", "data-f": "newcode", value: ui.newCode, placeholder: "Yeni kod", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Yeni giriş kodu",
          oninput: (e) => { ui.newCode = e.target.value; }, onkeydown: (e) => { if (e.key === "Enter") changeCode(); } }),
        btn("Kodu dəyiş", { variant: "primary", onclick: changeCode })),
      msgBox(ui.codeMsg)),
    h("p", { class: "foot-note" }, icon("shield"), "Açarlar bazada saxlanılır və texniki olaraq oxuna bilər. Kredit limiti qoyulmuş və ya pulsuz limitli açarlardan istifadə edin."),
    h("datalist", { id: "or-models" }, ui.models.map((m) => h("option", { value: m }))));
}

export function render() {
  const el = root();
  if (!el) return;
  const active = document.activeElement;
  const focus = el.contains(active) && active.dataset?.f ? { f: active.dataset.f, s: active.selectionStart, e: active.selectionEnd } : null;
  const scroll = window.scrollY;
  let view;
  if (!ready()) view = loadingView();   // kod yoxlanmazdan əvvəl bazadan cari hash gözlənilir: yenilənəndə kilid ekranı yanıb-sönmür
  else {
    const isOpen = unlocked();
    if (ui.wasUnlocked && !isOpen && curHash()) toast("Giriş kodu dəyişdirilib, yenidən daxil olun.");
    ui.wasUnlocked = isOpen;
    if (isOpen) { loadModels(); cleanupBlankSlots(); }
    view = isOpen ? adminView() : lockView();
  }
  el.replaceChildren(view);
  if (focus) {
    const next = el.querySelector(`[data-f="${focus.f}"]`);
    if (next) {
      next.focus({ preventScroll: true });
      try { next.setSelectionRange(focus.s, focus.e); } catch { /* password/number/button */ }
    }
  }
  if (Math.abs(window.scrollY - scroll) > 2) window.scrollTo({ top: scroll });
}

export function initAdmin() {
  sha256Hex(DEFAULT_ADMIN_CODE).then((hsh) => { defaultHash = hsh; render(); });
  subscribe((what) => {
    if (what === "settings") cleanupBlankSlots();
    if (what === "settings" || what === "online" || what === "error") render();
  });
  render();
}
