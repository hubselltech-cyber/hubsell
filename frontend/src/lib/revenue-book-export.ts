/**
 * SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ — MẪU SỐ S1a-HKD (14/12/2026).
 *
 * Xuất sổ doanh thu của hộ / cá nhân kinh doanh ra Excel và tờ in (in giấy hoặc
 * Lưu thành PDF trong hộp thoại in) theo ĐÚNG bố cục mẫu S1a-HKD kèm Thông tư
 * 152/2025/TT-BTC ngày 31/12/2025 (Điều 4; Công báo số 51 ngày 23/01/2026, tr. 79):
 *
 *   HỘ, CÁ NHÂN KINH DOANH / Địa chỉ / Mã số thuế          Mẫu số S1a-HKD
 *                SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ
 *                Địa điểm kinh doanh · Kỳ kê khai · Đơn vị tính
 *   | Ngày tháng (A) | Diễn giải (B) | Số tiền (1) |  …  | Tổng cộng |
 *   Ngày … tháng … năm … / NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/CÁ NHÂN KINH DOANH
 *   (Ký, ghi rõ họ tên, đóng dấu (nếu có))
 *
 * Căn cứ cho cách ghi (đã đọc nguyên văn):
 *   · Điều 4 khoản 2 điểm b: cột B "có thể ghi theo từng nghiệp vụ phát sinh hoặc
 *     theo định kỳ" → mỗi NGÀY một dòng cho từng gian hàng.
 *   · Điều 3 khoản 1: được lưu sổ trên phương tiện điện tử hoặc bằng bản giấy.
 *   · Điều 3 khoản 3: được sửa biểu mẫu, nhưng vẫn phải ghi tên sổ; ngày, tháng,
 *     năm lập sổ; họ tên và chữ ký của người đại diện → các ô đó luôn có mặt.
 * Mẫu S1a chỉ dành cho hộ KHÔNG chịu thuế GTGT, KHÔNG phải nộp thuế TNCN. Hộ nộp
 * thuế theo tỷ lệ % dùng mẫu S2a-HKD (có số hiệu chứng từ + dòng thuế) — CHƯA làm.
 *
 * Chữ trên mẫu chép nguyên văn — đừng "sửa cho hay". Chi tiết: docs/SO-DOANH-THU-HO-KINH-DOANH.md.
 */

import * as XLSX from "xlsx";

import type { RevenueBookResponse, RevenueBookRowDTO } from "./api";
import { asciiFilePart } from "./file-name";
import { formatNumber } from "./format";

/** Nhãn sàn in trên sổ (viết đủ, không viết tắt). */
const PLATFORM_LABEL: Record<string, string> = {
  SHOPEE: "Shopee",
  LAZADA: "Lazada",
  TIKTOK: "TikTok Shop",
  OFFLINE: "ngoài sàn",
};

/** Thông tin đầu sổ + chữ ký do chủ shop điền ở hộp xuất sổ. */
export interface RevenueBookHeader {
  /** HỘ, CÁ NHÂN KINH DOANH */
  businessName: string;
  address: string;
  taxCode: string;
  /** Địa điểm kinh doanh */
  location: string;
  /** Họ tên người đại diện in dưới chỗ ký (bỏ trống = để ký tay rồi tự ghi). */
  representative: string;
}

export const EMPTY_BOOK_HEADER: RevenueBookHeader = {
  businessName: "",
  address: "",
  taxCode: "",
  location: "",
  representative: "",
};

const S1A_FORM_NO = "Mẫu số S1a-HKD";
const S1A_FORM_REF = [
  "(Kèm theo Thông tư số 152/2025/TT-BTC",
  "ngày 31 tháng 12 năm 2025 của Bộ trưởng",
  "Bộ Tài chính)",
];
const S1A_TITLE = "SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ";
const SIGN_TITLE = "NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/ CÁ NHÂN KINH DOANH";
const SIGN_NOTE = "(Ký, ghi rõ họ tên, đóng dấu (nếu có))";

/** "2026-12-01" → "01/12/2026". */
export function dayLabel(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

/** Tên gian chỉ là tên sàn viết lại ("Shopee", "Tiktok") thì không in lặp. */
function ownShopName(row: Pick<RevenueBookRowDTO, "channelName" | "shopName">): string {
  const shop = row.shopName.trim();
  const platform = (PLATFORM_LABEL[row.channelName] ?? row.channelName).toLowerCase();
  const lower = shop.toLowerCase();
  if (!shop || lower === platform || lower === row.channelName.toLowerCase()) return "";
  return shop;
}

/**
 * Cột B "Diễn giải" của một dòng sổ: nêu doanh thu từ đâu (sàn, gian) và gộp bao
 * nhiêu đơn của ngày — đủ để lần ngược về danh sách đơn khi cơ quan thuế hỏi.
 */
export function bookRowDescription(
  row: Pick<RevenueBookRowDTO, "channelName" | "shopName" | "orderCount">,
  basis: RevenueBookResponse["basis"]
): string {
  const shop = ownShopName(row);
  const where =
    row.channelName === "OFFLINE"
      ? `Doanh thu bán hàng ngoài sàn${shop ? ` - ${shop}` : ""}`
      : `Doanh thu bán hàng trên ${PLATFORM_LABEL[row.channelName] ?? row.channelName}${shop ? ` - gian ${shop}` : ""}`;
  const orders = `${formatNumber(row.orderCount)} đơn${basis === "delivered" ? " giao thành công" : ""}`;
  return `${where} (${orders})`;
}

/** Ghi chú cách lập sổ — in nhỏ cuối tờ và ở trang tính chi tiết. */
function bookMethodNote(book: Pick<RevenueBookResponse, "basis">): string {
  return `Sổ lập từ dữ liệu đơn hàng trên phần mềm Hubsell, ghi theo định kỳ ngày. Ngày ghi sổ là ${
    book.basis === "delivered" ? "ngày sàn báo giao hàng thành công" : "ngày tạo đơn"
  }. Số tiền = tiền hàng − giảm giá của người bán − hàng trả lại; không trừ phí sàn, phí vận chuyển, mã giảm giá do sàn tài trợ.`;
}

/** "2026-12-14" theo giờ máy người xuất — đuôi tên tệp. */
function fileDay(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Ngày lập sổ theo đúng câu trên mẫu, điền sẵn hôm nay. */
function signDateLine(now: Date): string {
  return `Ngày ${String(now.getDate()).padStart(2, "0")} tháng ${String(now.getMonth() + 1).padStart(2, "0")} năm ${now.getFullYear()}`;
}

// ------------------------------------------------------------------ EXCEL

/**
 * Tệp Excel hai trang tính:
 *   1. "S1a-HKD": đúng mẫu, 3 cột — in ra là sổ.
 *   2. "Chi tiet": cùng các dòng đó kèm sàn, gian, số đơn, tiền hàng, giảm giá,
 *      hàng trả lại, số sàn đã khấu trừ — để đối chiếu, không phải một phần của mẫu.
 * Trả về tên tệp đã tải.
 */
export function exportRevenueBookToExcel(
  book: RevenueBookResponse,
  header: RevenueBookHeader,
  periodLabel: string,
  filterLabel: string,
  now: Date = new Date()
): string {
  type Cell = string | number | null;
  const aoa: Cell[][] = [
    [`HỘ, CÁ NHÂN KINH DOANH: ${header.businessName}`, null, S1A_FORM_NO],
    [`Địa chỉ: ${header.address}`, null, S1A_FORM_REF[0]],
    [`Mã số thuế: ${header.taxCode}`, null, S1A_FORM_REF[1]],
    [null, null, S1A_FORM_REF[2]],
    [S1A_TITLE, null, null],
    [`Địa điểm kinh doanh: ${header.location}`, null, null],
    [`Kỳ kê khai: ${periodLabel}`, null, null],
    [null, null, "Đơn vị tính: đồng"],
    ["Ngày tháng", "Diễn giải", "Số tiền"],
    ["A", "B", 1],
  ];
  const firstDataRow = aoa.length; // chỉ số dòng (0-based) của dòng số liệu đầu tiên
  for (const r of book.rows) {
    aoa.push([dayLabel(r.day), bookRowDescription(r, book.basis), r.taxableRevenue]);
  }
  aoa.push([null, "Tổng cộng", book.total.taxableRevenue]);
  const totalRow = aoa.length - 1;
  aoa.push([null, null, null]);
  aoa.push([null, null, signDateLine(now)]);
  aoa.push([null, null, SIGN_TITLE]);
  aoa.push([null, null, SIGN_NOTE]);
  aoa.push([null, null, null], [null, null, null], [null, null, null]);
  aoa.push([null, null, header.representative || null]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 14 }, { wch: 70 }, { wch: 34 }];
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 1 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 1 } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: 2 } },
    { s: { r: 5, c: 0 }, e: { r: 5, c: 2 } },
    { s: { r: 6, c: 0 }, e: { r: 6, c: 2 } },
  ];
  // Cột Số tiền: số thật có chấm nghìn (cộng / đối chiếu được), không phải chữ.
  for (let r = firstDataRow; r <= totalRow; r++) {
    const cell = ws[XLSX.utils.encode_cell({ r, c: 2 })];
    if (cell && typeof cell.v === "number") cell.z = "#,##0";
  }

  const detail: Record<string, string | number>[] = book.rows.map((r) => ({
    "Ngày ghi sổ": dayLabel(r.day),
    "Sàn": PLATFORM_LABEL[r.channelName] ?? r.channelName,
    "Gian hàng": r.shopName,
    "Số đơn": r.orderCount,
    "Tiền hàng": r.grossRevenue,
    "Giảm giá của người bán": r.sellerVoucher,
    "Hàng trả lại / hoàn tiền": r.refundedAmount,
    "Doanh thu ghi sổ": r.taxableRevenue,
    "Sàn đã khấu trừ thuế (đơn đã đối soát)": r.taxWithheldActual,
    "Đơn chưa đối soát": r.unsettledCount,
  }));
  detail.push({
    "Ngày ghi sổ": "TỔNG CỘNG",
    "Sàn": "",
    "Gian hàng": "",
    "Số đơn": book.total.orderCount,
    "Tiền hàng": book.total.grossRevenue,
    "Giảm giá của người bán": book.total.sellerVoucher,
    "Hàng trả lại / hoàn tiền": book.total.refundedAmount,
    "Doanh thu ghi sổ": book.total.taxableRevenue,
    "Sàn đã khấu trừ thuế (đơn đã đối soát)": book.total.taxWithheldActual,
    "Đơn chưa đối soát": book.total.unsettledCount,
  });
  const blank = {
    "Sàn": "",
    "Gian hàng": "",
    "Số đơn": "",
    "Tiền hàng": "",
    "Giảm giá của người bán": "",
    "Hàng trả lại / hoàn tiền": "",
    "Doanh thu ghi sổ": "",
    "Sàn đã khấu trừ thuế (đơn đã đối soát)": "",
    "Đơn chưa đối soát": "",
  };
  detail.push({ "Ngày ghi sổ": `Kỳ: ${periodLabel}. Phạm vi: ${filterLabel}.`, ...blank });
  detail.push({ "Ngày ghi sổ": bookMethodNote(book), ...blank });
  const wsDetail = XLSX.utils.json_to_sheet(detail);
  wsDetail["!cols"] = [14, 14, 30, 9, 16, 22, 22, 18, 34, 18].map((wch) => ({ wch }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "S1a-HKD");
  XLSX.utils.book_append_sheet(wb, wsDetail, "Chi tiet");
  const fileName = `so-doanh-thu-S1a-HKD_${asciiFilePart(periodLabel) || "ky"}_${asciiFilePart(filterLabel) || "tat-ca-san"}_${fileDay(now)}.xlsx`;
  XLSX.writeFile(wb, fileName, { compression: true });
  return fileName;
}

// ------------------------------------------------------------------ TỜ IN / PDF

const FRAME_ID = "hubsell-revenue-book-print";

/** Tên hộ, địa chỉ, tên gian do người dùng / sàn đặt — coi là dữ liệu không tin cậy. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Chỗ trống kiểu mẫu giấy khi chủ shop chưa điền. */
const dots = (n: number) => ".".repeat(n);

const STYLE = `
  @page {
    size: A4;
    margin: 15mm 15mm 16mm 20mm;
    @bottom-right { content: "Trang " counter(page) "/" counter(pages); font: 9pt "Times New Roman", serif; color: #444; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 12pt/1.35 "Times New Roman", Times, serif; color: #000; }
  .top { display: flex; justify-content: space-between; gap: 16px; }
  .top .left { flex: 1 1 55%; font-weight: 700; overflow-wrap: anywhere; }
  .top .right { flex: 0 0 42%; text-align: center; }
  .top .right b { display: block; }
  .top .right i { display: block; }
  h1 { margin: 14px 0 2px; font-size: 14pt; text-align: center; }
  .sub { text-align: center; overflow-wrap: anywhere; }
  .unit { margin-top: 6px; text-align: right; font-style: italic; }
  table { width: 100%; margin-top: 4px; border-collapse: collapse; table-layout: fixed; }
  thead { display: table-header-group; }
  th, td { border: 1px solid #000; padding: 4px 6px; vertical-align: top; overflow-wrap: anywhere; }
  th { font-weight: 700; text-align: center; }
  tr { break-inside: avoid; }
  .c-day { width: 26mm; text-align: center; white-space: nowrap; }
  .c-amount { width: 38mm; text-align: right; white-space: nowrap; }
  th.c-amount { text-align: center; }
  .letters td { text-align: center; }
  .total td { font-weight: 700; }
  .total .label { text-align: center; }
  /* Chân sổ: chữ ký bên phải như mẫu; ghi chú cách lập sổ (phần Hubsell thêm) nằm bên trái, không đẩy sang trang riêng. */
  .foot { display: flex; gap: 16px; margin-top: 10px; break-inside: avoid; }
  .note { flex: 1 1 50%; font-size: 9pt; font-style: italic; color: #333; }
  .sign { flex: 0 0 48%; text-align: center; }
  .sign i, .sign b { display: block; }
  .sign .space { height: 22mm; }
`;

/** HTML của tờ sổ theo mẫu S1a-HKD — hàm thuần để test và để xem trước. */
export function buildRevenueBookHtml(
  book: RevenueBookResponse,
  header: RevenueBookHeader,
  periodLabel: string,
  now: Date = new Date()
): string {
  const rows = book.rows
    .map(
      (r) =>
        `<tr><td class="c-day">${dayLabel(r.day)}</td><td>${escapeHtml(bookRowDescription(r, book.basis))}</td><td class="c-amount">${formatNumber(r.taxableRevenue)}</td></tr>`
    )
    .join("");
  const field = (value: string, blank: number) => (value.trim() ? escapeHtml(value.trim()) : dots(blank));
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Sổ doanh thu S1a-HKD - ${escapeHtml(periodLabel)}</title><style>${STYLE}</style></head><body>
<div class="top">
  <div class="left">
    <div>HỘ, CÁ NHÂN KINH DOANH: ${field(header.businessName, 6)}</div>
    <div>Địa chỉ: ${field(header.address, 38)}</div>
    <div>Mã số thuế: ${field(header.taxCode, 32)}</div>
  </div>
  <div class="right"><b>${S1A_FORM_NO}</b><i>${S1A_FORM_REF.join("<br>")}</i></div>
</div>
<h1>${S1A_TITLE}</h1>
<div class="sub">Địa điểm kinh doanh: ${field(header.location, 26)}</div>
<div class="sub">Kỳ kê khai: ${escapeHtml(periodLabel)}</div>
<div class="unit">Đơn vị tính: đồng</div>
<table>
<thead>
<tr><th class="c-day">Ngày tháng</th><th>Diễn giải</th><th class="c-amount">Số tiền</th></tr>
<tr class="letters"><td class="c-day">A</td><td>B</td><td class="c-amount" style="text-align:center">1</td></tr>
</thead>
<tbody>${rows}<tr class="total"><td class="c-day"></td><td class="label">Tổng cộng</td><td class="c-amount">${formatNumber(book.total.taxableRevenue)}</td></tr></tbody>
</table>
<div class="foot">
  <div class="note">${escapeHtml(bookMethodNote(book))}</div>
  <div class="sign">
    <i>${signDateLine(now)}</i>
    <b>NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/<br>CÁ NHÂN KINH DOANH</b>
    <i>${SIGN_NOTE}</i>
    <div class="space"></div>
    <b>${escapeHtml(header.representative.trim())}</b>
  </div>
</div>
</body></html>`;
}

/**
 * Mở hộp thoại in của trình duyệt cho tờ sổ (khung ẩn, cùng cách Phiếu nhặt hàng):
 * chọn máy in để in giấy, hoặc chọn "Lưu dưới dạng PDF" để có tệp PDF.
 */
export function printRevenueBook(
  book: RevenueBookResponse,
  header: RevenueBookHeader,
  periodLabel: string
): void {
  document.getElementById(FRAME_ID)?.remove();
  const frame = document.createElement("iframe");
  frame.id = FRAME_ID;
  frame.title = "In sổ doanh thu";
  // Không cho chạy script bên trong khung; allow-modals để gọi được hộp thoại in.
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  // Giữ khổ thật và đẩy ra ngoài màn: khung 0px hoặc ẩn hẳn thì Firefox không in được.
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;";
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
  };
  frame.srcdoc = buildRevenueBookHtml(book, header, periodLabel);
  document.body.appendChild(frame);
}
