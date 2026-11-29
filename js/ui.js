// Kiçik DOM köməkçiləri, SVG ikonlar, bildiriş və təsdiq pəncərəsi.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const NS = "http://www.w3.org/2000/svg";
export function icon(name, cls = "") {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", ("ic " + cls).trim());
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

/** Düymə: btn("Mətn", {icon:"copy", variant:"secondary", onclick}) */
export function btn(label, { icon: ic, variant = "secondary", size = "", onclick, title, disabled, type = "button", cls = "" } = {}) {
  return h("button", { type, class: `btn btn-${variant} ${size ? "btn-" + size : ""} ${cls}`.trim(), onclick, title, "aria-label": title, disabled },
    ic ? icon(ic) : null, label ? h("span", {}, label) : null);
}
export const iconBtn = (ic, title, onclick, variant = "ghost") => btn("", { icon: ic, variant, title, onclick, cls: "btn-icon" });

export const chip = (text, kind = "neutral", ic) => h("span", { class: `chip chip-${kind}` }, ic ? icon(ic) : null, text);

let toastTimer;
export function toast(msg, kind = "") {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "show " + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ""), kind === "err" ? 6000 : 2400);
}

export async function copyText(text, okMsg = "Kopyalandı") {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = h("textarea", { style: "position:fixed;opacity:0" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try { document.execCommand("copy"); } finally { ta.remove(); }
  }
  toast(okMsg);
}

export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/** Təsdiq pəncərəsi (brauzerin standart confirm-i əvəzinə). */
export function ask(message, { title = "Təsdiq", ok = "Təsdiq et", cancel = "Ləğv et", danger = false } = {}) {
  return new Promise((resolve) => {
    const dlg = $("#dlg");
    const done = (v) => { dlg.hidden = true; document.removeEventListener("keydown", onKey); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") done(false); };
    dlg.replaceChildren(h("div", { class: "dlg-box", role: "alertdialog", "aria-modal": "true", "aria-label": title },
      h("h3", {}, title),
      h("p", {}, message),
      h("div", { class: "dlg-actions" },
        btn(cancel, { variant: "secondary", onclick: () => done(false) }),
        btn(ok, { variant: danger ? "danger-solid" : "primary", onclick: () => done(true) }))));
    dlg.hidden = false;
    document.addEventListener("keydown", onKey);
    dlg.onclick = (e) => { if (e.target === dlg) done(false); };
    dlg.querySelector(".btn-primary, .btn-danger-solid")?.focus();
  });
}
