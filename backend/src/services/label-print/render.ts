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
import { composeSheets, composeTail, composeZone, planFooter } from "./layout/compose";
import { zoneStyle } from "./molds/resolve";
import type { Composed } from "./layout/ops";
import type { MoldTrim } from "../../config/label-molds";
import { moldPlacement, notesFrame, resolveMold, splitForTrim, tailOnlyPlacement, trimZone } from "./molds/resolve";
import type { OrderFacts } from "./order-facts";
import { pdfMeasurer, type PrintFonts } from "./paint-pdf";
import { addExtraSheets, sheetFrame } from "./surfaces/extra-sheet";
import { addCompactPage, applyTrim, paintLabelZone, wipeRects, zoneFrame } from "./surfaces/label-zone";
import type { PrintLayout, PrintTemplate } from "./template/schema";

export interface RenderResult {
  /** Đã vẽ chú thích lên vận đơn. */
  applied: boolean;
  /** Số tờ kèm đã thêm (0 = đơn gọn trong một tờ). */
  extraSheets: number;
  /** Kết quả dàn trang của khung trên vận đơn (null khi không vẽ). */
  composed: Composed | null;
  /**
   * Khung PHỤ ngoài ô hàng hóa: dòng nhắn của shop ở chân tem, hoặc khung ghi chú của mẫu khuyết
   * (null khi khuôn không có chỗ đó hoặc đơn không có gì để in vào).
   */
  footer: Composed | null;
  /** Khuôn tem đã dùng. */
  moldKey: string | null;
  /** Kiểu mẫu thực sự đã in (null khi không vẽ) — tem chưa đo chỗ cho kiểu khách chọn thì là "inside". */
  layout: PrintLayout | null;
  /**
   * Vì sao KHÔNG vẽ (null khi đã vẽ): "off" mẫu tắt · "empty" đơn không có gì để in theo mẫu ·
   * "no-mold" chưa có khuôn cho tờ này · "layout-error" dàn trang lỗi. Chỉ hai cái sau là
   * "bật mẫu mà không in được" — nơi gọi đếm để báo khách. "no-footer": tem chỉ được chèn ở chân tem
   * (mẫu chỉ-in-ghi-chú, hoặc mẫu Chuẩn của sàn giữ nguyên ô hàng hóa) mà tem này không có chân tem
   * (hãng khác, cỡ trang lạ) — in nguyên phiếu sàn, KHÔNG tính là lỗi.
   */
  skipped: "off" | "empty" | "no-mold" | "no-footer" | "layout-error" | null;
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
    /**
     * MẪU "CHỈ IN GHI CHÚ" (`template` = notesOnlyTemplate): chỉ vẽ ghi chú của đơn vào CHÂN TEM, không đụng ô
     * hàng hóa, không bỏ trang nào của sàn, không tờ kèm. Tem không có chân tem → in nguyên phiếu sàn.
     */
    notesOnly?: boolean;
  }
): Promise<RenderResult> {
  const src = await PDFDocument.load(input.labelPdf, { ignoreEncryption: true });
  const all = src.getPageIndices();
  const copyAll = async (skipped: NonNullable<RenderResult["skipped"]>): Promise<RenderResult> => {
    for (const page of await out.copyPages(src, all)) out.addPage(page);
    return { applied: false, extraSheets: 0, composed: null, footer: null, moldKey: null, layout: null, skipped };
  };
  if (!input.template.enabled || all.length === 0) return copyAll("off");

  const first = src.getPage(0);
  const mold = resolveMold(
    input.platform,
    { width: first.getWidth(), height: first.getHeight() },
    { allowSample: input.allowSampleMolds, carrier: input.carrier, allowTrial: input.allowTrialMolds === true }
  );
  if (!mold) return copyAll(input.notesOnly ? "no-footer" : "no-mold");
  const place = moldPlacement(mold, input.template.layout, { allowTrial: input.allowTrialMolds === true });

  // CHỈ CHÈN Ở CHÂN TEM: mẫu chỉ-in-ghi-chú, và mẫu Chuẩn của sàn giữ nguyên ô hàng hóa (anh Trung 10/12/2026:
  // "Nếu đã dùng mẫu tem chuẩn của Shopee thì mình không sửa phần gì cả. Chỉ chèn thêm vào đuôi"). Ô hàng hóa của
  // sàn không bị đụng, không bỏ trang nào, không tờ kèm; bảng / dấu / giờ in của mẫu bị bỏ qua.
  if (input.notesOnly || tailOnlyPlacement(input.platform, place)) {
    if (!place.footer) return copyAll("no-footer");
    let tail: Composed | null;
    try {
      tail = composeTail(buildBlocks(input.facts, input.template), zoneFrame(place.footer), pdfMeasurer(fonts));
    } catch (err) {
      console.error(`[label-print] dàn chữ ở chân tem lỗi, in nguyên phiếu sàn: ${(err as Error).message}`);
      return copyAll("layout-error");
    }
    if (!tail) return copyAll("empty");
    const pages = await out.copyPages(src, all);
    for (const page of pages) out.addPage(page);
    paintLabelZone(pages[0], place.footer, tail, fonts);
    return { applied: true, extraSheets: 0, composed: null, footer: tail, moldKey: mold.key, layout: "inside", skipped: null };
  }

  let composed: Composed | null = null;
  let footer: Composed | null = null;
  let trim: MoldTrim | null = null;
  let sheets: Composed[] = [];
  try {
    const contents = buildBlocks(input.facts, input.template);
    if (contents.length === 0) return copyAll("empty");
    const measurer = pdfMeasurer(fonts);
    // Khuôn có chỗ riêng ở đuôi tờ phiếu (chân tem): ghi chú của đơn + dòng nhắn của shop in ở đó (planFooter),
    // phần còn lại vào khung chính. Đơn chỉ có ghi chú / dòng nhắn thì KHÔNG phủ khung chính (ô hàng hóa của sàn còn nguyên).
    // Mẫu khuyết: đơn CÓ ghi chú / dòng nhắn → những thứ đó vào khung ghi chú riêng; đơn không có thì
    // phần tem ấy giữ nguyên, in như kiểu Chuẩn.
    const split = splitForTrim(place.trim, contents);
    trim = split ? place.trim : null;
    const foot = !split && place.footer ? planFooter(contents, zoneFrame(place.footer), measurer) : null;
    const main = split ? split.main : foot ? foot.main : contents;
    if (split && trim) footer = composeZone(split.side, notesFrame(trim), measurer, "notes");
    else if (foot) footer = foot.footer;
    // Mẫu khuyết thu khung chính lại (`trim.zone`): khung chính luôn vẽ (kể cả rỗng) để phủ phần phiếu của sàn.
    if (main.length > 0 || trim?.zone) composed = composeZone(main, zoneFrame(trimZone(place, trim)), measurer, zoneStyle(place.layout));
    if (composed?.overflow) {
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

  if (place.compact) {
    // Rút gọn: trang đầu dựng lại từ các mảnh giữ; trang sau của sàn (nếu khuôn không bỏ) chép nguyên.
    const page = await addCompactPage(out, first, place.compact);
    if (composed) paintLabelZone(page, place.zone, composed, fonts);
    if (!mold.dropExtraPages) for (const rest of await out.copyPages(src, all.slice(1))) out.addPage(rest);
  } else {
    const pages = await out.copyPages(src, mold.dropExtraPages ? [0] : all);
    for (const page of pages) out.addPage(page);
    if (trim) await applyTrim(out, pages[0], first, trim);
    if (composed) {
      wipeRects(pages[0], place.wipe);
      paintLabelZone(pages[0], trimZone(place, trim), composed, fonts);
    }
    const side = trim ? trim.notes : place.footer;
    if (footer && side) paintLabelZone(pages[0], side, footer, fonts);
  }
  addExtraSheets(out, sheets, fonts);
  return { applied: true, extraSheets: sheets.length, composed, footer, moldKey: mold.key, layout: place.layout, skipped: null };
}
