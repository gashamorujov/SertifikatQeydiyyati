// Firebase Realtime Database qatı: sertifikatlar, kurslar və OpenRouter ayarları (bütün istifadəçilər üçün canlı).
import { FIREBASE_CONFIG, FIREBASE_SDK } from "./config.js";
import { DEFAULT_COURSES } from "./courses.js";
import { toList, validateForSave, CODE_RE, KEY_RE, cleanSpaces } from "./parse.js";

export const store = {
  certs: [],                       // [{key, number, holder, code, course, issueDate, createdAt}]
  courses: { ...DEFAULT_COURSES }, // {SA: [ad, ...]}
  slots: [],                       // OpenRouter yuvaları (bax: normSlot)
  adminHash: null,                 // giriş kodunun SHA-256 hash-i (null = ilkin kod)
  online: false,
  ready: false,
  error: null,
};

const subs = new Set();
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const emit = (what) => subs.forEach((fn) => { try { fn(what); } catch (e) { console.error(e); } });

let fb = null;

function normSlot(n, v) {
  const num = Number(v?.n) || Number(n);
  return {
    n: num,
    key: String(v?.key || ""),
    active: !!v?.active && !!v?.key,
    mode: num <= 2 ? "single" : "pool",
    model: String(v?.model || ""),
    freeModels: toList(v?.freeModels).map(String),
    testedAt: Number(v?.testedAt) || 0,
    latencyMs: Number(v?.latencyMs) || 0,
    working: Number(v?.working) || 0,
    total: Number(v?.total) || 0,
    lastError: String(v?.lastError || ""),
  };
}

export async function initFirebase() {
  try {
    const [{ initializeApp }, { getAuth, signInAnonymously }, db] = await Promise.all([
      import(FIREBASE_SDK + "firebase-app.js"),
      import(FIREBASE_SDK + "firebase-auth.js"),
      import(FIREBASE_SDK + "firebase-database.js"),
    ]);
    const app = initializeApp(FIREBASE_CONFIG);
    const database = db.getDatabase(app);
    try { await signInAnonymously(getAuth(app)); } catch (e) { console.warn("Anonim giriş:", e?.code || e); }
    fb = { database, ref: (p) => db.ref(database, p), set: db.set, update: db.update, remove: db.remove, ts: db.serverTimestamp };

    const fail = (err) => { store.error = err?.code || err?.message || String(err); emit("error"); };
    db.onValue(db.ref(database, ".info/connected"), (s) => { store.online = !!s.val(); emit("online"); });

    let seeded = false;
    db.onValue(db.ref(database, "courses"), (s) => {
      const v = s.val();
      if (!v && !seeded) {
        seeded = true;
        const seed = {};
        for (const [c, names] of Object.entries(DEFAULT_COURSES)) seed[c] = { names };
        db.set(db.ref(database, "courses"), seed).catch(() => {});
      }
      if (v) {
        store.courses = {};
        for (const [code, o] of Object.entries(v)) store.courses[code] = toList(o?.names);
      }
      emit("courses");
    }, fail);

    db.onValue(db.ref(database, "certificates"), (s) => {
      store.certs = Object.entries(s.val() || {}).map(([key, x]) => ({ key, ...x }));
      store.ready = true;
      emit("certs");
    }, fail);

    db.onValue(db.ref(database, "settings"), (s) => {
      const v = s.val() || {};
      store.adminHash = typeof v.adminHash === "string" ? v.adminHash : null;
      store.slots = Object.entries(v.openrouter?.slots || {}).map(([k, x]) => normSlot(k.replace(/^s/, ""), x)).filter((x) => x.n > 0).sort((a, b) => a.n - b.n);
      emit("settings");
    }, fail);
  } catch (e) {
    store.error = /dynamically imported|Failed to fetch|Load failed|import/i.test(String(e?.message)) ? "network" : e?.code || e?.message || String(e);
    emit("error");
  }
}

function need() {
  if (!fb) throw new Error("Baza ilə əlaqə yoxdur. İnternet bağlantısını yoxlayın.");
  return fb;
}
const wrap = (e) => {
  if (e?.code === "PERMISSION_DENIED" || /permission/i.test(e?.message || "")) {
    return Object.assign(new Error("Firebase yazmağa icazə vermədi. database.rules.json qaydalarını Firebase konsolunda tətbiq edin."), { status: 403 });
  }
  return e;
};

// ----------------------------------------------------------------------------- sertifikatlar
export async function saveCertificates(rows, { overwrite = false, skipExisting = false } = {}) {
  const f = need();
  if (!rows.length) throw new Error("Yazılacaq sətir yoxdur.");
  if (rows.length > 500) throw new Error("Bir dəfəyə maksimum 500 sətir.");
  const clean = new Map();
  const errors = [];
  for (const r of rows) {
    const [c, errs] = validateForSave(r);
    if (errs.length) errors.push(...errs);
    else if (clean.has(c.number)) errors.push(`${c.number}: eyni nömrə siyahıda təkrarlanır`);
    else clean.set(c.number, c);
  }
  if (errors.length) throw Object.assign(new Error("Məlumatlarda xəta var."), { status: 422, errors });

  const existing = new Map(store.certs.map((c) => [c.key, c]));
  let conflicts = [...clean.keys()].filter((k) => existing.has(k)).sort();
  let skipped = [];
  if (conflicts.length && skipExisting) {
    for (const k of conflicts) clean.delete(k);
    skipped = conflicts;
    conflicts = [];
    if (!clean.size) return { saved: 0, overwritten: 0, skipped };
  }
  if (conflicts.length && !overwrite) throw Object.assign(new Error("Bəzi nömrələr bazada artıq var."), { status: 409, conflicts });

  const patch = {};
  for (const [k, v] of clean) {
    const prev = existing.get(k)?.createdAt;
    patch[k] = { ...v, createdAt: typeof prev === "number" ? prev : f.ts() };
  }
  try { await f.update(f.ref("certificates"), patch); } catch (e) { throw wrap(e); }
  return { saved: clean.size, overwritten: conflicts.length, skipped };
}

export async function deleteCertificate(key) {
  const f = need();
  if (!KEY_RE.test(key)) throw new Error("Yanlış nömrə.");
  try { await f.remove(f.ref(`certificates/${key}`)); } catch (e) { throw wrap(e); }
}

// ----------------------------------------------------------------------------- kurslar
export async function putCourse(code, names) {
  const f = need();
  code = String(code || "").trim().toUpperCase();
  if (!CODE_RE.test(code)) throw new Error("Kod 2 böyük hərfdən ibarət olmalıdır (məs. SA).");
  const list = [...new Set(names.map(cleanSpaces).filter(Boolean))];
  if (!list.length || list.some((n) => n.length > 300)) throw new Error("Ən azı bir düzgün kurs adı daxil edin.");
  try { await f.set(f.ref(`courses/${code}`), { names: list }); } catch (e) { throw wrap(e); }
}
export async function deleteCourse(code) {
  const f = need();
  try { await f.remove(f.ref(`courses/${code}`)); } catch (e) { throw wrap(e); }
}

// ----------------------------------------------------------------------------- OpenRouter ayarları (admin)
export async function setSlot(n, data) {
  const f = need();
  try { await f.set(f.ref(`settings/openrouter/slots/s${n}`), { ...data, n }); } catch (e) { throw wrap(e); }
}
export async function removeSlot(n) {
  const f = need();
  try { await f.remove(f.ref(`settings/openrouter/slots/s${n}`)); } catch (e) { throw wrap(e); }
}
export async function setAdminHash(hash) {
  const f = need();
  try { await f.set(f.ref("settings/adminHash"), hash); } catch (e) { throw wrap(e); }
}
