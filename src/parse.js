"use strict";
// Read EPCIS 2.0 JSON(-LD) and EPCIS 1.2 XML into one internal event form.
const fs = require("node:fs");
const { parseXml, XmlError } = require("./xml");

const VOCAB = { bizstep: "BizStep", disp: "Disp", btt: "BTT", sdt: "SDT" };

// The file cannot be read, or it is not JSON or XML. The CLI exits with 2.
class InputError extends Error {}

class Event {
  constructor(type, file, index) {
    this.type = type;
    this.eventTime = null;          // ms since epoch (UTC), or null when missing or not valid
    this.eventTimeRaw = null;
    this.tzOffset = null;
    this.recordTime = null;
    this.action = null;
    this.bizStep = null;
    this.disposition = null;
    this.epcs = [];
    this.outputs = [];              // TransformationEvent output EPCs
    this.parent = null;
    this.children = [];
    this.quantities = [];           // [class URI, quantity]
    this.readPoint = null;
    this.bizLocation = null;
    this.bizTransactions = [];      // [type, id]
    this.sources = [];
    this.destinations = [];
    this.ilmd = new Map();
    this.eventId = null;
    this.file = file;
    this.index = index;
  }
}

// Make the CBV URN, the CBV web URI and the bare word the same bare word.
function norm(value, vocab) {
  if (typeof value !== "string") return null;
  const v = value.trim();
  for (const prefix of [`urn:epcglobal:cbv:${vocab}:`, `https://ref.gs1.org/cbv/${VOCAB[vocab]}-`]) {
    if (v.startsWith(prefix)) return v.slice(prefix.length);
  }
  return v;
}

// ---- time ----

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function validDate(y, m, d) {
  if (y < 1 || m < 1 || m > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return d <= (m === 2 && leap ? 29 : DAYS[m - 1]);
}

// Return { ms, offsetSec } for ISO 8601 text with an offset, or null.
function parseIso(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const dm = /^(\d{4})-(\d{2})-(\d{2})/.exec(s) || /^(\d{4})(\d{2})(\d{2})/.exec(s);
  if (!dm) return null;
  const [y, mo, d] = [Number(dm[1]), Number(dm[2]), Number(dm[3])];
  if (!validDate(y, mo, d)) return null;
  const rest = s.slice(dm[0].length);
  const cp = Array.from(rest);
  if (cp.length < 2) return null;
  let t = cp.slice(1).join("");     // the separator can be any one character
  let hh, mi = 0, ss = 0, frac = "";
  const tm = t[2] === ":" || t.length === 2 || !/^\d{3}/.test(t)
    ? /^(\d{2})(?::(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?/.exec(t)
    : /^(\d{2})(?:(\d{2})(?:(\d{2})(?:[.,](\d+))?)?)?/.exec(t);
  if (!tm) return null;
  hh = Number(tm[1]);
  mi = tm[2] ? Number(tm[2]) : 0;
  ss = tm[3] ? Number(tm[3]) : 0;
  frac = tm[4] || "";
  t = t.slice(tm[0].length);
  const om = /^(?:(Z)|([+-])(\d{2})(?::?(\d{2})(?::?(\d{2})(?:[.,]\d+)?)?)?)$/.exec(t);
  if (!om) return null;
  let offsetSec = 0;
  if (!om[1]) {
    const [oh, omi, os] = [Number(om[3]), om[4] ? Number(om[4]) : 0, om[5] ? Number(om[5]) : 0];
    if (oh > 23 || omi > 59 || os > 59) return null;
    offsetSec = (om[2] === "-" ? -1 : 1) * (oh * 3600 + omi * 60 + os);
  }
  let dayShift = 0;
  if (hh === 24 && mi === 0 && ss === 0 && /^0*$/.test(frac)) { hh = 0; dayShift = 1; }
  if (hh > 23 || mi > 59 || ss > 59) return null;
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d + dayShift);
  date.setUTCHours(hh, mi, ss, Number((frac + "000").slice(0, 3)));
  return { ms: date.getTime() - offsetSec * 1000, offsetSec };
}

// Return UTC ms, or null when the text is not ISO 8601 with an offset.
function parseTime(raw) {
  const p = parseIso(raw);
  return p ? p.ms : null;
}

// Like Python isoformat() for a UTC time: 2026-03-02T14:01:00+00:00
function isoUtc(ms) {
  const d = new Date(ms);
  const pad = (n, w) => String(n).padStart(w, "0");
  const frac = d.getUTCMilliseconds() ? `.${pad(d.getUTCMilliseconds(), 3)}000` : "";
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}T` +
    `${pad(d.getUTCHours(), 2)}:${pad(d.getUTCMinutes(), 2)}:${pad(d.getUTCSeconds(), 2)}${frac}+00:00`;
}

// ---- helpers ----

function toNum(value) {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function toStr(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function uris(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === "string").map((v) => v.trim()) : [];
}

// Local name of a JSON key or XML tag: drop `{ns}` and `prefix:`.
function local(name) {
  if (typeof name !== "string") return "";
  return name.slice(name.lastIndexOf("}") + 1).split(":").pop();
}

// The way Python str() writes a JSON scalar.
function pyStr(v) {
  if (v === null) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  return String(v);
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// ---- EPCIS 2.0 JSON ----

function jsonEvent(d, file, index) {
  const ev = new Event(null, file, index);
  if (!isObj(d)) return ev;
  const list = (key) => (Array.isArray(d[key]) ? d[key].filter(isObj) : []);
  const pairs = (key, idKey, vocab) => list(key).map((x) => [norm(x.type, vocab), toStr(x[idKey])]);
  ev.type = d.type === undefined ? null : d.type;
  ev.eventTimeRaw = toStr(d.eventTime);
  ev.eventTime = parseTime(ev.eventTimeRaw);
  ev.tzOffset = toStr(d.eventTimeZoneOffset);
  ev.recordTime = toStr(d.recordTime);
  ev.action = toStr(d.action);
  ev.bizStep = norm(d.bizStep, "bizstep");
  ev.disposition = norm(d.disposition, "disp");
  ev.epcs = uris(d.epcList).concat(uris(d.inputEPCList));
  ev.outputs = uris(d.outputEPCList);
  ev.parent = toStr(d.parentID);
  ev.children = uris(d.childEPCs);
  for (const key of ["quantityList", "childQuantityList", "inputQuantityList", "outputQuantityList"]) {
    for (const q of list(key)) ev.quantities.push([toStr(q.epcClass), toNum(q.quantity)]);
  }
  ev.readPoint = isObj(d.readPoint) ? toStr(d.readPoint.id) : null;
  ev.bizLocation = isObj(d.bizLocation) ? toStr(d.bizLocation.id) : null;
  ev.bizTransactions = pairs("bizTransactionList", "bizTransaction", "btt");
  ev.sources = pairs("sourceList", "source", "sdt");
  ev.destinations = pairs("destinationList", "destination", "sdt");
  if (isObj(d.ilmd)) {
    for (const [k, v] of Object.entries(d.ilmd)) {
      if (!isObj(v) && !Array.isArray(v)) ev.ilmd.set(local(k), pyStr(v));
    }
  }
  ev.eventId = toStr(d.eventID);
  return ev;
}

function parseJson(text, file) {
  const doc = JSON.parse(text);
  const problems = [];
  let events = [];
  if (!isObj(doc) || doc.type !== "EPCISDocument") problems.push("no document type EPCISDocument");
  const body = isObj(doc) ? doc.epcisBody : null;
  const list = isObj(body) ? body.eventList : null;
  if (!Array.isArray(list)) problems.push("no event list (epcisBody.eventList)");
  else events = list.map((e, i) => jsonEvent(e, file, i + 1));
  return [events, problems];
}

// ---- EPCIS 1.2 XML ----

// Children of an element; the content of `extension` elements counts as direct children.
function kids(el) {
  const out = [];
  for (const c of el.children) {
    if (["extension", "baseExtension"].includes(local(c.tag))) out.push(...kids(c));
    else out.push(c);
  }
  return out;
}

function find(el, name) {
  return el ? kids(el).find((c) => local(c.tag) === name) || null : null;
}

function text(el, name) {
  const c = find(el, name);
  return c ? toStr(c.text) : null;
}

function list(el, name) {
  const c = find(el, name);
  return c ? kids(c).filter((x) => x.text.trim()).map((x) => x.text.trim()) : [];
}

function xmlEvent(el, file, index) {
  const ev = new Event(local(el.tag), file, index);
  const pairs = (name, vocab) => {
    const c = find(el, name);
    return c ? kids(c).map((x) => [norm(x.attrs.type, vocab), toStr(x.text)]) : [];
  };
  ev.eventTimeRaw = text(el, "eventTime");
  ev.eventTime = parseTime(ev.eventTimeRaw);
  ev.tzOffset = text(el, "eventTimeZoneOffset");
  ev.recordTime = text(el, "recordTime");
  ev.action = text(el, "action");
  ev.bizStep = norm(text(el, "bizStep"), "bizstep");
  ev.disposition = norm(text(el, "disposition"), "disp");
  ev.epcs = list(el, "epcList").concat(list(el, "inputEPCList"));
  ev.outputs = list(el, "outputEPCList");
  ev.parent = text(el, "parentID");
  ev.children = list(el, "childEPCs");
  for (const name of ["quantityList", "childQuantityList", "inputQuantityList", "outputQuantityList"]) {
    const c = find(el, name);
    for (const q of c ? kids(c) : []) ev.quantities.push([text(q, "epcClass"), toNum(text(q, "quantity"))]);
  }
  ev.readPoint = text(find(el, "readPoint"), "id");
  ev.bizLocation = text(find(el, "bizLocation"), "id");
  ev.bizTransactions = pairs("bizTransactionList", "btt");
  ev.sources = pairs("sourceList", "sdt");
  ev.destinations = pairs("destinationList", "sdt");
  const ilmd = find(el, "ilmd");
  for (const c of ilmd ? kids(ilmd) : []) ev.ilmd.set(local(c.tag), c.text.trim());
  ev.eventId = text(el, "eventID");
  return ev;
}

function parseXmlText(src, file) {
  const root = parseXml(src);
  const problems = local(root.tag) === "EPCISDocument" ? [] : ["root element is not EPCISDocument"];
  const lst = find(find(root, "EPCISBody"), "EventList");
  if (!lst) return [[], problems.concat("no event list (EPCISBody/EventList)")];
  return [kids(lst).map((e, i) => xmlEvent(e, file, i + 1)), problems];
}

// Return [events, document problems]. Throw InputError when the text is not JSON or XML.
function parseText(src, file) {
  const t = src.replace(/^[﻿ \t\r\n]+/, "");
  try {
    return t.startsWith("<") ? parseXmlText(t, file) : parseJson(t, file);
  } catch (e) {
    if (e instanceof SyntaxError || e instanceof XmlError) {
      throw new InputError(`${file}: not valid JSON or XML (${e.message})`);
    }
    throw e;
  }
}

// Read the files and merge them into one event list (file order kept).
function load(paths) {
  const events = [];
  const problems = [];
  for (const path of paths) {
    let src;
    try {
      src = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false })
        .decode(fs.readFileSync(path)).replace(/^﻿/, "");
    } catch (e) {
      throw new InputError(`cannot read ${path}: ${e.message}`);
    }
    const [evs, probs] = parseText(src, path);
    events.push(...evs);
    for (const p of probs) problems.push([path, p]);
  }
  return [events, problems];
}

module.exports = { Event, InputError, norm, parseTime, parseIso, isoUtc, parseText, load };
