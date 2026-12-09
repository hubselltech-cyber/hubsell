// DỰNG TỆP SOI BẰNG MẮT cho chú thích trên vận đơn (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.6).
// Chạy LẠI được, không đụng database, không gọi sàn: tem MẪU × bộ đơn mẫu × hai mẫu in.
//   npx tsx scripts/label-print-samples.ts <thư mục ra>
// Ra: <sàn>-<mẫu>.pdf (mỗi ca một tờ, ca tràn thêm tờ kèm) + in bảng tóm tắt từng ca.
import fs from "fs";
import path from "path";
import { ChannelName } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { buildFakeLabelPdf } from "../src/services/fulfillment/fake-label-pdf";
import { embedPrintFonts } from "../src/services/label-print/paint-pdf";
import { renderOrderLabel } from "../src/services/label-print/render";
import { PRINT_SAMPLES } from "../src/services/label-print/samples";
import { DEFAULT_PRINT_TEMPLATE, type PrintTemplate } from "../src/services/label-print/template/schema";

const TEMPLATES: Record<string, PrintTemplate> = {
  "mac-dinh": { ...DEFAULT_PRINT_TEMPLATE, enabled: true },
  "day-du": {
    ...DEFAULT_PRINT_TEMPLATE,
    enabled: true,
    pickTable: { on: true, sku: true, variant: true, name: true, location: true },
    printedAt: true,
    shopMessage: "Hàng dễ vỡ, quay video khi mở hàng giúp shop",
  },
};
const PLATFORMS = [ChannelName.TIKTOK, ChannelName.SHOPEE, ChannelName.LAZADA];
const CARRIER: Record<string, string> = { TIKTOK: "J&T Express", SHOPEE: "SPX Express", LAZADA: "LEX VN" };

async function main() {
  const outDir = process.argv[2];
  if (!outDir) throw new Error("Thiếu thư mục ra");
  fs.mkdirSync(outDir, { recursive: true });
  for (const platform of PLATFORMS) {
    for (const [name, template] of Object.entries(TEMPLATES)) {
      const out = await PDFDocument.create();
      const fonts = await embedPrintFonts(out);
      const rows: string[] = [];
      for (const sample of PRINT_SAMPLES) {
        const labelPdf = await buildFakeLabelPdf({
          platform,
          shopName: "Shop Mẫu",
          orderCode: sample.facts.orderCode,
          trackingCode: sample.facts.trackingCode ?? "MAU000",
          carrierName: CARRIER[platform],
          items: sample.facts.lines.map((l) => ({ name: l.name, variant: l.variant, sku: l.sku ?? "", quantity: l.quantity })),
        });
        const before = out.getPageCount();
        const r = await renderOrderLabel(out, fonts, { labelPdf, platform, facts: sample.facts, template, allowSampleMolds: true });
        const t = r.composed?.table;
        rows.push(
          `${sample.key} ${sample.title.padEnd(22)} trang ${String(before + 1).padStart(2)} | ${sample.facts.lines.length} dòng → ` +
            (r.composed?.overflow
              ? `TRÀN, ${r.extraSheets} tờ kèm`
              : t
                ? `${t.columns} cột, cỡ ${t.size}`
                : r.applied
                  ? "không bảng"
                  : "KHÔNG VẼ") +
            (r.composed?.truncatedNotes ? " · ghi chú bị cắt" : "") +
            (r.composed?.dropped.length ? ` · bỏ: ${r.composed.dropped.join(",")}` : "")
        );
      }
      const file = path.join(outDir, `${platform.toLowerCase()}-${name}.pdf`);
      fs.writeFileSync(file, await out.save());
      console.log(`\n== ${platform} · mẫu ${name} → ${file} (${out.getPageCount()} trang)`);
      for (const row of rows) console.log("  " + row);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
