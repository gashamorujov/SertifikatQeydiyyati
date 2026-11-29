// Brauzer daxilində yerli OCR (Tesseract.js) — AI aktiv olmadıqda və ya bütün OpenRouter açarları uğursuz olduqda istifadə olunur.
// `parseOcrLines` təmiz funksiyadır (DOM yoxdur) və Node-da test olunur.
import { TESSERACT_URL } from "./config.js";

const NUM_RE = /\b([A-Z]{2})\s*[-–—]?\s*([0-9OIL]{3,5})\s*[-–—]?\s*([0-9OIL]{2})\b/g;
const DATE_RE = /(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{4})/g;
const HOLDER_MARK_RE = /t[əae]sdiq\s+edi[l1iıİ]*r\s+k[iıİ]/i;
const PATRONYMIC_LINE_RE = /\b(oğlu|qızı|oglu|qizi|ogly|kizi)\b/i;
const LOW_CONF = 72;

const center = (l) => ({ x: (l.bbox.x0 + l.bbox.x1) / 2, y: (l.bbox.y0 + l.bbox.y1) / 2 });

function findNumbers(lines, validCodes) {
  const found = [];
  const seen = new Set();
  lines.forEach((line, i) => {
    const text = line.text.toUpperCase();
    for (const m of text.matchAll(NUM_RE)) {
      const digits = (m[2] + m[3]).replace(/[OIL]/g, "");
      if (digits.length < 4) continue; // əsasən hərflərdən ibarət söz nömrə deyil
      if (validCodes && !validCodes.has(m[1])) continue;
      const number = `${m[1]}-${m[2]}-${m[3]}`;
      if (seen.has(number)) continue;
      seen.add(number);
      found.push({ number, line: i, conf: line.confidence ?? 100 });
    }
  });
  return found;
}

/** İki lövbər arasında ən böyük boş zolağın ortası = iki sertifikatın sərhədi (üst-üstə düşən sətirlər nəzərə alınır). */
function splitPoint(lines, a, b, axis) {
  const lo = axis === "x" ? "x0" : "y0";
  const hi = axis === "x" ? "x1" : "y1";
  const between = lines.filter((l) => { const c = center(l)[axis]; return c >= a && c <= b; }).sort((p, q) => p.bbox[lo] - q.bbox[lo]);
  let best = null;
  let maxEnd = -Infinity;
  for (const l of between) {
    if (maxEnd > -Infinity) {
      const gap = l.bbox[lo] - maxEnd;
      if (gap > (best?.gap ?? 0)) best = { gap, at: (l.bbox[lo] + maxEnd) / 2 };
    }
    maxEnd = Math.max(maxEnd, l.bbox[hi]);
  }
  return best ? best.at : (a + b) / 2;
}

/** Bir kadrdakı bir neçə sertifikatı nömrə lövbərlərinə görə ayırır (yan-yana və ya alt-alta). */
function groupByAnchors(lines, anchors, W, H) {
  if (anchors.length <= 1) return [lines];
  const pts = anchors.map((a) => center(lines[a.line]));
  const spread = (k, size) => (Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]))) / (size || 1);
  const axis = spread("x", W) >= spread("y", H) ? "x" : "y";
  const order = anchors.map((a, i) => ({ a, v: pts[i][axis] })).sort((p, q) => p.v - q.v);
  const bounds = order.slice(1).map((o, i) => splitPoint(lines, order[i].v, o.v, axis));
  const groups = order.map(() => []);
  for (const l of lines) groups[bounds.filter((b) => center(l)[axis] > b).length].push(l);
  // nəticə sırası: oxu sırası (soldan sağa / yuxarıdan aşağı)
  anchors.splice(0, anchors.length, ...order.map((o) => o.a));
  return groups;
}

function classifyDates(lines) {
  const out = [];
  lines.forEach((line, i) => {
    const label = (t) => (/doğum|dogum|birth/i.test(t) ? "birth" : /verilm|issued|issue/i.test(t) ? "issue" : "");
    for (const m of line.text.matchAll(DATE_RE)) {
      out.push({ date: `${m[1]}.${m[2]}.${m[3]}`, label: label(line.text) || label(lines[i - 1]?.text || ""), conf: line.confidence ?? 100 });
    }
  });
  return out;
}

function extractHolder(lines) {
  const i = lines.findIndex((l) => HOLDER_MARK_RE.test(l.text));
  if (i >= 0) {
    const tail = lines[i].text.replace(/^.*?t[əae]sdiq\s+edi[l1iıİ]*r\s+k[iıİ][\s,:.]*/i, "").trim();
    if (tail.length > 5) return { text: tail, conf: lines[i].confidence ?? 100 };
    for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
      const t = lines[j].text.trim();
      if (t && !/certify|this is/i.test(t)) return { text: t, conf: lines[j].confidence ?? 100 };
    }
  }
  const alt = lines.find((l) => PATRONYMIC_LINE_RE.test(l.text));
  return alt ? { text: alt.text.trim(), conf: alt.confidence ?? 100 } : null;
}

/**
 * lines: [{text, bbox:{x0,y0,x1,y1}, confidence}] — Tesseract sətirləri.
 * validCodes: kurs kodları çoxluğu (yanlış müsbətləri azaldır).
 * Nəticə AI ilə eyni formatdadır: {certificates:[...], image_quality_note}
 */
export function parseOcrLines(lines, { width = 0, height = 0, validCodes = null } = {}) {
  const clean = lines.filter((l) => l?.text && l.text.trim() && l.bbox);
  const anchors = findNumbers(clean, validCodes);
  if (!anchors.length) return { certificates: [], image_quality_note: "Yerli OCR (Tesseract.js): sertifikat nömrəsi tapılmadı" };
  const W = width || Math.max(...clean.map((l) => l.bbox.x1));
  const H = height || Math.max(...clean.map((l) => l.bbox.y1));
  const groups = groupByAnchors(clean, anchors, W, H);

  const certificates = anchors.map((anchor, idx) => {
    const g = groups[idx];
    const uncertain = [];
    if (anchor.conf < LOW_CONF) uncertain.push("number");
    const holder = extractHolder(g);
    if (!holder || holder.conf < LOW_CONF) uncertain.push("holder_full");
    const dates = classifyDates(g);
    let issue = dates.find((d) => d.label === "issue");
    let birth = dates.find((d) => d.label === "birth");
    if (!issue) {
      const rest = dates.filter((d) => d !== birth);
      issue = rest[rest.length - 1];
    }
    if (!issue || issue.conf < LOW_CONF) uncertain.push("issue_date");
    return {
      number: anchor.number,
      holder_full: holder?.text ?? null,
      issue_date: issue?.date ?? null,
      birth_date: birth?.date ?? null,
      certificate_text: null,
      uncertain_fields: uncertain,
    };
  });
  const many = certificates.length > 1 ? ` · ${certificates.length} sertifikat ayrıldı` : "";
  return { certificates, image_quality_note: `Yerli OCR (Tesseract.js)${many}` };
}

// ----------------------------------------------------------------------------- Tesseract.js (lazım olanda yüklənir)
let scriptPromise = null;
let workerPromise = null;
let queue = Promise.resolve();

function loadScript() {
  if (window.Tesseract) return Promise.resolve();
  scriptPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = TESSERACT_URL;
    s.onload = resolve;
    s.onerror = () => { scriptPromise = null; reject(new Error("Yerli OCR kitabxanası yüklənmədi (internet bağlantısını yoxlayın).")); };
    document.head.append(s);
  });
  return scriptPromise;
}

function linesOf(data) {
  if (Array.isArray(data.lines) && data.lines.length) return data.lines;
  return (data.blocks || []).flatMap((b) => (b.paragraphs || []).flatMap((p) => p.lines || []));
}

/** canvas -> Tesseract sətirləri (növbəyə düzülür: bir işçi eyni anda bir şəkil oxuyur). */
export function recognizeCanvas(canvas) {
  const job = queue.then(async () => {
    await loadScript();
    workerPromise ||= window.Tesseract.createWorker(["aze", "eng"]).catch((e) => { workerPromise = null; throw e; });
    const worker = await workerPromise;
    const { data } = await worker.recognize(canvas);
    return {
      width: canvas.width, height: canvas.height,
      lines: linesOf(data).map((l) => ({ text: String(l.text || "").trim(), bbox: l.bbox, confidence: l.confidence })),
    };
  });
  queue = job.catch(() => {});
  return job;
}
