#!/usr/bin/env tsx
/**
 * 从诡秘百科（Fandom Wiki）获取最新内容，更新本地词条文件。
 *
 * 用法：
 *   npm run update-from-wiki                    # 更新所有词条
 *   npm run update-from-wiki -- --dry-run        # 仅预览，不写入文件
 *   npm run update-from-wiki -- --limit 5        # 只处理前 5 个词条
 *   npm run update-from-wiki -- --delay 1000     # 请求间隔毫秒（默认 500）
 */
import fs from "node:fs";
import path from "node:path";
import * as OpenCC from "opencc-js";

const ROOT = path.resolve(import.meta.dirname, "..");
const CONTENT_DIRS = [
  "途径",
  "神祇",
  "角色",
  "势力与组织",
  "物品",
  "世界观",
  "种族",
];

const MAX_FILE_SIZE = 20 * 1024; // 20 KB

const t2s = OpenCC.Converter({ from: "tw", to: "cn" });

const WIKI_SOURCE_RE =
  /来源：\[诡秘之主Wiki\]\((https:\/\/lordofthemysteries\.fandom\.com\/zh\/wiki\/[^)]+)\)/;

const CHAPTER_REF_RE =
  /\s*第[一二三四五六七八九十百千零\d]+卷\s+[^\s'<\]]+\s*[/／]\s*第[一二三四五六七八九十百千零\d]+章\s+[^\s'<\]]+/g;

// ─── Index ───────────────────────────────────────────────────────────────

function normalize(s: string): string {
  return s.replace(/[.·．]/g, "·");
}

interface EntryIndex {
  exact: Map<string, string>;
  normalized: Map<string, string>;
}

function buildIndex(): EntryIndex {
  const exact = new Map<string, string>();
  const normalized = new Map<string, string>();

  for (const dir of CONTENT_DIRS) {
    const dirPath = path.join(ROOT, dir);
    if (!fs.existsSync(dirPath)) continue;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".md") && entry.name !== "_index.md") {
        const name = entry.name.slice(0, -3);
        const rel = path.join(dir, entry.name);
        exact.set(name, rel);
        normalized.set(normalize(name), rel);
      } else if (entry.isDirectory()) {
        const indexPath = path.join(dirPath, entry.name, "_index.md");
        if (fs.existsSync(indexPath)) {
          const rel = path.join(dir, entry.name, "_index.md");
          exact.set(entry.name, rel);
          normalized.set(normalize(entry.name), rel);
        }
      }
    }
  }
  return { exact, normalized };
}

// ─── Entry discovery ─────────────────────────────────────────────────────

interface EntryInfo {
  filePath: string;
  wikiUrl: string;
  extraSections: string;
}

function tryReadEntry(filePath: string): EntryInfo | null {
  const content = fs.readFileSync(filePath, "utf-8");
  const match = content.match(WIKI_SOURCE_RE);
  if (!match) return null;
  const extraIdx = content.indexOf("\n## 起点百科补充");
  return {
    filePath,
    wikiUrl: match[1],
    extraSections: extraIdx !== -1 ? content.slice(extraIdx + 1) : "",
  };
}

function discoverEntries(): EntryInfo[] {
  const entries: EntryInfo[] = [];

  for (const dir of CONTENT_DIRS) {
    const dirPath = path.join(ROOT, dir);
    if (!fs.existsSync(dirPath)) continue;
    for (const item of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (item.isFile() && item.name.endsWith(".md") && item.name !== "_index.md") {
        const info = tryReadEntry(path.join(dirPath, item.name));
        if (info) entries.push(info);
      } else if (item.isDirectory()) {
        const indexPath = path.join(dirPath, item.name, "_index.md");
        if (fs.existsSync(indexPath)) {
          const info = tryReadEntry(indexPath);
          if (info) entries.push(info);
        }
      }
    }
  }
  return entries;
}

// ─── Wiki API ────────────────────────────────────────────────────────────

async function fetchWikitext(wikiUrl: string): Promise<string | null> {
  const pageName = decodeURIComponent(
    new URL(wikiUrl).pathname.split("/wiki/")[1],
  );
  const apiUrl =
    "https://lordofthemysteries.fandom.com/zh/api.php?" +
    new URLSearchParams({
      action: "parse",
      page: pageName,
      prop: "wikitext",
      format: "json",
    }).toString();

  const res = await fetch(apiUrl, {
    headers: { "User-Agent": "lord-of-mysteries-skill-updater/1.0" },
  });
  if (!res.ok) return null;

  const data = (await res.json()) as Record<string, any>;
  return data?.parse?.wikitext?.["*"] ?? null;
}

// ─── Template helpers ────────────────────────────────────────────────────

function findMatchingClose(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === "{" && text[i + 1] === "{") {
      depth++;
      i++;
    } else if (text[i] === "}" && text[i + 1] === "}") {
      depth--;
      i++;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function parseTemplateParams(raw: string): Map<string, string> {
  const params = new Map<string, string>();
  let depth = 0;
  let current = "";

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1] as string | undefined;
    if (ch === "[" && next === "[") {
      depth++;
      current += "[[";
      i++;
    } else if (ch === "]" && next === "]") {
      depth--;
      current += "]]";
      i++;
    } else if (ch === "{" && next === "{") {
      depth++;
      current += "{{";
      i++;
    } else if (ch === "}" && next === "}") {
      depth--;
      current += "}}";
      i++;
    } else if (ch === "|" && depth === 0) {
      storeParam(params, current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) storeParam(params, current);
  return params;
}

function storeParam(params: Map<string, string>, raw: string): void {
  const eq = raw.indexOf("=");
  if (eq !== -1) {
    params.set(raw.slice(0, eq).trim(), raw.slice(eq + 1).trim());
  }
}

// ─── Wiki tables ─────────────────────────────────────────────────────────

function convertWikiTables(text: string): string {
  return text.replace(/\{\|[^\n]*\n([\s\S]*?)\n?\|\}/g, (_, body: string) =>
    parseWikiTable(body),
  );
}

function extractCellContent(raw: string): string {
  let depth = 0;
  let lastPipe = -1;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "[" && raw[i + 1] === "[") {
      depth++;
      i++;
    } else if (raw[i] === "]" && raw[i + 1] === "]") {
      depth--;
      i++;
    } else if (raw[i] === "|" && depth === 0) {
      lastPipe = i;
    }
  }
  const content = lastPipe === -1 ? raw : raw.slice(lastPipe + 1);
  return content.replace(/\n/g, " ").trim();
}

function splitCells(line: string, sep: string): string[] {
  const results: string[] = [];
  let depth = 0;
  let current = "";
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "[" && line[i + 1] === "[") {
      depth++;
      current += "[[";
      i++;
    } else if (line[i] === "]" && line[i + 1] === "]") {
      depth--;
      current += "]]";
      i++;
    } else if (
      depth === 0 &&
      line[i] === sep[0] &&
      line[i + 1] === sep[1]
    ) {
      results.push(current);
      current = "";
      i++;
    } else {
      current += line[i];
    }
  }
  results.push(current);
  return results;
}

function parseWikiTable(body: string): string {
  const rows: string[][] = [];
  let headerRowCount = 0;
  let currentRow: string[] = [];
  let isHeaderRow = false;

  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("|-")) {
      if (currentRow.length > 0) {
        if (isHeaderRow) headerRowCount = rows.length + 1;
        rows.push(currentRow);
      }
      currentRow = [];
      isHeaderRow = false;
      continue;
    }
    if (line.startsWith("!")) {
      isHeaderRow = true;
      const cells = splitCells(line.slice(1), "!!");
      currentRow.push(...cells.map(extractCellContent));
    } else if (line.startsWith("|")) {
      const cells = splitCells(line.slice(1), "||");
      currentRow.push(...cells.map(extractCellContent));
    }
  }
  if (currentRow.length > 0) {
    if (isHeaderRow) headerRowCount = rows.length + 1;
    rows.push(currentRow);
  }

  if (rows.length === 0) return "";

  const maxCols = Math.max(...rows.map((r) => r.length));
  const lines: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    while (row.length < maxCols) row.push("");
    lines.push("| " + row.join(" | ") + " |");
    if (i === headerRowCount - 1) {
      lines.push("| " + row.map(() => "---").join(" | ") + " |");
    }
  }

  if (headerRowCount === 0 && lines.length > 0) {
    lines.splice(1, 0, "| " + "--- | ".repeat(maxCols).trim() + " |");
  }

  return "\n" + lines.join("\n") + "\n";
}

// ─── Wikitext → Markdown ─────────────────────────────────────────────────

function wikitextToMarkdown(
  wikitext: string,
  title: string,
  filePath: string,
  idx: EntryIndex,
): string {
  let text = wikitext;

  // 1. Process templates (InfoBox, Blockquote, etc.)
  text = processAllTemplates(text);

  // 2. Strip file/image links [[File:...]], [[Image:...]], [[文件:...]]
  text = text.replace(/\[\[(?:File|Image|文件|图片):[^\]]*\]\]/gi, "");

  // 3. Strip [[Category:...]]
  text = text.replace(/\[\[Category:[^\]]*\]\]/g, "");

  // 4. Strip HTML comments
  text = text.replace(/<!--[\s\S]*?-->/g, "");

  // 5. Strip <ref> tags and <references />
  text = text.replace(/<ref[^>]*\/>/gi, "");
  text = text.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "");
  text = text.replace(/<references\s*\/>/gi, "");

  // 6. Strip magic words (__NOTOC__ etc.)
  text = text.replace(/__[A-Z]+__/g, "");

  // 6b. Convert wiki tables {| ... |}
  text = convertWikiTables(text);

  // 7. Convert headings (before wiki-link conversion to avoid confusion)
  text = text.replace(/^=====\s*(.+?)\s*=====/gm, "##### $1");
  text = text.replace(/^====\s*(.+?)\s*====/gm, "#### $1");
  text = text.replace(/^===\s*(.+?)\s*===/gm, "### $1");
  text = text.replace(/^==\s*(.+?)\s*==/gm, "## $1");

  // 8. Strip chapter references (inline citations like 第二卷 无面人 / 第188章 神启)
  text = text.replace(CHAPTER_REF_RE, "");

  // 9. Lists (MUST come before bold/italic — wikitext ** is a list marker, not bold)
  text = text.replace(/^\*\*\*\s*/gm, "    - ");
  text = text.replace(/^\*\*\s*/gm, "  - ");
  text = text.replace(/^\*\s*/gm, "- ");

  // 10. Convert wiki links
  text = text.replace(
    /\[\[([^\]|]+)\|([^\]]+)\]\]/g,
    (_: string, target: string, display: string) =>
      resolveLink(target.trim(), display.trim(), filePath, idx),
  );
  text = text.replace(/\[\[([^\]]+)\]\]/g, (_: string, target: string) =>
    resolveLink(target.trim(), target.trim(), filePath, idx),
  );

  // 11. Bold / Italic (order: bold+italic, then bold, then italic)
  text = text.replace(/'''''(.+?)'''''/g, "***$1***");
  text = text.replace(/'''(.+?)'''/g, "**$1**");
  text = text.replace(/''(.+?)''/g, "*$1*");

  // 11b. External links [url text] → [text](url)
  text = text.replace(
    /\[(https?:\/\/[^\s\]]+)\s+([^\]]+)\]/g,
    (_: string, url: string, label: string) => `[${label.trim()}](${url})`,
  );

  // 12. HTML tags
  text = text.replace(
    /<blockquote>([\s\S]*?)<\/blockquote>/gi,
    (_: string, inner: string) =>
      inner
        .split("\n")
        .map((l) => `> ${l.trim()}`)
        .join("\n") + "\n\n",
  );
  text = text.replace(/<s>([\s\S]*?)<\/s>/gi, "~~$1~~");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/?[a-z][a-z0-9]*[^>]*>/gi, "");

  // 13. Drop empty "参考资料" heading (wiki puts it at the end with just categories)
  text = text.replace(/^## 参考资料\s*$/gm, "");

  // 14. NBSP → regular space; strip trailing whitespace per line
  text = text.replace(/\u00A0/g, " ");
  text = text
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n");

  // 15. Traditional → Simplified Chinese
  text = t2s(text);

  // 16. Clean up whitespace
  text = text.replace(/\n{3,}/g, "\n\n");
  text = text.trim();

  return `# ${title}\n\n${text}`;
}

function processAllTemplates(text: string): string {
  let result = "";
  let i = 0;

  while (i < text.length) {
    if (
      i < text.length - 1 &&
      text[i] === "{" &&
      text[i + 1] === "{"
    ) {
      const end = findMatchingClose(text, i);
      if (end === -1) {
        result += text[i];
        i++;
        continue;
      }
      const inner = text.slice(i + 2, end - 2);
      result += convertTemplate(inner);
      i = end;
    } else {
      result += text[i];
      i++;
    }
  }
  return result;
}

function convertTemplate(inner: string): string {
  let depth = 0;
  let nameEnd = inner.length;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    const next = inner[i + 1] as string | undefined;
    if (ch === "[" && next === "[") {
      depth++;
      i++;
    } else if (ch === "]" && next === "]") {
      depth--;
      i++;
    } else if (ch === "{" && next === "{") {
      depth++;
      i++;
    } else if (ch === "}" && next === "}") {
      depth--;
      i++;
    } else if (ch === "|" && depth === 0) {
      nameEnd = i;
      break;
    }
  }

  const name = inner.slice(0, nameEnd).trim();
  const rawParams = nameEnd < inner.length ? inner.slice(nameEnd + 1) : "";

  if (/InfoBox$/i.test(name)) return "";

  if (/^Blockquote$/i.test(name)) {
    const pairs = parseTemplateParams(rawParams);
    const quote = pairs.get("quote") ?? "";
    let source = pairs.get("source") ?? "";
    source = source.replace(
      /\s*第[一二三四五六七八九十百千零\d]+卷\s+\S+\s*[/／]\s*第[一二三四五六七八九十百千零\d]+章\s+\S+/g,
      "",
    ).trim();
    const lines = quote
      .split("\n")
      .map((l) => `> ${l.trim()}`)
      .join("\n");
    return source ? `${lines}\n>\n> — *${source}*` : lines;
  }

  if (/^Nihongo$/i.test(name)) {
    const pairs = parseTemplateParams(rawParams);
    return pairs.values().next().value ?? "";
  }

  return "";
}

function resolveLink(
  target: string,
  display: string,
  currentFilePath: string,
  idx: EntryIndex,
): string {
  const page = target.split("#")[0];
  if (!page) return display;

  let entryRel = idx.exact.get(page) ?? idx.normalized.get(normalize(page));
  if (!entryRel) return display;

  const currentDir = path.dirname(path.relative(ROOT, currentFilePath));
  const relPath = path.relative(currentDir, entryRel);
  return `[${display}](${relPath})`;
}

// ─── File splitting ──────────────────────────────────────────────────────

interface SplitSection {
  filename: string;
  content: string;
}

interface SplitResult {
  indexContent: string;
  sections: SplitSection[];
}

function splitByHeadingLevel(
  text: string,
  level: number,
): Array<{ heading: string; content: string }> {
  const prefix = "#".repeat(level) + " ";
  const results: Array<{ heading: string; content: string }> = [];
  const lines = text.split("\n");
  let heading = "";
  let buf: string[] = [];

  for (const line of lines) {
    if (line.startsWith(prefix) && (line.length === prefix.length || line[prefix.length] !== "#")) {
      if (heading || buf.length > 0) {
        results.push({ heading, content: buf.join("\n") });
      }
      heading = line.slice(prefix.length).trim();
      buf = [];
    } else {
      buf.push(line);
    }
  }
  if (heading || buf.length > 0) {
    results.push({ heading, content: buf.join("\n") });
  }
  return results;
}

function stripMarkdownLinks(text: string): string {
  return text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
}

function sanitizeFilename(heading: string): string {
  let clean = stripMarkdownLinks(heading);
  return clean.replace(/[\/\\:*?<>|\[\]()]/g, "_").trim();
}

function buildFullContent(
  markdown: string,
  wikiUrl: string,
  extraSections: string,
): string {
  let content = markdown + "\n\n    1. 参考资料\n\n---\n\n";
  content += `来源：[诡秘之主Wiki](${wikiUrl})\n`;
  if (extraSections) content += "\n" + extraSections;
  return content;
}

function splitContent(
  markdown: string,
  wikiUrl: string,
  extraSections: string,
): SplitResult {
  const titleMatch = markdown.match(/^# [^#].+$/m);
  const titleLine = titleMatch ? titleMatch[0] : "";
  const afterTitle = titleMatch
    ? markdown.slice(markdown.indexOf(titleLine) + titleLine.length)
    : markdown;

  const h2Parts = splitByHeadingLevel(afterTitle, 2);
  const intro = h2Parts.length > 0 && !h2Parts[0].heading ? h2Parts[0].content.trim() : "";

  const fileSections: SplitSection[] = [];
  const tocLines: string[] = [];

  for (const part of h2Parts) {
    if (!part.heading) continue;

    const fullSection = `## ${part.heading}\n${part.content}`;
    const cleanH2 = stripMarkdownLinks(part.heading);
    if (Buffer.byteLength(fullSection, "utf-8") <= MAX_FILE_SIZE) {
      const fname = sanitizeFilename(part.heading);
      fileSections.push({ filename: fname, content: fullSection.trim() });
      tocLines.push(`- [${cleanH2}](${fname}.md)`);
    } else {
      const h3Parts = splitByHeadingLevel(part.content, 3);
      const hasH3Children = h3Parts.some((p) => p.heading);

      if (!hasH3Children) {
        const fname = sanitizeFilename(part.heading);
        fileSections.push({ filename: fname, content: fullSection.trim() });
        tocLines.push(`- [${cleanH2}](${fname}.md)`);
        console.warn(`  ⚠ 章节"${cleanH2}"无 h3 子标题，无法进一步拆分`);
      } else {
        const h2Intro = h3Parts.length > 0 && !h3Parts[0].heading
          ? h3Parts[0].content.trim()
          : "";

        tocLines.push(`### ${cleanH2}`);
        if (h2Intro) tocLines.push("", h2Intro);
        tocLines.push("");

        for (const h3 of h3Parts) {
          if (!h3.heading) continue;
          const cleanH3 = stripMarkdownLinks(h3.heading);
          const fname = sanitizeFilename(h3.heading);
          const h3Content = `### ${h3.heading}\n${h3.content}`.trim();
          fileSections.push({ filename: fname, content: h3Content });
          tocLines.push(`- [${cleanH3}](${fname}.md)`);

          if (Buffer.byteLength(h3Content, "utf-8") > MAX_FILE_SIZE) {
            console.warn(`  ⚠ 章节"${cleanH3}"仍超过 20KB`);
          }
        }
      }
    }
  }

  let indexContent = titleLine + "\n\n";
  if (intro) indexContent += intro + "\n\n";
  indexContent += "## 目录\n\n" + tocLines.join("\n") + "\n";
  indexContent += "\n    1. 参考资料\n\n---\n\n";
  indexContent += `来源：[诡秘之主Wiki](${wikiUrl})\n`;
  if (extraSections) indexContent += "\n" + extraSections;

  return { indexContent, sections: fileSections };
}

function adjustRelativeLinks(content: string): string {
  return content.replace(
    /\]\(([^)]+)\)/g,
    (match, href: string) => {
      if (/^(?:https?:|mailto:|#)/.test(href)) return match;
      return `](../${href})`;
    },
  );
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function walkMdFiles(dirPath: string, cb: (p: string) => void): void {
  if (!fs.existsSync(dirPath)) return;
  for (const item of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, item.name);
    if (item.isDirectory()) {
      walkMdFiles(full, cb);
    } else if (item.isFile() && item.name.endsWith(".md")) {
      cb(full);
    }
  }
}

function updateCrossReferences(
  entryName: string,
  contentDir: string,
  toFolder: boolean,
): void {
  const oldSuffix = toFolder ? `${entryName}.md` : `${entryName}/_index.md`;
  const newSuffix = toFolder ? `${entryName}/_index.md` : `${entryName}.md`;
  const oldAbsPath = path.join(ROOT, contentDir, oldSuffix);

  function processFile(filePath: string): void {
    const fileDir = path.dirname(filePath);
    let content = fs.readFileSync(filePath, "utf-8");
    let changed = false;
    content = content.replace(
      /\[([^\]]*)\]\(([^)]+)\)/g,
      (match, label: string, href: string) => {
        if (/^(?:https?:|mailto:|#)/.test(href)) return match;
        const hrefPath = href.split("#")[0];
        if (!hrefPath) return match;
        const resolved = path.resolve(fileDir, decodeURIComponent(hrefPath));
        if (resolved === oldAbsPath) {
          changed = true;
          const newHref = href.replace(hrefPath, hrefPath.slice(0, -oldSuffix.length) + newSuffix);
          return `[${label}](${newHref})`;
        }
        return match;
      },
    );
    if (changed) fs.writeFileSync(filePath, content, "utf-8");
  }

  for (const dir of CONTENT_DIRS) {
    walkMdFiles(path.join(ROOT, dir), processFile);
  }
  const parentIndex = path.join(ROOT, contentDir, "_index.md");
  if (fs.existsSync(parentIndex)) processFile(parentIndex);
}

// ─── CLI ─────────────────────────────────────────────────────────────────

function parseArgs() {
  const args = process.argv.slice(2);
  let dryRun = false;
  let limit = Infinity;
  let delay = 500;
  let fileFilter: string | null = null;

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case "--dry-run":
        dryRun = true;
        break;
      case "--limit":
        limit = parseInt(args[++i], 10);
        break;
      case "--delay":
        delay = parseInt(args[++i], 10);
        break;
      case "--file":
        fileFilter = args[++i];
        break;
    }
  }
  return { dryRun, limit, delay, fileFilter };
}

// ─── Main ────────────────────────────────────────────────────────────────

async function main() {
  const { dryRun, limit, delay, fileFilter } = parseArgs();

  const idx = buildIndex();
  console.log(`已建立词条索引：${idx.exact.size} 个词条`);

  let entries = discoverEntries();
  console.log(`找到 ${entries.length} 个包含诡秘百科来源的词条`);

  if (fileFilter) {
    const abs = path.resolve(ROOT, fileFilter);
    const asIndex = abs.replace(/\.md$/, "/_index.md");
    entries = entries.filter(
      (e) => e.filePath === abs || e.filePath === asIndex,
    );
    console.log(`（筛选文件：${fileFilter}，匹配 ${entries.length} 个）`);
  }

  if (limit < entries.length) {
    entries = entries.slice(0, limit);
    console.log(`（限制处理前 ${limit} 个）`);
  }
  if (dryRun) console.log("--- DRY RUN 模式，不写入文件 ---");
  console.log();

  let changed = 0;
  let unchanged = 0;
  let failed = 0;
  let skipped = 0;

  for (let n = 0; n < entries.length; n++) {
    const entry = entries[n];
    const relPath = path.relative(ROOT, entry.filePath);
    const isSplitEntry = path.basename(entry.filePath) === "_index.md";
    const title = isSplitEntry
      ? path.basename(path.dirname(entry.filePath))
      : path.basename(entry.filePath, ".md");
    const contentDir = isSplitEntry
      ? path.relative(ROOT, path.dirname(path.dirname(entry.filePath)))
      : path.relative(ROOT, path.dirname(entry.filePath));

    process.stdout.write(`[${n + 1}/${entries.length}] ${relPath} ... `);

    try {
      const wikitext = await fetchWikitext(entry.wikiUrl);
      if (!wikitext) {
        console.log("⏭  Wiki 页面不存在或获取失败");
        skipped++;
        continue;
      }

      const markdown = wikitextToMarkdown(wikitext, title, entry.filePath, idx);
      const fullContent = buildFullContent(markdown, entry.wikiUrl, entry.extraSections);
      const needsSplit = Buffer.byteLength(fullContent, "utf-8") > MAX_FILE_SIZE;

      if (needsSplit) {
        const splitFilePath = isSplitEntry
          ? entry.filePath
          : path.join(path.dirname(entry.filePath), title, "_index.md");
        const splitMarkdown = isSplitEntry
          ? markdown
          : wikitextToMarkdown(wikitext, title, splitFilePath, idx);

        let extra = entry.extraSections;
        if (!isSplitEntry && extra) extra = adjustRelativeLinks(extra);

        const result = splitContent(splitMarkdown, entry.wikiUrl, extra);
        const entryDir = path.dirname(splitFilePath);

        const newFiles = new Map<string, string>();
        for (const sec of result.sections) {
          newFiles.set(sec.filename + ".md", sec.content);
        }

        let isChanged = false;

        if (isSplitEntry) {
          const oldIndex = fs.readFileSync(entry.filePath, "utf-8");
          if (oldIndex !== result.indexContent) isChanged = true;

          if (!isChanged) {
            const existingFiles = new Set(
              fs.readdirSync(entryDir).filter((f) => f.endsWith(".md") && f !== "_index.md"),
            );
            if (existingFiles.size !== newFiles.size) {
              isChanged = true;
            } else {
              for (const [fname, content] of newFiles) {
                if (!existingFiles.has(fname)) { isChanged = true; break; }
                const old = fs.readFileSync(path.join(entryDir, fname), "utf-8");
                if (old !== content) { isChanged = true; break; }
              }
            }
          }
        } else {
          isChanged = true;
        }

        if (isChanged) {
          if (!dryRun) {
            fs.mkdirSync(entryDir, { recursive: true });
            fs.writeFileSync(path.join(entryDir, "_index.md"), result.indexContent, "utf-8");

            for (const [secFile, content] of newFiles) {
              fs.writeFileSync(path.join(entryDir, secFile), content, "utf-8");
            }

            if (isSplitEntry) {
              for (const file of fs.readdirSync(entryDir)) {
                if (file === "_index.md" || !file.endsWith(".md")) continue;
                if (!newFiles.has(file)) {
                  fs.unlinkSync(path.join(entryDir, file));
                  console.log(`  🗑 删除孤立文件：${file}`);
                }
              }
            }

            if (!isSplitEntry && fs.existsSync(entry.filePath)) {
              fs.unlinkSync(entry.filePath);
              updateCrossReferences(title, contentDir, true);
            }
          }

          if (isSplitEntry) {
            console.log(`✅ 已更新（${result.sections.length} 个子文件）`);
          } else {
            console.log(`✅ 已拆分为 ${result.sections.length} 个子文件`);
          }
          changed++;
        } else {
          console.log("— 无变化");
          unchanged++;
        }
      } else if (isSplitEntry) {
        const singleFilePath = path.join(ROOT, contentDir, title + ".md");
        let extra = entry.extraSections;
        if (extra) extra = adjustRelativeLinks(extra).replace(/\.\.\//g, (m) => {
          return m;
        });
        const singleMarkdown = wikitextToMarkdown(wikitext, title, singleFilePath, idx);
        const singleContent = buildFullContent(singleMarkdown, entry.wikiUrl,
          entry.extraSections ? adjustRelativeLinks(entry.extraSections)
            .replace(/\]\(\.\.\//g, "](") : "");

        if (!dryRun) {
          fs.writeFileSync(singleFilePath, singleContent, "utf-8");
          fs.rmSync(path.dirname(entry.filePath), { recursive: true });
          updateCrossReferences(title, contentDir, false);
        }

        console.log("✅ 已合并回单文件");
        changed++;
      } else {
        const oldContent = fs.readFileSync(entry.filePath, "utf-8");
        const isChanged = oldContent !== fullContent;

        if (!dryRun && isChanged) {
          fs.writeFileSync(entry.filePath, fullContent, "utf-8");
        }

        if (isChanged) {
          console.log("✅ 已更新");
          changed++;
        } else {
          console.log("— 无变化");
          unchanged++;
        }
      }
    } catch (err) {
      console.log(`❌ ${(err as Error).message}`);
      failed++;
    }

    if (n < entries.length - 1) {
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  console.log(
    `\n完成！有变化 ${changed}，无变化 ${unchanged}，跳过 ${skipped}，失败 ${failed}`,
  );
}

main().catch(console.error);
