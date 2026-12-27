// ============================================================
// MẶT TIỀN CỦA TIẾN TRÌNH (27/12/2026, lát S8 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md — tầng 5 "tiến trình riêng").
//
// Cùng một bản dựng, cùng database. Biến APP_SURFACE quyết định tiến trình web này phục vụ những đường dẫn nào:
//   (trống) / all  mọi đường dẫn — đúng như trước lát này. Máy web chính của Hubsell luôn chạy chế độ này.
//   packing        CHỈ đường của Hubsell Packing + phần lõi mọi sản phẩm cần (đăng nhập, gói, thông báo, nhân viên, hỗ
//                  trợ, trang công khai, /health). Mọi đường khác trả 404 trước khi chạm bước xác thực hay database.
//
// Dùng khi số đo chạm mốc tách tầng (mục 8 của bản thiết kế): dựng một dịch vụ web thứ hai trên Render với
// APP_SURFACE=packing + HUBSELL_ROLE=web, trỏ địa chỉ API của Packing (PACKING_PUBLIC_API_URL) sang nó. Từ đó tải của
// Packing nằm ở tiến trình riêng; máy web chính vẫn nhận đường của Packing cho máy khách bản cũ.
// HÔM NAY CHƯA có dịch vụ nào chạy chế độ "packing" — tệp này chỉ dọn sẵn đường, có test.
//
// Phân loại đường dẫn dùng đúng bảng nhóm lưu lượng ở config/products.ts (một nguồn với bảng điểm).
// Webhook (sàn, cổng thanh toán) KHÔNG thuộc mặt tiền Packing: địa chỉ webhook khai với đối tác là máy web chính.
// ============================================================

import type { NextFunction, Request, Response } from "express";

import { trafficGroupOf, type TrafficGroup } from "../config/products";

export type AppSurface = "all" | "packing";

export function appSurface(env: NodeJS.ProcessEnv = process.env): AppSurface {
  return (env.APP_SURFACE ?? "").trim().toLowerCase() === "packing" ? "packing" : "all";
}

const SURFACE_GROUPS: Record<Exclude<AppSurface, "all">, readonly TrafficGroup[]> = {
  packing: ["packing", "core"],
};

/** true = tiến trình ở mặt tiền `surface` phục vụ đường dẫn này. */
export function surfaceAllows(surface: AppSurface, path: string): boolean {
  return surface === "all" || SURFACE_GROUPS[surface].includes(trafficGroupOf(path));
}

/** Chặn đường dẫn ngoài mặt tiền. Ở chế độ "all" trả về middleware đi thẳng. Đọc biến một lần lúc dựng app. */
export function createSurfaceGuard(env: NodeJS.ProcessEnv = process.env) {
  const surface = appSurface(env);
  return function surfaceGuard(req: Request, res: Response, next: NextFunction): void {
    if (surface === "all" || surfaceAllows(surface, req.originalUrl || req.url)) {
      next();
      return;
    }
    res.status(404).json({ error: "Không tìm thấy đường dẫn (route)", code: "WRONG_SURFACE" });
  };
}
