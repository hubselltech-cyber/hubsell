// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — WORKER LÊN LỊCH (23/12/2026, docs/FLASH-SALE-TU-DONG.md)
//
// Lõi ở services/flash-sale/run.ts. Worker chỉ lo lịch, theo khuôn "vé theo gian":
//   · Một dòng flash_sale_channels / gian, cột nextRunAt (có chỉ mục) = lượt kế. Mỗi nhịp hỏi: nhặt tối
//     đa CLAIM_BATCH dòng tới hạn, chạy song song tối đa `concurrency` gian.
//   · Giành lượt bằng UPDATE có điều kiện (đẩy nextRunAt ra CLAIM_MS) → hai tiến trình worker không
//     chạy trùng một gian; tiến trình chết giữa chừng thì CLAIM_MS sau lượt tự chạy lại.
//   · Một lượt xong tự hẹn lượt kế (mốc đưa lên sàn kế tiếp / cuối đợt đang chạy).
// KHÔNG đẩy mỗi khung mỗi gian một việc vào hàng đợi (khảo sát mục 9), KHÔNG dùng pg-boss (một lượt có
// chờ sàn vài chục giây).
//
// LÀN RIÊNG, CÓ TRẦN — để một trục trặc của Flash Sale không lan sang phần còn lại của app:
//   · số gian chạy cùng lúc có trần (FLASH_SALE_CONCURRENCY) → không bao giờ chiếm quá ngần ấy kết nối
//     database / lệnh sàn cùng lúc, dù có bao nhiêu gian tới hạn;
//   · lệnh sàn đi qua cổng có trần riêng (integrations/shopee/flash-sale-api.ts) → không ăn lượt gọi của
//     đồng bộ đơn và đẩy tồn;
//   · lỗi của một gian nằm lại ở dòng của gian đó; vòng hỏi lỗi thì nhịp sau chạy lại;
//   · tắt hẳn bằng một biến: FLASH_SALE_OFF=1 (không cần deploy lại mã).
// Gian tới hạn nhiều hơn sức chạy thì các gian sau TRỄ; đợt nào trễ quá giờ thì bị bỏ (mất một khung
// không hại gì) — không dồn, không xếp hàng vô hạn.
// Gửi lệnh ghi thật hay chạy thử: theo từng sàn (run.ts › flashSaleMode); FLASH_SALE_MODE=shadow ép mọi sàn chạy thử.
// ============================================================

import { prisma } from "../lib/prisma";
import { flashSaleMode, runFlashSaleForChannel } from "../services/flash-sale/run";

/** Đợt được đưa lên sàn sát giờ chạy (5–10 phút) nên nhịp hỏi phải ngắn. */
const POLL_MS = 15 * 1000;
const FIRST_RUN_DELAY_MS = 75 * 1000;
const CLAIM_BATCH = 100;
/** Giành lượt = đẩy lịch ra 5 phút; một lượt bình thường xong trong dưới một phút. */
const CLAIM_MS = 5 * 60 * 1000;

let started = false;
let running = false;
let concurrency = 20;

export function startFlashSaleWorker(): void {
  if (started) return;
  started = true;
  if (process.env.FLASH_SALE_OFF === "1") {
    console.log("[Flash-sale] TẮT (FLASH_SALE_OFF=1)");
    return;
  }
  concurrency = Math.max(1, Math.min(100, Number(process.env.FLASH_SALE_CONCURRENCY) || 20));
  setTimeout(() => void runFlashSaleCycle(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void runFlashSaleCycle(), POLL_MS).unref();
  console.log(
    `[Flash-sale] BẬT — ${["SHOPEE", "TIKTOK"].map((p) => `${p}: ${flashSaleMode(p) === "live" ? "GỬI SÀN THẬT" : "chạy thử"}`).join(", ")}; hỏi mỗi ${POLL_MS / 1000}s, ${concurrency} gian song song`
  );
}

async function runOne(channelId: string, nextRunAt: Date): Promise<void> {
  const now = new Date();
  const claimed = await prisma.flashSaleChannel.updateMany({
    where: { channelId, nextRunAt },
    data: { nextRunAt: new Date(now.getTime() + CLAIM_MS) },
  });
  if (claimed.count === 0) return;
  const r = await runFlashSaleForChannel(channelId, now);
  if (r.created > 0 || r.error) {
    console.log(`[Flash-sale] gian ${channelId}: ${r.status}, tạo ${r.created}, bỏ ${r.skipped}${r.error ? ` — ${r.error}` : ""}`);
  }
}

/** Một nhịp hỏi. Export để chạy tay / test. Trả số gian tới hạn đã nhặt. */
export async function runFlashSaleCycle(): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    const due = await prisma.flashSaleChannel.findMany({
      where: { nextRunAt: { lte: new Date() } },
      orderBy: { nextRunAt: "asc" },
      take: CLAIM_BATCH,
      select: { channelId: true, nextRunAt: true },
    });
    for (let i = 0; i < due.length; i += concurrency) {
      await Promise.all(due.slice(i, i + concurrency).map((d) => runOne(d.channelId, d.nextRunAt!).catch(() => {})));
    }
    return due.length;
  } catch (e) {
    console.error("[Flash-sale] nhịp hỏi lỗi:", e instanceof Error ? e.message : e);
    return 0;
  } finally {
    running = false;
  }
}
