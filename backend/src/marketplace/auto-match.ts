// ============================================================
// TỰ KHỚP MÃ TRÙNG — phần thuần (23/12/2026). Không đụng DB.
//
// Ca khách báo 23/12: một mặt hàng đăng thành NHIỀU sản phẩm trên cùng một gian (chỉ khác tên bài đăng), mã
// SKU người bán đặt giống hệt nhau. Mã trùng trong gian thì product-sync gắn đuôi vào `channelSku` cho duy
// nhất ("BM99-5H30 (Bút bé trai, Mực Xanh) #441497173818" — sku-key.ts). Bản cũ so NGUYÊN khóa đó với mã kho
// "BM99-5H30" nên không dòng nào khớp: nút "Tự khớp mã trùng" báo 0, khách phải nối tay từng sản phẩm.
//
// Luật (vẫn CHỈ trùng mã hệt, không đoán theo tên / giá — anh Trung 22/10, 10/12):
//   1. So nguyên khóa trước (mã người bán vốn có ngoặc thì vẫn khớp đúng), không ra mới so MÃ NGƯỜI BÁN
//      (khóa đã bỏ đuôi, baseSkuOf).
//   2. Khớp chắc = mã đó trỏ đúng một SKU kho đang bán.
//   3. Cần rà = trong CÙNG MỘT sản phẩm sàn có từ 2 phân loại mang chung mã (người bán bấm "áp dụng cho tất
//      cả phân loại": 5 size chung một mã — nối hết về một SKU kho là sai size), hoặc SKU kho đang Ngừng bán.
//      Cùng mã ở NHIỀU sản phẩm sàn khác nhau thì KHÔNG phải điều đáng ngờ: đó chính là một mặt hàng đăng
//      nhiều bài, và là điều Hubsell dặn khách làm ("đặt cùng mã SKU trên sàn để Hubsell tự khớp").
// ============================================================

import { baseSkuOf } from "./sku-key";

export interface AutoMatchRow {
  id: string;
  channelId: string;
  channelSku: string;
  externalId: string | null;
}

export interface AutoMatchProduct {
  id: string;
  skuCode: string;
  isActive: boolean;
}

export interface AutoMatchHit<R extends AutoMatchRow, P extends AutoMatchProduct> {
  row: R;
  product: P;
  /** Mã người bán đã dùng để khớp (khóa nguyên, hoặc khóa đã bỏ đuôi). */
  sellerSku: string;
  /** Vì sao phải rà tay; null = khớp chắc. */
  reason: string | null;
}

const norm = (s: string) => s.trim().toUpperCase();

/** Khóa sản phẩm sàn của một dòng: gian + id sản phẩm cha (đoạn trước dấu gạch đầu của externalId). */
function listingKey(r: AutoMatchRow): string {
  const head = (r.externalId ?? "").split("-")[0];
  return `${r.channelId}:${head || r.id}`;
}

export function classifyAutoMatch<R extends AutoMatchRow, P extends AutoMatchProduct>(
  rows: R[],
  products: P[]
): { sure: AutoMatchHit<R, P>[]; review: AutoMatchHit<R, P>[]; none: number } {
  const bySku = new Map<string, P>();
  for (const p of products) {
    const k = norm(p.skuCode);
    if (k) bySku.set(k, p);
  }

  const hits: AutoMatchHit<R, P>[] = [];
  let none = 0;
  for (const row of rows) {
    const full = row.channelSku.trim();
    const base = baseSkuOf(full).trim();
    const viaFull = full ? bySku.get(norm(full)) : undefined;
    const product = viaFull ?? (base && base !== full ? bySku.get(norm(base)) : undefined);
    if (!product) {
      none++;
      continue;
    }
    hits.push({ row, product, sellerSku: viaFull ? full : base, reason: null });
  }

  // Cùng một sản phẩm sàn có ≥ 2 phân loại rơi vào cùng một SKU kho → không rõ dòng nào mới đúng.
  const perListing = new Map<string, number>();
  for (const h of hits) {
    const k = `${listingKey(h.row)}|${h.product.id}`;
    perListing.set(k, (perListing.get(k) ?? 0) + 1);
  }

  const sure: AutoMatchHit<R, P>[] = [];
  const review: AutoMatchHit<R, P>[] = [];
  for (const h of hits) {
    const dup = perListing.get(`${listingKey(h.row)}|${h.product.id}`) ?? 0;
    if (dup > 1) {
      h.reason = `Sản phẩm sàn này có ${dup} phân loại cùng mã ${h.sellerSku}`;
      review.push(h);
    } else if (h.product.isActive === false) {
      h.reason = "SKU kho đang Ngừng bán";
      review.push(h);
    } else {
      sure.push(h);
    }
  }
  return { sure, review, none };
}
