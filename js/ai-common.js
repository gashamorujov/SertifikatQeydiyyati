// Bütün AI provayderləri üçün ortaq hissələr: xəta sinfi, sistem təlimatı, cavab sxemi və JSON oxuyucu.

export class ORError extends Error {
  /** kind: auth | credits | quota | rate | model | network | parse | error | exhausted */
  constructor(message, kind = "error", status = 0) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export const SYSTEM_PROMPT = `You are a meticulous OCR and data-extraction engine for Azerbaijani maritime training certificates (issued by the State Maritime and Port Agency). A photo may contain ONE or SEVERAL certificates (rotated, overlapping, with glare, lying on any surface). Locate EVERY distinct certificate and call the tool once with all of them in reading order.

For each certificate extract:
- number: printed next to "SERTİFİKAT / CERTIFICATE №", format LL-NNNN-YY (e.g. SA-0145-25).
- holder_full: the holder's full name from the AZERBAIJANI line right after "Bununla təsdiq edilir ki," exactly as printed, including the patronymic word "oğlu"/"qızı". Never use the English transliteration line.
- issue_date: from "Verilmə tarixi / Issued on", as DD.MM.YYYY. This is NOT the date of birth.
- birth_date: from "Doğum tarixi / Date of Birth", DD.MM.YYYY, or null.
- certificate_text: the course/training title if one is printed on the certificate, otherwise null. "Vəzifəsi / Capacity" is the holder's job rank, not the course title.

Rules: copy characters exactly; keep Azerbaijani letters Ə ə İ ı Ö ö Ü ü Ç ç Ş ş Ğ ğ; never translate, transliterate or autocorrect. Never invent data: if something is illegible set it to null and list it in uncertain_fields. List every field you are not fully sure about in uncertain_fields. If no certificate is visible, return an empty list and explain in image_quality_note.`;

export const USER_PROMPT =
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

// ----------------------------------------------------------------------------- cavabın oxunması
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
