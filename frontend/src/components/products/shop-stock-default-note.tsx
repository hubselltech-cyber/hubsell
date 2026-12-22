import Link from "next/link";

import { formatNumber } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * DÒNG NHẮC "MẶC ĐỊNH CẢ SHOP" trong hộp cài cảnh báo / tồn an toàn ở Tổng kho (22/12/2026).
 *
 * Khách báo: sản phẩm MỚI TẠO tự có cảnh báo sắp hết và "Có thể bán = 0", phải chọn lại từng sản phẩm để cài lại.
 * Gốc: SKU chưa cài riêng thì ăn theo hai số mặc định cả shop — mà hai số đó chỉ sửa được trong hộp "Đồng bộ tồn
 * theo gian" ở trang Sản phẩm trên sàn, đứng ở Tổng kho không có gì chỉ tới. Dòng này nói ra số đang áp, nói rõ nó
 * áp cho cả sản phẩm tạo sau, và dẫn thẳng tới chỗ đổi. Mặc định đang tắt cả hai thì không hiện gì.
 */
export function ShopStockDefaultNote({
  shopDefaults,
  className,
}: {
  shopDefaults: { safetyStock: number; lowStock: number };
  className?: string;
}) {
  const { safetyStock, lowStock } = shopDefaults;
  if (safetyStock <= 0 && lowStock <= 0) return null;
  const parts = [
    lowStock > 0 ? `cảnh báo khi còn ≤ ${formatNumber(lowStock)}` : null,
    safetyStock > 0 ? `tồn an toàn ${formatNumber(safetyStock)}` : null,
  ].filter(Boolean);
  return (
    <p className={cn(TEXT_SUB, "rounded-md border bg-muted/40 px-3 py-2", className)}>
      Mặc định cả shop: {parts.join(", ")}. Số này áp cho mọi SKU chưa cài riêng, kể cả sản phẩm tạo sau này.{" "}
      <Link href="/products/marketplace?sync=1" className="whitespace-nowrap font-medium text-primary hover:underline">
        Đổi mặc định
      </Link>
    </p>
  );
}
