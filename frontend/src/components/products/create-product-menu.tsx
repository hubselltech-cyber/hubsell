"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, Copy, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

interface CreateProductMenuProps {
  /** Có lá quyền operations.copy-listing thì mới hiện mục Sao chép. */
  canCopy: boolean;
  /** Mở hộp chọn MỘT sản phẩm trên gian (CopyFromChannelDialog). */
  onCopy: () => void;
  /** Mép menu bám theo nút: thanh công cụ = phải, dòng trống giữa bảng = giữa. */
  align?: "start" | "center" | "end";
}

/**
 * NÚT "TẠO SẢN PHẨM KHO" — cửa DUY NHẤT đưa hàng vào Tổng kho bằng tay (ngoài Excel):
 *   · Tạo sản phẩm mới            → /products/new
 *   · Sao chép sản phẩm từ sàn    → hộp chọn một sản phẩm trên gian, thành SKU kho độc lập
 *
 * 05/11/2026 anh Trung: nút thành MENU hai đường (docs SAO-CHEP-SAN-PHAM mục 34).
 * 05/12/2026 anh Trung: BỎ hộp "Tự khớp + tạo SKU" (tạo hàng loạt từ sàn sinh sản phẩm trùng —
 * docs QUAN-LY-KHO-TAI-CAU-TRUC mục 16); dòng trống của Tổng kho dùng lại đúng nút này.
 * ĐỪNG thêm lại đường tự tạo sản phẩm kho hàng loạt từ sàn.
 */
export function CreateProductMenu({ canCopy, onCopy, align = "end" }: CreateProductMenuProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button />}>
        <Plus className="size-4" />
        Tạo sản phẩm kho
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
      </PopoverTrigger>
      <PopoverContent align={align} className="w-72 p-1">
        <Link
          href="/products/new"
          className="flex items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted"
          onClick={() => setOpen(false)}
        >
          <Plus className="mt-0.5 size-4 shrink-0 text-slate-500" />
          <span className="min-w-0">
            <span className="block font-medium">Tạo sản phẩm mới</span>
            <span className={cn(TEXT_SUB, "block")}>Soạn từ đầu, đăng lên gian hoặc chỉ lưu vào Tổng kho.</span>
          </span>
        </Link>
        {canCopy && (
          <button
            type="button"
            className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted"
            onClick={() => {
              setOpen(false);
              onCopy();
            }}
          >
            <Copy className="mt-0.5 size-4 shrink-0 text-slate-500" />
            <span className="min-w-0">
              <span className="block font-medium">Sao chép sản phẩm từ sàn</span>
              <span className={cn(TEXT_SUB, "block")}>
                Sao chép một sản phẩm từ gian hàng trên sàn làm một sản phẩm độc lập trong Tổng kho.
              </span>
            </span>
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
