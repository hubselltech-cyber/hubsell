"use client";

import * as React from "react";
import Link from "next/link";
import { PlugZap, X } from "lucide-react";

/**
 * DẢI MỜI NỐI SÀN cho shop CHỈ BÁN TẠI QUẦY (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 22).
 *
 * Shop chưa nối sàn nào nhưng đã bật Bán tại quầy thì app mở bình thường (Tổng kho, Lãi/Lỗ, Nhân viên… đều cần
 * cho một cửa hàng) — màn chặn "kết nối gian hàng" toàn trang không còn hiện. Lời nhắc nối sàn (anh Trung chốt R22:
 * "vẫn giữ màn nhắc") chuyển thành dải này: thấy ở đầu mọi trang, không chắn việc, và gạt đi là THÔI HẲN trên máy
 * này (luật "Bỏ qua là không hiện lại").
 */
const DISMISS_PREFIX = "hubsell-pos-only-band-dismissed:";

export function PosOnlyShopBand({ userId }: { userId: string }) {
  // Chưa đọc được localStorage (lượt vẽ đầu) thì coi như đã gạt — tránh dải nháy lên rồi biến mất.
  const [dismissed, setDismissed] = React.useState(true);
  React.useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISS_PREFIX + userId) === "1");
    } catch {
      setDismissed(false);
    }
  }, [userId]);

  if (dismissed) return null;

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_PREFIX + userId, "1");
    } catch {
      // không nhớ được thì lần tải trang sau dải hiện lại — chấp nhận
    }
  }

  return (
    // Chữ sky-800, KHÔNG sky-900: bảng màu tối ở globals.css chỉ lật gương tới sky-800 — sky-900 giữ nguyên màu
    // đậm nên trên nền sky-50 đã lật (xanh đậm) dải gần như không đọc được (soi 04/12/2026).
    <div className="flex items-center gap-3 border-b bg-sky-50 px-4 py-2 text-sm text-sky-800 md:px-6">
      <PlugZap className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        Shop đang chỉ bán tại cửa hàng. Bán thêm trên Shopee, Lazada, TikTok Shop?{" "}
        <Link href="/channels" className="font-medium underline underline-offset-4">
          Kết nối gian hàng
        </Link>{" "}
        để đơn sàn và tồn kho về chung một nơi.
      </p>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Không nhắc nữa"
        title="Không nhắc nữa"
        className="shrink-0 rounded-md p-1 text-sky-800/70 hover:bg-sky-100 hover:text-sky-800"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
