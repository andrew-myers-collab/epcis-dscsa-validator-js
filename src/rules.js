"use strict";
// Rule checks: structure, identifiers, event order, aggregation state, DSCSA profile.
const { IdError, canonical, isGs1, kind } = require("./ids");
const { parseIso, parseTime, isoUtc } = require("./parse");

const TYPES = new Set(["ObjectEvent", "AggregationEvent", "TransactionEvent", "TransformationEvent"]);
const ACTIONS = new Set(["ADD", "OBSERVE", "DELETE"]);
const OFFSET = /^[+-][0-9]{2}:[0-9]{2}$/;
// CBV 2.0 subset (spec rule 5).
const BIZSTEPS = new Set(`accepting arriving commissioning decommissioning departing destroying dispensing
inspecting loading other packing picking receiving repackaging shipping staging_outbound storing
unloading unpacking void_shipping`.split(/\s+/));
const DISPOSITIONS = new Set(`active container_closed damaged destroyed dispensed disposed expired in_progress
in_transit inactive recalled returned sellable_accessible sellable_not_accessible stolen unknown`.split(/\s+/));
const SHIP_DOCS = new Set(["po", "inv", "desadv"]);
const ENDS = ["decommissioning", "destroying"];

// The way Python str() writes a value in a message.
function show(v) {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  return String(v);
}

class Finding {
  constructor(file, index, eventId, rule, severity, message) {
    Object.assign(this, { file, index, eventId, rule, severity, message });
  }

  text() {
    return `${this.file}#${this.index}: ${this.rule} ${this.severity} ${this.message}`;
  }

  // The JSON report form (key order matters).
  toJSON() {
    return { file: this.file, index: this.index, event_id: this.eventId, rule: this.rule,
      severity: this.severity, message: this.message };
  }
}

// [uri, key] pairs for the URIs that parse; the structure pass reports the others.
function keysOf(list) {
  const out = [];
  for (const uri of list) {
    try {
      out.push([uri, canonical(uri)]);
    } catch (e) {
      if (!(e instanceof IdError)) throw e;
    }
  }
  return out;
}

function locKey(uri) {
  try {
    return canonical(uri);
  } catch (e) {
    if (e instanceof IdError) return uri;
    throw e;
  }
}

function isCommissioning(ev) {
  return ev.type === "ObjectEvent" && ev.action === "ADD" && ev.bizStep === "commissioning";
}

const nonEmpty = (set) => set !== undefined && set.size > 0;

// Per-key state, replayed in event time order (spec rules 3 and 4).
class State {
  constructor(profile = "basic", partial = false) {
    this.dscsa = profile === "dscsa";
    this.hard = partial ? "WARN" : "ERROR";   // severity of ORD001 and AGG005
    this.commissioned = new Set();
    this.decommissioned = new Set();
    this.shipped = new Set();
    this.parent = new Map();
    this.children = new Map();
    this.location = new Map();
    this.expiry = new Map();
    this.uri = new Map();
  }

  ancestors(key) {
    const chain = [];
    let k = this.parent.get(key);
    while (k && !chain.includes(k)) {
      chain.push(k);
      k = this.parent.get(k);
    }
    return chain;
  }

  descendants(key) {
    const out = [];
    const stack = [...(this.children.get(key) || [])].sort();
    while (stack.length) {
      const k = stack.pop();
      if (!out.includes(k)) {
        out.push(k);
        stack.push(...[...(this.children.get(k) || [])].sort());
      }
    }
    return out;
  }

  alive(uri, key, rule, message, add) {
    if (this.decommissioned.has(key)) {
      add("ORD003", "ERROR", `event on ${uri} after its decommissioning or destroying`);
    } else if (kind(key) === "sgtin" && !this.commissioned.has(key)) {
      add(rule, this.hard, message);
    }
  }

  apply(ev, add) {
    const direct = keysOf(ev.epcs);
    const outs = keysOf(ev.outputs);
    const kids = keysOf(ev.children);
    const parent = ev.parent ? keysOf([ev.parent])[0] || null : null;
    const pl = parent ? [parent] : [];
    for (const [uri, k] of [...direct, ...outs, ...kids, ...pl]) {
      if (!this.uri.has(k)) this.uri.set(k, uri);
    }
    const aggAdd = ev.type === "AggregationEvent" && ev.action === "ADD";

    // Rule 3: commissioning and life cycle.
    let fresh;
    if (isCommissioning(ev)) {
      fresh = direct;
    } else {
      fresh = outs;
      for (const [uri, k] of [...direct, ...pl, ...(aggAdd ? [] : kids)]) {
        this.alive(uri, k, "ORD001", `${uri} has no earlier commissioning event`, add);
      }
    }
    for (const [uri, k] of fresh) {
      if (this.commissioned.has(k)) add("ORD002", "ERROR", `${uri} is commissioned twice`);
      this.commissioned.add(k);
      if (ev.ilmd.get("itemExpirationDate")) this.expiry.set(k, ev.ilmd.get("itemExpirationDate"));
    }

    // Rule 4: aggregation state.
    if (ev.type === "AggregationEvent" && parent) this.aggregate(ev, parent, kids, add);

    // Location; events on a parent move its children too.
    if (ev.bizLocation) {
      const loc = locKey(ev.bizLocation);
      for (const [uri, k] of [...direct, ...outs]) {
        const p = this.parent.get(k);
        const at = p ? this.location.get(p) : undefined;
        if (p && at !== undefined && at !== loc) {
          add("AGG004", "WARN", `${uri} is at ${ev.bizLocation} but its parent ` +
            `${this.uri.get(p)} is at another location`);
        }
      }
      const moved = [...direct, ...outs, ...pl, ...(ev.action !== "DELETE" ? kids : [])];
      for (const [, k] of moved) {
        for (const x of [k, ...this.descendants(k)]) this.location.set(x, loc);
      }
    }

    if (ev.bizStep === "receiving") {
      for (const [uri, k] of [...direct, ...pl]) {
        if (![k, ...this.ancestors(k)].some((x) => this.shipped.has(x))) {
          add("ORD006", "WARN", `${uri} is received with no earlier shipping event`);
        }
      }
    }
    if (ev.bizStep === "shipping") {
      const day = isoUtc(ev.eventTime).slice(0, 10);
      for (const [, k] of [...direct, ...pl]) {
        this.shipped.add(k);
        for (const x of [k, ...this.descendants(k)]) {
          const exp = this.expiry.has(x) ? this.expiry.get(x) : "9999";
          if (this.dscsa && kind(x) === "sgtin" && exp < day) {
            add("DSC005", "WARN", `${this.uri.get(x)} expires on ${this.expiry.get(x)}, ` +
              `before the shipping date ${day}`);
          }
        }
      }
    }
    if (ENDS.includes(ev.bizStep)) {
      for (const [uri, k] of direct) {
        if (nonEmpty(this.children.get(k))) {
          add("AGG006", "WARN", `${ev.bizStep} of ${uri}, which still has ` +
            `${this.children.get(k).size} children`);
        }
        this.decommissioned.add(k);
      }
    }
  }

  aggregate(ev, parent, kids, add) {
    const [puri, p] = parent;
    if (kids.some(([, k]) => k === p)) {
      add("AGG003", "ERROR", `parent ${puri} is also a child`);
      return;
    }
    if (ev.action === "ADD") {
      const up = this.ancestors(p);
      const loop = kids.filter(([, k]) => up.includes(k)).map(([u]) => u);
      if (loop.length) {
        add("AGG003", "ERROR", `packing ${loop[0]} into ${puri} makes a loop`);
        return;
      }
      for (const [uri, k] of kids) {
        const cur = this.parent.get(k);
        if (cur && cur !== p) {
          add("AGG001", "ERROR", `child ${uri} is already in ${this.uri.get(cur)}`);
          continue;
        }
        this.alive(uri, k, "AGG005", `child ${uri} is not commissioned when packed`, add);
        this.parent.set(k, p);
        if (!this.children.has(p)) this.children.set(p, new Set());
        this.children.get(p).add(k);
      }
    } else if (ev.action === "DELETE" && kids.length === 0) {
      for (const k of this.children.get(p) || []) this.parent.delete(k);
      this.children.delete(p);
    } else if (ev.action === "DELETE" || ev.action === "OBSERVE") {
      for (const [uri, k] of kids) {
        if (this.parent.get(k) !== p) {
          add("AGG002", "ERROR", `${ev.action} names child ${uri}, which is not in ${puri}`);
        } else if (ev.action === "DELETE") {
          this.parent.delete(k);
          this.children.get(p).delete(k);
        }
      }
    }
  }
}

// Checks on one event alone.
function structure(ev, add, now, dscsa) {
  if (!ev.eventTimeRaw) add("SCH002", "ERROR", "missing eventTime");
  if (!ev.tzOffset) add("SCH002", "ERROR", "missing eventTimeZoneOffset");
  if (ev.type !== "TransformationEvent" && !ev.action) add("SCH002", "ERROR", "missing action");
  if (ev.type === "ObjectEvent" && !ev.epcs.length && !ev.quantities.length) {
    add("SCH002", "ERROR", "ObjectEvent has no EPCs and no quantities");
  }
  if (ev.type === "AggregationEvent" && ["ADD", "DELETE"].includes(ev.action) && !ev.parent) {
    add("SCH002", "ERROR", `AggregationEvent ${ev.action} has no parentID`);
  }
  for (const [name, raw] of [["eventTime", ev.eventTimeRaw], ["recordTime", ev.recordTime]]) {
    if (raw && parseTime(raw) === null) add("SCH003", "ERROR", `${name} '${raw}' is not ISO 8601 with an offset`);
  }
  const goodOffset = Boolean(ev.tzOffset && OFFSET.test(ev.tzOffset));
  if (ev.tzOffset && !goodOffset) {
    add("SCH003", "ERROR", `eventTimeZoneOffset '${ev.tzOffset}' is not [+-]hh:mm`);
  }
  if (ev.action && !ACTIONS.has(ev.action)) {
    add("SCH004", "ERROR", `action '${ev.action}' is not ADD, OBSERVE or DELETE`);
  }
  for (const [name, value, known] of [["bizStep", ev.bizStep, BIZSTEPS], ["disposition", ev.disposition, DISPOSITIONS]]) {
    if (value && !value.includes(":") && !known.has(value)) {
      add("SCH005", "WARN", `${name} '${value}' is not in the built-in CBV list`);
    }
  }
  if (ev.eventTime !== null && goodOffset) {
    const written = parseIso(ev.eventTimeRaw).offsetSec;
    const sign = ev.tzOffset[0] === "-" ? -1 : 1;
    const given = sign * (Number(ev.tzOffset.slice(1, 3)) * 3600 + Number(ev.tzOffset.slice(4, 6)) * 60);
    if (written !== given) {
      add("SCH006", "WARN", `eventTimeZoneOffset ${ev.tzOffset} differs from the offset in eventTime`);
    }
  }

  // Identifiers. EPC fields must have a known form; other fields are checked when they have one.
  for (const [name, uris] of [["epcList", ev.epcs.concat(ev.outputs)], ["childEPCs", ev.children]]) {
    const seen = new Set();
    for (const uri of uris) {
      let key;
      try {
        key = canonical(uri);
      } catch (e) {
        if (!(e instanceof IdError)) throw e;
        add(e.rule, "ERROR", `${uri}: ${e.message}`);
        continue;
      }
      if (seen.has(key)) add("ID004", "ERROR", `${uri} appears twice in ${name}`);
      seen.add(key);
    }
  }
  const others = ev.parent ? [ev.parent] : [];
  const extra = ev.quantities.map((q) => q[0])
    .concat([ev.readPoint, ev.bizLocation], ev.sources.map((x) => x[1]), ev.destinations.map((x) => x[1]));
  for (const u of extra) if (isGs1(u)) others.push(u);
  for (const uri of others) {
    try {
      canonical(uri);
    } catch (e) {
      if (!(e instanceof IdError)) throw e;
      add(e.rule, "ERROR", `${uri}: ${e.message}`);
    }
  }

  const rt = parseTime(ev.recordTime);
  if (rt !== null && ev.eventTime !== null && rt < ev.eventTime) {
    add("ORD004", "ERROR", `recordTime ${ev.recordTime} is earlier than eventTime ${ev.eventTimeRaw}`);
  }
  if (ev.eventTime !== null && ev.eventTime > now) {
    add("ORD005", "ERROR", `eventTime ${ev.eventTimeRaw} is later than now (${isoUtc(now)})`);
  }

  if (!dscsa) return;
  if (isCommissioning(ev) && keysOf(ev.epcs).some(([, k]) => kind(k) === "sgtin")) {
    const missing = ["lotNumber", "itemExpirationDate"].filter((f) => !ev.ilmd.get(f));
    if (missing.length) add("DSC001", "ERROR", `commissioning ILMD has no ${missing.join(" and no ")}`);
  }
  if (ev.bizStep === "shipping") {
    if (!ev.bizTransactions.some(([t]) => SHIP_DOCS.has(t))) {
      add("DSC002", "ERROR", "shipping event has no business transaction of type po, inv or desadv");
    }
    const lacks = [["source", ev.sources], ["destination", ev.destinations]]
      .filter(([, lst]) => !lst.some(([t]) => t === "owning_party")).map(([n]) => n);
    if (lacks.length) {
      add("DSC003", "ERROR", `shipping event has no owning_party ${lacks.join(" and no owning_party ")}`);
    }
  }
  for (const [step, disp] of [["shipping", "in_transit"], ["receiving", "in_progress"]]) {
    if (ev.bizStep === step && ev.disposition !== disp) {
      add("DSC004", "WARN", `${step} with disposition '${show(ev.disposition)}', expected '${disp}'`);
    }
  }
}

// Events with a valid eventTime, sorted by UTC time, then file order.
function ordered(events) {
  return events.map((ev, n) => [ev.eventTime, n, ev]).filter(([t]) => t !== null)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , ev]) => ev);
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Return the sorted findings for one merged event list.
function check(events, problems = [], profile = "basic", now = null, partial = false) {
  const at = now === null ? Date.now() : now;
  const findings = problems.map(([file, msg]) => new Finding(file, 0, null, "SCH001", "ERROR", msg));
  const adder = (ev) => (rule, sev, msg) => findings.push(new Finding(ev.file, ev.index, ev.eventId, rule, sev, msg));
  const good = [];
  for (const ev of events) {
    if (!TYPES.has(ev.type)) {
      adder(ev)("SCH001", "ERROR", `unknown event type '${show(ev.type)}'`);
    } else {
      structure(ev, adder(ev), at, profile === "dscsa");
      good.push(ev);
    }
  }
  const state = new State(profile, partial);
  for (const ev of ordered(good)) state.apply(ev, adder(ev));
  return findings.sort((a, b) => compareText(a.file, b.file) || a.index - b.index || compareText(a.rule, b.rule));
}

// Aggregation state after all events up to `until` (inclusive).
function replay(events, until = null) {
  const state = new State();
  for (const ev of ordered(events.filter((e) => TYPES.has(e.type)))) {
    if (until === null || ev.eventTime <= until) state.apply(ev, () => {});
  }
  return state;
}

// [event, via parent URI or null] for each event that names the key or one of its parents.
function trace(events, uri) {
  const key = canonical(uri);
  const state = new State();
  const out = [];
  for (const ev of ordered(events.filter((e) => TYPES.has(e.type)))) {
    const named = new Map(keysOf(ev.epcs.concat(ev.outputs, ev.children, ev.parent ? [ev.parent] : []))
      .map(([u, k]) => [k, u]));
    if (named.has(key)) {
      out.push([ev, null]);
    } else {
      const via = state.ancestors(key).find((a) => named.has(a));
      if (via) out.push([ev, state.uri.get(via)]);
    }
    state.apply(ev, () => {});
  }
  return out;
}

module.exports = { State, Finding, check, replay, trace, TYPES };
