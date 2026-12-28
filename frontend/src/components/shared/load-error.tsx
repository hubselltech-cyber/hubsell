"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * BÁO "CHƯA TẢI ĐƯỢC" — dùng chung cho mọi màn danh sách / báo cáo (28/12/2026, tầng C của
 * docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md, phần rà màn khi máy chủ trả 503).
 *
 * Vì sao có: nhiều màn chỉ có hai trạng thái "đang tải" và "không có dữ liệu". Lượt tải HỎNG (máy chủ bận, mất mạng)
 * rơi vào nhánh thứ hai, nên khách đọc thấy "Chưa có khoản thu/chi nào" hay "Không có đơn hàng nào khớp bộ lọc" trong
 * khi dữ liệu vẫn còn nguyên — có màn (Chi phí) còn khiến khách nhập lại lần nữa. Luật: lượt tải hỏng thì KHÔNG được
 * vẽ câu "không có…"; vẽ một trong hai khối dưới đây.
 *
 * `message` lấy thẳng từ `useApiQuery().error` (câu tiếng Việt máy chủ gửi, hoặc câu "máy chủ đang bận…").
 * Màu: họ amber như các chỗ báo lỗi tải có sẵn (bảng công nợ, chênh phí ship); nền tối do globals.css tự đổi.
 */

interface Props {
  message: string;
  /** Tải lại lượt vừa hỏng. */
  onRetry: () => void;
  /** Đang tải lại — nút quay vòng và khóa bấm. */
  retrying?: boolean;
  className?: string;
}

/** CHƯA có gì để hiện: đứng thay cho khối "không có dữ liệu" (cùng bố cục: biểu tượng, một câu, một nút). */
export function LoadError({ message, onRetry, retrying, className }: Props) {
  return (
    <div role="alert" className={cn("px-4 py-10 text-center text-sm text-amber-700", className)}>
      <AlertTriangle className="mx-auto mb-2 size-8" />
      <p className="mx-auto max-w-lg text-balance">{message}</p>
      <div className="mt-3">
        <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={cn("size-4", retrying && "animate-spin")} />
          Thử lại
        </Button>
      </div>
    </div>
  );
}

/** Lượt tải mới hỏng nhưng trên màn CÒN số của lần tải trước: một dải mỏng đặt ngay trên số đó. */
export function StaleDataNotice({ message, onRetry, retrying, className }: Props) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700",
        className
      )}
    >
      <AlertTriangle className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        Chưa tải được số mới, màn hình đang hiện số của lần tải trước. {message}
      </p>
      <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
        <RefreshCw className={cn("size-4", retrying && "animate-spin")} />
        Thử lại
      </Button>
    </div>
  );
}
