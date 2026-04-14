# 诡秘之主世界观知识库

本项目是《诡秘之主》小说的完整世界观设定资料库，以 Cursor SKILL 格式组织，供 AI 助手在对话中检索使用。

## 项目结构

```
SKILL.md            ← 总目录入口，包含全部词条链接
途径/               ← 53 个非凡途径词条
神祇/               ← 63 个神祇词条（旧日/真神/古神/外神等）
角色/               ← 274 个角色词条，按途径分组
势力与组织/          ← 42 个势力与组织词条
物品/               ← 148 个物品词条（封印物/符咒/其他）
世界观/             ← 58 个地理、历史、术语词条
种族/               ← 6 个种族词条
scripts/            ← 工具脚本
```

`SKILL.md` 是整个知识库的唯一入口，以完整目录形式列出全部词条链接。新增词条后需同步更新 `SKILL.md` 中对应分类的链接列表。

## 脚本

安装依赖后使用：

```bash
npm install
```

### merge-by-category

```bash
npm run merge-by-category
```

按照 `SKILL.md` 中的目录结构，将各分类下的词条文件分别合并，每个分类输出一个 Markdown 文件到 `output/` 目录（如 `output/途径体系.md`、`output/角色.md` 等）。运行前会自动清空 `output/` 目录。

### check-links

```bash
npm run check-links
```

从 `SKILL.md` 出发，递归检测所有内部 Markdown 链接是否存在对应文件。不检查外部链接（http/https）。发现死链时以非零退出码退出并打印详细报告，可用于 CI 检查。

### update-from-wiki

```bash
npm run update-from-wiki
```

遍历所有包含诡秘百科来源链接的词条，从 [诡秘之主 Fandom Wiki](https://lordofthemysteries.fandom.com/zh/) 获取最新 wikitext 并转换为 Markdown 覆盖本地文件。会自动保留 `## 起点百科补充` 等额外手工内容。

常用选项：

| 选项 | 说明 |
|------|------|
| `--dry-run` | 仅预览，不写入文件 |
| `--limit N` | 只处理前 N 个词条 |
| `--file 路径` | 只处理指定文件（如 `角色/A先生.md`） |
| `--delay ms` | 请求间隔毫秒（默认 500） |

## 编辑规范

- 每个词条是一个独立的 `.md` 文件，放在对应分类目录下。
- 新增词条后，在 `SKILL.md` 的对应分类下添加链接条目。
- 运行 `npm run check-links` 确认无死链。
