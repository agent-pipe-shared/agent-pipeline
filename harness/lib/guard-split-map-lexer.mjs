// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-split-map-lexer" (layer 0), split out of guard-split-map.mjs; declarations moved verbatim (s2-guard-split-plan.md).

export const DEFAULT_MAP = "harness/guard-split-map.json";

export const DEFAULT_SOURCE = "plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs";

// ---------------------------------------------------------------------------------------
// Lexer: tokens only (comments and whitespace are skipped, template expressions are lexed as
// code). Enough JavaScript for a ES-module file: strings, templates, regex literals, numbers.
// ---------------------------------------------------------------------------------------

const PUNCTUATORS = [
  "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=",
  "?.", "??", "=>", "==", "!=", "<=", ">=", "&&", "||", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>", "**",
];

const REGEX_PRECEDING_KEYWORDS = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

const isIdStart = (c) => /[A-Za-z_$]/.test(c) || c > "\u007f";

const isIdPart = (c) => /[A-Za-z0-9_$]/.test(c) || c > "\u007f";

export function lex(src) {
  const tokens = [];
  const n = src.length;
  let i = 0;
  let prev = null;
  if (src.startsWith("#!")) while (i < n && src[i] !== "\n") i++;

  const push = (t, v, s, e) => {
    const tok = { t, v, s, e };
    tokens.push(tok);
    prev = tok;
  };
  const regexAllowed = () => {
    if (prev === null) return true;
    if (prev.t === "num" || prev.t === "str" || prev.t === "tpl" || prev.t === "re") return false;
    if (prev.t === "id") return REGEX_PRECEDING_KEYWORDS.has(prev.v);
    return !(prev.v === ")" || prev.v === "]" || prev.v === "}");
  };
  function lexTemplate() {
    const s = i;
    i++;
    const tok = { t: "tpl", v: "`", s, e: s + 1 };
    tokens.push(tok);
    while (i < n) {
      const c = src[i];
      if (c === "\\") { i += 2; continue; }
      if (c === "`") { i++; break; }
      if (c === "$" && src[i + 1] === "{") {
        i += 2;
        prev = null;
        lexCode(true);
        continue;
      }
      i++;
    }
    tok.e = i;
    prev = tok;
  }
  function lexCode(untilBrace) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") { i++; continue; }
      if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
      if (c === "/" && src[i + 1] === "*") {
        const close = src.indexOf("*/", i + 2);
        if (close < 0) throw new Error("unterminated block comment");
        i = close + 2;
        continue;
      }
      const s = i;
      if (isIdStart(c)) {
        i++;
        while (i < n && isIdPart(src[i])) i++;
        push("id", src.slice(s, i), s, i);
        continue;
      }
      if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
        i++;
        while (i < n && (/[0-9A-Za-z_.]/.test(src[i]) || ((src[i] === "+" || src[i] === "-") && /[eE]/.test(src[i - 1]) && !/^0[xX]/.test(src.slice(s, i))))) i++;
        push("num", src.slice(s, i), s, i);
        continue;
      }
      if (c === '"' || c === "'") {
        i++;
        while (i < n && src[i] !== c) {
          if (src[i] === "\\") i++;
          i++;
        }
        i++;
        push("str", src.slice(s, i), s, i);
        continue;
      }
      if (c === "`") { lexTemplate(); continue; }
      if (c === "/" && regexAllowed()) {
        i++;
        let inClass = false;
        while (i < n) {
          const d = src[i];
          if (d === "\\") { i += 2; continue; }
          if (d === "\n") throw new Error(`unterminated regex literal at offset ${s}`);
          if (d === "[") inClass = true;
          else if (d === "]") inClass = false;
          else if (d === "/" && !inClass) break;
          i++;
        }
        i++;
        while (i < n && isIdPart(src[i])) i++;
        push("re", src.slice(s, i), s, i);
        continue;
      }
      let v = c;
      for (const p of PUNCTUATORS) {
        if (src.startsWith(p, i)) { v = p; break; }
      }
      i += v.length;
      if (v === "{") depth++;
      if (v === "}") {
        if (untilBrace && depth === 0) return;
        depth--;
      }
      push("p", v, s, i);
    }
  }
  lexCode(false);
  return tokens;
}

// ---------------------------------------------------------------------------------------
// Binding patterns, references and locals
// ---------------------------------------------------------------------------------------

export const isP = (tok, v) => tok !== undefined && tok.t === "p" && tok.v === v;

export const isId = (tok, v) => tok !== undefined && tok.t === "id" && (v === undefined || tok.v === v);

export function skipExpression(tokens, k) {
  let depth = 0;
  for (; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.t !== "p") continue;
    if (t.v === "(" || t.v === "[" || t.v === "{") depth++;
    else if (t.v === ")" || t.v === "]" || t.v === "}") {
      if (depth === 0) return k;
      depth--;
    } else if ((t.v === "," || t.v === ";") && depth === 0) return k;
  }
  return k;
}

function skipBalanced(tokens, k) {
  let depth = 0;
  for (; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.t !== "p") continue;
    if (t.v === "(" || t.v === "[" || t.v === "{") depth++;
    else if (t.v === ")" || t.v === "]" || t.v === "}") {
      depth--;
      if (depth === 0) return k + 1;
    }
  }
  return k;
}

/** Parses one binding target at tokens[k] (identifier or destructuring pattern); returns the index after it. */
export function parsePattern(tokens, k, out) {
  const t = tokens[k];
  if (isId(t)) { out.push(t.v); return k + 1; }
  if (!(isP(t, "{") || isP(t, "["))) throw new Error(`unsupported binding pattern at token ${k}`);
  const object = t.v === "{";
  const close = object ? "}" : "]";
  k++;
  while (!isP(tokens[k], close)) {
    if (isP(tokens[k], ",")) { k++; continue; }
    if (isP(tokens[k], "...")) { k = parsePattern(tokens, k + 1, out); continue; }
    if (object) {
      const keyTok = tokens[k];
      k = isP(keyTok, "[") ? skipBalanced(tokens, k) : k + 1;
      if (isP(tokens[k], ":")) k = parsePattern(tokens, k + 1, out);
      else if (isId(keyTok)) out.push(keyTok.v);
    } else {
      k = parsePattern(tokens, k, out);
    }
    if (isP(tokens[k], "=")) k = skipExpression(tokens, k + 1);
  }
  return k + 1;
}

function parseParams(tokens, openIdx, out) {
  let k = openIdx + 1;
  while (k < tokens.length && !isP(tokens[k], ")")) {
    if (isP(tokens[k], ",")) { k++; continue; }
    if (isP(tokens[k], "...")) k++;
    k = parsePattern(tokens, k, out);
    if (isP(tokens[k], "=")) k = skipExpression(tokens, k + 1);
  }
}

export function collectLocals(tokens, a, b) {
  const locals = [];
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    try {
      if (isId(t, "const") || isId(t, "let") || isId(t, "var")) parsePattern(tokens, k + 1, locals);
      else if (isId(t, "function")) {
        let m = k + 1;
        if (isP(tokens[m], "*")) m++;
        if (isId(tokens[m])) m++;
        if (isP(tokens[m], "(")) parseParams(tokens, m, locals);
      } else if (isId(t, "catch") && isP(tokens[k + 1], "(")) parseParams(tokens, k + 1, locals);
      else if (isP(t, "=>")) {
        const before = tokens[k - 1];
        if (isId(before)) locals.push(before.v);
        else if (isP(before, ")")) {
          let depth = 0;
          let m = k - 1;
          for (; m >= a; m--) {
            if (isP(tokens[m], ")")) depth++;
            else if (isP(tokens[m], "(")) { depth--; if (depth === 0) break; }
          }
          if (m >= a) parseParams(tokens, m, locals);
        }
      }
    } catch {
      // locals are informational (shadow-candidate flagging); a pattern we cannot parse is skipped
    }
  }
  return new Set(locals);
}

/** Identifier references of tokens[a..b]: no property names, no object keys (a ternary colon is not a key). */
export function collectIdents(tokens, a, b) {
  const idents = new Set();
  const stack = [{ ch: "", ternary: 0 }];
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    const top = stack[stack.length - 1];
    if (t.t === "p") {
      if (t.v === "(" || t.v === "[" || t.v === "{") stack.push({ ch: t.v, ternary: 0 });
      else if (t.v === ")" || t.v === "]" || t.v === "}") { if (stack.length > 1) stack.pop(); }
      else if (t.v === "?") top.ternary++;
      else if (t.v === ":" && top.ternary > 0) top.ternary--;
      continue;
    }
    if (t.t !== "id") continue;
    const before = tokens[k - 1];
    const after = tokens[k + 1];
    if (isP(before, ".") || isP(before, "?.")) continue;
    if (isP(after, ":") && top.ch === "{" && top.ternary === 0 && !isId(before, "case")) continue;
    idents.add(t.v);
  }
  return idents;
}
