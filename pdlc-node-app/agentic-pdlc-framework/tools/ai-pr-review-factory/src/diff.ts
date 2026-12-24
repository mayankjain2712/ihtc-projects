import type { AddedLine } from "./types.ts";

// Only findings on added lines of a normal unified diff are accepted.
export function addedLines(diff: string): AddedLine[] {
  let file = "", line = 0, inHunk = false;
  const result: AddedLine[] = [];
  for (const s of diff.split("\n")) {
    if (s.startsWith("diff --git ")) { file = ""; inHunk = false; continue; }
    if (!inHunk && s.startsWith("+++ ")) {
      file = s.slice(4).replace(/^b\//, "").split("\t")[0];
      if (file === "/dev/null") file = "";
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(s);
    if (hunk) { line = Number(hunk[1]); inHunk = true; continue; }
    if (!inHunk || !file) continue;
    if (s.startsWith("+")) { result.push({file,line,text:s.slice(1)}); line++; }
    else if (s.startsWith(" ")) line++;
    else if (!s.startsWith("-") && !s.startsWith("\\")) inHunk = false;
  }
  return result;
}
