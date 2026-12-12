import fs from "node:fs";
import path from "node:path";

function isImmediateEnclosingParen(full, offset) {
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let i = offset - 1; i >= 0; i--) {
    const ch = full[i];
    if (ch === ")") parenDepth++;
    else if (ch === "(") {
      if (parenDepth === 0) return true;
      parenDepth--;
    } else if (ch === "}") braceDepth++;
    else if (ch === "{") {
      if (braceDepth === 0) return false;
      braceDepth--;
    } else if (ch === "]") bracketDepth++;
    else if (ch === "[") {
      if (bracketDepth === 0) return false;
      bracketDepth--;
    }
  }
  return false;
}

/**
 * Zero-dependency TypeScript-to-ESM transpiler for offline Node.js 18+ test execution.
 */
function stripTypeScript(source) {
  let text = source;

  // 1. Remove `import type ...;` (multi-line & single-line)
  text = text.replace(/^import\s+type\s+\{[\s\S]*?\}\s+from\s+["'][^"']+["'];\r?\n?/gm, "");
  text = text.replace(/^import\s+type\s+[^\n]+;\r?\n?/gm, "");

  // 2. Remove `export interface ... { ... }` and `interface ... { ... }`
  text = removeKeywordBlocks(text, /^(?:export\s+)?interface\s+\w+/gm);

  // 3. Remove `export type ... = ...;` and `type ... = ...;`
  text = text.replace(/^(?:export\s+)?type\s+\w+[\s\S]*?;\r?\n?/gm, "");

  // 4. Relative .ts -> .js imports
  text = text.replace(/(from\s+["']\.[^"']+)\.ts(["'])/g, "$1.js$2");

  // 5. Class field modifiers & implements clauses
  text = text.replace(/\s+implements\s+[A-Za-z0-9_,\s]+(?=\s*\{)/g, "");
  text = text.replace(/^([ \t]*)(?:private|public|protected)\s+(?:readonly\s+)?/gm, "$1");
  text = text.replace(/^([ \t]*)readonly\s+/gm, "$1");

  // 6. Generic instantiations & calls: new Map<...>(, new Promise<...>(, method<T>(
  text = text.replace(/new\s+(Map|Set|Array|Promise)<[^>()]+>\(/g, "new $1(");
  text = text.replace(/([a-zA-Z0-9_]+)<[A-Z]\w*>\(/g, "$1(");

  // 7. Variable type annotations: `const x: Type = ...` and `let x: Type;`
  text = text.replace(/\b(const|let|var)\s+(\w+)\s*:\s*[^=\n;]+=\s*/g, "$1 $2 = ");
  text = text.replace(/\b(let|var)\s+(\w+)\s*:\s*[^=\n;]+;/g, "$1 $2;");

  // 8. Function/method return types before `{` and `=> {`
  text = text.replace(/\)\s*:\s*(?:[^\n{;`$]+|\{[^}]*\})\s*=>\s*\{/g, ") => {");
  text = text.replace(/\)\s*:\s*(?:[^\n{;`$]+|\{[^}]*\})\s*\{/g, ") {");

  // 9. Parameter type annotations (single & multi-line)
  text = text.replace(
    /(\b\w+)\??\s*:\s*(?:\([^)]*\)\s*=>\s*[^,)=]+|Record<[^>]+>|Array<[^>]+>|Pick<[^>]+>|\{[^}]+\}|[A-Za-z0-9_[\]|"'`<> \t.]+)(?=\s*[,)=])/g,
    (match, name, offset, full) => {
      if (offset > 0 && (full[offset - 1] === "\"" || full[offset - 1] === "'")) return match;
      const before = full.slice(Math.max(0, offset - 250), offset);
      const lastQ = before.lastIndexOf("?");
      if (lastQ > before.lastIndexOf("(") && !before.slice(lastQ).includes(":")) return match;
      if (isImmediateEnclosingParen(full, offset)) {
        return name;
      }
      return match;
    },
  );

  // 10. `as unknown as Type`, `as { ... }`, and `as Type`
  text = text.replace(/\s+as\s+unknown\s+as\s+[A-Za-z0-9_<>[\]|&\s]+/g, "");
  text = text.replace(/\s+as\s+\{[^}]+\}/g, "");
  text = text.replace(
    /\s+as\s+(?:const|string|number|boolean|unknown|any|never|object|[A-Z][A-Za-z0-9_]*)(?:<[^>]+>|\[\]|\s*\|\s*(?:string|number|boolean|unknown|null|undefined|[A-Z]\w*))*/g,
    "",
  );

  // 11. Non-null assertions `foo!`
  text = text.replace(/([\]\w])!(?=[.,;)\s])/g, "$1");

  return text;
}

function removeKeywordBlocks(text, headerRegex) {
  let result = "";
  let lastIndex = 0;
  let match;
  while ((match = headerRegex.exec(text)) !== null) {
    result += text.slice(lastIndex, match.index);
    let i = text.indexOf("{", match.index);
    if (i === -1) {
      lastIndex = match.index;
      break;
    }
    let depth = 0;
    for (; i < text.length; i++) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}") {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
    }
    while (i < text.length && (text[i] === "\r" || text[i] === "\n")) i++;
    lastIndex = i;
    headerRegex.lastIndex = i;
  }
  result += text.slice(lastIndex);
  return result;
}

function buildPackage(pkgDir) {
  const srcDir = path.join(pkgDir, "src");
  const distDir = path.join(pkgDir, "dist");
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(distDir, { recursive: true });

  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".ts")) {
      const tsCode = fs.readFileSync(path.join(srcDir, entry.name), "utf8");
      const jsCode = stripTypeScript(tsCode);
      const outName = entry.name.replace(/\.ts$/, ".js");
      fs.writeFileSync(path.join(distDir, outName), jsCode, "utf8");
    }
  }
}

function linkWorkspacePackages() {
  const scopeDir = path.resolve("node_modules/@nexus");
  fs.mkdirSync(scopeDir, { recursive: true });
  for (const name of ["core", "providers", "adapters", "cli"]) {
    const linkPath = path.join(scopeDir, name);
    const targetPath = path.resolve("packages", name);
    if (!fs.existsSync(linkPath) && fs.existsSync(targetPath)) {
      fs.symlinkSync(targetPath, linkPath, "dir");
    }
  }
}

buildPackage(path.resolve("packages/core"));
buildPackage(path.resolve("packages/providers"));
buildPackage(path.resolve("packages/adapters"));
buildPackage(path.resolve("packages/cli"));
linkWorkspacePackages();
console.log("Build completed: packages/core/dist/, packages/providers/dist/");
