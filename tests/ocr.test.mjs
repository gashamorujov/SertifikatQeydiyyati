import test from "node:test";
import assert from "node:assert/strict";
import { parseOcrLines } from "../js/ocr.js";

const L = (text, x0, y0, x1, y1, confidence = 92) => ({ text, bbox: { x0, y0, x1, y1 }, confidence });
const card = (dx, dy, num, name, issue, birth) => [
  L("DÖVLƏT DƏNİZ VƏ LİMAN AGENTLİYİ", dx + 80, dy + 20, dx + 700, dy + 60),
  L(`SERTİFİKAT / CERTIFICATE № ${num}`, dx + 80, dy + 100, dx + 700, dy + 140),
  L("Bununla təsdiq edilir ki,", dx + 150, dy + 190, dx + 600, dy + 225),
  L(name, dx + 120, dy + 240, dx + 650, dy + 285),
  L("This is to certify that", dx + 150, dy + 295, dx + 600, dy + 320),
  L(`Doğum tarixi / Date of Birth: ${birth}`, dx + 60, dy + 360, dx + 600, dy + 395),
  L(`Verilmə tarixi / Issued on: ${issue}`, dx + 60, dy + 480, dx + 600, dy + 515),
];

test("single certificate", () => {
  const r = parseOcrLines(card(0, 0, "SA-0145-25", "Nurullayev Asif Bilal oğlu", "01.05.2025", "12.03.1990"), { width: 900, height: 640 });
  assert.equal(r.certificates.length, 1);
  assert.deepEqual(r.certificates[0], { number: "SA-0145-25", holder_full: "Nurullayev Asif Bilal oğlu", issue_date: "01.05.2025", birth_date: "12.03.1990", certificate_text: null, uncertain_fields: [] });
});

test("three certificates side by side are split and ordered left to right", () => {
  const lines = [
    ...card(1000, 0, "SO-0312-25", "Məmmədova Leyla Arif qızı", "14.06.2025", "03.11.1995"),
    ...card(0, 0, "SA-0145-25", "Nurullayev Asif Bilal oğlu", "01.05.2025", "12.03.1990"),
    ...card(2000, 0, "DQ-0077-25", "İsmayılov Gəniyev Şahin oğlu", "20.07.2025", "25.12.2000"),
  ];
  const r = parseOcrLines(lines, { width: 3000, height: 640 });
  assert.deepEqual(r.certificates.map((c) => c.number), ["SA-0145-25", "SO-0312-25", "DQ-0077-25"]);
  assert.equal(r.certificates[1].holder_full, "Məmmədova Leyla Arif qızı");
  assert.equal(r.certificates[2].issue_date, "20.07.2025");
  assert.equal(r.certificates[2].birth_date, "25.12.2000");
});

test("stacked certificates are split top to bottom", () => {
  const lines = [...card(0, 700, "SO-0312-25", "Məmmədova Leyla Arif qızı", "14.06.2025", "03.11.1995"), ...card(0, 0, "SA-0145-25", "Nurullayev Asif Bilal oğlu", "01.05.2025", "12.03.1990")];
  const r = parseOcrLines(lines, { width: 900, height: 1400 });
  assert.deepEqual(r.certificates.map((c) => c.number), ["SA-0145-25", "SO-0312-25"]);
  assert.equal(r.certificates[0].issue_date, "01.05.2025");
});

test("OCR digit confusion and low confidence", () => {
  const lines = card(0, 0, "SA-O145-2S".replace("2S", "25"), "Nurullayev Asif Bilal oğlu", "01.05.2025", "12.03.1990");
  lines[3].confidence = 50;
  const r = parseOcrLines(lines, { width: 900, height: 640, validCodes: new Set(["SA"]) });
  assert.equal(r.certificates[0].number, "SA-O145-25"); // buildRows O->0 düzəldəcək
  assert.deepEqual(r.certificates[0].uncertain_fields, ["holder_full"]);
});

test("unknown course code and noise are ignored", () => {
  const r = parseOcrLines([L("STATE MARITIME AND PORT AGENCY", 0, 0, 500, 40), L("ZZ-1234-25", 0, 50, 300, 90)], { width: 600, height: 200, validCodes: new Set(["SA"]) });
  assert.equal(r.certificates.length, 0);
});
