// Tətbiqin əsas məntiqi: analiz növbəsi (paralel), nəticələr, baza, kurslar və vəziyyət göstəriciləri.
import { $, $$, h, btn, iconBtn, chip, icon, toast, copyText, debounce, ask } from "./ui.js";
import { store, subscribe, initFirebase, saveCertificates, deleteCertificate, putCourse, deleteCourse } from "./firebase.js";
import { buildRows, tsvLine, toCsv, toTsv } from "./parse.js";
import { analyzeChain, describeTrail } from "./openrouter.js";
import { fileToDataUrl, fileToCanvas } from "./image.js";
import { recognizeCanvas, parseOcrLines } from "./ocr.js";
import { initAdmin } from "./admin.js";
import { AI_IMAGE_MAX, LOCAL_IMAGE_MAX } from "./config.js";

/* ================= tablar ================= */
function showTab(name) {
  $$(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  $$("main > section").forEach((s) => { s.hidden = s.id !== "tab-" + name; });
  $("#dock").classList.toggle("off", name !== "analyze");
  window.scrollTo({ top: 0 });
}
$$(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
$("#engine").addEventListener("click", () => showTab("ai"));

/* ================= vəziyyət göstəriciləri ================= */
const activeSlots = () => store.slots.filter((s) => s.active && s.key).sort((a, b) => a.n - b.n);

function paintEngine() {
  const a = activeSlots();
  const b = $("#engine");
  b.textContent = !a.length ? "Yerli OCR" : a.length === 1 ? `AI · OpenRouter ${a[0].n}` : `AI · ${a.length} açar`;
  b.classList.toggle("pill-ai", a.length > 0);
}
function paintConn() {
  const dot = $("#dot");
  dot.className = "dot" + (store.online ? " on" : "");
  $("#connText").textContent = store.error ? "Baza xətası" : store.online ? "Canlı" : "Qoşulur";
  const box = $("#fbError");
  box.hidden = !store.error;
  if (store.error) {
    box.replaceChildren(icon("alert"), h("div", {}, store.error === "network"
      ? "Firebase yüklənmədi. İnternet bağlantısını yoxlayın. Analiz işləyir, lakin baza canlı görünmür."
      : `Firebase xətası: ${store.error}. database.rules.json qaydalarını və Anonymous Sign-in ayarını yoxlayın (README).`));
  }
}

/* ================= analiz ================= */
let items = [];
let seq = 0;
let running = 0;
let batchStart = 0;
const cache = new Map();

const aiMode = () => activeSlots().length > 0;
const concurrency = () => (aiMode() ? 4 : 1);
const sig = () => activeSlots().map((s) => `${s.n}:${s.model}:${s.freeModels.length}`).join(",");

async function analyzeFile(file) {
  const ck = `${file.name}|${file.size}|${file.lastModified}|${sig()}`;
  if (cache.has(ck)) return structuredClone(cache.get(ck));

  let raw = null;
  let aiNote = "";
  const slots = activeSlots();
  if (slots.length) {
    try {
      const dataUrl = await fileToDataUrl(file, AI_IMAGE_MAX);
      const res = await analyzeChain(dataUrl, slots);
      raw = res.raw;
      if (res.trail.length) raw.image_quality_note += ` · ${describeTrail(res.trail)} → OpenRouter ${res.via.slot}`;
    } catch (e) {
      aiNote = e.message;
    }
  }
  if (!raw) {
    const canvas = await fileToCanvas(file, LOCAL_IMAGE_MAX);
    const ocr = await recognizeCanvas(canvas);
    raw = parseOcrLines(ocr.lines, { width: ocr.width, height: ocr.height, validCodes: new Set(Object.keys(store.courses)) });
    if (aiNote) raw.image_quality_note = `${aiNote} Yerli OCR-a keçildi · ${raw.image_quality_note}`;
  }
  cache.set(ck, structuredClone(raw));
  if (cache.size > 60) cache.delete(cache.keys().next().value);
  return raw;
}

async function runItem(it) {
  it.status = "run";
  it.t0 = performance.now();
  paintQueue();
  try {
    const raw = await analyzeFile(it.file);
    it.rows = buildRows(raw, store.courses).map((r) => ({ ...r, include: true }));
    it.note = raw.image_quality_note || "";
    it.error = it.rows.length ? "" : "Şəkildə sertifikat tapılmadı.";
    it.status = it.rows.length ? "done" : "fail";
    if (it.rows.length && $("#autoSave").checked) await autoSave(it);
  } catch (e) {
    it.error = e.message || "Gözlənilməz xəta.";
    it.status = "fail";
    it.rows = [];
  }
  it.ms = performance.now() - it.t0;
  it.t1 = performance.now();
  paintQueue();
  renderGroup(it);
  paintProgress();
  updateDock();
}

function pump() {
  while (running < concurrency()) {
    const next = items.find((i) => i.status === "queue");
    if (!next) break;
    running++;
    runItem(next).finally(() => { running--; pump(); });
  }
}

function addFiles(list) {
  const files = [...list].filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
  if (!files.length) return;
  if (!items.some((i) => i.status === "queue" || i.status === "run")) batchStart = performance.now();
  for (const file of files) items.push({ id: ++seq, file, url: URL.createObjectURL(file), status: "queue", rows: [], note: "", error: "", ms: 0, saved: 0, el: null });
  $("#clearBtn").hidden = false;
  paintQueue();
  paintProgress();
  pump();
}

function paintQueue() {
  const q = $("#queue");
  q.replaceChildren(...items.map((it) => {
    const st = { queue: chip("Növbədə"), run: chip("Analiz olunur", "info"), done: chip(`${(it.ms / 1000).toFixed(1)} san`, "ok", "check"), fail: chip("Xəta", "err", "alert") }[it.status];
    if (it.status === "run") st.prepend(h("span", { class: "spin sm" }));
    return h("div", { class: "q-item" }, h("img", { src: it.url, alt: "" }), h("span", { class: "q-name" }, it.file.name), st);
  }));
}

function paintProgress() {
  const p = $("#progress");
  if (!items.length) return p.replaceChildren();
  const fin = items.filter((i) => i.status === "done" || i.status === "fail").length;
  if (fin < items.length) return p.replaceChildren(h("span", { class: "spin sm" }), `Analiz olunur: ${fin}/${items.length}`);
  const certs = items.reduce((n, i) => n + i.rows.length + i.saved, 0);
  p.textContent = `Hazırdır: ${items.length} şəkil, ${certs} sertifikat, ${((performance.now() - batchStart) / 1000).toFixed(1)} san.`;
}

$("#fileInput").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
$("#camInput").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
const drop = $("#drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));
$("#clearBtn").addEventListener("click", () => {
  if (running) return toast("Analiz davam edir, bir az gözləyin");
  items.forEach((i) => URL.revokeObjectURL(i.url));
  items = [];
  $("#results").replaceChildren();
  paintQueue();
  paintProgress();
  updateDock();
  $("#clearBtn").hidden = true;
});
try { $("#autoSave").checked = localStorage.getItem("autosave") === "1"; } catch { /* */ }
$("#autoSave").addEventListener("change", (e) => { try { localStorage.setItem("autosave", e.target.checked ? "1" : "0"); } catch { /* */ } });

async function autoSave(it) {
  const clean = it.rows.filter((r) => !r.needs_review);
  if (!clean.length) return;
  try {
    const out = await saveCertificates(clean, { skipExisting: true });
    const skipped = new Set(out.skipped || []);
    it.saved += out.saved;
    it.rows = it.rows.filter((r) => r.needs_review || skipped.has(r.number));
    for (const r of it.rows) if (skipped.has(r.number)) { r.warnings = [...r.warnings, "Bazada artıq var, avtomatik yazılmadı"]; r.needs_review = true; }
  } catch (e) { toast("Avtomatik yazma alınmadı: " + e.message, "err"); }
}

/* ================= nəticə kartları ================= */
function renderGroup(it) {
  const card = groupCard(it);
  if (it.el?.isConnected) it.el.replaceWith(card);
  else {
    const later = items.slice(items.indexOf(it) + 1).map((x) => x.el).find((el) => el?.isConnected);
    if (later) later.before(card); else $("#results").append(card);
  }
  it.el = card;
}

function groupCard(it) {
  const head = h("header", { class: "group-head" },
    h("img", { src: it.url, alt: "" }),
    h("div", { class: "group-title" }, h("strong", {}, it.file.name), it.note ? h("span", { class: "muted" }, it.note) : null),
    it.saved ? chip(`${it.saved} bazaya yazıldı`, "ok", "check") : null);
  const el = h("section", { class: "group" }, head);
  if (it.error && !it.rows.length && !it.saved) {
    el.append(h("div", { class: "note note-err", role: "alert" }, icon("alert"), h("div", {}, it.error)),
      btn("Yenidən cəhd et", { variant: "secondary", icon: "refresh", onclick: () => { it.status = "queue"; it.error = ""; paintQueue(); paintProgress(); pump(); } }));
  }
  for (const row of it.rows) el.append(certCard(row));
  return el;
}

function certCard(row) {
  const course = h("div", { class: "lbl course" });
  const buildCourse = () => {
    const opts = row.course_options || [];
    if (opts.length > 1) {
      if (!opts.includes(row.course)) row.course = opts[0];
      return h("select", { class: "field", "aria-label": "Kurs adı", onchange: (e) => { row.course = e.target.value; } },
        opts.map((o) => h("option", { value: o, selected: o === row.course }, o)));
    }
    return h("input", { class: "field", type: "text", value: row.course, autocomplete: "off", "aria-label": "Kurs adı", oninput: (e) => { row.course = e.target.value; } });
  };
  const fill = () => course.replaceChildren(h("span", { class: "lbl-t" }, "Kurs adı"), buildCourse());
  fill();

  const code = h("input", { class: "field mono", type: "text", value: row.code, readonly: true, "aria-label": "Kod" });
  const number = h("input", {
    class: "field mono strong", type: "text", value: row.number, autocapitalize: "characters", autocomplete: "off", spellcheck: "false", "aria-label": "Nömrə",
    oninput: (e) => {
      row.number = e.target.value.toUpperCase().trim();
      const next = (/^[A-Z]{2}/.exec(row.number) || [""])[0];
      if (next !== row.code) {
        row.code = next;
        code.value = next;
        row.course_options = next ? store.courses[next] || [] : [];
        if (row.course_options.length) row.course = row.course_options[0];
        fill();
      }
    },
  });
  const pick = h("input", { type: "checkbox", checked: row.include, "aria-label": "Seç", onchange: (e) => { row.include = e.target.checked; updateDock(); } });
  const warns = row.warnings.length ? h("ul", { class: "warns" }, row.warnings.map((w) => h("li", {}, icon("alert"), w))) : null;

  return h("article", { class: "cert" + (row.needs_review ? " review" : "") },
    h("div", { class: "cert-top" },
      h("label", { class: "check" }, pick, h("span", { class: "box" }, icon("check"))),
      number,
      row.needs_review ? chip("Yoxlayın", "warn") : chip("Təmiz", "ok", "check")),
    h("label", { class: "lbl name" }, h("span", { class: "lbl-t" }, "Ad Soyad Ata adı"),
      h("input", { class: "field", type: "text", value: row.holder, autocomplete: "off", oninput: (e) => { row.holder = e.target.value; } })),
    h("label", { class: "lbl date" }, h("span", { class: "lbl-t" }, "Verilmə tarixi"),
      h("input", { class: "field mono", type: "text", value: row.issue_date, placeholder: "GG.AA.İİİİ", inputmode: "numeric", autocomplete: "off", oninput: (e) => { row.issue_date = e.target.value; } })),
    h("label", { class: "lbl code" }, h("span", { class: "lbl-t" }, "Kod"), code),
    course,
    warns,
    h("div", { class: "cert-actions" }, btn("Kopyala", { variant: "ghost", size: "sm", icon: "copy", onclick: () => copyText(tsvLine(row)) })));
}

const selected = () => items.flatMap((i) => i.rows).filter((r) => r.include);
function updateDock() {
  const total = items.reduce((n, i) => n + i.rows.length, 0);
  $("#dock").hidden = total === 0;
  $("#selCount").textContent = String(selected().length);
}

$("#copySel").addEventListener("click", () => {
  const rows = selected();
  if (!rows.length) return toast("Heç nə seçilməyib", "err");
  copyText(rows.map(tsvLine).join("\n"));
});

async function saveSelected(overwrite = false) {
  const rows = selected();
  if (!rows.length) return toast("Heç nə seçilməyib", "err");
  const b = $("#saveSel");
  b.disabled = true;
  try {
    const out = await saveCertificates(rows, { overwrite });
    toast(`${out.saved} sertifikat bazaya yazıldı`);
    for (const it of items) {
      const n = it.rows.filter((x) => x.include).length;
      it.saved += n;
      it.rows = it.rows.filter((x) => !x.include);
      if (n) renderGroup(it);
    }
    updateDock();
    paintProgress();
  } catch (e) {
    if (e.status === 409) {
      const yes = await ask(`Bu nömrələr bazada artıq var:\n${e.conflicts.join(", ")}\n\nÜstündən yazılsın?`, { title: "Təkrar nömrə", ok: "Üstündən yaz" });
      if (yes) { b.disabled = false; return saveSelected(true); }
    } else if (e.status === 422) toast(e.errors.join("\n"), "err");
    else toast(e.message, "err");
  } finally { b.disabled = false; }
}
$("#saveSel").addEventListener("click", () => saveSelected(false));

/* ================= baza ================= */
let dbLimit = 100;
const norm = (s) => String(s ?? "").toLocaleLowerCase("az");

function renderDb() {
  const q = norm($("#q").value.trim());
  const all = store.certs;
  const list = all.filter((c) => !q || [c.number, c.holder, c.code, c.course, c.issueDate].some((v) => norm(v).includes(q)))
    .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  $("#count").textContent = all.length ? `${list.length} / ${all.length} sertifikat` : "";
  $("#dbEmpty").hidden = all.length > 0 || !store.ready;
  $("#dbMore").hidden = list.length <= dbLimit;
  $("#dbList").replaceChildren(...list.slice(0, dbLimit).map((c) => h("article", { class: "record" },
    h("div", { class: "record-top" }, h("strong", { class: "mono" }, c.number), chip(c.issueDate || "-", "neutral")),
    h("div", { class: "record-name" }, c.holder),
    h("div", { class: "muted record-course" }, c.course),
    h("div", { class: "record-actions" },
      btn("Kopyala", { variant: "ghost", size: "sm", icon: "copy", onclick: () => copyText(tsvLine(c)) }),
      btn("Sil", { variant: "danger-ghost", size: "sm", icon: "trash", onclick: async () => {
        if (!(await ask(`${c.number} bazadan silinsin?`, { title: "Silinsin?", ok: "Sil", danger: true }))) return;
        try { await deleteCertificate(c.key); toast("Silindi"); } catch (e) { toast(e.message, "err"); }
      } })))));
}
$("#q").addEventListener("input", debounce(() => { dbLimit = 100; renderDb(); }, 120));
$("#dbMore").addEventListener("click", () => { dbLimit += 150; renderDb(); });
$("#copyAll").addEventListener("click", () => {
  if (!store.certs.length) return toast("Baza boşdur", "err");
  copyText(toTsv(store.certs).trimEnd(), `${store.certs.length} sətir kopyalandı`);
});
function download(name, text, type) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
}
$("#csvBtn").addEventListener("click", () => store.certs.length ? download("sertifikatlar.csv", toCsv(store.certs), "text/csv;charset=utf-8") : toast("Baza boşdur", "err"));
$("#tsvBtn").addEventListener("click", () => store.certs.length ? download("sertifikatlar.tsv", toTsv(store.certs), "text/tab-separated-values;charset=utf-8") : toast("Baza boşdur", "err"));

/* ================= kurslar ================= */
function courseCard(code, names, isNew) {
  const codeIn = h("input", { class: "field mono", type: "text", value: code, maxlength: 2, readonly: !isNew, placeholder: "SA", autocapitalize: "characters", "aria-label": "Kod" });
  const ta = h("textarea", { class: "field", rows: Math.max(2, names.length), "aria-label": "Kurs adları", placeholder: "Hər sətirdə bir kurs adı" });
  ta.value = names.join("\n");
  const save = btn(isNew ? "Əlavə et" : "Yadda saxla", { variant: "primary", icon: "save", onclick: async () => {
    save.disabled = true;
    try {
      await putCourse(codeIn.value, ta.value.split("\n"));
      toast("Kurs yadda saxlandı");
      if (isNew) { codeIn.value = ""; ta.value = ""; }
    } catch (e) { toast(e.message, "err"); } finally { save.disabled = false; }
  } });
  const del = isNew ? null : btn("Sil", { variant: "danger", icon: "trash", onclick: async () => {
    if (!(await ask(`${code} kodu silinsin?`, { title: "Silinsin?", ok: "Sil", danger: true }))) return;
    try { await deleteCourse(code); toast("Silindi"); } catch (e) { toast(e.message, "err"); }
  } });
  return h("article", { class: "card course" },
    h("div", { class: "course-code" }, h("span", { class: "lbl-t" }, "Kod"), codeIn),
    h("label", { class: "lbl" }, h("span", { class: "lbl-t" }, "Kurs adı"), ta),
    h("div", { class: "actions" }, save, del));
}
function renderCourses() {
  $("#courseList").replaceChildren(courseCard("", [], true), ...Object.keys(store.courses).sort().map((c) => courseCard(c, store.courses[c], false)));
}

/* ================= başlanğıc ================= */
subscribe((what) => {
  if (what === "online" || what === "error") paintConn();
  if (what === "courses") renderCourses();
  if (what === "certs") renderDb();
  if (what === "settings") paintEngine();
});
paintEngine();
paintConn();
renderCourses();
renderDb();
initAdmin();
initFirebase();
