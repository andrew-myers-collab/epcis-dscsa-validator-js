"use strict";
// GS1 identifiers: EPC URIs and GS1 Digital Link URIs to one canonical key.

// GS1 General Specifications, figure 7.11-1: the 82 characters of set 82.
const SET82 = new Set(
  "!\"%&'()*+,-./0123456789:;<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz");
const DL_HOST = "https://id.gs1.org/";

// scheme: prefix, digits in company prefix + reference, name of the reference, has a third part
const EPC_FORMS = {
  sgtin: ["urn:epc:id:sgtin:", 13, "item reference", true],
  lgtin: ["urn:epc:class:lgtin:", 13, "item reference", true],
  sscc: ["urn:epc:id:sscc:", 17, "serial reference", false],
  sgln: ["urn:epc:id:sgln:", 12, "location reference", true],
  pgln: ["urn:epc:id:pgln:", 12, "party reference", false],
};
const DL_KEYS = { "01": 14, "00": 18, "414": 13 };

// An identifier problem. `rule` is ID001, ID002 or ID003.
class IdError extends Error {
  constructor(rule, message) {
    super(message);
    this.rule = rule;
  }
}

// GS1 mod 10: weights 3,1,3,... from the right.
function checkDigit(digits) {
  let total = 0;
  for (let i = 0; i < digits.length; i++) {
    total += Number(digits[digits.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  }
  return String((10 - (total % 10)) % 10);
}

function isGs1(uri) {
  return typeof uri === "string" &&
    (uri.startsWith(DL_HOST) || Object.values(EPC_FORMS).some((f) => uri.startsWith(f[0])));
}

function kind(key) {
  return key.split(":", 1)[0];
}

// Decode %XX escapes as UTF-8 (bad bytes become U+FFFD).
function unquote(text) {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    const bytes = run.split("%").slice(1).map((h) => parseInt(h, 16));
    return new TextDecoder("utf-8").decode(Uint8Array.from(bytes));
  });
}

// Split at most `max` times; the last part keeps the rest.
function splitMax(text, sep, max) {
  const out = [];
  let rest = text;
  while (out.length < max) {
    const at = rest.indexOf(sep);
    if (at < 0) break;
    out.push(rest.slice(0, at));
    rest = rest.slice(at + sep.length);
  }
  out.push(rest);
  return out;
}

function chars(what, value) {
  const all = Array.from(value);
  if (all.length < 1 || all.length > 20) {
    throw new IdError("ID003", `${what} '${value}' must be 1 to 20 characters`);
  }
  const bad = Array.from(new Set(all.filter((c) => !SET82.has(c))))
    .sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).join("");
  if (bad) {
    throw new IdError("ID003", `${what} '${value}' has characters outside GS1 set 82: ${bad}`);
  }
  return value;
}

function epc(scheme, body, total, label, tail) {
  const want = tail ? 3 : 2;
  const parts = splitMax(body, ".", tail ? 2 : 1);
  if (parts.length !== want) {
    throw new IdError("ID001", `${scheme} needs ${want} parts separated by '.'`);
  }
  const [cp, ref] = parts;
  if (!/^[0-9]{6,12}$/.test(cp)) {
    throw new IdError("ID001", `${scheme} company prefix '${cp}' must be 6 to 12 digits`);
  }
  if (!/^[0-9]*$/.test(ref)) {
    throw new IdError("ID001", `${scheme} ${label} '${ref}' must be digits only`);
  }
  if (cp.length + ref.length !== total) {
    throw new IdError("ID001", `${scheme} company prefix + ${label} must be ${total} digits, ` +
      `got ${cp.length + ref.length}`);
  }
  if (scheme === "sgtin" || scheme === "lgtin") {
    const body13 = ref[0] + cp + ref.slice(1);
    const what = scheme === "sgtin" ? "serial" : "lot";
    return `${scheme}:${body13 + checkDigit(body13)}:${chars(what, unquote(parts[2]))}`;
  }
  if (scheme === "sscc") {
    const body17 = ref[0] + cp + ref.slice(1);
    return `sscc:${body17 + checkDigit(body17)}`;
  }
  const gln = cp + ref + checkDigit(cp + ref);
  return scheme === "sgln" ? `sgln:${gln}:${unquote(parts[2])}` : `pgln:${gln}`;
}

function digitalLink(path) {
  const seg = path.split("?", 1)[0].replace(/^\/+|\/+$/g, "").split("/").map(unquote);
  if (seg.length % 2) throw new IdError("ID001", "Digital Link path needs AI/value pairs");
  const [ai, value] = seg;
  const rest = seg.slice(2);
  if (!Object.hasOwn(DL_KEYS, ai)) {
    throw new IdError("ID001", `Digital Link primary key AI (${ai}) is not supported`);
  }
  const n = DL_KEYS[ai];
  if (!new RegExp(`^[0-9]{${n}}$`).test(value)) {
    throw new IdError("ID001", `Digital Link AI (${ai}) needs ${n} digits`);
  }
  const expected = checkDigit(value.slice(0, -1));
  if (value[value.length - 1] !== expected) {
    throw new IdError("ID002", `check digit of ${value} is wrong, expected ${expected}`);
  }
  if (ai === "01" && rest.length === 0) return `gtin:${value}`;
  if (ai === "01" && rest.length === 2 && rest[0] === "21") return `sgtin:${value}:${chars("serial", rest[1])}`;
  if (ai === "01" && rest.length === 2 && rest[0] === "10") return `lgtin:${value}:${chars("lot", rest[1])}`;
  if (ai === "00" && rest.length === 0) return `sscc:${value}`;
  if (ai === "414" && rest.length === 0) return `sgln:${value}:0`;
  if (ai === "414" && rest.length === 2 && rest[0] === "254") return `sgln:${value}:${rest[1]}`;
  throw new IdError("ID001", `Digital Link qualifiers after AI (${ai}) are not supported`);
}

// Return the canonical key (for example `sgtin:GTIN14:serial`) or throw IdError.
function canonical(uri) {
  if (typeof uri !== "string") throw new IdError("ID001", "identifier is not a string");
  if (uri.startsWith(DL_HOST)) return digitalLink(uri.slice(DL_HOST.length));
  for (const [scheme, [prefix, total, label, tail]] of Object.entries(EPC_FORMS)) {
    if (uri.startsWith(prefix)) return epc(scheme, uri.slice(prefix.length), total, label, tail);
  }
  throw new IdError("ID001", "unsupported identifier form");
}

module.exports = { IdError, canonical, checkDigit, isGs1, kind };
