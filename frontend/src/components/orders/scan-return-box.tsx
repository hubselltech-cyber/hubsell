"use client";

import * as React from "react";
import { toast } from "sonner";

import { ScanCodeBox } from "@/components/shared/scan-code-box";
import { ApiError, lookupOrderByCode, type Order } from "@/lib/api";
import { RescueAborted, RescueTimedOut, rescueWaitMs, waitForRescue } from "@/lib/scan-rescue";

/** Câu báo kết quả tra lại ở lại trên màn bấy lâu — cùng số với thông báo nhập kho của trang Đơn hoàn. */
const RESULT_TOAST_MS = 8000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Ô QUÉT MÃ HÀNG HOÀN — vỏ mỏng quanh ScanCodeBox dùng chung (01/11/2026 tách
 * ra để màn Đóng gói dùng lại; hành vi giữ nguyên): quét → tra đơn qua
 * GET /api/orders/lookup → onFound(order).
 *
 * MÃ CHƯA CÓ TRONG HỆ THỐNG (29/12/2026, lát 4b docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md mục 13.8): máy chủ trả lời
 * ngay và nhờ worker hỏi lại sàn ở nền. Ô quét KHÔNG đứng chờ — mã kế trong hàng chờ chạy tiếp; mã đang chờ có một
 * thông báo riêng ở góc màn, có kết quả thì thông báo đó đổi thành "đã thấy đơn" (và đơn được nhận như khi quét
 * trúng) hoặc câu trả lời dứt khoát của máy chủ. Trước đó ô quét treo 1–2 phút cho mỗi mã lạ.
 */
export function ScanReturnBox({
  onFound,
  disabled,
  compact,
}: {
  /** Trả Promise thì ô quét chờ xong mới chạy mã kế trong hàng chờ. */
  onFound: (order: Order) => void | Promise<void>;
  disabled?: boolean;
  /** Bản gọn một dòng cho thanh công cụ — xem ScanCodeBox. */
  compact?: boolean;
}) {
  // Lượt chờ ở nền luôn gọi onFound MỚI NHẤT (trang cha đổi hàm giữa chừng vẫn đúng).
  const onFoundRef = React.useRef(onFound);
  React.useEffect(() => {
    onFoundRef.current = onFound;
  }, [onFound]);
  /** Các mã đang chờ Hubsell hỏi lại sàn — quét lại đúng mã đó thì không mở thêm lượt chờ thứ hai. */
  const waitingRef = React.useRef(new Set<string>());
  const aliveRef = React.useRef(true);
  React.useEffect(() => {
    aliveRef.current = true;
    const waiting = waitingRef.current;
    return () => {
      // Rời trang: thôi hỏi lại, gỡ các thông báo "đang hỏi sàn" còn treo.
      aliveRef.current = false;
      for (const code of waiting) toast.dismiss(rescueToastId(code));
    };
  }, []);

  /** Chờ ở nền cho MỘT mã: hỏi lại máy chủ theo nhịp tới khi có câu trả lời dứt khoát. */
  const rescue = React.useCallback(async (code: string, firstWaitMs: number) => {
    const id = rescueToastId(code);
    waitingRef.current.add(code);
    toast.loading(`Chưa thấy đơn có mã ${code}. Hubsell đang hỏi lại sàn, cứ quét tiếp kiện khác.`, { id });
    try {
      const res = await waitForRescue({
        recheck: () => lookupOrderByCode(code, { recheck: true }),
        firstWaitMs,
        sleep,
        aborted: () => !aliveRef.current,
      });
      toast.success(`Đã thấy đơn ${res.order.orderCode} của mã ${code}`, { id, duration: RESULT_TOAST_MS });
      await onFoundRef.current(res.order);
    } catch (err) {
      if (err instanceof RescueAborted) {
        toast.dismiss(id);
        return;
      }
      toast.error(
        err instanceof ApiError || err instanceof RescueTimedOut ? err.message : `Không tra cứu được mã ${code}`,
        { id, duration: RESULT_TOAST_MS }
      );
    } finally {
      waitingRef.current.delete(code);
    }
  }, []);

  const onScan = React.useCallback(
    async (code: string) => {
      if (waitingRef.current.has(code)) {
        toast.info(`Mã ${code} đang được hỏi lại sàn, chưa cần quét lại`);
        return;
      }
      try {
        const res = await lookupOrderByCode(code);
        await onFound(res.order);
      } catch (err) {
        const waitMs = rescueWaitMs(err);
        if (waitMs !== null) {
          // Chưa phải lỗi: không chặn hàng chờ, không ghi vào dòng "Mã vừa lỗi".
          void rescue(code, waitMs);
          return;
        }
        toast.error(err instanceof ApiError ? err.message : "Không tra cứu được mã");
        throw err; // để ô quét hiện "Mã vừa lỗi" cho nhân viên nhìn lại
      }
    },
    [onFound, rescue]
  );
  return (
    <ScanCodeBox
      onScan={onScan}
      disabled={disabled}
      compact={compact}
      grabTyping
      placeholder={compact ? "Quét mã để nhận hàng hoàn…" : undefined}
      ariaLabel="Quét mã vận đơn hàng hoàn"
      hint="Máy quét barcode/2D hoạt động như bàn phím — bắn xong là tự tra, không cần bấm gì thêm. Ô nhập tự lấy lại tiêu điểm để quét liên tục cả xấp. Mã chưa có trong hệ thống thì Hubsell hỏi lại sàn ở nền: cứ quét tiếp kiện khác, có kết quả sẽ báo ở góc màn hình."
    />
  );
}

function rescueToastId(code: string): string {
  return `scan-rescue-${code}`;
}
