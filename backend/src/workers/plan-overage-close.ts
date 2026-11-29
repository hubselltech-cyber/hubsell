// ============================================================
// WORKER CHỐT PHÍ VƯỢT TRẦN ĐƠN — mỗi giờ chốt mọi CHU KỲ THÁNG CỦA GÓI vừa kết thúc bằng
// MỘT câu INSERT … SELECT (services/plan-overage.ts → closeCycleOverage).
//
// 29/11/2026 anh Trung chốt đếm theo chu kỳ gói (tính từ ngày khách mua) thay cho tháng
// dương lịch: mỗi khách hết chu kỳ một giờ khác nhau, nên không còn mốc "06:00 mùng 2" —
// lượt nào cũng chốt những chu kỳ đã kết thúc mà chưa có phiếu. Chu kỳ vừa hết được chốt
// trong vòng một giờ; đơn về sau lúc chốt không tính thêm (số đã chốt là cuối cùng).
// Câu chốt chỉ đếm đơn cho chu kỳ CHƯA có phiếu nên lượt thừa gần như không tốn gì, còn
// worker có ngừng vài ngày thì bật lại là tự chốt bù (nhìn lùi OVERAGE_CLOSE_LOOKBACK_DAYS).
// Hai worker chạy song song vô hại (unique + ON CONFLICT DO NOTHING; phiếu chỉ được báo
// bởi bên thật sự chèn được dòng).
// Tắt: env PLAN_OVERAGE_CLOSE_OFF=1 (đường lui — phiếu đã sinh giữ nguyên).
// Báo khách: chuông trong app (popup + dải nhắc ở web tự hiện theo phiếu). Thư cho khách
// khi có phiếu chưa làm — chờ anh chọn kênh.
// ============================================================

import { mailHq } from "../services/hq-mail";
import { notify } from "../services/notifications";
import { closeCycleOverage, cycleLabel, vnDueLabel } from "../services/plan-overage";

const FIRST_RUN_DELAY_MS = 7 * 60 * 1000;
const INTERVAL_MS = 60 * 60 * 1000;

let started = false;
let running = false;

export async function runPlanOverageClose(now: Date = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { created, open } = await closeCycleOverage(now);
    if (created === 0) return;
    console.log(`[plan-overage] Chốt ${created} chu kỳ vừa kết thúc, ${open.length} phiếu phải trả`);
    // Báo khách theo lô 20 — chuông trong app, một nút trả ở trang Gói dịch vụ.
    for (let i = 0; i < open.length; i += 20) {
      await Promise.allSettled(
        open.slice(i, i + 20).map((c) =>
          notify(c.ownerId, {
            type: "plan_quota",
            title: `Chu kỳ ${cycleLabel(c.cycleStart, c.cycleEnd)} vượt ${c.overOrders.toLocaleString("vi-VN")} đơn — ${c.amount.toLocaleString("vi-VN")} ₫`,
            body: `Gói ${c.planName}: ${c.ordersCounted.toLocaleString("vi-VN")} đơn / ${c.orderCap.toLocaleString("vi-VN")} đơn của gói. Phần vượt ${c.overOrders.toLocaleString("vi-VN")} đơn × ${c.unitPrice.toLocaleString("vi-VN")} ₫ = ${c.amount.toLocaleString("vi-VN")} ₫. Thanh toán trước ${vnDueLabel(c.dueAt)} để các tính năng nâng cao không bị tạm khóa.`,
            link: "/settings/plan",
          })
        )
      );
    }
    if (open.length > 0) {
      const total = open.reduce((s, c) => s + c.amount, 0);
      void mailHq({
        subject: `[Hubsell] Phí vượt: ${open.length} phiếu mới — ${total.toLocaleString("vi-VN")}₫`,
        html: `<p>Vừa chốt phí vượt trần đơn cho các chu kỳ gói mới kết thúc: <b>${open.length}</b> khách phải trả, tổng <b>${total.toLocaleString("vi-VN")}₫</b>. Hạn trả 1 ngày sau khi hết chu kỳ, quá hạn chưa trả thì khóa tính năng nâng cao.</p><p>Xem danh sách + Miễn / Ghi nhận ở HQ → Gói dịch vụ.</p>`,
      });
    }
  } catch (err) {
    console.error("[plan-overage] Lỗi lượt chốt:", (err as Error).message);
  } finally {
    running = false;
  }
}

export function startPlanOverageCloseWorker(): void {
  if (started) return;
  started = true;
  if (process.env.PLAN_OVERAGE_CLOSE_OFF === "1") {
    console.log("[plan-overage] TẮT chốt phí vượt (PLAN_OVERAGE_CLOSE_OFF=1)");
    return;
  }
  setTimeout(() => void runPlanOverageClose(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void runPlanOverageClose(), INTERVAL_MS).unref();
  console.log("[plan-overage] BẬT — mỗi giờ chốt phí vượt trần đơn cho các chu kỳ gói vừa kết thúc");
}
