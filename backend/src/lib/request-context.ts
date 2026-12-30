// ============================================================
// NGỮ CẢNH CỦA REQUEST đi theo chuỗi async (30/12/2026, lát C4 / C5 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md mục 17).
//
// Tầng gọi database (lib/db-budget.ts) cần biết "câu này của shop nào, từ đường dẫn nào" mà không phải thêm tham số
// vào hàng trăm hàm. `requireAuth` mở ngữ cảnh ngay khi biết chủ shop; mọi thứ chạy sau đó trong cùng request (kể cả
// sau khi chờ ở cổng theo shop) đọc lại được. Câu chạy ngoài request (webhook, worker, lượt nền) không có ngữ cảnh.
//
// Tệp thuần: chỉ AsyncLocalStorage. Đây là dữ liệu CỦA MỘT REQUEST, không phải trạng thái của tiến trình.
// ============================================================

import { AsyncLocalStorage } from "async_hooks";

export interface RequestContext {
  /** Khóa chia ngân sách: mã chủ shop (nhân viên dùng chung với chủ). */
  ownerKey: string;
  /** Đường dẫn không kèm tham số — để dòng đo nói được câu chậm thuộc màn nào. */
  path: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Chạy `fn` (và mọi việc async nó khởi động) trong ngữ cảnh `ctx`. */
export function runInRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/** Ngữ cảnh của request đang chạy; undefined = không ở trong request có đăng nhập. */
export function currentRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/**
 * Chạy `fn` NGOÀI ngữ cảnh request. Dùng cho việc DÙNG CHUNG giữa nhiều shop mà tình cờ được một request khởi động
 * (nạp lười một bộ đệm chung, lượt gộp ghi của nhiều request): không thoát ra thì các câu database của việc đó bị tính
 * vào ngân sách của shop khởi động nó, và shop khác đang chờ cùng kết quả sẽ chờ theo hàng của shop đó.
 */
export function runOutsideRequestContext<T>(fn: () => T): T {
  return storage.exit(fn);
}
