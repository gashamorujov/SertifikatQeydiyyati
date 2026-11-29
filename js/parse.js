// Sertifikat məlumatlarının normallaşdırılması, yoxlanması və ixracı. DOM-dan asılı deyil (Node-da test olunur).

export const NUMBER_RE = /^([A-Z]{2})-(\d{3,5})-(\d{2})$/;
export const KEY_RE = /^[A-Z]{2}-\d{3,5}-\d{2}$/;
export const CODE_RE = /^[A-Z]{2}$/;

const DATE_RE = /^\s*(\d{1,2})[./\-\s](\d{1,2})[./\-\s](\d{4})\s*$/;
const ISO_RE = /^\s*(\d{4})[./\-\s](\d{1,2})[./\-\s](\d{1,2})\s*$/;
const NOT_WORD = "(?![\\p{L}\\p{N}])";
const PATRONYMIC_RE = new RegExp(`\\s+(oğlu|qızı|oglu|qizi|ogly|kizi|gyzy)${NOT_WORD}.*$`, "iu");
const HOLDER_PREFIX_RE = new RegExp(
  "^.*?(?:t[əae]sdiq\\s+edi[l1iıİ]?[l1iıİ]r\\s+k[iıİ]|edi[l1iıİ]?[l1iıİ]r\\s+k[iıİ]|soyad[ıi],?\\s*ad[ıi],?\\s*atas[ıi]n[ıi]n\\s+ad[ıi])[:,\\s]*",
  "iu",
);
const EDGE_NOISE_RE = /^[\s.,;:'"«»()[\]{}\-–—/\\|_~•*0-9]+|[\s.,;:'"«»()[\]{}\-–—/\\|_~•*0-9]+$/g;

export const cleanSpaces = (s) => String(s ?? "").normalize("NFC").replace(/\s+/g, " ").trim();

export function normalizeNumber(raw) {
  let s = cleanSpaces(raw).toUpperCase();
  s = s.replace(/^(№|N°|NO\.?)\s*/, "");
  s = s.replace(/[\u2010-\u2015\u2212]/g, "-");
  return s.replace(/ /g, "");
}

/** Rəqəm qruplarında tez-tez qarışan hərfləri düzəldir (O->0, I/L->1). */
export function fixOcrDigits(number) {
  const parts = number.split("-");
  if (parts.length !== 3) return [number, false];
  let changed = false;
  for (const i of [1, 2]) {
    const fixed = parts[i].replace(/O/g, "0").replace(/I/g, "1").replace(/L/g, "1");
    if (fixed !== parts[i] && /^\d+$/.test(fixed)) { parts[i] = fixed; changed = true; }
  }
  return [parts.join("-"), changed];
}

export function normalizeDate(raw) {
  if (!raw) return null;
  const s = cleanSpaces(raw);
  let d, mo, y;
  let m = DATE_RE.exec(s);
  if (m) [d, mo, y] = [m[1], m[2], m[3]].map(Number);
  else {
    m = ISO_RE.exec(s);
    if (!m) return null;
    [y, mo, d] = [m[1], m[2], m[3]].map(Number);
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${String(d).padStart(2, "0")}.${String(mo).padStart(2, "0")}.${y}`;
}

/** 'Nurullayev Asif Bilal oğlu' -> 'Nurullayev Asif Bilal' (etiket, oğlu/qızı və artıqlar silinir). */
export function cleanHolder(raw) {
  let s = cleanSpaces(raw);
  if (!s) return "";
  s = s.replace(HOLDER_PREFIX_RE, "").trim();
  s = s.replace(PATRONYMIC_RE, "").trim();
  s = s.replace(EDGE_NOISE_RE, "").trim();
  return cleanSpaces(s);
}

const normText = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, " ").trim();

/** Ratcliff/Obershelp oxşarlıq (Python difflib.SequenceMatcher.ratio ilə eyni məntiq). */
export function seqRatio(a, b) {
  const total = a.length + b.length;
  if (!total) return 1;
  const match = (alo, ahi, blo, bhi) => {
    let best = 0, bi = alo, bj = blo;
    for (let i = alo; i < ahi; i++) {
      let run = 0;
      for (let j = blo; j < bhi; j++) {
        let k = 0;
        while (i + k < ahi && j + k < bhi && a[i + k] === b[j + k]) k++;
        run = k;
        if (run > best) { best = run; bi = i; bj = j; }
      }
    }
    if (!best) return 0;
    return best + match(alo, bi, blo, bj) + match(bi + best, ahi, bj + best, bhi);
  };
  return (2 * match(0, a.length, 0, b.length)) / total;
}

export function pickCourse(names, printedText) {
  if (!names.length) return ["", false];
  if (names.length === 1) return [names[0], false];
  if (printedText) {
    const t = normText(printedText);
    const scored = names.map((n) => [seqRatio(t, normText(n)), n]).sort((x, y) => y[0] - x[0]);
    if (scored[0][0] >= 0.6 && scored[0][0] - scored[1][0] >= 0.08) return [scored[0][1], false];
  }
  return [names[0], true];
}

/** AI/OCR xam nəticəsindən (certificates[]) ekran sətirləri düzəldir. */
export function buildRows(raw, courses) {
  const rows = [];
  for (const item of raw?.certificates || []) {
    const warnings = [];
    const uncertain = (item.uncertain_fields || []).map(String);

    let [number, changed] = fixOcrDigits(normalizeNumber(item.number));
    if (changed) warnings.push("Nömrədə hərf rəqəmlə əvəz edildi, yoxlayın");
    const m = NUMBER_RE.exec(number);
    const code = m ? m[1] : (/^[A-Z]{2}/.exec(number) || [""])[0];
    if (!m) warnings.push("Nömrə formatı qeyri-standartdır (LL-NNNN-YY gözlənilir)");

    const holder = cleanHolder(item.holder_full);
    if (!holder) warnings.push("Ad oxunmadı");

    const issue = normalizeDate(item.issue_date);
    if (!issue) warnings.push("Verilmə tarixi oxunmadı və ya yanlışdır");

    const names = [...(courses[code] || [])];
    const [course, ambiguous] = pickCourse(names, item.certificate_text);
    if (!names.length) warnings.push(`'${code || "?"}' kodu kurs cədvəlində tapılmadı`);
    else if (ambiguous) warnings.push("Bu kod üçün bir neçə kurs adı var, düzgününü seçin");

    if (m && issue && m[3] !== issue.slice(-2)) warnings.push(`Nömrənin ili (${m[3]}) verilmə ili ilə (${issue.slice(-4)}) üst-üstə düşmür`);
    if (uncertain.length) warnings.push("Model əmin deyil: " + uncertain.join(", "));

    rows.push({ number, holder, code, course, course_options: names, issue_date: issue || "", warnings, needs_review: warnings.length > 0 });
  }
  return rows;
}

/** Bazaya yazmazdan əvvəl sətri yoxlayır: [təmiz_obyekt | null, xətalar[]] */
export function validateForSave(row) {
  const number = normalizeNumber(row?.number ?? "");
  const errors = [];
  const m = NUMBER_RE.exec(number);
  if (!m) errors.push("nömrə formatı yanlışdır");
  const holder = cleanHolder(row?.holder ?? "");
  if (holder.length < 3 || holder.length > 120) errors.push("ad boşdur və ya çox uzundur");
  const date = normalizeDate(row?.issue_date ?? "");
  if (!date) errors.push("tarix yanlışdır");
  const course = cleanSpaces(row?.course ?? "");
  if (!course || course.length > 300) errors.push("kurs adı boşdur və ya çox uzundur");
  if (errors.length) return [null, errors.map((e) => `${number || "?"}: ${e}`)];
  return [{ number, holder, code: m[1], course, issueDate: date }, []];
}

export const tsvLine = (r) => [r.number, r.holder, r.code, r.course, r.issue_date ?? r.issueDate].join("\t");

const cell = (s) => String(s ?? "").replace(/[\t\r\n]+/g, " ").trim();
const FIELDS = ["number", "holder", "code", "course", "issueDate"];

export function sortCerts(list) {
  return [...list].sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0) || String(a.number).localeCompare(String(b.number)));
}
export const toTsv = (list) => (list.length ? sortCerts(list).map((c) => FIELDS.map((k) => cell(c[k])).join("\t")).join("\n") + "\n" : "");

/** Excel (az/ru/tr yerli ayarları) ; ilə düzgün açır. */
export function toCsv(list) {
  const esc = (v) => {
    const s = String(v ?? "");
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Nömrə", "Ad Soyad Ata adı", "Kod", "Kurs adı", "Verilmə tarixi"].map(esc).join(";");
  return "\ufeff" + [head, ...sortCerts(list).map((c) => FIELDS.map((k) => esc(c[k])).join(";"))].join("\r\n") + "\r\n";
}

/** Firebase massivləri bəzən obyekt kimi qayıdır — həmişə siyahı qaytarır. */
export function toList(x) {
  if (Array.isArray(x)) return x.filter(Boolean);
  if (x && typeof x === "object") return Object.keys(x).sort((a, b) => a - b).map((k) => x[k]).filter(Boolean);
  return [];
}
