import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SKILL_PATH = path.join(ROOT, "SKILL.md");
const OUTPUT_DIR = path.join(ROOT, "output");

const CONTENT_DIRS = [
  "途径",
  "神祇",
  "角色",
  "势力与组织",
  "物品",
  "世界观",
  "种族",
];

const LINK_RE = /\[([^\]]+)\]\(([^)]+\.md)\)/g;

function readFileIfExists(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf-8");
  } catch {
    return null;
  }
}

function stripFrontmatter(md: string): string {
  if (md.startsWith("---")) {
    const end = md.indexOf("---", 3);
    if (end !== -1) {
      return md.slice(end + 3).trimStart();
    }
  }
  return md;
}

function normalize(s: string): string {
  return s.replace(/[.·．]/g, "·");
}

// ─── Entry index (name → file path) ─────────────────────────────────────

function buildFileIndex(): {
  exact: Map<string, string>;
  normalized: Map<string, string>;
} {
  const exact = new Map<string, string>();
  const normalized = new Map<string, string>();

  for (const dir of CONTENT_DIRS) {
    const dirPath = path.join(ROOT, dir);
    if (!fs.existsSync(dirPath)) continue;
    for (const item of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (item.isFile() && item.name.endsWith(".md") && item.name !== "_index.md") {
        const name = item.name.slice(0, -3);
        exact.set(name, path.join(dir, item.name));
        normalized.set(normalize(name), path.join(dir, item.name));
      } else if (item.isDirectory()) {
        const indexPath = path.join(dirPath, item.name, "_index.md");
        if (fs.existsSync(indexPath)) {
          const rel = path.join(dir, item.name, "_index.md");
          exact.set(item.name, rel);
          normalized.set(normalize(item.name), rel);
        }
      }
    }
  }
  return { exact, normalized };
}

// ─── Parse SKILL.md (plain-text list) ────────────────────────────────────

function parseCategories(
  markdown: string,
): Map<string, string[]> {
  const categories = new Map<string, string[]>();
  let currentCategory = "";

  for (const line of markdown.split("\n")) {
    const h2 = line.match(/^## (.+)/);
    if (h2) {
      currentCategory = h2[1].trim();
      if (!categories.has(currentCategory)) {
        categories.set(currentCategory, []);
      }
      continue;
    }

    if (!currentCategory) continue;

    const itemMatch = line.match(/^- (.+)/);
    if (itemMatch) {
      categories.get(currentCategory)!.push(itemMatch[1].trim());
    }
  }

  return categories;
}

// ─── Read entry content (handles split entries) ──────────────────────────

function readEntryContent(filePath: string): string | null {
  const content = readFileIfExists(filePath);
  if (!content) return null;

  if (path.basename(filePath) !== "_index.md") return content;

  const dir = path.dirname(filePath);
  const parts = [content];

  for (const match of content.matchAll(LINK_RE)) {
    const href = match[2];
    if (href.startsWith("http")) continue;
    const subPath = path.resolve(dir, href);
    const subContent = readFileIfExists(subPath);
    if (subContent) parts.push(subContent);
  }

  return parts.join("\n\n");
}

// ─── Main ────────────────────────────────────────────────────────────────

function main() {
  if (fs.existsSync(OUTPUT_DIR)) {
    fs.rmSync(OUTPUT_DIR, { recursive: true });
    console.log("已清空 output/ 目录");
  }
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  console.log("读取 SKILL.md …");
  const skillContent = fs.readFileSync(SKILL_PATH, "utf-8");
  const categories = parseCategories(skillContent);
  console.log(`发现 ${categories.size} 个分类`);

  const index = buildFileIndex();
  console.log(`已建立文件索引：${index.exact.size} 个词条\n`);

  for (const [category, entryNames] of categories) {
    const seen = new Set<string>();
    const parts: string[] = [];

    for (const name of entryNames) {
      const rel = index.exact.get(name) ?? index.normalized.get(normalize(name));
      if (!rel) {
        console.warn(`  [${category}] 跳过（未找到文件）：${name}`);
        continue;
      }

      const resolved = path.resolve(ROOT, rel);
      if (seen.has(resolved)) continue;
      seen.add(resolved);

      const content = readEntryContent(resolved);
      if (!content) {
        console.warn(`  [${category}] 跳过（读取失败）：${rel}`);
        continue;
      }

      parts.push(stripFrontmatter(content));
    }

    if (parts.length === 0) continue;

    const merged = parts.join("\n\n");
    const outputPath = path.join(OUTPUT_DIR, `${category}.md`);
    fs.writeFileSync(outputPath, merged, "utf-8");
    console.log(`${category} → ${parts.length} 个词条 → ${outputPath}`);
  }

  console.log("\n完成。");
}

main();
