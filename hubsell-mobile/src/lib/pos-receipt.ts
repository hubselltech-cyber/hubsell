/**
 * PHIẾU THANH TOÁN của hóa đơn quầy, dựng thành HTML để app gửi đi (tệp PDF qua bảng chia sẻ) hoặc in qua hộp in
 * của máy (lát A, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 32). Thuần — không import React Native.
 *
 * Cùng nội dung, cùng thứ tự với phiếu của web (frontend/src/components/pos/pos-receipt.tsx → PosReceiptBody);
 * các dòng tiền lấy từ một hàm chung `saleMoneyRows`. Khác web HAI chỗ, cố ý:
 *   · chưa có mã QR trả nợ (app chưa có bộ vẽ QR; phiếu vẫn in số còn nợ bằng chữ);
 *   · khổ trang do app đặt theo số dòng (`posReceiptPage`), không theo khổ K80 / K58 của máy in.
 * Đây KHÔNG phải in thẳng ra máy in phiếu — việc đó là lát C / D, chờ có máy thật để thử.
 *
 * Mọi chữ đi vào HTML đều qua `esc`: tên hàng, tên khách, ghi chú là chữ người dùng gõ.
 */
import { groupVN } from "./format";
import { dayAndTime, saleCustomerLabel, saleMoneyRows } from "./pos-sales";
import type { PosSale, PosStore } from "../types/pos";

export function esc(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const CSS = `
@page { margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
.r { box-sizing: border-box; width: 100%; padding: 14px 14px 20px; color: #000; background: #fff;
  font-family: Arial, Helvetica, sans-serif; font-size: 12px; line-height: 1.4; }
.r * { box-sizing: border-box; }
.c { text-align: center; }
.b { font-weight: 700; }
.store { font-size: 15px; font-weight: 700; text-transform: uppercase; overflow-wrap: anywhere; }
.title { margin-top: 6px; font-size: 14px; font-weight: 700; letter-spacing: 0.02em; }
.rule { margin: 6px 0; border: 0; border-top: 1px dashed #000; }
.row { display: flex; justify-content: space-between; gap: 8px; }
.row > :first-child { min-width: 0; overflow-wrap: anywhere; }
.row > :last-child { flex-shrink: 0; text-align: right; white-space: nowrap; }
/* Dòng thông tin (người bán, khách hàng): NHÃN giữ nguyên một dòng, GIÁ TRỊ là chữ người dùng gõ nên được xuống dòng. */
.row.info > :first-child { flex-shrink: 0; white-space: nowrap; }
.row.info > :last-child { flex-shrink: 1; min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.item { margin-bottom: 4px; page-break-inside: avoid; }
.item-name { overflow-wrap: anywhere; }
.item .row > :first-child { padding-left: 8px; }
.total { margin: 4px 0; font-size: 15px; font-weight: 700; }
.small { font-size: 11px; }
.void { margin: 6px 0; padding: 4px; border: 1.5px solid #000; text-align: center; font-weight: 700; }
`;

const row = (label: string, value: string, cls = "") =>
  `<div class="row${cls ? ` ${cls}` : ""}"><span>${esc(label)}</span><span>${esc(value)}</span></div>`;

/** HTML đầy đủ của một phiếu thanh toán. */
export function posReceiptHtml(sale: PosSale, store: PosStore): string {
  const head: string[] = [];
  const contact = [store.address, store.phone ? `ĐT: ${store.phone}` : null].filter((v): v is string => Boolean(v));
  if (store.name || contact.length > 0) {
    head.push('<div class="c">');
    if (store.name) head.push(`<div class="store">${esc(store.name)}</div>`);
    for (const line of contact) head.push(`<div class="small">${esc(line)}</div>`);
    head.push("</div>");
  }

  const body: string[] = [
    ...head,
    '<div class="c title">PHIẾU THANH TOÁN</div>',
    `<div class="c small">Số: ${esc(sale.code)} · ${esc(dayAndTime(sale.createdAt))}</div>`,
  ];
  if (sale.cancelledAt) {
    body.push(`<div class="void">ĐÃ HỦY${sale.cancelReason ? ` — ${esc(sale.cancelReason)}` : ""}</div>`);
  }
  body.push('<hr class="rule">');
  if (sale.cashierName) body.push(row("Người bán", sale.cashierName, "info"));
  body.push(row("Khách hàng", saleCustomerLabel(sale), "info"));
  body.push('<hr class="rule">');
  for (const l of sale.lines) {
    body.push(
      `<div class="item"><div class="item-name">${esc(l.name)}</div>${row(
        `${groupVN(l.quantity)} × ${groupVN(l.price)}`,
        groupVN(l.amount)
      )}</div>`
    );
  }
  body.push('<hr class="rule">');
  for (const m of saleMoneyRows(sale)) {
    body.push(row(m.label, m.value, m.weight === "total" ? "total" : m.weight === "bold" ? "b" : ""));
  }
  if (sale.note) body.push('<hr class="rule">', `<div class="small">Ghi chú: ${esc(sale.note)}</div>`);
  body.push(
    '<hr class="rule">',
    '<div class="c">Cảm ơn quý khách!</div>',
    '<div class="c small">Phiếu thanh toán — không phải hóa đơn.</div>'
  );

  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${CSS}</style></head><body><div class="r">${body.join(
    ""
  )}</div></body></html>`;
}

/** Bề ngang trang PDF (điểm, 72 điểm = 1 inch) — hẹp như một tờ phiếu, đọc vừa màn điện thoại khi mở trong Zalo. */
export const POS_RECEIPT_WIDTH_PT = 300;

/** Số dòng THÊM (ngoài dòng đầu) khi một đoạn chữ dài hơn `perLine` ký tự. */
const extraLines = (text: string | null | undefined, perLine: number) =>
  text ? Math.max(0, Math.ceil(text.length / perLine) - 1) : 0;

/**
 * Khổ trang PDF vừa đủ MỘT trang cho phiếu này. Chiều cao là ƯỚC LƯỢNG theo số dòng (tên hàng, tên khách, tên
 * cửa hàng, địa chỉ dài thì tính thêm dòng) — các hệ số là mức tự chọn; ước thiếu thì phiếu sang trang hai chứ
 * không mất chữ.
 */
export function posReceiptPage(sale: PosSale, store?: PosStore): { width: number; height: number } {
  const moneyRows = saleMoneyRows(sale).length;
  const nameLines = sale.lines.reduce((sum, l) => sum + Math.max(1, Math.ceil(l.name.length / 38)), 0);
  const height =
    230 + // đầu phiếu, tiêu đề, người bán, khách, lời cảm ơn, đệm — mỗi thứ một dòng
    extraLines(store?.name, 22) * 21 +
    extraLines(store?.address, 44) * 16 +
    extraLines(sale.cashierName, 26) * 17 +
    extraLines(saleCustomerLabel(sale), 26) * 17 +
    nameLines * 17 +
    sale.lines.length * 21 +
    moneyRows * 19 +
    (sale.cancelledAt ? 34 + extraLines(sale.cancelReason, 30) * 17 : 0) +
    (sale.note ? 30 + Math.ceil(sale.note.length / 40) * 16 : 0);
  return { width: POS_RECEIPT_WIDTH_PT, height: Math.max(420, Math.round(height)) };
}

/** Tên tệp phiếu: chỉ mã hóa đơn, không dấu, không lộ gì về shop hay khách. */
export function posReceiptFileName(code: string): string {
  const safe = code.replace(/[^A-Za-z0-9-]/g, "").slice(0, 40) || "hoa-don";
  return `phieu-${safe}.pdf`;
}
