"use strict";
// A small XML reader. It makes a tree of { tag, attrs, children, text } and nothing else.
// `text` is the text before the first child element (that is all the validator needs).

class XmlError extends Error {}

const PREDEFINED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(raw) {
  return raw.replace(/&(#x[0-9A-Fa-f]+|#[0-9]+|[A-Za-z_][\w.-]*);/g, (all, name) => {
    if (name[0] === "#") {
      const code = name[1] === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      if (!(code >= 1 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) {
        throw new XmlError(`bad character reference ${all}`);
      }
      return String.fromCodePoint(code);
    }
    if (!Object.hasOwn(PREDEFINED, name)) throw new XmlError(`undefined entity ${all}`);
    return PREDEFINED[name];
  });
}

function checkText(raw) {
  // A bare `&` is not allowed. decodeEntities handles the valid forms.
  if (/&(?!#x[0-9A-Fa-f]+;|#[0-9]+;|[A-Za-z_][\w.-]*;)/.test(raw)) throw new XmlError("bad entity");
}

function prefixOf(name) {
  const at = name.indexOf(":");
  return at < 0 ? "" : name.slice(0, at);
}

function parseXml(input) {
  const src = input.replace(/\r\n?/g, "\n");
  let pos = 0;
  const stack = [];   // open elements, each with its namespace scope
  let root = null;

  function fail(msg) {
    throw new XmlError(`${msg} (offset ${pos})`);
  }

  function skipTo(end, what) {
    const at = src.indexOf(end, pos);
    if (at < 0) fail(`unterminated ${what}`);
    pos = at + end.length;
    return at;
  }

  function addText(text) {
    const top = stack[stack.length - 1];
    if (!top) {
      if (text.trim()) fail(root ? "junk after document element" : "text before root element");
      return;
    }
    if (top.el.children.length === 0) top.el.text += text;
  }

  function lookup(scope, prefix) {
    return prefix === "xml" || (prefix !== "" && scope.has(prefix));
  }

  function openTag() {
    const m = /^<([^\s/>=<"']+)/.exec(src.slice(pos, pos + 512));
    if (!m) fail("bad start tag");
    const tag = m[1];
    pos += m[0].length;
    const attrs = {};
    const decl = [];
    for (;;) {
      const ws = /^\s*/.exec(src.slice(pos, pos + 64))[0];
      pos += ws.length;
      if (src.startsWith("/>", pos)) { pos += 2; return finishOpen(tag, attrs, decl, true); }
      if (src[pos] === ">") { pos += 1; return finishOpen(tag, attrs, decl, false); }
      if (pos >= src.length) fail("unterminated tag");
      if (!ws) fail("missing space between attributes");
      const a = /^([^\s/>=<"']+)\s*=\s*("([^"<]*)"|'([^'<]*)')/.exec(src.slice(pos));
      if (!a) fail("bad attribute");
      pos += a[0].length;
      const raw = a[3] !== undefined ? a[3] : a[4];
      checkText(raw);
      const value = decodeEntities(raw).replace(/[\t\n]/g, " ");
      if (Object.hasOwn(attrs, a[1])) fail(`duplicate attribute ${a[1]}`);
      attrs[a[1]] = value;
      if (a[1] === "xmlns" || a[1].startsWith("xmlns:")) decl.push(a[1].slice(6));
    }
  }

  function finishOpen(tag, attrs, decl, selfClose) {
    if (root && stack.length === 0) fail("junk after document element");
    const parent = stack[stack.length - 1];
    const scope = new Set(parent ? parent.scope : []);
    for (const p of decl) scope.add(p);
    if (prefixOf(tag) && !lookup(scope, prefixOf(tag))) fail(`unbound prefix ${prefixOf(tag)}`);
    for (const name of Object.keys(attrs)) {
      const p = prefixOf(name);
      if (p && p !== "xmlns" && !lookup(scope, p)) fail(`unbound prefix ${p}`);
    }
    const el = { tag, attrs, children: [], text: "" };
    if (parent) parent.el.children.push(el); else root = el;
    if (!selfClose) stack.push({ el, scope });
  }

  while (pos < src.length) {
    if (src[pos] !== "<") {
      const next = src.indexOf("<", pos);
      const end = next < 0 ? src.length : next;
      const raw = src.slice(pos, end);
      checkText(raw);
      addText(decodeEntities(raw));
      pos = end;
    } else if (src.startsWith("<!--", pos)) {
      pos += 4;
      skipTo("-->", "comment");
    } else if (src.startsWith("<![CDATA[", pos)) {
      pos += 9;
      const start = pos;
      const at = skipTo("]]>", "CDATA section");
      if (!stack.length) fail("CDATA outside root element");
      addText(src.slice(start, at));
    } else if (src.startsWith("<?", pos)) {
      pos += 2;
      skipTo("?>", "processing instruction");
    } else if (src.startsWith("<!DOCTYPE", pos)) {
      if (root || stack.length) fail("DOCTYPE in wrong place");
      let depth = 0;
      for (; pos < src.length; pos++) {
        if (src[pos] === "[") depth++;
        else if (src[pos] === "]") depth--;
        else if (src[pos] === ">" && depth <= 0) break;
      }
      if (pos >= src.length) fail("unterminated DOCTYPE");
      pos++;
    } else if (src.startsWith("</", pos)) {
      const m = /^<\/([^\s/>=<"']+)\s*>/.exec(src.slice(pos, pos + 512));
      if (!m) fail("bad end tag");
      const top = stack.pop();
      if (!top || top.el.tag !== m[1]) fail("mismatched tag");
      pos += m[0].length;
    } else {
      openTag();
    }
  }
  if (stack.length) fail("unclosed element");
  if (!root) fail("no element found");
  return root;
}

module.exports = { parseXml, XmlError };
