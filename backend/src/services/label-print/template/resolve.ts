// ============================================================
// GIAN NÀY IN THEO MẪU NÀO (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13). Thuần.
//
// Thứ tự:
//   1. Mẫu riêng của gian (Channel.labelTemplateId còn trỏ tới một mẫu sống).
//   2. Mẫu Mặc định của shop — có là dùng, kể cả khi đang TẮT (chủ shop đã tự tắt).
//   3. Shop CHƯA lưu mẫu mới nào: mẫu cũ theo sàn (User.labelTemplates) nếu đang bật — khách của
//      app cũ in y như trước, không ai bị tự bật thêm sàn khác.
//   4. Không có gì → in nguyên phiếu sàn.
// ============================================================

import type { LabelTemplate } from "../../label-overlay/template";
import type { PrintTemplate } from "./schema";

export interface OwnerTemplateSet {
  /** Mẫu Mặc định bản mới; null = shop chưa lưu lần nào. */
  defaultTemplate: PrintTemplate | null;
  /** Mẫu riêng theo id. */
  overrides: Map<string, PrintTemplate>;
  /** Mẫu cũ theo tên sàn (chỉ sàn bộ chèn cũ hỗ trợ). */
  legacy: Partial<Record<string, LabelTemplate>>;
}

export type ResolvedTemplate =
  | { engine: "blocks"; template: PrintTemplate; source: "channel" | "default" }
  | { engine: "legacy"; template: LabelTemplate }
  | { engine: "none" };

export function resolveTemplate(
  set: OwnerTemplateSet,
  channel: { labelTemplateId: string | null; platform: string }
): ResolvedTemplate {
  const own = channel.labelTemplateId ? set.overrides.get(channel.labelTemplateId) : undefined;
  if (own) return { engine: "blocks", template: own, source: "channel" };
  if (set.defaultTemplate) return { engine: "blocks", template: set.defaultTemplate, source: "default" };
  const old = set.legacy[channel.platform];
  if (old?.enabled) return { engine: "legacy", template: old };
  return { engine: "none" };
}
