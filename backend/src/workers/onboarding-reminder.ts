// ============================================================
// NHẮC KHÁCH MỚI CHƯA NỐI GIAN — thư noreply@ sau 1 ngày đăng ký
// (anh Trung 09/10/2026: khách đăng ký bằng email không có SĐT nên không gọi
// được; nhóm "đăng ký xong không nối gian" là chỗ rụng lớn nhất của phễu).
//
// Ai được nhắc: CHỦ SHOP (ownerId null) có email, không phải quản trị nền
// tảng, chưa tự xóa tài khoản, đăng ký cách đây 24–48 giờ, và CHƯA có gian
// hàng nào (kể cả gian đã ngắt / gian OFFLINE — đã từng nối là thôi nhắc).
// Mốc "1 ngày" = đúng 24 giờ sau lúc đăng ký (quét mỗi 30' nên lệch tối đa
// 30'); đăng ký ban đêm thì đợi tới 8h VN mới gửi — vẫn nằm trong cửa sổ 48h.
// Mốc 1 ngày là mặc định Hubsell anh chốt 09/10, không phải số của bên thứ ba;
// muốn thêm mốc 3 / 7 ngày chỉ cần thêm dòng trong CONNECT_MARKS.
//
// 04/12/2026 (anh Trung: màn chào cho khách CHỌN "Bán trên sàn" / "Bán tại cửa hàng"; "Chốt theo đề xuất"):
// cùng mốc, cùng vé, nhưng NỘI DUNG theo lối khách đã chọn — hàm thuần reminderFor():
//   · chưa có gian nào (chưa chọn, hoặc chọn sàn rồi bỏ dở)          → thư nhắc nối gian (như cũ);
//   · đã có gian "Cửa hàng" (chọn bán tại cửa hàng), kho CÒN TRỐNG   → thư nhắc thêm sản phẩm;
//   · đã có gian "Cửa hàng" và kho đã có sản phẩm                    → KHÔNG gửi gì (lời mời nối sàn đã có dải
//     đầu trang trong app). Thay cho luật 03/12 "shop chỉ bán quầy vẫn nhận thư nhắc nối sàn".
// Một vé cho mỗi mốc dù nội dung nào → một khách không bao giờ nhận cả hai thư ở cùng một mốc.
// Cùng ngày anh chốt thêm "chỉ áp dụng cho khách mới sau thời điểm push": luật trên chỉ cho chủ shop đăng ký TỪ
// mốc onboardingChoiceFrom() (lib/onboarding-choice.ts). Chủ shop đăng ký trước mốc mà đang trong cửa sổ nhắc
// thì theo luật cũ: thư nhắc nối gian, kể cả khi đã có gian "Cửa hàng".
//
// QUY MÔ: truy vấn khoảng ngày trên chỉ mục User.createdAt, đọc theo trang.
// CHỐNG TRÙNG bằng vé onboarding_reminders (unique chủ shop + mốc): chèn cả
// lô skipDuplicates kèm batchId rồi đọc lại theo batchId — hai tiến trình
// worker song song không gửi đôi. Gửi hỏng xóa vé, lượt sau thử lại.
//
// Chưa cấu hình SMTP → không làm gì (không giành vé oan). Tắt bằng env
// ONBOARDING_REMINDER_OFF=1.
// ============================================================

import { randomUUID } from "crypto";
import { prisma } from "../lib/prisma";
import { BUSINESS_TZ_OFFSET_MS } from "../lib/date-range";
import { isMailerConfigured } from "../lib/mailer";
import { onboardingChoiceFrom } from "../lib/onboarding-choice";
import { sendConnectReminderMail, sendStoreReminderMail } from "../services/customer-mails";
import { NOT_PACKING_OWNER } from "../services/packing/account";

const HOUR_MS = 3_600_000;
/** Các mốc nhắc sau đăng ký (giờ) — xem chú thích đầu file về căn cứ. */
export const CONNECT_MARKS = [{ kind: "connect-1", hoursAfter: 24 }] as const;
/** Quá mốc này mà vẫn chưa gửi (worker nằm, SMTP hỏng dài) thì thôi — nhắc muộn quá thành spam. */
const WINDOW_HOURS = 24;

const SEND_FROM_HOUR_VN = 8;
const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 5 * 60 * 1000;
const PAGE_SIZE = 500;
const SEND_CONCURRENCY = 5;

let started = false;
let running = false;

export function startOnboardingReminderWorker(): void {
  if (started) return;
  started = true;
  if (process.env.ONBOARDING_REMINDER_OFF === "1") {
    console.log("[Onboarding-reminder] TẮT (ONBOARDING_REMINDER_OFF=1)");
    return;
  }
  setTimeout(() => void runOnboardingReminders(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void runOnboardingReminders(), CHECK_INTERVAL_MS).unref();
  console.log(
    `[Onboarding-reminder] BẬT — nhắc nối gian sau ${CONNECT_MARKS.map((m) => m.hoursAfter).join("/")} giờ (từ ${SEND_FROM_HOUR_VN}h VN)`
  );
}

/**
 * Khoảng createdAt [from, to) của khách "đăng ký cách đây hoursAfter giờ":
 * từ (hoursAfter + WINDOW_HOURS) giờ trước tới hoursAfter giờ trước — hàm
 * thuần để test.
 */
export function signupWindow(now: Date, hoursAfter: number): { from: Date; to: Date } {
  const to = new Date(now.getTime() - hoursAfter * HOUR_MS);
  return { from: new Date(to.getTime() - WINDOW_HOURS * HOUR_MS), to };
}

interface Candidate {
  id: string;
  email: string;
  fullName: string;
}

/** Thư nào hợp với khách chưa nối sàn ở mốc nhắc: "connect" = nối gian, "store" = thêm sản phẩm, null = không gửi. */
export type ReminderMail = "connect" | "store" | null;

/** Hàm thuần — luật ở chú thích đầu tệp. `hasProducts` chỉ có nghĩa khi khách đã có gian "Cửa hàng". */
export function reminderFor(state: { hasStoreChannel: boolean; hasProducts: boolean }): ReminderMail {
  if (!state.hasStoreChannel) return "connect";
  return state.hasProducts ? null : "store";
}

/**
 * Chia một trang khách chưa nối sàn theo thư cần gửi. Hai câu hỏi theo LÔ (không hỏi từng khách): ai đã có gian
 * "Cửa hàng" (mỗi chủ shop tối đa một gian — chỉ mục Channel_userId_pos_key), và trong số đó ai đã có sản phẩm
 * (EXISTS trên chỉ mục Product.userId — không đọc sản phẩm về, shop vừa nhập vài nghìn mã cũng chỉ một dòng).
 * Chủ shop đăng ký TRƯỚC mốc `choiceFrom` không được tính là "đã chọn cửa hàng" → vào nhóm nối gian như luật cũ.
 */
export async function splitByMail<T extends { id: string }>(
  page: T[],
  choiceFrom: Date = onboardingChoiceFrom()
): Promise<{ connect: T[]; store: T[] }> {
  const storeRows = await prisma.channel.findMany({
    where: { userId: { in: page.map((c) => c.id) }, isPos: true, user: { createdAt: { gte: choiceFrom } } },
    select: { userId: true },
  });
  const storeOwners = new Set(storeRows.map((r) => r.userId));
  const stockedRows =
    storeOwners.size === 0
      ? []
      : await prisma.user.findMany({
          where: { id: { in: [...storeOwners] }, products: { some: {} } },
          select: { id: true },
        });
  const stocked = new Set(stockedRows.map((r) => r.id));
  const out: { connect: T[]; store: T[] } = { connect: [], store: [] };
  for (const c of page) {
    const mail = reminderFor({ hasStoreChannel: storeOwners.has(c.id), hasProducts: stocked.has(c.id) });
    if (mail) out[mail].push(c);
  }
  return out;
}

/** Đọc theo trang chủ shop đăng ký trong khoảng mà chưa có gian SÀN nào (gian "Cửa hàng" không tính). */
async function* candidatesIn(window: { from: Date; to: Date }): AsyncGenerator<Candidate[]> {
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.user.findMany({
      where: {
        ownerId: null,
        email: { not: null },
        isPlatformAdmin: false,
        deletedAt: null,
        createdAt: { gte: window.from, lt: window.to },
        // Gian quầy (bán tại quầy) không tính là "đã nối gian" — khách có gian quầy vẫn vào tập này, rồi
        // splitByMail quyết định nhận thư nào (04/12/2026: thư thêm sản phẩm, hoặc không thư).
        channels: { none: { isPos: false } },
        // Tài khoản Hubsell Packing chỉ quay video, không bao giờ nối gian → không nhắc nối gian / thêm sản phẩm.
        ...NOT_PACKING_OWNER,
      },
      select: { id: true, email: true, fullName: true },
      orderBy: { id: "asc" },
      take: PAGE_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (rows.length === 0) return;
    yield rows.map((r) => ({ id: r.id, email: r.email!, fullName: r.fullName }));
    if (rows.length < PAGE_SIZE) return;
    cursor = rows[rows.length - 1].id;
  }
}

/** Giành vé cho cả trang — trả về những khách mà LƯỢT NÀY giành được. */
async function claim(page: Candidate[], kind: string): Promise<Candidate[]> {
  const batchId = randomUUID();
  await prisma.onboardingReminder.createMany({
    data: page.map((c) => ({ userId: c.id, kind, batchId })),
    skipDuplicates: true,
  });
  const mine = await prisma.onboardingReminder.findMany({ where: { batchId }, select: { userId: true } });
  const won = new Set(mine.map((m) => m.userId));
  return page.filter((c) => won.has(c.id));
}

async function releaseTicket(c: Candidate, kind: string): Promise<void> {
  await prisma.onboardingReminder.deleteMany({ where: { userId: c.id, kind } }).catch(() => undefined);
}

async function mapLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  });
  await Promise.all(lanes);
}

const SENDERS = { connect: sendConnectReminderMail, store: sendStoreReminderMail } as const;

async function remindMark(
  now: Date,
  mark: (typeof CONNECT_MARKS)[number]
): Promise<{ connect: number; store: number }> {
  const sent = { connect: 0, store: 0 };
  for await (const page of candidatesIn(signupWindow(now, mark.hoursAfter))) {
    const groups = await splitByMail(page);
    for (const mail of ["connect", "store"] as const) {
      if (groups[mail].length === 0) continue;
      const won = await claim(groups[mail], mark.kind);
      await mapLimited(won, SEND_CONCURRENCY, async (c) => {
        const ok = await SENDERS[mail](c.email, { fullName: c.fullName });
        if (!ok) {
          await releaseTicket(c, mark.kind);
          return;
        }
        sent[mail] += 1;
      });
    }
  }
  return sent;
}

/** Một lượt quét. `force` bỏ điều kiện giờ gửi (test tay); chống trùng giữ nguyên. */
export async function runOnboardingReminders(force = false, now: Date = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    if (!isMailerConfigured()) return;
    const vnHour = new Date(now.getTime() + BUSINESS_TZ_OFFSET_MS).getUTCHours();
    if (!force && vnHour < SEND_FROM_HOUR_VN) return;

    for (const mark of CONNECT_MARKS) {
      const sent = await remindMark(now, mark);
      if (sent.connect > 0) console.log(`[Onboarding-reminder] Đã nhắc ${sent.connect} khách chưa nối gian (${mark.kind})`);
      if (sent.store > 0) console.log(`[Onboarding-reminder] Đã nhắc ${sent.store} khách bán tại cửa hàng chưa có sản phẩm (${mark.kind})`);
    }
  } catch (err) {
    console.error("[Onboarding-reminder] Lỗi vòng quét:", err);
  } finally {
    running = false;
  }
}
