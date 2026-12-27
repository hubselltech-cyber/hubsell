// ============================================================
// WORKER — GẮN VIDEO CŨ VÀO ĐƠN cho tài khoản vừa mở Hubsell (Hubsell Packing lát 2, 27/12/2026).
// Nghiệp vụ: services/pack-video/rematch-owner.ts. Thiết kế: kho hubsell-packing, docs/LAT-2-THIET-KE.md mục 4.
//
// Một đồng hồ nhẹ: mỗi nhịp MỘT câu hỏi "chủ shop nào tới lượt" trên bảng packing_conversions (vài dòng). Không ai tới
// lượt thì nhịp đó không làm gì thêm. Tới lượt thì quét theo lô cho từng chủ shop, lần lượt (không song song).
// Tắt: PACKING_REMATCH_OFF=1 (video cũ khi đó chỉ còn được khớp lại bởi lượt dọn 6 giờ, theo ngày 1 / 3 / 7).
// ============================================================

import { markRematchTried, ownersDueForRematch, rematchOwnerAll } from "../services/pack-video/rematch-owner";

/** Nhịp hỏi. MẶC ĐỊNH TỰ CHỌN: một phút là đủ nhanh cho khách vừa nối gian, đủ thưa để không thành tải. */
const TICK_MS = 60_000;
const FIRST_RUN_DELAY_MS = 90_000;

let started = false;
let running = false;

/** Một nhịp. Trả số chủ shop đã quét (test). Không ném. */
export async function runPackingRematchTick(): Promise<number> {
  if (running) return 0;
  running = true;
  let done = 0;
  try {
    for (const ownerId of await ownersDueForRematch()) {
      // Lỗi của MỘT chủ shop không được chặn những người sau, và không được làm người đó đứng đầu hàng mỗi phút: ghi "đã thử"
      // để họ quay lại theo nhịp thường (10 phút / 6 giờ).
      try {
        const r = await rematchOwnerAll(ownerId);
        done += 1;
        if (r.scanned > 0) {
          console.log(
            `[packing-rematch] ${ownerId}: quét ${r.scanned} video chưa có đơn · gắn được ${r.matched} · còn ${r.left}${r.wrapped ? "" : " · chưa hết vòng"}`
          );
        }
      } catch (err) {
        console.error(`[packing-rematch] ${ownerId}: lỗi, thử lại ở nhịp sau:`, (err as Error).message);
        await markRematchTried(ownerId).catch(() => undefined);
      }
    }
  } catch (err) {
    console.error("[packing-rematch] Lỗi nhịp gắn video cũ:", (err as Error).message);
  } finally {
    running = false;
  }
  return done;
}

export function startPackingRematchWorker(): void {
  if (started) return;
  started = true;
  if (process.env.PACKING_REMATCH_OFF === "1") {
    console.log("[packing-rematch] TẮT (PACKING_REMATCH_OFF=1)");
    return;
  }
  setTimeout(() => void runPackingRematchTick(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void runPackingRematchTick(), TICK_MS).unref();
  console.log("[packing-rematch] BẬT — mỗi phút hỏi chủ shop nào vừa mở Hubsell cần gắn video cũ vào đơn");
}
