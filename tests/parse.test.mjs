import test from "node:test";
import assert from "node:assert/strict";
import { cleanHolder, normalizeDate, normalizeNumber, fixOcrDigits, buildRows, validateForSave, pickCourse, toCsv, toTsv, seqRatio } from "../js/parse.js";
import { DEFAULT_COURSES } from "../js/courses.js";

test("normalizeNumber / fixOcrDigits", () => {
  assert.equal(normalizeNumber(" № sa – 0145 - 25 "), "SA-0145-25");
  assert.deepEqual(fixOcrDigits("SA-O145-2S"), ["SA-0145-2S", true]);
  assert.deepEqual(fixOcrDigits("SA-0145-25"), ["SA-0145-25", false]);
  assert.deepEqual(fixOcrDigits("SA-O145-25"), ["SA-0145-25", true]);
});

test("normalizeDate", () => {
  assert.equal(normalizeDate("1.5.2025"), "01.05.2025");
  assert.equal(normalizeDate("2025-05-01"), "01.05.2025");
  assert.equal(normalizeDate("31.02.2025"), null);
  assert.equal(normalizeDate(""), null);
});

test("cleanHolder strips prefix, patronymic and noise", () => {
  assert.equal(cleanHolder("Nurullayev Asif Bilal oğlu"), "Nurullayev Asif Bilal");
  assert.equal(cleanHolder("Bununla təsdiq edilir ki, Nurullayev Asif Bilal oğlu"), "Nurullayev Asif Bilal");
  assert.equal(cleanHolder("Məmmədova Leyla Arif qızı."), "Məmmədova Leyla Arif");
  assert.equal(cleanHolder("  İsmayılov   Şahin  Elçin  oglu 12"), "İsmayılov Şahin Elçin");
});

test("pickCourse with several names uses printed text", () => {
  const names = DEFAULT_COURSES.DQ;
  assert.deepEqual(pickCourse(names, null), [names[0], true]);
  assert.deepEqual(pickCourse(names, names[1]), [names[1], false]);
  assert.equal(seqRatio("abcd", "abcd"), 1);
});

test("buildRows: clean row and warnings", () => {
  const raw = { certificates: [
    { number: "SA-0145-25", holder_full: "Nurullayev Asif Bilal oğlu", issue_date: "01.05.2025", uncertain_fields: [] },
    { number: "ZZ-12-24", holder_full: "", issue_date: "xx", uncertain_fields: ["holder_full"] },
  ] };
  const [a, b] = buildRows(raw, DEFAULT_COURSES);
  assert.equal(a.needs_review, false);
  assert.equal(a.code, "SA");
  assert.match(a.course, /tankerlərdə/);
  assert.equal(b.needs_review, true);
  assert.ok(b.warnings.length >= 4);
});

test("buildRows flags year mismatch", () => {
  const [r] = buildRows({ certificates: [{ number: "SA-0145-24", holder_full: "A B C oğlu", issue_date: "01.05.2025" }] }, DEFAULT_COURSES);
  assert.ok(r.warnings.some((w) => w.includes("üst-üstə düşmür")));
});

test("validateForSave", () => {
  const [ok, e1] = validateForSave({ number: "sa-0145-25", holder: "Nurullayev Asif Bilal oğlu", issue_date: "1.5.2025", course: "X" });
  assert.deepEqual(e1, []);
  assert.deepEqual(ok, { number: "SA-0145-25", holder: "Nurullayev Asif Bilal", code: "SA", course: "X", issueDate: "01.05.2025" });
  const [bad, errs] = validateForSave({ number: "x", holder: "", issue_date: "", course: "" });
  assert.equal(bad, null);
  assert.equal(errs.length, 4);
});

test("exports", () => {
  const list = [{ number: "SA-0145-25", holder: "A B", code: "SA", course: "Kurs; \"x\"", issueDate: "01.05.2025", createdAt: 2 },
                { number: "SO-0001-25", holder: "C D", code: "SO", course: "Y", issueDate: "02.05.2025", createdAt: 1 }];
  assert.ok(toCsv(list).startsWith("\ufeffNömrə;"));
  assert.ok(toCsv(list).includes('"Kurs; ""x"""'));
  assert.equal(toTsv(list).split("\n")[0].split("\t")[0], "SO-0001-25");
});
