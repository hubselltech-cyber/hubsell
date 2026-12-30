/**
 * PREFETCH KHI HOVER LINK SIDEBAR — Tầng 1 kế hoạch UI đẳng cấp.
 *
 * Rê chuột lên một mục menu là nạp sẵn dữ liệu NHẸ của trang đó vào cache React Query.
 *
 * ⛔ KHÔNG TẢI TRƯỚC ĐƯỜNG NẶNG (30/12/2026, lát A6 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md mục 17).
 * Bản đầu tải trước cả báo cáo: rê chuột dọc menu Tài chính là máy chủ chạy Báo cáo dòng tiền hai kỳ, Lãi/Lỗ, Kiểm
 * toán phí sàn hai lượt… dù khách chưa bấm vào trang nào. Mỗi báo cáo đọc theo lịch sử đơn của shop, và 30 giây sau
 * rê lại là chạy lại. Sáng 30/12/2026 ba cú nghẽn đều có một shop lớn kéo về chùm báo cáo đúng bộ tham số mặc định
 * này. Luật (nguyên tắc 9 của mô hình lớn — đường đọc của khách có ngân sách): chỉ tải trước thứ mà máy chủ KHÔNG
 * xếp vào lớp nặng. "Nặng" có đúng một định nghĩa: `classifyRequest` ở backend/src/config/request-lanes.ts; test
 * `__tests__/prefetch-fence.test.ts` chạy từng mục dưới đây và đỏ nếu có lượt gọi nào thuộc lớp đó.
 * Trang báo cáo vì vậy hiện "đang tải" khi bấm vào — đúng bằng thời gian máy chủ tính, không còn tính thừa.
 *
 * Nguyên tắc sống còn: bộ (queryKey, tham số) ở đây phải sinh ra GIỐNG HỆT
 * state khởi tạo của trang đích — key lệch một trường là prefetch thành công mà trang vẫn tải lại từ đầu.
 * Vì vậy key luôn build qua lib/query-keys.ts và tham số chép đúng giá trị khởi tạo của trang.
 *
 * An toàn quyền: handler chỉ gắn lên các Link ĐÃ qua lọc quyền của sidebar,
 * nên không bao giờ prefetch trang người dùng không thấy; lỡ backend vẫn trả
 * 403 thì prefetchQuery nuốt lỗi — không toast, không đổi UI.
 */

import type { QueryClient } from "@tanstack/react-query";

import { fetchChannels, fetchMySubscription, fetchProducts } from "./api";
import { qk } from "./query-keys";

/** Phần của QueryClient mà tải trước dùng — để test thay bằng bản ghi lại lượt gọi. */
export type PrefetchClient = Pick<QueryClient, "prefetchQuery">;

/** Danh sách gian hàng nuôi ChannelFilter — trang báo cáo nào cũng cần; đọc bảng nhỏ theo chủ shop. */
function prefetchChannels(qc: PrefetchClient) {
  qc.prefetchQuery({
    queryKey: qk.channels(),
    queryFn: () => fetchChannels(),
    staleTime: 5 * 60_000, // khớp staleTime trong ChannelFilter
  });
}

/**
 * Mỗi mục: đường dẫn trên menu → những thứ NHẸ nạp sẵn. Trang báo cáo / danh sách đơn chỉ nạp sẵn bộ lọc gian hàng;
 * số liệu của trang tải khi khách mở trang. Xuất ra để test rào đi hết từng mục.
 */
export const PREFETCHERS: Record<string, (qc: PrefetchClient) => void> = {
  "/": prefetchChannels,
  "/orders": prefetchChannels,
  "/finance/analytics": prefetchChannels,
  "/finance/fee-audit": prefetchChannels,
  "/warehouse/returns": prefetchChannels,

  "/products": (qc) => {
    // PAGE_SIZE = 10 của hub Hàng hóa (app/products/page.tsx)
    qc.prefetchQuery({
      queryKey: qk.products({ page: 1, pageSize: 10, search: "" }),
      queryFn: () => fetchProducts({ page: 1, pageSize: 10, search: "" }),
    });
  },

  "/settings/plan": (qc) => {
    // Cùng key với banner trần gói trong AppShell — thường đã ấm sẵn cache.
    qc.prefetchQuery({
      queryKey: qk.mySubscription(),
      queryFn: fetchMySubscription,
      staleTime: 60_000,
    });
  },
};

/**
 * Gọi từ onMouseEnter/onFocus của Link sidebar. Trang chưa có prefetcher thì
 * lặng lẽ bỏ qua; staleTime mặc định 30s tự chặn việc rê chuột nhiều lần bắn
 * request lặp.
 */
export function prefetchRoute(qc: PrefetchClient, href: string) {
  PREFETCHERS[href]?.(qc);
}
