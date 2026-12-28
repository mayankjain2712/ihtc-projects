// Minimal YAML subset for trusted policy files: nested maps, lists (scalars or maps),
// inline [a, b] lists, quoted/plain scalars and # comments. Anything else is rejected
// so a policy can never be silently misread. No dependencies, no code execution.
type Line = { indent: number; text: string; n: number };
type Value = string | number | boolean | null | Value[] | { [key: string]: Value };

function stripComment(raw: string) {
  let quote = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(raw[i - 1]))) return raw.slice(0, i);
  }
  return raw;
}

function toLines(source: string): Line[] {
  const lines: Line[] = [];
  source.split(/\r?\n/).forEach((raw, index) => {
    if (/^\s*\t/.test(raw)) throw Error(`YAML line ${index + 1}: tabs are not allowed`);
    const text = stripComment(raw).trimEnd();
    if (text.trim()) lines.push({ indent: text.length - text.trimStart().length, text: text.trim(), n: index + 1 });
  });
  return lines;
}

function scalar(raw: string, n: number): Value {
  const text = raw.trim();
  if (/^[&*!|>]/.test(text)) throw Error(`YAML line ${n}: anchors, tags and block scalars are not supported`);
  if (text.startsWith("[")) return inlineList(text, n);
  if (text.startsWith("{")) return inlineMap(text, n);
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
  if (/^".*"$/.test(text)) return JSON.parse(text);
  if (text === "true" || text === "false") return text === "true";
  if (text === "null" || text === "~" || text === "") return null;
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
}

function splitTop(body: string): string[] {
  const parts: string[] = [];
  let current = "", quote = "", depth = 0;
  for (const c of body) {
    if (quote) { current += c; if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
    if (c === "," && depth === 0) { parts.push(current); current = ""; } else current += c;
  }
  parts.push(current);
  return parts;
}

function inlineList(text: string, n: number): Value[] {
  if (!text.endsWith("]")) throw Error(`YAML line ${n}: unterminated inline list`);
  const body = text.slice(1, -1).trim();
  return body ? splitTop(body).map(part => scalar(part, n)) : [];
}

function inlineMap(text: string, n: number): { [key: string]: Value } {
  if (!text.endsWith("}")) throw Error(`YAML line ${n}: unterminated inline map`);
  const body = text.slice(1, -1).trim();
  const out: { [key: string]: Value } = {};
  for (const part of body ? splitTop(body) : []) {
    const at = part.indexOf(":");
    const key = part.slice(0, at).trim().replace(/^(['"])(.*)\1$/, "$2");
    if (at < 1 || !key || key === "__proto__" || key === "constructor" || Object.hasOwn(out, key)) throw Error(`YAML line ${n}: invalid inline map entry`);
    out[key] = scalar(part.slice(at + 1), n);
  }
  return out;
}

const KEY = /^((?:'[^']*'|"[^"]*"|[^\s:'"#\-][^:]*?|-[^\s:][^:]*?)):(?:\s+(.*))?$/;

function block(lines: Line[], at: { i: number }, indent: number): Value {
  const first = lines[at.i];
  return first.text === "-" || first.text.startsWith("- ") ? list(lines, at, indent) : map(lines, at, indent);
}

function list(lines: Line[], at: { i: number }, indent: number): Value[] {
  const out: Value[] = [];
  while (at.i < lines.length && lines[at.i].indent === indent && (lines[at.i].text === "-" || lines[at.i].text.startsWith("- "))) {
    const line = lines[at.i];
    const rest = line.text.slice(1).trim();
    if (!rest) {
      at.i++;
      out.push(at.i < lines.length && lines[at.i].indent > indent ? block(lines, at, lines[at.i].indent) : null);
    } else if (KEY.test(rest) && !/^[\[{]/.test(rest)) {
      lines[at.i] = { indent: indent + 2, text: rest, n: line.n };
      out.push(map(lines, at, indent + 2));
    } else { out.push(scalar(rest, line.n)); at.i++; }
  }
  return out;
}

function map(lines: Line[], at: { i: number }, indent: number): { [key: string]: Value } {
  const out: { [key: string]: Value } = {};
  while (at.i < lines.length && lines[at.i].indent === indent && !lines[at.i].text.startsWith("- ")) {
    const line = lines[at.i];
    const match = KEY.exec(line.text);
    if (!match) throw Error(`YAML line ${line.n}: expected "key: value"`);
    const key = match[1].replace(/^(['"])(.*)\1$/, "$2");
    if (key === "__proto__" || key === "constructor" || key === "prototype") throw Error(`YAML line ${line.n}: forbidden key`);
    if (Object.hasOwn(out, key)) throw Error(`YAML line ${line.n}: duplicate key ${key}`);
    at.i++;
    if (match[2] !== undefined && match[2].trim() !== "") { out[key] = scalar(match[2], line.n); continue; }
    const next = lines[at.i];
    const nested = next && (next.indent > indent || (next.indent === indent && next.text.startsWith("- ")));
    out[key] = nested ? block(lines, at, next.indent) : null;
  }
  if (at.i < lines.length && lines[at.i].indent > indent) throw Error(`YAML line ${lines[at.i].n}: unexpected indentation`);
  return out;
}

export function parseYaml(source: string): Value {
  const lines = toLines(source);
  if (!lines.length) return {};
  const at = { i: 0 };
  const value = block(lines, at, lines[0].indent);
  if (at.i < lines.length) throw Error(`YAML line ${lines[at.i].n}: unexpected content`);
  return value;
}
