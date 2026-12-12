import { NexusError } from "./errors.js";

function parseScalar(raw: string): unknown {
  const s = raw.trim();
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((part) => parseScalar(part));
  }
  return s;
}

/**
 * Parses JSON or a clean indentation-based YAML subset (maps, lists, scalars,
 * inline arrays) without external dependencies.
 */
export function parseSpecDocument(content: string, filePath = "<memory>"): unknown {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Empty spec file: ${filePath}`);
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed);
    } catch (err) {
      throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Invalid JSON in ${filePath}`, { cause: err });
    }
  }

  const lines = content
    .split(/\r?\n/)
    .map((raw) => {
      // Strip full-line or trailing # comments outside quotes
      const commentIdx = raw.search(/\s+#/);
      const noComment = raw.trimStart().startsWith("#")
        ? ""
        : commentIdx >= 0 && !raw.slice(0, commentIdx).includes('"') && !raw.slice(0, commentIdx).includes("'")
          ? raw.slice(0, commentIdx)
          : raw;
      return noComment.replace(/\s+$/, "");
    })
    .filter((l) => l.trim().length > 0 && l.trim() !== "---");

  let index = 0;

  function indentOf(line: string): number {
    return line.length - line.trimStart().length;
  }

  function parseBlock(minIndent: number): unknown {
    if (index >= lines.length) return {};
    const first = lines[index]!;
    if (first.trimStart().startsWith("- ")) {
      return parseArray(indentOf(first));
    }
    return parseObject(minIndent);
  }

  function parseArray(baseIndent: number): unknown[] {
    const arr: unknown[] = [];
    while (index < lines.length) {
      const line = lines[index]!;
      const ind = indentOf(line);
      if (ind < baseIndent || !line.trimStart().startsWith("- ")) break;
      const rest = line.trimStart().slice(2).trim();
      index++;
      if (!rest) {
        arr.push(parseBlock(ind + 2));
      } else if (rest.includes(":") && !rest.startsWith('"') && !rest.startsWith("'")) {
        // Inline object item inside array, e.g. `- id: foo`
        const colonIdx = rest.indexOf(":");
        const k = rest.slice(0, colonIdx).trim();
        const vStr = rest.slice(colonIdx + 1).trim();
        const itemObj: Record<string, unknown> = {};
        itemObj[k] = vStr ? parseScalar(vStr) : parseBlock(ind + 4);
        // Consume sibling keys indented deeper than `- `
        while (index < lines.length) {
          const next = lines[index]!;
          const nextInd = indentOf(next);
          if (nextInd <= ind || next.trimStart().startsWith("- ")) break;
          const cIdx = next.indexOf(":");
          if (cIdx === -1) break;
          const nk = next.slice(0, cIdx).trim();
          const nv = next.slice(cIdx + 1).trim();
          index++;
          itemObj[nk] = nv ? parseScalar(nv) : parseBlock(nextInd + 2);
        }
        arr.push(itemObj);
      } else {
        arr.push(parseScalar(rest));
      }
    }
    return arr;
  }

  function parseObject(baseIndent: number): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    while (index < lines.length) {
      const line = lines[index]!;
      const ind = indentOf(line);
      if (ind < baseIndent || line.trimStart().startsWith("- ")) break;
      const trimmedLine = line.trim();
      const colonIdx = trimmedLine.indexOf(":");
      if (colonIdx === -1) {
        throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Malformed YAML line in ${filePath}: ${trimmedLine}`);
      }
      const key = trimmedLine.slice(0, colonIdx).trim();
      const valStr = trimmedLine.slice(colonIdx + 1).trim();
      index++;
      if (valStr) {
        obj[key] = parseScalar(valStr);
      } else if (index < lines.length && indentOf(lines[index]!) > ind) {
        obj[key] = parseBlock(indentOf(lines[index]!));
      } else {
        obj[key] = {};
      }
    }
    return obj;
  }

  return parseBlock(indentOf(lines[0]!));
}

export function parseSkillFrontmatter(content: string, filePath: string): {
  name: string;
  description: string;
  body: string;
} {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Missing YAML frontmatter in skill: ${filePath}`);
  }
  const meta = parseSpecDocument(match[1]!, filePath) as Record<string, unknown>;
  // Security invariant: skills NEVER grant or declare permissions
  if ("permission_profile" in meta || "permissions" in meta || "fs_write_allow" in meta) {
    throw new NexusError(
      "NEXUS_ERR_SCHEMA_INVALID",
      `Skill ${filePath} illegally declares permission fields; skills are prompt-only.`,
    );
  }
  if (typeof meta.name !== "string" || typeof meta.description !== "string") {
    throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Skill ${filePath} requires string name and description`);
  }
  return { name: meta.name, description: meta.description, body: match[2] ?? "" };
}
