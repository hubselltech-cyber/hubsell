import * as React from "react";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// Thẻ <select> gốc của trình duyệt, style đồng bộ với shadcn/ui.
// Dùng cho các chỗ chọn nhanh (chọn sàn, chọn sản phẩm gốc khi mapping).
//
// sizeToText (19/12/2026): ô tự rộng theo ĐÚNG chuỗi này — thường là chữ của lựa chọn đang chọn — thay vì theo
// option dài nhất. Dùng khi option mang thêm chữ chỉ cần đọc lúc mở danh sách (số đơn cạnh tên hãng): ô đóng
// không phải nở theo dòng dài nhất, danh sách mở ra vẫn đủ chữ. Một nhãn ẩn cùng cỡ chữ + cùng lề giữ bề
// rộng, thẻ select phủ kín lên trên — trình duyệt tự đo, không đoán bề rộng theo font.
// Đồng bộ cỡ chữ với ô Input theo quy chuẩn hệ thống (14px từ md, không nở 16px ở 2xl nữa — xem ghi chú
// trong input.tsx).
const TEXT_SIZE = "text-base md:text-sm";

export function NativeSelect({
  className,
  children,
  sizeToText,
  ...props
}: React.ComponentProps<"select"> & { sizeToText?: string }) {
  const sized = sizeToText != null;
  return (
    <div className={cn("relative", className)}>
      {sized && (
        <span
          aria-hidden
          className={cn(TEXT_SIZE, "invisible block h-9 whitespace-nowrap border border-transparent pl-3 pr-8")}
        >
          {sizeToText}
        </span>
      )}
      <select
        className={cn(
          TEXT_SIZE,
          "h-9 w-full appearance-none rounded-lg border border-input bg-background py-1 pl-3 pr-8 shadow-xs transition-colors outline-none",
          "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50",
          "disabled:cursor-not-allowed disabled:opacity-50",
          sized && "absolute inset-0"
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}
