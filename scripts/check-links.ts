import fs from "node:fs";
import path from "node:path";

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

function walkMdFiles(dirPath: string, cb: (filePath: string) => void): void {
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

function main(): void {
  console.log("扫描所有内容目录中的 .md 文件…\n");

  const deadLinks: DeadLink[] = [];
  let fileCount = 0;

  for (const dir of CONTENT_DIRS) {
    walkMdFiles(path.join(ROOT, dir), (filePath) => {
      fileCount++;
      let content: string;
      try {
        content = fs.readFileSync(filePath, "utf-8");
      } catch {
        return;
      }

      const fileDir = path.dirname(filePath);
      const links = extractInternalLinks(content);

      for (const { label, href } of links) {
        const decodedHref = decodeURIComponent(href);
        const targetPath = path.resolve(fileDir, decodedHref);

        if (!fs.existsSync(targetPath)) {
          const rel = path.relative(ROOT, filePath);
          deadLinks.push({ source: rel, target: decodedHref, label });
        }
      }
    });
  }

  console.log(`已扫描 ${fileCount} 个文件`);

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
