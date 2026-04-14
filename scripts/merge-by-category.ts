import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SKILL_PATH = path.join(ROOT, "SKILL.md");
const OUTPUT_DIR = path.join(ROOT, "output");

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

interface CategoryEntry {
  label: string;
  href: string;
}

function parseCategories(markdown: string): Map<string, CategoryEntry[]> {
  const categories = new Map<string, CategoryEntry[]>();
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

    const linkMatch = line.match(/\[([^\]]+)\]\(([^)]+\.md)\)/);
    if (linkMatch) {
      const href = linkMatch[2];
      if (!href.startsWith("http")) {
        categories.get(currentCategory)!.push({
          label: linkMatch[1],
          href,
        });
      }
    }
  }

  return categories;
}

function main() {
  if (fs.existsSync(OUTPUT_DIR)) {
    fs.rmSync(OUTPUT_DIR, { recursive: true });
    console.log("已清空 output/ 目录");
  }
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  console.log("读取 SKILL.md …");
  const skillContent = fs.readFileSync(SKILL_PATH, "utf-8");
  const categories = parseCategories(skillContent);
  console.log(`发现 ${categories.size} 个分类\n`);

  for (const [category, entries] of categories) {
    const seen = new Set<string>();
    const parts: string[] = [];

    for (const { href } of entries) {
      const resolved = path.resolve(ROOT, href);
      if (seen.has(resolved)) continue;
      seen.add(resolved);

      const content = readFileIfExists(resolved);
      if (!content) {
        console.warn(`  [${category}] 跳过（文件不存在）：${href}`);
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
