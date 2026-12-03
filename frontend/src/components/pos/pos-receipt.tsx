"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { QRCodeSVG } from "qrcode.react";

import { tryBuildVietQr } from "@/components/pos/pos-transfer-dialog";
import type { PosBank, PosDaySummary, PosReturn, PosSale, PosShift, PosStore } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { debtTransferContent, POS_PAPERS, type PosPaper } from "@/lib/pos-print";
import { vietQrBankName } from "@/lib/vietqr";

// ============================================================
// IN PHIẾU THANH TOÁN (lát 1c, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 23).
//
// In NGAY TRONG TRANG, không gọi máy chủ, không mở tab mới: phiếu vẽ vào một khối ẩn gắn thẳng dưới <body>; lúc in,
// CSS `@media print` giấu mọi thứ khác của app và chỉ để lại khối này. Thu ngân bấm In → hộp in của trình duyệt
// hiện ngay, đóng hộp là quay lại đúng màn bán với giỏ còn nguyên.
//
// Phiếu KHÔNG phải hóa đơn điện tử (lát 4 mới xuất hóa đơn sang cơ quan thuế) — chân phiếu ghi rõ.
// Mọi màu / cỡ chữ của phiếu viết TƯỜNG MINH trong khối <style> bên dưới, không dùng lớp của app: phiếu phải đen
// trên trắng kể cả khi app đang ở giao diện tối.
// ============================================================

const money = (n: number) => formatNumber(n);

function paperCss(paper: PosPaper): string {
  const width = POS_PAPERS.find((p) => p.key === paper)?.widthMm ?? null;
  const page = width === null ? "@page { size: A5; margin: 10mm; }" : "@page { margin: 0; }";
  const box =
    width === null
      ? ".pos-receipt { width: 100%; font-size: 13px; }"
      : `.pos-receipt { width: ${width}mm; padding: 2mm 1.5mm 6mm; font-size: ${paper === "K58" ? 11 : 12}px; }`;
  return `
.pos-print-root { display: none; }
@media print {
  ${page}
  html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; background: #fff !important; }
  body > *:not(.pos-print-root) { display: none !important; }
  .pos-print-root { display: block !important; }
}
.pos-receipt { box-sizing: border-box; margin: 0; color: #000; background: #fff; font-family: Arial, Helvetica, sans-serif; line-height: 1.35; }
${box}
.pos-receipt * { box-sizing: border-box; }
.pos-receipt .c { text-align: center; }
.pos-receipt .b { font-weight: 700; }
.pos-receipt .store { font-size: 1.25em; font-weight: 700; text-transform: uppercase; overflow-wrap: anywhere; }
.pos-receipt .title { margin-top: 1.5mm; font-size: 1.15em; font-weight: 700; letter-spacing: 0.02em; }
.pos-receipt .rule { margin: 1.5mm 0; border: 0; border-top: 1px dashed #000; }
.pos-receipt .row { display: flex; justify-content: space-between; gap: 2mm; }
.pos-receipt .row > :first-child { min-width: 0; overflow-wrap: anywhere; }
.pos-receipt .row > :last-child { flex-shrink: 0; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.pos-receipt .item { margin-bottom: 1mm; break-inside: avoid; }
.pos-receipt .item-name { overflow-wrap: anywhere; }
.pos-receipt .item .row > :first-child { padding-left: 2mm; }
.pos-receipt .total { margin: 1mm 0; font-size: 1.3em; font-weight: 700; }
.pos-receipt .qr { margin: 2mm auto 1mm; width: fit-content; }
.pos-receipt .small { font-size: 0.9em; }
.pos-receipt .void { margin: 1.5mm 0; padding: 1mm; border: 1.5px solid #000; text-align: center; font-weight: 700; }
`;
}

function StoreHead({ store }: { store: PosStore }) {
  const contact = [store.address, store.phone ? `ĐT: ${store.phone}` : null].filter(Boolean);
  if (!store.name && contact.length === 0) return null;
  return (
    <div className="c">
      {store.name && <div className="store">{store.name}</div>}
      {contact.map((line) => (
        <div key={line} className="small">
          {line}
        </div>
      ))}
    </div>
  );
}

/** Thân PHIẾU THANH TOÁN của một hóa đơn quầy. */
export function PosReceiptBody({ sale, store, bank }: { sale: PosSale; store: PosStore; bank: PosBank | null }) {
  const debt = sale.cancelledAt ? 0 : (sale.debtRemaining ?? sale.debtAmount);
  // Mã QR chỉ in khi hóa đơn CÒN NỢ: khách cầm phiếu về, quét là trả đúng số nợ của hóa đơn này.
  const qr = debt > 0 && bank ? tryBuildVietQr(bank, debt, debtTransferContent(sale.code)) : null;
  return (
    <div className="pos-receipt">
      <StoreHead store={store} />
      <div className="c title">PHIẾU THANH TOÁN</div>
      <div className="c small">
        Số: {sale.code} · {formatDateTime(sale.createdAt)}
      </div>
      {sale.cancelledAt && <div className="void">ĐÃ HỦY{sale.cancelReason ? ` — ${sale.cancelReason}` : ""}</div>}
      <hr className="rule" />
      {sale.cashierName && (
        <div className="row">
          <span>Người bán</span>
          <span>{sale.cashierName}</span>
        </div>
      )}
      <div className="row">
        <span>Khách hàng</span>
        <span>{sale.customerName ? [sale.customerName, sale.customerPhone].filter(Boolean).join(" · ") : "Khách lẻ"}</span>
      </div>
      <hr className="rule" />
      {sale.lines.map((l, i) => (
        <div className="item" key={`${l.skuCode}-${i}`}>
          <div className="item-name">{l.name}</div>
          <div className="row">
            <span>
              {money(l.quantity)} × {money(l.price)}
            </span>
            <span>{money(l.amount)}</span>
          </div>
        </div>
      ))}
      <hr className="rule" />
      <div className="row">
        <span>Tổng tiền hàng ({money(sale.totalQuantity)} món)</span>
        <span>{money(sale.subtotal)}</span>
      </div>
      {sale.discount > 0 && (
        <div className="row">
          <span>Giảm giá</span>
          <span>−{money(sale.discount)}</span>
        </div>
      )}
      <div className="row total">
        <span>KHÁCH CẦN TRẢ</span>
        <span>{money(sale.total)} đ</span>
      </div>
      {sale.cashTendered > 0 && (
        <div className="row">
          <span>Tiền mặt khách đưa</span>
          <span>{money(sale.cashTendered)}</span>
        </div>
      )}
      {sale.transferAmount > 0 && (
        <div className="row">
          <span>Chuyển khoản</span>
          <span>{money(sale.transferAmount)}</span>
        </div>
      )}
      {sale.changeDue > 0 && (
        <div className="row">
          <span>Tiền thừa trả khách</span>
          <span>{money(sale.changeDue)}</span>
        </div>
      )}
      {sale.debtAmount > 0 && (
        <>
          <div className="row b">
            <span>Ghi nợ hóa đơn này</span>
            <span>{money(sale.debtAmount)}</span>
          </div>
          {!sale.cancelledAt && sale.debtRemaining !== null && sale.debtRemaining !== sale.debtAmount && (
            <div className="row">
              <span>Hóa đơn này còn nợ</span>
              <span>{money(sale.debtRemaining)}</span>
            </div>
          )}
          {!sale.cancelledAt && sale.debtBalanceAfter !== null && sale.debtBalanceAfter !== sale.debtAmount && (
            <div className="row">
              <span>Tổng nợ sau hóa đơn</span>
              <span>{money(sale.debtBalanceAfter)}</span>
            </div>
          )}
        </>
      )}
      {qr && bank && (
        <div className="c">
          <div className="qr">
            <QRCodeSVG value={qr} size={132} level="M" bgColor="#ffffff" fgColor="#000000" />
          </div>
          <div className="small">Quét mã để trả {money(debt)} đ còn nợ</div>
          <div className="small">
            {vietQrBankName(bank.bankBin)} · {bank.bankAccountNumber}
          </div>
          <div className="small">{bank.bankAccountName}</div>
        </div>
      )}
      {sale.note && (
        <>
          <hr className="rule" />
          <div className="small">Ghi chú: {sale.note}</div>
        </>
      )}
      <hr className="rule" />
      <div className="c">Cảm ơn quý khách!</div>
      <div className="c small">Phiếu thanh toán — không phải hóa đơn.</div>
    </div>
  );
}

/** Thân phiếu TỔNG KẾT HÔM NAY — thu ngân in cuối ca để giao tiền. */
export function PosSummaryBody({ summary, store, scopeLabel }: { summary: PosDaySummary; store: PosStore; scopeLabel: string }) {
  const rows: [string, string][] = [
    ["Số hóa đơn", money(summary.saleCount)],
    ["Doanh thu bán hàng", money(summary.revenue)],
    ...(summary.returns.count > 0
      ? ([[`Khách trả hàng (${money(summary.returns.count)} phiếu)`, `−${money(summary.returns.goodsValue)}`]] as [string, string][])
      : []),
    ["Trong đó khách ghi nợ", money(summary.debt)],
    ["Chuyển khoản thực nhận", money(summary.transfer)],
    ["Trong tiền thu có tiền thu nợ", money(summary.collected)],
  ];
  return (
    <div className="pos-receipt">
      <StoreHead store={store} />
      <div className="c title">TỔNG KẾT BÁN TẠI QUẦY</div>
      <div className="c small">
        Ngày {new Date(summary.from).toLocaleDateString("vi-VN")} · in lúc{" "}
        {new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}
      </div>
      <div className="c small">{scopeLabel}</div>
      <hr className="rule" />
      {rows.map(([label, value]) => (
        <div className="row" key={label}>
          <span>{label}</span>
          <span>{value}</span>
        </div>
      ))}
      <div className="row total">
        <span>TIỀN MẶT THU ĐƯỢC</span>
        <span>{money(summary.cash)} đ</span>
      </div>
      {summary.cancelledCount > 0 && (
        <>
          <hr className="rule" />
          <div className="b">Hóa đơn đã hủy: {money(summary.cancelledCount)}</div>
          {summary.cancelled.map((c) => (
            <div className="item" key={c.orderId}>
              <div className="row">
                <span>{c.code}</span>
                <span>{money(c.total)}</span>
              </div>
              <div className="small">Lý do: {c.cancelReason ?? "—"}</div>
            </div>
          ))}
          {summary.cancelledCount > summary.cancelled.length && (
            <div className="small">… và {money(summary.cancelledCount - summary.cancelled.length)} hóa đơn hủy khác (xem ở Lịch sử).</div>
          )}
        </>
      )}
      <hr className="rule" />
      <div className="row small">
        <span>Người giao</span>
        <span>Người nhận</span>
      </div>
      <div style={{ height: "14mm" }} />
    </div>
  );
}

/** Thân PHIẾU TRẢ HÀNG (lát 3): khách và người lập cùng ký — chứng từ cho tiền đi RA khỏi két. */
export function PosReturnBody({ ret, sale, store }: { ret: PosReturn; sale: PosSale; store: PosStore }) {
  const refund = ret.refundCash + ret.refundTransfer;
  return (
    <div className="pos-receipt">
      <StoreHead store={store} />
      <div className="c title">PHIẾU TRẢ HÀNG</div>
      <div className="c small">
        Số: {ret.code} · {formatDateTime(ret.createdAt)}
      </div>
      <div className="c small">Theo hóa đơn {sale.code}</div>
      <hr className="rule" />
      {ret.createdByName && (
        <div className="row">
          <span>Người lập</span>
          <span>{ret.createdByName}</span>
        </div>
      )}
      <div className="row">
        <span>Khách hàng</span>
        <span>{sale.customerName ? [sale.customerName, sale.customerPhone].filter(Boolean).join(" · ") : "Khách lẻ"}</span>
      </div>
      <hr className="rule" />
      {ret.lines.map((l) => (
        <div className="item" key={l.orderItemId}>
          <div className="item-name">{l.name}</div>
          <div className="row">
            <span>Trả {money(l.quantity)}</span>
            <span>{money(l.amount)}</span>
          </div>
        </div>
      ))}
      <hr className="rule" />
      <div className="row">
        <span>Giá trị hàng trả ({money(ret.totalQuantity)} món)</span>
        <span>{money(ret.goodsValue)}</span>
      </div>
      {ret.debtReduced > 0 && (
        <div className="row">
          <span>Trừ vào nợ của hóa đơn</span>
          <span>−{money(ret.debtReduced)}</span>
        </div>
      )}
      {ret.notRefunded > 0 && (
        <div className="row">
          <span>Nợ đã điều chỉnh giảm trước đó</span>
          <span>−{money(ret.notRefunded)}</span>
        </div>
      )}
      <div className="row total">
        <span>TRẢ LẠI KHÁCH</span>
        <span>{money(refund)} đ</span>
      </div>
      {refund > 0 && (
        <div className="row">
          <span>Hình thức</span>
          <span>{ret.refundTransfer > 0 ? "Chuyển khoản" : "Tiền mặt"}</span>
        </div>
      )}
      <div className="small">Lý do: {ret.reason}</div>
      <hr className="rule" />
      <div className="row small">
        <span>Khách hàng</span>
        <span>Người lập</span>
      </div>
      <div style={{ height: "14mm" }} />
    </div>
  );
}

/** Thân PHIẾU KẾT CA (lát 3): số đã chốt lúc kết ca, in lại bao nhiêu lần cũng y nguyên. */
export function PosShiftBody({ shift, store }: { shift: PosShift; store: PosStore }) {
  const diff = shift.difference ?? 0;
  const rows: [string, string][] = [
    ["Tiền đầu ca", money(shift.openingCash)],
    ["Thu tiền mặt (bán + thu nợ)", money(shift.cashIn)],
    // Không có tiền trả lại / lấy ra thì bỏ dòng — phiếu không in "−0".
    ...(shift.cashRefund > 0 ? ([["Trả lại khách bằng tiền mặt", `−${money(shift.cashRefund)}`]] as [string, string][]) : []),
    ...(shift.cashOut > 0 ? ([["Lấy ra khỏi két trong ca", `−${money(shift.cashOut)}`]] as [string, string][]) : []),
  ];
  return (
    <div className="pos-receipt">
      <StoreHead store={store} />
      <div className="c title">PHIẾU KẾT CA</div>
      <div className="c small">{shift.cashierName ?? "Người bán"}</div>
      <div className="c small">
        {formatDateTime(shift.openedAt)} → {shift.closedAt ? formatDateTime(shift.closedAt) : "đang mở"}
      </div>
      <hr className="rule" />
      {rows.map(([label, value]) => (
        <div className="row" key={label}>
          <span>{label}</span>
          <span>{value}</span>
        </div>
      ))}
      <div className="row b">
        <span>Tiền mặt theo sổ</span>
        <span>{money(shift.expectedCash)}</span>
      </div>
      {shift.countedCash !== null && (
        <>
          <div className="row total">
            <span>TIỀN ĐẾM ĐƯỢC</span>
            <span>{money(shift.countedCash)} đ</span>
          </div>
          <div className="row b">
            <span>{diff === 0 ? "Khớp sổ" : diff > 0 ? "Thừa so với sổ" : "Thiếu so với sổ"}</span>
            <span>{money(Math.abs(diff))}</span>
          </div>
        </>
      )}
      <hr className="rule" />
      <div className="row">
        <span>Số hóa đơn trong ca</span>
        <span>{money(shift.saleCount)}</span>
      </div>
      <div className="row">
        <span>Chuyển khoản trong ca</span>
        <span>{money(shift.transferNet)}</span>
      </div>
      {shift.note && <div className="small">Ghi chú: {shift.note}</div>}
      {shift.closedByName && shift.closedByName !== shift.cashierName && <div className="small">Người kết ca: {shift.closedByName}</div>}
      <hr className="rule" />
      <div className="row small">
        <span>Người giao</span>
        <span>Người nhận</span>
      </div>
      <div style={{ height: "14mm" }} />
    </div>
  );
}

/** Một lượt in: `n` tăng mỗi lần bấm In (in lại cùng một phiếu vẫn mở hộp in). */
export interface PosPrintJob {
  n: number;
  content: React.ReactNode;
}

/**
 * Khối in gắn dưới <body>. Có `job` → vẽ nội dung, chờ trình duyệt dựng xong (mã QR là SVG) rồi mở hộp in; hộp in
 * đóng thì báo `onDone` để màn gỡ khối. Trình duyệt không bắn `afterprint` (rất cũ) thì khối tự gỡ sau 60 giây.
 */
export function PosPrintPortal({ job, paper, onDone }: { job: PosPrintJob | null; paper: PosPaper; onDone: () => void }) {
  const done = React.useRef(onDone);
  React.useEffect(() => {
    done.current = onDone;
  });
  const n = job?.n ?? null;
  React.useEffect(() => {
    if (n === null) return;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      done.current();
    };
    window.addEventListener("afterprint", finish);
    const fallback = window.setTimeout(finish, 60_000);
    // Hai nhịp vẽ: nhịp một React gắn khối vào trang, nhịp hai trình duyệt tính xong bố cục.
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => window.print());
    });
    return () => {
      window.removeEventListener("afterprint", finish);
      window.clearTimeout(fallback);
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [n]);

  if (!job || typeof document === "undefined") return null;
  return createPortal(
    <div className="pos-print-root" data-paper={paper} data-testid="pos-print-root">
      <style>{paperCss(paper)}</style>
      {job.content}
    </div>,
    document.body
  );
}
