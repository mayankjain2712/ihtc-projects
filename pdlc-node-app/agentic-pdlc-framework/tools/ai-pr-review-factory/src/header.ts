// Reads the arguments of a test call (`test(title, options, callback)`) with a small lexer instead of regexes.
// The text is only scanned, never executed. Anything the lexer cannot read with certainty counts as skipped,
// so an ambiguous header can never become proof: the criterion stays unproven (INCOMPLETE).

const CALLBACK = /^\s*(?:async\b\s*)?(?:function\b|\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;
const SKIP_KEYS = new Set(["skip", "todo"]);

/** Index just past the string or template literal starting at i, or -1 when it never closes. */
function endOfString(s: string, i: number): number {
  const q = s[i];
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === "\\") { j++; continue; }
    if (q === "`" && s[j] === "$" && s[j + 1] === "{") { j = endOfBraces(s, j + 1); if (j < 0) return -1; continue; }
    if (s[j] === q) return j + 1;
    if (q !== "`" && s[j] === "\n") return -1;
  }
  return -1;
}

/** Index just past the bracket pair opening at i (any of ( [ {), skipping strings and nested brackets, or -1. */
function endOfBraces(s: string, i: number): number {
  const close: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const stack = [close[s[i]]];
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (c === "'" || c === '"' || c === "`") { j = endOfString(s, j) - 1; if (j < 0) return -1; continue; }
    if (close[c]) stack.push(close[c]);
    else if (c === stack[stack.length - 1]) { stack.pop(); if (!stack.length) return j + 1; }
    else if (c === ")" || c === "]" || c === "}") return -1;
  }
  return -1;
}

/** Splits the inside of a bracket pair at top-level commas. Returns null when the text is not readable. */
function splitTop(inner: string): string[] | null {
  const parts: string[] = [];
  let from = 0;
  for (let j = 0; j < inner.length; j++) {
    const c = inner[j];
    if (c === "'" || c === '"' || c === "`") { j = endOfString(inner, j) - 1; if (j < 0) return null; }
    else if (c === "(" || c === "[" || c === "{") { j = endOfBraces(inner, j) - 1; if (j < 0) return null; }
    else if (c === ",") { parts.push(inner.slice(from, j)); from = j + 1; }
  }
  parts.push(inner.slice(from));
  return parts.filter(p => p.trim());
}

/** The property name of one object entry (`skip`, `'skip'`, `["skip"]`), or null when it is not a plain name. */
function keyOf(entry: string): { name: string; rest: string } | null {
  const m = /^\s*(?:([A-Za-z_$][\w$]*)|'([^'\\]*)'|"([^"\\]*)"|\[\s*(?:'([^'\\]*)'|"([^"\\]*)")\s*\])\s*([:(,]|$)/.exec(entry);
  if (!m) return null;
  return { name: m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5], rest: entry.slice(m[0].length - m[6].length).trim() };
}

/** True when an options object disables the test, or when it cannot be read with certainty. */
function objectSkips(text: string): boolean {
  const end = endOfBraces(text, text.indexOf("{"));
  if (end < 0 || text.slice(end).trim()) return true;
  const entries = splitTop(text.slice(text.indexOf("{") + 1, end - 1));
  if (!entries) return true;
  return entries.some(entry => {
    const key = keyOf(entry);
    // Anything that is not a plain, readable property name (escapes, spreads, computed or numeric keys) is ambiguous.
    if (!key) return true;
    if (!SKIP_KEYS.has(key.name)) return false;
    return !/^:\s*false\s*$/.test(key.rest);
  });
}

/** Does the call that starts the given text (a header line and what follows) disable its test? */
export function headerOptionsSkipped(text: string): boolean {
  const open = text.indexOf("(");
  if (open < 0) return true;
  const call = endOfBraces(text, open);
  const inside = text.slice(open + 1, call < 0 ? text.length : call - 1);
  // The callback is the first argument that looks like a function; everything before it is the title and options.
  let from = 0, arg = 0;
  while (from <= inside.length) {
    const rest = inside.slice(from);
    if (!rest.trim()) return call < 0;
    if (arg > 0 && CALLBACK.test(rest)) return false;
    const parts = splitUntilCallback(rest);
    if (!parts) return true;
    if (arg > 0 && optionArgSkips(parts.head)) return true;
    from += parts.head.length + 1; arg++;
  }
  return false;
}

/** One top-level argument of `rest`: up to the next top-level comma, with unreadable text reported as null. */
function splitUntilCallback(rest: string): { head: string } | null {
  for (let j = 0; j < rest.length; j++) {
    const c = rest[j];
    if (c === "'" || c === '"' || c === "`") { j = endOfString(rest, j) - 1; if (j < 0) return null; }
    else if (c === "(" || c === "[" || c === "{") { j = endOfBraces(rest, j) - 1; if (j < 0) return null; }
    else if (c === ",") return { head: rest.slice(0, j) };
  }
  return { head: rest };
}

/** An argument after the title: a literal object is inspected, a number is a timeout, anything else is ambiguous. */
function optionArgSkips(arg: string): boolean {
  const t = arg.trim();
  if (t.startsWith("{")) return objectSkips(t);
  return !/^\d+$/.test(t);
}
