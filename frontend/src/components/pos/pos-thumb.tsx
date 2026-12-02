"use client";

import * as React from "react";
import { ImageIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Ảnh sản phẩm ở màn Bán tại quầy. Link ảnh sàn hết hạn (sàn đổi CDN) hoặc sản phẩm chưa có ảnh → ô biểu tượng,
 * không bao giờ hiện khung ảnh vỡ. Cỡ do nơi dùng quyết qua `className` (vd "size-10", "aspect-square w-full").
 */
export function PosThumb({ src, alt, className }: { src: string | null; alt: string; className?: string }) {
  const [broken, setBroken] = React.useState(false);
  // Thẻ lưới được dùng lại cho món khác khi cuộn / tìm → ảnh mới phải được thử lại.
  React.useEffect(() => setBroken(false), [src]);
  if (src && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setBroken(true)}
        className={cn("shrink-0 rounded-md bg-muted object-cover", className)}
      />
    );
  }
  return (
    <div className={cn("flex shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground", className)} aria-hidden>
      <ImageIcon className="size-1/3 max-h-8 max-w-8 min-h-4 min-w-4" />
    </div>
  );
}
