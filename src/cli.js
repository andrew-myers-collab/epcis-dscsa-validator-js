"use strict";
// Command line: check, trace, hierarchy, sample-data, demo.
const fs = require("node:fs");
const path = require("node:path");
const rules = require("./rules");
const samples = require("./samples");
const { dumps } = require("./pyjson");
const { IdError, canonical } = require("./ids");
const { InputError, load, parseText, parseTime } = require("./parse");

const PROG = "epcisval";
const FORMATS = ["text", "json"];

// ---- argument reader (the same rules as the Python argparse setup of the original) ----

class UsageError extends Error {}

const COMMANDS = {
  check: { files: true, opts: { "--format": { choices: FORMATS }, "--profile": { choices: ["basic", "dscsa"] },
    "--now": {}, "--partial": { flag: true } } },
  trace: { files: true, required: ["--epc"], opts: { "--format": { choices: FORMATS }, "--epc": {} } },
  hierarchy: { files: true, required: ["--at"], opts: { "--format": { choices: FORMATS }, "--at": {} } },
  "sample-data": { files: false, required: ["--out"], opts: { "--out": {} } },
  demo: { files: false, opts: {} },
};

const looksNegative = (s) => /^-\d+$|^-\d*\.\d+$/.test(s);
const isOption = (s) => s.length > 1 && s[0] === "-" && !looksNegative(s);

// Find an option by exact name or by a unique prefix (argparse allows both).
function matchOption(name, opts) {
  if (Object.hasOwn(opts, name)) return name;
  const hits = Object.keys(opts).filter((o) => o.startsWith(name));
  if (hits.length === 1) return hits[0];
  throw new UsageError(hits.length ? `ambiguous option: ${name}` : `unrecognized arguments: ${name}`);
}

// Read the options of one command. Return { values, files }.
function readArgs(spec, args) {
  const values = {};
  const runs = [];
  let inRun = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      runs.push(...[args.slice(i + 1)].filter((r) => r.length));
      break;
    }
    if (!isOption(arg)) {
      if (!inRun) runs.push([]);
      runs[runs.length - 1].push(arg);
      inRun = true;
      continue;
    }
    inRun = false;
    if (arg === "-h" || arg === "--help") throw new UsageError("");
    if (!arg.startsWith("--")) throw new UsageError(`unrecognized arguments: ${arg}`);
    const eq = arg.indexOf("=");
    const name = matchOption(eq < 0 ? arg : arg.slice(0, eq), spec.opts);
    const opt = spec.opts[name];
    if (opt.flag) {
      if (eq >= 0) throw new UsageError(`argument ${name}: ignored explicit argument`);
      values[name] = true;
      continue;
    }
    let value;
    if (eq >= 0) {
      value = arg.slice(eq + 1);
    } else if (i + 1 < args.length && !isOption(args[i + 1]) && args[i + 1] !== "--") {
      value = args[++i];
    } else {
      throw new UsageError(`argument ${name}: expected one argument`);
    }
    if (opt.choices && !opt.choices.includes(value)) {
      throw new UsageError(`argument ${name}: invalid choice: '${value}'`);
    }
    values[name] = value;
  }
  const extra = spec.files ? runs.slice(1).flat() : runs.flat();
  if (extra.length) throw new UsageError(`unrecognized arguments: ${extra.join(" ")}`);
  const files = spec.files && runs.length ? runs[0] : [];
  if (spec.files && !files.length) throw new UsageError("the following arguments are required: files");
  for (const name of spec.required || []) {
    if (!(name in values)) throw new UsageError(`the following arguments are required: ${name}`);
  }
  return { values, files };
}

// Return { cmd, top, rest } or throw UsageError.
function splitTop(argv) {
  let format = "text";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") throw new UsageError("");
    if (isOption(arg)) {
      const eq = arg.indexOf("=");
      const name = eq < 0 ? arg : arg.slice(0, eq);
      if (name.length < 3 || !name.startsWith("--") || !"--format".startsWith(name)) {
        throw new UsageError(`unrecognized arguments: ${arg}`);
      }
      const value = eq >= 0 ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined || (eq < 0 && isOption(value))) {
        throw new UsageError("argument --format: expected one argument");
      }
      if (!FORMATS.includes(value)) throw new UsageError(`argument --format: invalid choice: '${value}'`);
      format = value;
      continue;
    }
    if (!Object.hasOwn(COMMANDS, arg)) throw new UsageError(`argument cmd: invalid choice: '${arg}'`);
    return { cmd: arg, format, rest: argv.slice(i + 1) };
  }
  throw new UsageError("the following arguments are required: cmd");
}

const USAGE = `usage: ${PROG} [-h] [--format {text,json}] {check,trace,hierarchy,sample-data,demo} ...`;

// ---- commands ----

function timeArg(raw, flag) {
  const t = parseTime(raw);
  if (t === null) throw new InputError(`${flag} '${raw}' is not ISO 8601 with an offset`);
  return t;
}

// Print the findings and the summary. Return the exit code.
function runCheck(io, events, problems, names, profile, now, partial, fmt) {
  const found = rules.check(events, problems, profile, now, partial);
  const errors = found.filter((f) => f.severity === "ERROR").length;
  const summary = { files: names, profile, errors, warnings: found.length - errors };
  if (fmt === "json") {
    io.print(dumps({ events: events.length, findings: found, summary }));
  } else {
    for (const f of found) io.print(f.text());
    io.print(`${names.join(" + ")}: ${events.length} events, ${errors} ERROR, ` +
      `${summary.warnings} WARN (profile ${profile})`);
  }
  return errors ? 1 : 0;
}

function traceLines(events, uri) {
  return rules.trace(events, uri).map(([ev, via]) => {
    const row = [ev.eventTimeRaw, ev.bizStep || "-", ev.action || "-", ev.disposition || "-", ev.bizLocation || "-"];
    return row.join("  ") + (via ? `  (via parent ${via})` : "");
  });
}

function tree(state) {
  const node = (k) => ({ id: state.uri.get(k),
    children: [...(state.children.get(k) || [])].sort().map(node) });
  const roots = [...state.children].filter(([k, kids]) => kids.size && !state.parent.has(k)).map(([k]) => k).sort();
  return roots.map(node);
}

function treeLines(nodes, depth = 0) {
  const out = [];
  const sorted = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const n of sorted) {
    out.push("  ".repeat(depth) + n.id);
    out.push(...treeLines(n.children, depth + 1));
  }
  return out;
}

function cmdCheck(io, a) {
  const [events, problems] = load(a.files);
  const now = a.values["--now"] !== undefined ? timeArg(a.values["--now"], "--now") : null;
  return runCheck(io, events, problems, a.files, a.values["--profile"] || "basic", now,
    Boolean(a.values["--partial"]), a.format);
}

function cmdTrace(io, a) {
  const [events] = load(a.files);
  const epc = a.values["--epc"];
  try {
    canonical(epc);
  } catch (e) {
    if (e instanceof IdError) throw new InputError(`--epc ${epc}: ${e.message}`);
    throw e;
  }
  if (a.format === "json") {
    io.print(dumps(rules.trace(events, epc).map(([ev, via]) => ({
      file: ev.file, index: ev.index, event_time: ev.eventTimeRaw, biz_step: ev.bizStep, action: ev.action,
      disposition: ev.disposition, location: ev.bizLocation, via_parent: via }))));
  } else {
    io.print(traceLines(events, epc).join("\n"));
  }
  return 0;
}

function cmdHierarchy(io, a) {
  const [events] = load(a.files);
  const nodes = tree(rules.replay(events, timeArg(a.values["--at"], "--at")));
  io.print(a.format === "json" ? dumps(nodes) : treeLines(nodes).join("\n"));
  return 0;
}

function cmdSampleData(io, a) {
  const dir = a.values["--out"];
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(samples.build())) {
    fs.writeFileSync(path.join(dir, name), text, "utf8");
    io.print(path.join(dir, name));
  }
  return 0;
}

function cmdDemo(io) {
  const files = {};
  for (const [name, text] of Object.entries(samples.build())) files[name] = parseText(text, name);
  const now = timeArg("2026-06-01T00:00:00Z", "--now");
  const merged = (...names) => [names.flatMap((n) => files[n][0]), names.flatMap((n) => files[n][1].map((p) => [n, p]))];
  const good = ["good-2.0.json", "good-receive-1.2.xml"];
  io.print("== check good files (profile dscsa)");
  runCheck(io, ...merged(...good), good, "dscsa", now, false, "text");
  io.print("\n== check bad.json (profile dscsa): one planted problem per rule");
  runCheck(io, ...merged("bad.json"), ["bad.json"], "dscsa", now, false, "text");
  const events = merged(...good)[0];
  io.print(`\n== trace ${samples.item(1)}`);
  io.print(traceLines(events, samples.item(1)).join("\n"));
  io.print("\n== hierarchy at 2026-03-02T14:30:00Z (after packing, before shipping)");
  io.print(treeLines(tree(rules.replay(events, timeArg("2026-03-02T14:30:00Z", "--at")))).join("\n"));
  return 0;
}

const HANDLERS = { check: cmdCheck, trace: cmdTrace, hierarchy: cmdHierarchy,
  "sample-data": cmdSampleData, demo: cmdDemo };

// Run one command line. `io` has print(text) and error(text); return the exit code.
function main(argv, io) {
  let top;
  let args;
  try {
    top = splitTop(argv);
    args = readArgs(COMMANDS[top.cmd], top.rest);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    if (e.message === "") {
      io.print(USAGE);
      return 0;
    }
    io.error(`${USAGE}\n${PROG}: error: ${e.message}`);
    return 2;
  }
  args.format = args.values["--format"] || top.format;
  try {
    return HANDLERS[top.cmd](io, args);
  } catch (e) {
    if (e instanceof InputError || e.code !== undefined && typeof e.code === "string") {
      io.error(`${PROG}: ${e.message}`);
      return 2;
    }
    throw e;
  }
}

module.exports = { main };
