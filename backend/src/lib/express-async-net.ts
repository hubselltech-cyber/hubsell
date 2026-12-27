// ============================================================
// LƯỚI BẮT LỖI BẤT ĐỒNG BỘ CỦA EXPRESS (27/12/2026, lát S4 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
//
// Express 4 không chờ Promise của handler: một middleware / handler `async` ném lỗi (hoặc `await` một việc bị từ
// chối) mà không tự bắt thì lỗi thành "unhandled rejection" và CẢ TIẾN TRÌNH web thoát — mọi khách của mọi sản
// phẩm rớt cùng lúc. Đã xảy ra 25/11/2026 (web tự thoát hai lần vì `requireChannel` gặp lỗi hết kết nối).
// Từng chỗ đã được bọc tay (requireAuth, requireChannel, routes/pack-videos `handle`…), nhưng một sản phẩm mới
// thêm một handler quên bọc là đủ để kéo sập Hubsell.
//
// Lưới này vá ĐÚNG MỘT chỗ của Express — nơi nó gọi từng lớp xử lý (Layer.handle_request) — để lỗi bị từ chối của
// BẤT KỲ handler nào cũng đi về trình xử lý lỗi chung (app.ts), như lỗi ném đồng bộ vẫn đi. Cùng cách với gói
// express-async-errors; tự viết để không thêm phụ thuộc và để kiểm được hai ca gói đó bỏ qua:
//   · handler đã gọi next() rồi mới bị từ chối → KHÔNG gọi next lần hai (lớp sau sẽ chạy hai lần);
//   · handler đã trả lời rồi mới bị từ chối → chỉ ghi log, trình xử lý lỗi chung không trả lời lần hai.
//
// Bật mặc định. Tắt gấp: ASYNC_ERROR_NET=off (đọc một lần lúc dựng app) — khi đó Express chạy đúng như trước.
// ============================================================

import type { NextFunction, Request, Response } from "express";

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
interface LayerProto {
  handle_request: (this: { handle: Handler }, req: Request, res: Response, next: NextFunction) => void;
  __asyncNet?: boolean;
}

export function asyncErrorNetEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.ASYNC_ERROR_NET ?? "").trim().toLowerCase() !== "off";
}

/** Chạy một handler, đưa lỗi ném đồng bộ lẫn lỗi bị từ chối về `next` — nhiều nhất MỘT lần. Xuất ra để test. */
export function runGuarded(
  fn: Handler,
  req: Request,
  res: Response,
  next: NextFunction,
  log: (line: string, err: unknown) => void = (line, err) => console.error(line, err)
): void {
  let passed = false;
  const once: NextFunction = (err?: unknown) => {
    if (passed) return;
    passed = true;
    (next as (e?: unknown) => void)(err);
  };
  try {
    const ret = fn(req, res, once);
    if (ret && typeof (ret as Promise<unknown>).then === "function") {
      (ret as Promise<unknown>).then(undefined, (err: unknown) => {
        if (passed) {
          // Đã chuyển cho lớp sau (hoặc đã báo lỗi) rồi mới bị từ chối: không còn gì để chuyển, chỉ ghi lại.
          log(`[Lưới] ${req.method} ${req.originalUrl || req.url}: handler bị từ chối SAU khi đã đi tiếp —`, err);
          return;
        }
        once(err ?? new Error("handler bị từ chối không kèm lỗi"));
      });
    }
  } catch (err) {
    once(err);
  }
}

/**
 * Gắn lưới vào Express của tiến trình này. Gọi một lần trước khi dựng app; gọi lại là vô hại.
 * Trả true nếu lưới đang gắn (kể cả đã gắn từ trước).
 */
export function installAsyncErrorNet(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!asyncErrorNetEnabled(env)) return false;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Layer = require("express/lib/router/layer") as { prototype: LayerProto };
  const proto = Layer.prototype;
  if (proto.__asyncNet) return true;
  proto.handle_request = function handleWithNet(req, res, next) {
    const fn = this.handle;
    // Lớp xử lý LỖI (bốn tham số) không phải handler thường — giữ đúng như Express.
    if (fn.length > 3) return next();
    runGuarded(fn, req, res, next);
  };
  proto.__asyncNet = true;
  return true;
}
