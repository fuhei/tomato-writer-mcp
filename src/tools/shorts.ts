/** 短篇（short_article）工具：列表、分类、发布。短篇是番茄的独立体系，不走 publish_article。 */

import fs from "node:fs";
import type { McpTool } from "./types.js";
import { createService } from "../tomato/service.js";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * 短篇正文转番茄 HTML。
 * - `###N.` 章节标记 → `<h3>第N节</h3>`
 * - 其余行 → `<p>段落</p>`
 * - 已是 <p> 开头则原样返回
 */
export function toShortHtml(text: string): string {
  const t = text.trim();
  if (/^\s*<p[\s>]/i.test(t)) return t;
  const out: string[] = [];
  for (const raw of t.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l === "---") continue;
    const m = l.match(/^###(\d+)\.?$/);
    if (m) {
      out.push(`<h3>第${m[1]}节</h3>`);
      continue;
    }
    out.push(`<p>${escapeHtml(l.replace(/\*\*/g, ""))}</p>`);
  }
  return out.join("");
}

/** 从 Markdown 稿件读取短篇全文（短篇=整篇一个 item，不拆章）。 */
function readShortFile(filePath: string): { title?: string; content: string } {
  const text = fs.readFileSync(filePath, "utf8");
  // 可选：首行 # 标题（若存在则作为标题，正文跳过）
  const lines = text.split(/\r?\n/);
  let title: string | undefined;
  let body = text;
  if (lines[0]?.trim().startsWith("#")) {
    title = lines[0].trim().replace(/^#+\s*/, "");
    body = lines.slice(1).join("\n");
  }
  return { title, content: toShortHtml(body) };
}

export const listShortStories: McpTool = {
  definition: {
    name: "list_short_stories",
    description: "列出账号下的短篇草稿/作品（番茄短故事独立体系，不走普通小说列表）。",
    inputSchema: { type: "object", properties: {} },
  },
  async run() {
    const svc = createService();
    const list = await svc.listShortStories();
    return list.map((s) => ({
      item_id: s.item_id,
      word_number: s.word_number ?? 0,
      create_time: s.create_time ?? "",
      modify_time: s.modify_time ?? "",
    }));
  },
};

export const getShortCategories: McpTool = {
  definition: {
    name: "get_short_categories",
    description:
      "获取番茄短故事分类（主分类 + 情节/情绪/角色/背景）。返回 category_id 列表，用于 publish_short_story 的 category 参数。",
    inputSchema: { type: "object", properties: {} },
  },
  async run() {
    const svc = createService();
    return svc.getShortCategories();
  },
};

export const publishShortStory: McpTool = {
  definition: {
    name: "publish_short_story",
    description:
      "发布/更新一篇番茄短故事。内容二选一：① 直接传 title + content（纯文本/Markdown，###N. 自动转章节标题）；② 传 file（Markdown 稿件路径，首行 # 为标题）。category 传分类 id 数组（主分类必选，如 [1048] 女性成长）。封面三选一：use_ai_cover=true（服务端 AI 生成）/ cover_file 本地图片路径 / thumb_uri 平台图片 URI（如 novel-pic-r/xxx）。",
    inputSchema: {
      type: "object",
      properties: {
        item_id: { type: "string", description: "短篇 item_id（短篇草稿/作品 ID，来自 list_short_stories）" },
        title: { type: "string", description: "短篇标题（用 file 时可省略，取首行 # 标题）" },
        content: { type: "string", description: "正文，纯文本/Markdown（###N. 转章节标题）" },
        file: { type: "string", description: "Markdown 稿件路径（首行 # 为标题）" },
        category: {
          type: "array",
          items: { type: "number" },
          description: "分类 id 数组，如 [1048]（主分类）或 [1048, 1389, 69]（+打脸逆袭+直播）",
        },
        thumb_uri: { type: "string", description: "平台图片 URI（如 novel-pic-r/xxx 或短 hash），与 cover_file 二选一" },
        cover_file: { type: "string", description: "封面图片本地路径（自动上传，无需签名）" },
        use_ai_cover: { type: "boolean", description: "true = 服务端 AI 生成封面（ai_generate_simplified，无需传封面）" },
        use_ai: { type: "number", description: "是否 AI 辅助创作标注：0=否 1=是（默认 0）" },
      },
    },
  },
  async run(args) {
    const svc = createService();
    const itemId = String(args?.item_id ?? "");
    if (!itemId) throw new Error("需要 item_id（短篇草稿/作品 ID，来自 list_short_stories）");

    let title: string | undefined = args?.title;
    let content: string | undefined = args?.content;
    if (args?.file) {
      const ex = readShortFile(String(args.file));
      title = title || ex.title;
      content = ex.content;
    } else if (content) {
      content = toShortHtml(String(content));
    }
    if (!content) throw new Error("需要 content 或 file");

    const category = Array.isArray(args?.category)
      ? args.category.map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : undefined;
    const res = await svc.publishShortStory({
      itemId,
      title,
      content,
      category,
      thumbUri: args?.thumb_uri ? String(args.thumb_uri) : undefined,
      coverFile: args?.cover_file ? String(args.cover_file) : undefined,
      aiCover: args?.use_ai_cover ? true : undefined,
      // 不传 use_ai 时由 service 默认（2=AI 辅助创作标注，与页面一致）
      useAi: args?.use_ai != null ? Number(args.use_ai) : undefined,
    });
    return { success: true, item_id: res.itemId, title: title ?? null, published: true };
  },
};
