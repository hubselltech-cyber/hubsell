// ============================================================
// VẼ CHÚ THÍCH CHO MỘT ĐƠN vào tệp ghép: chép trang vận đơn của sàn sang `out`, vẽ các khối
// vào vùng hàng hóa; bảng không vừa thì thêm tờ kèm ngay sau.
//
// Không bao giờ làm hỏng lượt in: mẫu tắt, không có khuôn khớp, hay dàn trang lỗi → chép
// nguyên phiếu sàn, `applied = false`.
// ============================================================

import type { ChannelName } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { buildBlocks } from "./blocks";
import { composeSheets, composeZone } from "./layout/compose";
import type { Composed } from "./layout/ops";
import { resolveMold } from "./molds/resolve";
import type { OrderFacts } from "./order-facts";
import { pdfMeasurer, type PrintFonts } from "./paint-pdf";
import { addExtraSheets, sheetFrame } from "./surfaces/extra-sheet";
import { paintLabelZone, zoneFrame } from "./surfaces/label-zone";
import type { PrintTemplate } from "./template/schema";

export interface RenderResult {
  /** Đã vẽ chú thích lên vận đơn. */
  applied: boolean;
  /** Số tờ kèm đã thêm (0 = đơn gọn trong một tờ). */
  extraSheets: number;
  /** Kết quả dàn trang của khung trên vận đơn (null khi không vẽ). */
  composed: Composed | null;
  /** Khuôn tem đã dùng. */
  moldKey: string | null;
  /**
   * Vì sao KHÔNG vẽ (null khi đã vẽ): "off" mẫu tắt · "empty" đơn không có gì để in theo mẫu ·
   * "no-mold" chưa có khuôn cho tờ này · "layout-error" dàn trang lỗi. Chỉ hai cái sau là
   * "bật mẫu mà không in được" — nơi gọi đếm để báo khách.
   */
  skipped: "off" | "empty" | "no-mold" | "layout-error" | null;
}

export async function renderOrderLabel(
  out: PDFDocument,
  fonts: PrintFonts,
  input: {
    labelPdf: Uint8Array;
    platform: ChannelName;
    facts: OrderFacts;
    template: PrintTemplate;
    /** Tên hãng vận chuyển của đơn — khuôn Shopee khác nhau theo hãng. */
    carrier?: string | null;
    /** Cho dùng khuôn tem mẫu (sàn giả lập, test). */
    allowSampleMolds: boolean;
    /** Chỉ script đo (vẽ thử lên tem thật trước khi bật): dùng cả khuôn đang `trial`. */
    allowTrialMolds?: boolean;
  }
): Promise<RenderResult> {
  const src = await PDFDocument.load(input.labelPdf, { ignoreEncryption: true });
  const all = src.getPageIndices();
  const copyAll = async (skipped: NonNullable<RenderResult["skipped"]>): Promise<RenderResult> => {
    for (const page of await out.copyPages(src, all)) out.addPage(page);
    return { applied: false, extraSheets: 0, composed: null, moldKey: null, skipped };
  };
  if (!input.template.enabled || all.length === 0) return copyAll("off");

  const first = src.getPage(0);
  const mold = resolveMold(
    input.platform,
    { width: first.getWidth(), height: first.getHeight() },
    { allowSample: input.allowSampleMolds, carrier: input.carrier, allowTrial: input.allowTrialMolds === true }
  );
  if (!mold) return copyAll("no-mold");

  let composed: Composed;
  let sheets: Composed[] = [];
  try {
    const contents = buildBlocks(input.facts, input.template);
    if (contents.length === 0) return copyAll("empty");
    const measurer = pdfMeasurer(fonts);
    composed = composeZone(contents, zoneFrame(mold), measurer);
    if (composed.overflow) {
      sheets = composeSheets(
        contents,
        { orderCode: input.facts.orderCode, trackingCode: input.facts.trackingCode },
        sheetFrame(),
        measurer
      );
    }
  } catch (err) {
    console.error(`[label-print] dàn trang lỗi, in nguyên phiếu sàn: ${(err as Error).message}`);
    return copyAll("layout-error");
  }

  const pages = await out.copyPages(src, mold.dropExtraPages ? [0] : all);
  for (const page of pages) out.addPage(page);
  paintLabelZone(pages[0], mold, composed, fonts);
  addExtraSheets(out, sheets, fonts);
  return { applied: true, extraSheets: sheets.length, composed, moldKey: mold.key, skipped: null };
}
