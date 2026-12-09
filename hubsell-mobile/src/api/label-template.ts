import { api, apiBinary } from "./client";
import type {
  PrintTemplate,
  PrintTemplatePreview,
  PrintTemplateState,
  TemplatePlatform,
} from "../lib/label-template";

/**
 * CHÚ THÍCH TRÊN VẬN ĐƠN (09/12/2026) — /api/orders/label-template/v2. Mẫu lưu theo shop và
 * áp ở máy chủ lúc dựng tệp in, nên in từ web hay từ app đều ra cùng một tờ. Ba đường cũ
 * (không có /v2) máy chủ vẫn giữ cho bản app 1.5.0 → 1.6.1 chưa cập nhật; bản này không gọi nữa.
 */
const BASE = "/api/orders/label-template/v2";

export function fetchPrintTemplateState() {
  return api<PrintTemplateState>(BASE);
}

/** Lưu mẫu chung (dùng cho mọi gian chưa có mẫu riêng). Chỉ chủ shop. */
export function savePrintTemplateDefault(template: PrintTemplate) {
  return api<{ template: PrintTemplate }>(`${BASE}/default`, { method: "PUT", body: { template } });
}

/** Lưu nội dung một mẫu riêng (tên và gian của mẫu đổi trên web). Chỉ chủ shop. */
export function savePrintTemplateOverride(id: string, template: PrintTemplate) {
  return api<{ ok: true }>(`${BASE}/overrides/${encodeURIComponent(id)}`, { method: "PUT", body: { template } });
}

export interface PreviewInput {
  platform: TemplatePlatform;
  template: PrintTemplate;
  /** Khóa đơn mẫu (A, C, E…) lấy từ `samples` của máy chủ. */
  sample: string;
}

/** Lệnh vẽ của tờ xem trước trên TEM MẪU + ĐƠN MẪU (không gọi sàn, không đọc đơn của shop). */
export function fetchPrintTemplatePreview(input: PreviewInput) {
  return api<PrintTemplatePreview>(`${BASE}/preview`, { method: "POST", body: input });
}

/** Tệp PDF của đúng tờ mẫu đó — cho nút "In thử". */
export async function fetchPrintTemplatePreviewPdf(input: PreviewInput) {
  const res = await apiBinary(`${BASE}/preview`, { method: "POST", body: { ...input, format: "pdf" } });
  return res.bytes;
}
