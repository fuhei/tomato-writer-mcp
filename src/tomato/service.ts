/** 番茄作家后台业务封装：小说列表、阅读数据、建草稿、发布章节。 */

import { TomatoClient, TomatoApiError } from "./client.js";
import { loadAuth, getCurrentBookId } from "./config.js";

export interface NovelSummary {
  book_id: string;
  book_name: string;
  word_count?: number;
  read_count?: number;
  creation_status?: number;
  status?: number;
  [k: string]: unknown;
}

export interface DraftInfo {
  itemId: string;
  volumeId: string;
  volumeName: string;
}

/** 短篇草稿/作品条目（短篇是独立体系，不走 book/book_list）。 */
export interface ShortStory {
  item_id: string;
  multi_title?: unknown;
  word_number?: number;
  create_time?: string;
  modify_time?: string;
  [k: string]: unknown;
}

export class NovelService {
  constructor(private readonly client: TomatoClient) {}

  /** 账号下所有小说。 */
  async listNovels(): Promise<NovelSummary[]> {
    const data = await this.client.get("/api/author/book/book_list/v0", {
      page_index: 0,
      page_count: 50,
    });
    const list = Array.isArray(data) ? data : ((data?.book_list ?? data?.list ?? []) as unknown[]);
    return list as NovelSummary[];
  }

  async getNovel(bookId: string): Promise<NovelSummary | undefined> {
    const list = await this.listNovels();
    return list.find((b) => String(b.book_id) === String(bookId));
  }

  /** 各章阅读/追读等明细。参数随平台演进，调用方应容错。 */
  async getChapterStats(bookId: string): Promise<unknown> {
    return this.client.get("/api/author/stats/chapter_list_v1/v0/", {
      book_id: bookId,
      page_index: 0,
      page_count: 50,
    });
  }

  /** 分卷列表。 */
  async listVolumes(bookId: string): Promise<unknown> {
    return this.client.get("/api/author/volume/volume_list/v1", { book_id: bookId });
  }

  /** 某一卷下的章节列表。 */
  async listChapters(bookId: string, volumeId: string): Promise<unknown> {
    return this.client.get("/api/author/chapter/chapter_list/v1", {
      book_id: bookId,
      volume_id: volumeId,
      page_index: 0,
      page_count: 100,
      status: 0,
      must_have_correction_feedback: 0,
      need_correction_feedback_num: 1,
      sort: "",
    });
  }

  /** 新建空草稿，返回章节 item_id 及其默认所属分卷。 */
  async newDraft(bookId: string): Promise<DraftInfo> {
    const data = await this.client.post("/api/author/article/new_article/v0/", {
      book_id: bookId,
      need_reuse: 0,
    });
    const { volumeId, volumeName } = parseDefaultVolume(data);
    return { itemId: String(data.item_id), volumeId, volumeName };
  }

  /**
   * 发布一章 = 建草稿 + 提交。timerTime 为 unix 秒（>0 即定时/预约发布），
   * 不传则立即发布。
   */
  async publishChapter(opts: {
    bookId: string;
    title: string;
    content: string;
    timerTime?: number;
    volumeId?: string;
    volumeName?: string;
  }): Promise<{ itemId: string; timed: boolean; timerTime?: number; data: unknown }> {
    const draft = await this.newDraft(opts.bookId);
    const volumeId = opts.volumeId || draft.volumeId;
    const volumeName = opts.volumeName || draft.volumeName;
    const timed = typeof opts.timerTime === "number" && opts.timerTime > 0;
    const data = await this.client.post("/api/author/publish_article/v0/", {
      item_id: draft.itemId,
      book_id: opts.bookId,
      content: opts.content,
      title: opts.title,
      volume_id: volumeId,
      volume_name: volumeName,
      timer_status: timed ? 1 : 0,
      timer_time: timed ? opts.timerTime! : 0,
      publish_status: 1,
      need_pay: 0,
      use_ai: 2,
      device_platform: "pc",
      speak_type: 0,
      timer_chapter_preview: "[]",
      has_chapter_ad: "false",
      chapter_ad_types: "",
    });
    return { itemId: draft.itemId, timed, timerTime: timed ? opts.timerTime : undefined, data };
  }

  // ==================== 短篇（short_article，独立体系） ====================

  /** 短篇草稿/作品列表（短篇不走 book/book_list）。 */
  async listShortStories(): Promise<ShortStory[]> {
    const data = await this.client.get("/api/author/short_article/draft_list/v0/", {
      page_index: 0,
      page_count: 50,
    });
    const list = (data?.item_list ?? []) as ShortStory[];
    return list;
  }

  /** 短篇分类（主分类 + 情节/情绪/背景），category_id 用于 publishShortStory 的 category 数组。 */
  async getShortCategories(): Promise<unknown> {
    return this.client.get("/api/author/short_article/get_category_list/v1/", {});
  }

  /** 上传图片到番茄 CDN（经 client.uploadPic）。返回平台图片 URI（pic_uri）。 */
  async uploadPic(filePath: string): Promise<string> {
    const data: any = await this.client.uploadPic(filePath);
    return String(data?.pic_uri || "");
  }

  /** AI 生成封面（ai_generate_simplified，服务端生成，返回 pic_uri 可直接作 thumb_uri）。content 传纯文本，内部会剥离 HTML。 */
  async aiGenerateCover(opts: {
    itemId: string;
    title: string;
    content: string;
    width?: number;
    height?: number;
  }): Promise<string> {
    const plain = opts.content
      .replace(/<h3[^>]*>/gi, "\n")
      .replace(/<p[^>]*>/gi, "")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, "")
      .trim();
    const data = await this.client.post("/api/author/inset/ai_generate_simplified/v0/", {
      book_id: "0",
      item_id: opts.itemId,
      content: plain,
      title: opts.title,
      width: String(opts.width ?? 1000),
      height: String(opts.height ?? 1000),
    });
    return String(data?.ai_generate_inset?.pic_uri || "");
  }

  async publishShortStory(opts: {
    itemId: string;
    title?: string;
    content: string;
    category?: number[];
    thumbUri?: string;
    coverFile?: string;
    aiCover?: boolean;
    useAi?: number;
  }): Promise<{ itemId: string; data: unknown }> {
    let thumbUri = opts.thumbUri;
    if (!thumbUri && opts.coverFile) {
      thumbUri = await this.uploadPic(opts.coverFile);
    }
    if (!thumbUri && opts.aiCover && opts.title) {
      thumbUri = await this.aiGenerateCover({ itemId: opts.itemId, title: opts.title, content: opts.content });
    }
    if (!thumbUri) {
      // 与平台 -1006「请添加封面图」一致：发布必填封面
      throw new TomatoApiError("/api/author/short_article/publish/v0/", -1006, "请添加封面图（传 thumb_uri / cover_file / use_ai_cover 之一）");
    }
    // 页面真实格式（HAR 2026-08-18）：category 纯字符串（"1048" 或逗号分隔）、sign_type=1、use_ai=2、activity_flag=0
    const params: Record<string, string | number> = {
      item_id: opts.itemId,
      content: opts.content,
      multi_title: opts.title ? JSON.stringify([opts.title]) : "",
      category: opts.category?.length ? opts.category.join(",") : "",
      sign_type: "1",
      activity_flag: "0",
      story_origin_divided_chapters: "0",
      use_ai: String(opts.useAi ?? 2),
    };
    if (thumbUri) {
      params.thumb_uri = thumbUri;
      params.book_thumb_uri = thumbUri;
    }
    const data = await this.client.post("/api/author/short_article/publish/v0/", params);
    return { itemId: opts.itemId, data };
  }
}

function parseDefaultVolume(data: any): { volumeId: string; volumeName: string } {
  const volumeId = String(data?.volume_id ?? "");
  let volumeName = "正文";
  try {
    let vd = data?.volume_data;
    if (typeof vd === "string") vd = JSON.parse(vd);
    if (Array.isArray(vd)) {
      const hit = vd.find((v: any) => String(v.volume_id) === volumeId) ?? vd[0];
      if (hit?.volume_name) volumeName = hit.volume_name;
    }
  } catch {
    /* 用默认名 */
  }
  return { volumeId, volumeName };
}

/** 用 .env 鉴权构造服务实例。 */
export function createService(): NovelService {
  return new NovelService(new TomatoClient(loadAuth()));
}

/** 解析要操作的 book_id：显式参数 > 当前选中 > 账号第一本。 */
export async function resolveBookId(svc: NovelService, explicit?: string): Promise<string> {
  if (explicit) return String(explicit);
  const cur = getCurrentBookId();
  if (cur) return cur;
  const list = await svc.listNovels();
  if (!list.length) throw new Error("账号下没有小说");
  return String(list[0].book_id);
}
