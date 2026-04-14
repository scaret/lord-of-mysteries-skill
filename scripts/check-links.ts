import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SKILL_PATH = path.join(ROOT, "SKILL.md");

const LINK_RE = /\[([^\]]+)\]\(([^)]+)\)/g;

interface DeadLink {
  source: string;
  target: string;
  label: string;
}

function isInternalLink(href: string): boolean {
  if (href.startsWith("http://") || href.startsWith("https://")) return false;
  if (href.startsWith("mailto:")) return false;
  if (href.startsWith("#")) return false;
  return true;
}

function extractInternalLinks(
  markdown: string,
): Array<{ label: string; href: string }> {
  const links: Array<{ label: string; href: string }> = [];
  for (const match of markdown.matchAll(LINK_RE)) {
    const href = match[2].split("#")[0];
    if (href && isInternalLink(href)) {
      links.push({ label: match[1], href });
    }
  }
  return links;
}

function checkFile(
  filePath: string,
  visited: Set<string>,
  deadLinks: DeadLink[],
): void {
  const resolved = path.resolve(filePath);
  if (visited.has(resolved)) return;
  visited.add(resolved);

  let content: string;
  try {
    content = fs.readFileSync(resolved, "utf-8");
  } catch {
    return;
  }

  const dir = path.dirname(resolved);
  const links = extractInternalLinks(content);

  for (const { label, href } of links) {
    const decodedHref = decodeURIComponent(href);
    const targetPath = path.resolve(dir, decodedHref);

    const isDirectory =
      decodedHref.endsWith("/") ||
      (!path.extname(decodedHref) && !decodedHref.includes("."));

    if (isDirectory) {
      if (!fs.existsSync(targetPath)) {
        const rel = path.relative(ROOT, resolved);
        deadLinks.push({ source: rel, target: decodedHref, label });
      }
      continue;
    }

    if (!fs.existsSync(targetPath)) {
      const rel = path.relative(ROOT, resolved);
      deadLinks.push({ source: rel, target: decodedHref, label });
    } else if (targetPath.endsWith(".md")) {
      checkFile(targetPath, visited, deadLinks);
    }
  }
}

function main(): void {
  console.log("从 SKILL.md 开始递归检测内部链接…\n");

  const visited = new Set<string>();
  const deadLinks: DeadLink[] = [];

  checkFile(SKILL_PATH, visited, deadLinks);

  console.log(`已扫描 ${visited.size} 个文件`);

  if (deadLinks.length === 0) {
    console.log("未发现死链。");
    process.exit(0);
  }

  console.log(`\n发现 ${deadLinks.length} 个死链：\n`);

  const grouped = new Map<string, DeadLink[]>();
  for (const dl of deadLinks) {
    const list = grouped.get(dl.source) ?? [];
    list.push(dl);
    grouped.set(dl.source, list);
  }

  for (const [source, links] of grouped) {
    console.log(`  ${source}`);
    for (const { target, label } of links) {
      console.log(`    -> [${label}](${target})`);
    }
    console.log();
  }

  process.exit(1);
}

main();
