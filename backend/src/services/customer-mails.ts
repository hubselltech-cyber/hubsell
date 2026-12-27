// ============================================================
// THƯ TỰ ĐỘNG GỬI KHÁCH — bảng phân vai anh Trung duyệt 19/09/2026
//
//   Sự kiện                     Gửi từ      Trả lời về
//   Khách đăng ký mới           noreply     support@   (+ báo HQ)
//   Đăng ký 1 ngày chưa nối gian noreply    support@   (worker onboarding-reminder)
//   Đăng ký 1 ngày, chọn cửa hàng, kho trống noreply support@ (cùng worker, 04/12/2026)
//   Đăng ký lâu vẫn chưa nối gian noreply   support@   (script connect-reminder-once, 25/10)
//   Mật khẩu vừa được đổi       noreply     support@
//   Kích hoạt / gia hạn gói     billing     billing@
//   Hóa đơn điện tử đã phát hành billing    billing@   (kèm PDF — hq-auto-invoice.ts)
//   Sắp hết hạn (7 ngày, 1 ngày) billing    billing@   (worker subscription-reminder)
//
// File này chỉ lo NỘI DUNG + hàm gửi an toàn. Mọi hàm send* đều fire-and-forget:
// chưa cấu hình SMTP, khách không có email (nhân viên "chủ/nhânviên"), hay SMTP
// lỗi đều KHÔNG được làm gãy đăng ký / đổi mật khẩu / ghi nhận thanh toán.
// Các hàm *Html là hàm thuần để test. Chuỗi do khách nhập (họ tên) luôn qua
// escapeHtml trước khi chèn vào thư.
// ============================================================

import { BUSINESS_TZ_OFFSET_MS } from "../lib/date-range";
import { isMailerConfigured, sendMail, type MailAttachment, type MailRole } from "../lib/mailer";
import { mailHq } from "./hq-mail";
import { AD_SPEND_BAND_LABEL, isHighAdSpend, type AdSpendBand } from "../lib/ad-spend-band";
import { PACK_VIDEO_HOUR_PRICE_VND, PACK_VIDEO_WELCOME_HOURS } from "../config/pack-video";
import { RETENTION_DAYS } from "../lib/pack-video-retention";

const FRONTEND_URL = (process.env.APP_FRONTEND_URL ?? "http://localhost:3000").replace(/\/+$/, "");

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** "dd/MM/yyyy" theo giờ Việt Nam. */
export function vnDateLabel(d: Date): string {
  const t = new Date(d.getTime() + BUSINESS_TZ_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(t.getUTCDate())}/${p(t.getUTCMonth() + 1)}/${t.getUTCFullYear()}`;
}

/** "HH:mm dd/MM/yyyy" theo giờ Việt Nam. */
export function vnDateTimeLabel(d: Date): string {
  const t = new Date(d.getTime() + BUSINESS_TZ_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(t.getUTCHours())}:${p(t.getUTCMinutes())} ${vnDateLabel(d)}`;
}

const money = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}₫`;

/** Khung thư chung — cùng dáng với thư Đặt lại mật khẩu (lib/mailer.ts). */
function shell(input: {
  heading: string;
  bodyHtml: string;
  cta?: { label: string; url: string };
  footnote?: string;
}): string {
  const cta = input.cta
    ? `<p style="text-align:center;margin:24px 0">
      <a href="${input.cta.url}"
         style="background:#18181b;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;display:inline-block">
        ${input.cta.label}
      </a>
    </p>`
    : "";
  const footnote = input.footnote
    ? `<p style="color:#888;font-size:13px">${input.footnote}</p>`
    : "";
  return `
  <div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px">
    <h2 style="margin:0 0 8px">${input.heading}</h2>
    ${input.bodyHtml}
    ${cta}
    ${footnote}
  </div>`;
}

const p = (html: string) => `<p style="color:#444">${html}</p>`;
const row = (label: string, value: string) =>
  `<tr><td style="color:#888;padding:4px 12px 4px 0;white-space:nowrap">${label}</td><td style="color:#222;padding:4px 0"><b>${value}</b></td></tr>`;

// ---------------- 1. Chào khách mới ----------------

export function welcomeEmailHtml(input: {
  fullName: string;
  trialDays: number | null;
  /** "google" = tài khoản tạo bằng Google, chưa có mật khẩu → chỉ cho app điện thoại (18/10/2026). */
  source?: "form" | "google" | "apple";
}): string {
  const trial =
    input.trialDays && input.trialDays > 0
      ? p(`Tài khoản của bạn đang ở gói dùng thử <b>${input.trialDays} ngày</b>, đầy đủ tính năng.`)
      : "";
  // Đăng ký bằng Google thì app điện thoại (chỉ có ô email + mật khẩu) chưa vào
  // được — chỉ đường đặt mật khẩu ở Cài đặt web.
  const mobileHint =
    input.source === "google"
      ? p(
          `Dùng app điện thoại Hubsell? Vào <a href="${FRONTEND_URL}/settings/general" style="color:#444">Cài đặt → Đặt mật khẩu</a> rồi đăng nhập app bằng email này.`
        )
      : "";
  return shell({
    heading: "Chào mừng bạn đến với Hubsell",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p("Tài khoản Hubsell của bạn đã sẵn sàng."),
      trial,
      // 04/12/2026 (anh Trung): lần đầu đăng nhập khách CHỌN bán trên sàn hay bán tại cửa hàng — thư chào gửi
      // TRƯỚC lúc chọn nên nói cả hai lối, và nút mở trang chủ (nơi có màn chọn) thay vì ép sang /channels.
      p("Lần đầu đăng nhập, bạn chọn nơi mình đang bán để bắt đầu:"),
      `<ul style="color:#444;padding-left:20px;margin:0 0 12px">
        <li style="margin-bottom:6px"><b>Bán trên sàn</b>: kết nối gian hàng Shopee, TikTok Shop hoặc Lazada — đơn và sản phẩm tự về. Nhập giá vốn là xem được lãi / lỗ thật của từng đơn; chuẩn bị hàng, in vận đơn của mọi sàn ở một màn hình.</li>
        <li><b>Bán tại cửa hàng</b>: thêm sản phẩm vào Tổng kho rồi lên hóa đơn ở Bán tại quầy — hóa đơn tự trừ tồn kho và vào báo cáo Lãi/Lỗ. Chưa cần nối sàn nào.</li>
      </ul>`,
      p("Bán cả hai nơi thì chọn một nơi trước, nơi còn lại thêm sau lúc nào cũng được."),
      mobileHint,
    ].join("\n"),
    cta: { label: "Mở Hubsell", url: FRONTEND_URL },
    footnote: "Cần hỗ trợ? Trả lời thẳng email này, đội ngũ Hubsell sẽ phản hồi bạn.",
  });
}

export function sendWelcomeMail(user: {
  id: string;
  email: string | null;
  fullName: string;
  source: "form" | "google" | "apple";
  trialDays?: number | null;
  /** SĐT E.164 khách để lại (form web) — in vào thư HQ để gọi / Zalo ngay. */
  phone?: string | null;
  /** Mức chi quảng cáo/tháng khách tự chọn (form web 12/11/2026). */
  adSpendBand?: AdSpendBand | null;
}): void {
  void safeSend("welcome", user.email, {
    role: "noreply",
    subject: "Chào mừng bạn đến với Hubsell",
    html: welcomeEmailHtml({
      fullName: user.fullName,
      trialDays: user.trialDays ?? null,
      source: user.source,
    }),
  });
  // Khách tự khai chi ≥10 triệu/tháng = đúng chân dung khách trả tiền → tiêu đề
  // thư HQ đánh dấu để anh Trung nhắn Zalo trong ngày.
  const high = isHighAdSpend(user.adSpendBand);
  const spendLine = user.adSpendBand
    ? `<br/>Chi quảng cáo/tháng (khách tự chọn): <b>${AD_SPEND_BAND_LABEL[user.adSpendBand]}</b>`
    : "";
  const phoneLine = user.phone ? `<br/>SĐT: ${escapeHtml(user.phone)}` : "";
  void mailHq({
    subject: `[Hubsell] ${high ? "⭐ Chi ads ≥10tr — " : ""}Khách mới: ${user.fullName}`,
    html: `<p>Vừa có tài khoản chủ shop mới${user.source === "google" ? " (đăng ký bằng Google)" : user.source === "apple" ? " (đăng ký bằng Apple)" : ""}.</p><p>Khách: ${escapeHtml(user.fullName)} (${escapeHtml(user.email ?? "—")})${phoneLine}${spendLine}<br/>Mã: ${user.id}</p><p><a href="${FRONTEND_URL}/admin/customers">Xem ở HQ</a></p>`,
  });
}

// ---------------- 1a. Chào khách mới của HUBSELL PACKING (26/12/2026) ----------------
// Tài khoản chỉ quay video đóng hàng (services/packing/account.ts): không nói dùng thử 14 ngày, không nói nối gian.

export function packingWelcomeEmailHtml(input: { fullName: string; source?: "form" | "google" }): string {
  const mobileHint =
    input.source === "google"
      ? p(
          `Quay bằng điện thoại? Vào <a href="${FRONTEND_URL}/settings/general" style="color:#444">Cài đặt → Đặt mật khẩu</a> rồi đăng nhập ứng dụng Hubsell bằng email này.`
        )
      : "";
  return shell({
    heading: "Chào mừng bạn đến với Hubsell Packing",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(
        `Tài khoản quay video đóng hàng của bạn đã sẵn sàng, kèm <b>${PACK_VIDEO_WELCOME_HOURS} giờ quay tặng</b>. Không cần nối gian hàng.`
      ),
      `<ol style="color:#444;padding-left:20px;margin:0 0 12px">
        <li style="margin-bottom:6px">Mở trang quay video trên máy tính có webcam, hoặc ứng dụng Hubsell trên điện thoại.</li>
        <li style="margin-bottom:6px">Đưa tem vận đơn vào camera: hệ thống tự quay, đưa tem kiện kế tiếp là sang video mới.</li>
        <li>Cần tìm lại thì gõ mã vận đơn. Video được giữ ${RETENTION_DAYS.L1_NO_ORDER} ngày kể từ ngày quay.</li>
      </ol>`,
      p(`Hết giờ tặng, bạn mua thêm với giá ${money(PACK_VIDEO_HOUR_PRICE_VND)} một giờ quay. Không có phí hằng tháng, giờ đã mua không hết hạn.`),
      mobileHint,
    ].join("\n"),
    cta: { label: "Mở trang quay video", url: `${FRONTEND_URL}/orders/videos/record` },
    footnote: "Cần hỗ trợ? Trả lời thẳng email này, đội ngũ Hubsell sẽ phản hồi bạn.",
  });
}

/**
 * Trần thư chào Hubsell Packing mỗi ngày, theo từng tiến trình (27/12/2026, lát S7 của
 * docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md). Tạo tài khoản Packing không cần nối gian nên một đợt đăng ký dồn dập gửi thư
 * chào dồn dập; hộp gửi thư dùng chung với thư đặt lại mật khẩu và hóa đơn của Hubsell, và nhà cung cấp từng chặn gửi
 * hai lần (30/10 và 06–08/11/2026). Quá trần: tài khoản vẫn tạo bình thường, chỉ không gửi thư chào và ghi một dòng log.
 * 200 là SỐ TỰ CHỌN (chưa có hạn mức chính thức của nhà cung cấp để căn); trần đăng ký mỗi ngày ở lát S5 thường chặn trước.
 */
export const PACKING_WELCOME_MAILS_PER_DAY = 200;
const VN_DAY_OFFSET_MS = 7 * 3_600_000;
let packingWelcome = { day: "", sent: 0, skipped: 0 };

/** true = còn trong trần hôm nay (và tính lượt này). Xuất ra để test. */
export function takePackingWelcomeSlot(now: number = Date.now(), cap: number = PACKING_WELCOME_MAILS_PER_DAY): boolean {
  const day = new Date(now + VN_DAY_OFFSET_MS).toISOString().slice(0, 10);
  if (packingWelcome.day !== day) packingWelcome = { day, sent: 0, skipped: 0 };
  if (packingWelcome.sent >= cap) {
    packingWelcome.skipped += 1;
    return false;
  }
  packingWelcome.sent += 1;
  return true;
}

export function sendPackingWelcomeMail(user: {
  id: string;
  email: string | null;
  fullName: string;
  source: "form" | "google";
  phone?: string | null;
}): void {
  if (!takePackingWelcomeSlot()) {
    // Ghi dòng đầu tiên và mỗi 50 lượt, không ghi từng lượt.
    if (packingWelcome.skipped === 1 || packingWelcome.skipped % 50 === 0) {
      console.warn(`[Thư] Thư chào Hubsell Packing: đã đủ ${PACKING_WELCOME_MAILS_PER_DAY} thư hôm nay — bỏ qua ${packingWelcome.skipped} thư (tài khoản vẫn tạo bình thường)`);
    }
    return;
  }
  void safeSend("welcome-packing", user.email, {
    role: "noreply",
    subject: "Chào mừng bạn đến với Hubsell Packing",
    html: packingWelcomeEmailHtml({ fullName: user.fullName, source: user.source }),
  });
  const phoneLine = user.phone ? `<br/>SĐT: ${escapeHtml(user.phone)}` : "";
  void mailHq({
    subject: `[Hubsell] Khách mới HUBSELL PACKING: ${user.fullName}`,
    html: `<p>Vừa có tài khoản <b>Hubsell Packing</b> mới (chỉ quay video đóng hàng, không nối gian)${user.source === "google" ? ", đăng ký bằng Google" : ""}.</p><p>Khách: ${escapeHtml(user.fullName)}<br/>Email: ${escapeHtml(user.email ?? "(không có)")}${phoneLine}</p>`,
  });
}

// ---------------- 1b. Đăng ký 1 ngày mà chưa nối gian ----------------
// Anh Trung 09/10/2026: khách đăng ký bằng email không có SĐT nên không gọi
// được — thư này là kênh duy nhất chạm tới họ. Giọng kể chuyện, MỘT nút, câu
// cuối mời trả lời để biết họ vướng ở đâu (worker onboarding-reminder.ts).

export function connectReminderEmailHtml(input: { fullName: string }): string {
  return shell({
    heading: "Còn một bước nữa là biết tháng này lãi hay lỗ",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p("Hôm qua bạn đã tạo tài khoản Hubsell. Nhưng chưa có gian hàng nào được nối, nên Hubsell chưa có đơn nào để tính cho bạn."),
      p("Nối gian hàng mất khoảng 2 phút: bạn đăng nhập sàn, bấm đồng ý, đơn tự chảy về. Từ lúc đó mỗi đơn về là biết ngay đơn đó lời hay lỗ sau phí sàn, phí ship, giá vốn."),
      p("Bạn không cần nhập gì bằng tay. Nối xong rồi cứ để đó, cuối tháng mở lên là có số."),
    ].join("\n"),
    cta: { label: "Nối gian hàng", url: `${FRONTEND_URL}/channels` },
    footnote:
      "Vướng ở bước nào, hay có điều gì chưa yên tâm? Trả lời thẳng email này, Hubsell đọc và trả lời từng thư.",
  });
}

export const CONNECT_REMINDER_SUBJECT = "Hubsell — Còn một bước nữa là biết tháng này lãi hay lỗ";

// ---------------- 1b'. Đăng ký 1 ngày, đã chọn "Bán tại cửa hàng" mà Tổng kho còn trống ----------------
// Anh Trung 04/12/2026 ("Chốt theo đề xuất"): khách đã chọn bán tại cửa hàng ở màn chào thì thư "bạn chưa nối
// gian" là lệch — nhóm này nhận thư nhắc THÊM SẢN PHẨM, và chỉ khi kho còn trống (worker onboarding-reminder.ts).
// Cùng khuôn thư 1b: giọng kể chuyện, MỘT nút, câu cuối mời trả lời.

export function storeReminderEmailHtml(input: { fullName: string }): string {
  return shell({
    heading: "Còn một bước nữa là lên được hóa đơn đầu tiên",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p("Hôm qua bạn đã tạo tài khoản Hubsell và chọn bán tại cửa hàng. Nhưng Tổng kho chưa có sản phẩm nào, nên màn Bán tại quầy chưa có gì để bán."),
      p("Thêm một sản phẩm chỉ cần tên, mã SKU, giá bán và số lượng. Cửa hàng nhiều mã thì nhập cả danh sách một lần bằng tệp Excel theo mẫu có sẵn trong Tổng kho."),
      p("Có sản phẩm rồi, mỗi hóa đơn lên ở quầy tự trừ tồn kho và vào báo cáo Lãi/Lỗ. Cuối ngày mở lên là có số."),
    ].join("\n"),
    cta: { label: "Thêm sản phẩm", url: `${FRONTEND_URL}/products` },
    footnote:
      "Vướng ở bước nào, hay có điều gì chưa yên tâm? Trả lời thẳng email này, Hubsell đọc và trả lời từng thư.",
  });
}

export const STORE_REMINDER_SUBJECT = "Hubsell — Còn một bước nữa là lên được hóa đơn đầu tiên";

/** Trả về true khi đã gửi — worker dựa vào đây để giữ / nhả vé chống trùng. */
export async function sendStoreReminderMail(to: string, input: { fullName: string }): Promise<boolean> {
  return safeSend("store-reminder", to, {
    role: "noreply",
    subject: STORE_REMINDER_SUBJECT,
    html: storeReminderEmailHtml(input),
  });
}

// ---------------- 1c. Đã đăng ký lâu mà vẫn chưa nối gian (gửi một lần) ----------------
// Anh Trung 25/10/2026: "gửi một email tới những khách hàng chưa liên kết gian
// hàng, yêu cầu họ liên kết và sử dụng". Khác thư 1b ("Hôm qua bạn đã tạo tài
// khoản"): khách này đăng ký đã lâu — nêu ngày đăng ký, nói thẳng tài khoản
// đang để trống, vẫn MỘT nút + mời trả lời. Gửi bằng scripts/connect-reminder-once.ts.

export function connectNudgeEmailHtml(input: { fullName: string; signedUpAt: Date }): string {
  return shell({
    heading: "Tài khoản Hubsell của bạn vẫn đang để trống",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(
        `Bạn đã tạo tài khoản Hubsell ngày <b>${vnDateLabel(input.signedUpAt)}</b> nhưng chưa nối gian hàng nào, nên đến giờ Hubsell vẫn chưa có đơn nào để tính lãi / lỗ cho bạn.`
      ),
      p(
        "Nối gian hàng Shopee, TikTok Shop hoặc Lazada mất khoảng 2 phút: bạn đăng nhập sàn, bấm đồng ý, đơn tự chảy về. Từ lúc đó mỗi đơn về là biết ngay đơn đó lời hay lỗ sau phí sàn, phí ship, giá vốn — không phải nhập gì bằng tay."
      ),
      p("Nối xong rồi cứ để đó. Cuối tháng mở lên là có số."),
    ].join("\n"),
    cta: { label: "Nối gian hàng ngay", url: `${FRONTEND_URL}/channels` },
    footnote:
      "Bạn vướng ở bước nào, hay thấy Hubsell chưa hợp với shop mình? Trả lời thẳng email này, Hubsell đọc và trả lời từng thư. Nếu bạn không còn muốn nhận thư từ Hubsell, cũng chỉ cần trả lời một chữ \"thôi\".",
  });
}

export const CONNECT_NUDGE_SUBJECT = "Hubsell — Tài khoản của bạn vẫn đang để trống";

/** Trả về true khi đã gửi — script một lần dựa vào đây để giữ / nhả vé chống trùng. */
export async function sendConnectNudgeMail(
  to: string,
  input: { fullName: string; signedUpAt: Date }
): Promise<boolean> {
  return safeSend("connect-nudge", to, {
    role: "noreply",
    subject: CONNECT_NUDGE_SUBJECT,
    html: connectNudgeEmailHtml(input),
  });
}

/** Trả về true khi đã gửi — worker dựa vào đây để giữ / nhả vé chống trùng. */
export async function sendConnectReminderMail(to: string, input: { fullName: string }): Promise<boolean> {
  return safeSend("connect-reminder", to, {
    role: "noreply",
    subject: CONNECT_REMINDER_SUBJECT,
    html: connectReminderEmailHtml(input),
  });
}

// ---------------- 1e. Thông báo tính năng mới trên app điện thoại (06/11/2026) ----------------
//
// Anh Trung 06/11: "gửi email về cập nhật tính năng mới của Hubsell trên app
// mobile, gửi cả cho những người rời bỏ rồi". Bản 1.4.2 đã lên App Store +
// CH Play (READY_FOR_SALE 06/11). Một hành động (tải / cập nhật app) nên hai
// nút kho đứng cạnh nhau. Gửi bằng scripts/feature-announce-once.ts
// --feature=mobile-1-4-2 (vé chống trùng kind "feature-mobile-1-4-2").

const APP_STORE_URL = "https://apps.apple.com/vn/app/id6819512670";
const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=vn.hubsell.app";

// Ảnh chụp app giả lập web bằng gian túi ví DarkMan của Hubsell (anh dặn 06/11: KHÔNG
// dùng ảnh shop khách, ví dụ Hi.Bé) — frontend/public/guide-assets/mobile-*.png, Vercel phục vụ.
export function featureMobileAppEmailHtml(input: { fullName: string }): string {
  const feature = (title: string, text: string, img?: { file: string; alt: string }) =>
    `<p style="color:#222;margin:22px 0 4px"><b>${title}</b></p>
      <p style="color:#444;margin:0 0 10px">${text}</p>${
        img
          ? `<p style="text-align:center;margin:0 0 8px"><img src="${FRONTEND_URL}/guide-assets/${img.file}" alt="${img.alt}" width="260" style="display:inline-block;width:260px;max-width:100%;height:auto;border:1px solid #e2e8f0;border-radius:16px" /></p>`
          : ""
      }`;
  const storeBtn = (label: string, url: string) =>
    `<a href="${url}" style="background:#18181b;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block;margin:4px">${label}</a>`;
  return shell({
    heading: "Đóng hàng ngay trên điện thoại, không cần ngồi máy tính",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(
        "Giờ cao điểm đóng hàng, nhiều chủ shop phải chạy qua chạy lại giữa bàn gói và máy tính chỉ để bấm từng đơn. App Hubsell bản mới (1.4.2) đưa việc đó lên điện thoại — cầm máy đứng ngay tại bàn gói là làm được."
      ),
      feature(
        "1. Quét đóng gói",
        "Gói xong, đưa camera quét tem vận đơn — đơn tự sang Đã đóng gói. Đơn khách vừa hủy thì máy kêu còi, màn hình đỏ để bạn bỏ kiện lại, không gửi nhầm.",
        { file: "mobile-quet-dong-goi.png", alt: "Quét đóng gói: đơn đã hủy hiện màn đỏ" }
      ),
      feature(
        "2. Phiếu nhặt hàng",
        "Cộng sẵn mỗi sản phẩm, mỗi phân loại cần lấy bao nhiêu cho toàn bộ đơn đang đóng gói. Cầm điện thoại đi nhặt một vòng là đủ.",
        { file: "mobile-phieu-nhat-hang.png", alt: "Phiếu nhặt hàng: số lượng cần lấy theo sản phẩm" }
      ),
      feature(
        "3. Sửa tồn kho theo mẫu",
        "Mở một sản phẩm, nhập / xuất nhiều màu, nhiều size trong một lần lưu. Lọc nhanh những mẫu đã hết hàng.",
        { file: "mobile-ton-kho-theo-mau.png", alt: "Tồn kho theo mẫu: nhập nhiều phân loại một lần" }
      ),
      feature(
        "4. Nối gian hàng và nhập giá vốn ngay trên app",
        "Shopee, TikTok Shop, Lazada nối trong vài chạm; SKU nào còn thiếu giá vốn, app chỉ ra để nhập luôn."
      ),
      p("Số liệu Tài chính, Quảng cáo trên app khớp từng đồng với bản web. Vuốt xuống ở màn Đơn hàng là có đơn mới nhất."),
      p(
        "Đã lâu bạn chưa mở Hubsell? Tài khoản của bạn vẫn còn đó — tải app, đăng nhập bằng chính email nhận thư này là dùng tiếp. Đã cài app rồi thì chỉ cần bấm <b>Cập nhật</b> trên App Store hoặc CH Play."
      ),
      `<p style="text-align:center;margin:24px 0">${storeBtn("Tải trên App Store", APP_STORE_URL)}${storeBtn("Tải trên CH Play", PLAY_STORE_URL)}</p>`,
    ].join("\n"),
    footnote:
      "Dùng thử thấy chỗ nào vướng, bạn trả lời thư này kèm ảnh màn hình, Hubsell đọc và sửa từng góp ý. Nếu không muốn nhận thư thông báo nữa, chỉ cần trả lời một chữ \"thôi\".",
  });
}

export const FEATURE_MOBILE_APP_SUBJECT = "Hubsell — Đóng hàng ngay trên điện thoại: quét đóng gói, phiếu nhặt hàng, sửa tồn kho";

/** Trả về true khi đã gửi — script một lần dựa vào đây để giữ / nhả vé chống trùng. */
export async function sendFeatureMobileAppMail(to: string, input: { fullName: string }): Promise<boolean> {
  return safeSend("feature-mobile-app", to, {
    role: "noreply",
    subject: FEATURE_MOBILE_APP_SUBJECT,
    html: featureMobileAppEmailHtml(input),
  });
}

// ---------------- 1f. Thông báo tính năng Quay video đóng hàng (27/11/2026) ----------------
//
// Anh Trung 27/11: "Soạn thư" (sau khi hỏi "mình gửi mail chưa em nhỉ?"). Bản web mở cho mọi chủ shop còn hạn gói
// từ 26/11. MỘT nút về trang Video đóng hàng. Mọi câu về tính năng đi theo trang landing /quay-video-dong-hang
// (đúng mã đang chạy): chỉ webcam trên máy tính, điện thoại "sắp có", KHÔNG hứa thắng khiếu nại.
// Giá, giờ tặng, trần ngày lưu đọc từ hằng số — đổi giá / luật thì thư đổi theo, test chặn số gõ tay.
// Gửi: scripts/feature-announce-once.ts --feature=pack-video (vé "feature-pack-video").
// Ảnh 1: hình VẼ khung video của landing (mã vận đơn bịa) — ⛔ không dùng khung video thật (tem có tên + SĐT người nhận).
// Ảnh 2 (anh 27/11: "Thiếu đoạn màn hình cài đặt chọn cam toàn cảnh và cận cảnh"): chụp ô chọn camera trên màn quay
// của app thật, CHỈ ô đó (tên webcam + khổ hình) — không có hình từ camera, không có dữ liệu shop.

/** 36 giây một đơn = mốc ví dụ của landing (bảng giá "Đủ cho"). */
const PACK_VIDEO_EXAMPLE_SECONDS = 36;

export function featurePackVideoEmailHtml(input: { fullName: string }): string {
  const ordersPerHour = Math.round(3600 / PACK_VIDEO_EXAMPLE_SECONDS);
  const perOrder = Math.round(PACK_VIDEO_HOUR_PRICE_VND / ordersPerHour);
  const item = (title: string, text: string) =>
    `<li style="margin-bottom:8px"><b>${title}</b> ${text}</li>`;
  const gift =
    PACK_VIDEO_WELCOME_HOURS > 0
      ? ` Hubsell tặng bạn <b>${PACK_VIDEO_WELCOME_HOURS} giờ quay</b> để thử, đủ cho khoảng ${(PACK_VIDEO_WELCOME_HOURS * ordersPerHour).toLocaleString("vi-VN")} đơn.`
      : "";
  return shell({
    heading: "Khách báo thiếu hàng, bạn có sẵn video của đúng đơn đó",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(
        "Người mua báo thiếu, sai hay vỡ hàng thì sàn hỏi bằng chứng. Nhiều shop có quay, nhưng clip nằm lẫn trong điện thoại, không có mã vận đơn, tới lúc cần thì không biết clip nào của đơn nào."
      ),
      p("Hubsell vừa mở <b>Quay video đóng hàng</b> trên bản web. Bạn chỉ cần máy tính và một webcam USB."),
      `<p style="text-align:center;margin:16px 0"><img src="${FRONTEND_URL}/guide-assets/pack-video-khung-hinh.png" alt="Khung video đóng hàng: ngày giờ và mã vận đơn in sẵn trong hình" width="432" style="display:inline-block;width:432px;max-width:100%;height:auto;border-radius:12px" /></p>`,
      `<ul style="color:#444;padding-left:20px;margin:0 0 12px">
        ${item("Đưa tem vào camera là tự quay.", "Đưa tem đơn kế, video cũ tự đóng, video mới tự mở. Không phải bấm nút nào.")}
        ${item("Ngày giờ, mã vận đơn in sẵn trong hình", "ngay lúc quay, kèm mã đơn hàng.")}
        ${item("Gõ mã vận đơn là ra video.", "Tải về tệp MP4 gốc để nộp vào ô bằng chứng của sàn.")}
        ${item("Hàng hoàn về:", "quay khui kiện thành video riêng, không đè lên video đóng.")}
      </ul>`,
      p(
        "Có hai webcam thì chọn thêm <b>camera cận cảnh</b> soi sát tem ngay trên màn quay: một camera quay cả bàn, một camera soi mã vận đơn, hình cận cảnh được ghép vào góc video lúc quay. Không bắt buộc, một webcam vẫn quay được."
      ),
      `<p style="text-align:center;margin:16px 0"><img src="${FRONTEND_URL}/guide-assets/pack-video-chon-camera.png" alt="Màn quay: chọn camera toàn cảnh và camera cận cảnh" width="432" style="display:inline-block;box-sizing:border-box;width:432px;max-width:100%;height:auto;border:1px solid #e2e8f0;border-radius:12px" /></p>`,
      p(
        `Video được giữ theo trạng thái đơn: đơn còn hoàn, còn tranh chấp thì còn giữ, tối đa ${RETENTION_DAYS.HARD_CAP} ngày từ ngày quay.`
      ),
      p(
        `Tính năng nằm sẵn trong tài khoản Hubsell còn hạn gói, chỉ trả theo giờ quay: <b>${money(PACK_VIDEO_HOUR_PRICE_VND)} một giờ</b>. Quay ${PACK_VIDEO_EXAMPLE_SECONDS} giây mỗi đơn thì một giờ đủ cho ${ordersPerHour} đơn, khoảng ${perOrder}₫ một đơn.${gift}`
      ),
      p(
        "Cách mở: vào <b>Đơn hàng → Video đóng hàng</b>, bấm <b>Đồng ý và bắt đầu</b> một lần là quay được. Quay bằng app Hubsell trên điện thoại sắp có."
      ),
    ].join("\n"),
    cta: { label: "Mở Video đóng hàng", url: `${FRONTEND_URL}/orders/videos` },
    footnote:
      "Quay thử thấy chỗ nào vướng, bạn trả lời thư này kèm ảnh màn hình, Hubsell đọc và sửa từng góp ý. Nếu không muốn nhận thư thông báo nữa, chỉ cần trả lời một chữ \"thôi\".",
  });
}

export const FEATURE_PACK_VIDEO_SUBJECT = "Hubsell — Quay video đóng hàng: đưa tem vào camera là tự quay";

/** Trả về true khi đã gửi — script một lần dựa vào đây để giữ / nhả vé chống trùng. */
export async function sendFeaturePackVideoMail(to: string, input: { fullName: string }): Promise<boolean> {
  return safeSend("feature-pack-video", to, {
    role: "noreply",
    subject: FEATURE_PACK_VIDEO_SUBJECT,
    html: featurePackVideoEmailHtml(input),
  });
}

// ---------------- 1g. Thông báo tính năng Bán tại quầy — bản web (03/12/2026) ----------------
//
// Anh Trung 03/12: "Viết cho anh bài đăng zalo, facebook cho vấn đề bán hàng tại quầy phiên bản web kèm theo đó là
// tạo email gửi khách hàng nhé". Lát 1a → 3 lên prod 03/12 (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 29).
// MỘT nút về /pos. Cố ý KHÔNG nói: chạy khi mất mạng (không có), hóa đơn điện tử cho đơn quầy (lát 4 chưa làm),
// bán trên app điện thoại (chưa duyệt kho). Phiếu in là "phiếu thanh toán", không gọi là hóa đơn.
// Ảnh: frontend/public/guide-assets/pos-man-ban.png — khối hóa đơn + thanh toán của màn bán thật (máy local, túi ví
// DarkMan, không dữ liệu khách). Cắt khối phải vì cả màn thu về 528 px thì chữ quá nhỏ.
// Gửi: feature-announce key "pos" (vé "feature-pos"). Thư có ảnh mới → push ảnh TRƯỚC, chờ 200, rồi mới bật gửi.

export function featurePosEmailHtml(input: { fullName: string }): string {
  const item = (title: string, text: string) =>
    `<li style="margin-bottom:8px"><b>${title}</b> ${text}</li>`;
  return shell({
    heading: "Bán ở cửa hàng, trừ chung một kho với hàng trên sàn",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(
        "Nhiều shop vừa bán online vừa có cửa hàng: đơn sàn thì có app, còn bán ở quầy vẫn ghi sổ tay. Cuối ngày hàng trên kệ một số, Tổng kho một số, khách quen mua nợ ghi vào giấy rồi quên."
      ),
      p(
        "Hubsell vừa mở <b>Bán tại quầy</b> trên bản web, nằm trong <b>Quản lý kho</b>. Bán ở quầy trừ thẳng vào Tổng kho, chung một số tồn với hàng bán trên Shopee, TikTok, Lazada."
      ),
      `<p style="text-align:center;margin:16px 0"><img src="${FRONTEND_URL}/guide-assets/pos-man-ban.png" alt="Màn Bán tại quầy: hóa đơn 3 món, khách cần trả, chọn tiền mặt / chuyển khoản, nút Thanh toán" width="400" style="display:inline-block;box-sizing:border-box;width:400px;max-width:100%;height:auto;border:1px solid #e2e8f0;border-radius:12px" /></p>`,
      `<ul style="color:#444;padding-left:20px;margin:0 0 12px">
        ${item("Lên hóa đơn nhanh:", "quét mã vạch bằng máy quét, gõ tên / mã SKU, hoặc bấm vào ảnh sản phẩm.")}
        ${item("Tiền mặt", "tự tính tiền thừa. <b>Chuyển khoản</b> hiện mã QR đúng số tiền của hóa đơn, khách quét là xong.")}
        ${item("Khách đang chọn thêm", "thì để hóa đơn chờ, bán tiếp cho người sau.")}
        ${item("In phiếu thanh toán", "khổ K80, K58 hoặc A5 từ máy in đang nối với máy tính.")}
        ${item("Khách quen mua nợ:", "ghi nợ theo tên, thu nợ ngay tại quầy, xem sổ nợ từng người ở Quản lý tài chính → Công nợ.")}
        ${item("Trả hàng, đổi hàng, hủy hóa đơn", "đều có phiếu, hàng tự cộng lại kho.")}
        ${item("Mở ca, kết ca, đếm két:", "biết ngay két khớp sổ hay thiếu bao nhiêu.")}
        ${item("Lãi lỗ cửa hàng", "tách riêng một tab trong Lãi/Lỗ, tính theo giá vốn từng món.")}
      </ul>`,
      p(
        "Nhân viên thu ngân chỉ cần được bật quyền <b>Bán tại quầy</b> là thấy màn bán, không thấy số liệu khác của shop."
      ),
      p(
        "Bán tại quầy có sẵn trong mọi gói Hubsell, shop chưa bán online vẫn dùng được. Muốn khách chuyển khoản bằng mã QR, lần đầu chọn <b>Chuyển khoản</b> rồi bấm <b>Cài tài khoản nhận tiền</b>, chỉ làm một lần."
      ),
    ].join("\n"),
    cta: { label: "Mở Bán tại quầy", url: `${FRONTEND_URL}/pos` },
    footnote:
      "Bán thử thấy chỗ nào vướng, bạn trả lời thư này kèm ảnh màn hình, Hubsell đọc và sửa từng góp ý. Hỗ trợ nhanh qua Zalo 0965863292 (Hiếu — Hubsell). Nếu không muốn nhận thư thông báo nữa, chỉ cần trả lời một chữ \"thôi\".",
  });
}

export const FEATURE_POS_SUBJECT = "Hubsell — Bán tại quầy: bán ở cửa hàng, trừ chung một kho với hàng trên sàn";

/** Trả về true khi đã gửi — script một lần dựa vào đây để giữ / nhả vé chống trùng. */
export async function sendFeaturePosMail(to: string, input: { fullName: string }): Promise<boolean> {
  return safeSend("feature-pos", to, {
    role: "noreply",
    subject: FEATURE_POS_SUBJECT,
    html: featurePosEmailHtml(input),
  });
}

// ---------------- 1h. Thông báo tab Lãi lỗ đơn hàng trên app (16/12/2026) ----------------
//
// Anh Trung 16/12: "Em soạn thư đi kèm hình ảnh trên app mobile để khách nhìn cái hiểu ngay". App 1.6.2 đã có trên
// App Store + Google Play (tra 16/12). Hai ảnh chụp app thật với ĐƠN MẪU (docs/MOBILE-LAI-LO-DON-HANG.md mục 11):
//   mobile-lai-lo-don-lo.png   đơn bán 159.000, vốn 115.000, lỗ 6.975 — số ①–④ trong ảnh khớp danh sách ngay dưới ảnh
//   mobile-lai-lo-don-lai.png  thẻ xanh của một đơn lãi
// Số tiền nêu trong thư là số của đơn mẫu trong ảnh: thay ảnh thì sửa cả câu chữ.
// Gửi: feature-announce key "order-pnl" (vé "feature-order-pnl"). Push ảnh TRƯỚC, chờ 200, rồi mới bật gửi.

export function featureOrderPnlEmailHtml(input: { fullName: string }): string {
  const img = (file: string, alt: string, border = "border:1px solid #e2e8f0;border-radius:16px") =>
    `<p style="text-align:center;margin:16px 0"><img src="${FRONTEND_URL}/guide-assets/${file}" alt="${alt}" width="390" style="display:inline-block;box-sizing:border-box;width:390px;max-width:100%;height:auto;${border}" /></p>`;
  const item = (title: string, text: string) =>
    `<li style="margin-bottom:8px"><b>${title}</b> ${text}</li>`;
  const storeBtn = (label: string, url: string) =>
    `<a href="${url}" style="background:#18181b;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block;margin:4px">${label}</a>`;
  return shell({
    heading: "Bán 159.000₫, vốn 115.000₫. Đơn này lãi hay lỗ?",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(
        "Nhìn qua tưởng dư 44.000₫. Nhưng trừ voucher của shop, phí sàn và thuế xong, đơn mẫu này <b>lỗ 6.975₫</b>. Giờ mở app Hubsell, bạn xem được như vậy cho từng đơn của shop mình:"
      ),
      img(
        "mobile-lai-lo-don-lo.png",
        "Tab Lãi lỗ đơn hàng trên app Hubsell: đơn mẫu 159.000₫, trừ giảm giá, phí sàn, thuế và giá vốn, lỗ 6.975₫"
      ),
      `<ol style="color:#444;padding-left:20px;margin:0 0 12px">
        ${item("Mở một đơn, chạm tab Lãi lỗ đơn hàng.", "Quét mã vận đơn để xem đơn cũng có tab này.")}
        ${item("Đỏ là lỗ, xanh là lãi.", "Thanh màu cho biết tiền của đơn đi đâu.")}
        ${item("Từng khoản phí có tên, có số tiền:", "voucher của shop, phí sàn, thuế, phí vận chuyển nếu có.")}
        ${item("Lợi nhuận", "= tiền sàn trả về trừ giá vốn.")}
      </ol>`,
      p("Còn đơn có lãi thì trông thế này:"),
      img("mobile-lai-lo-don-lai.png", "Đơn mẫu có lãi: thẻ xanh, lợi nhuận 60.525₫, bằng 24,3 % giá trị đơn hàng", "border-radius:16px"),
      p(
        "Muốn số đúng, bạn nhớ nhập <b>giá vốn</b>. Đơn nào còn sản phẩm thiếu giá vốn, app báo ngay trong tab kèm nút nhập. Đơn sàn chưa quyết toán thì app ghi rõ là số ước tính hoặc tạm tính."
      ),
      p("Nhân viên không được cấp quyền xem Lãi/Lỗ thì không thấy tab này."),
      p("Bạn cập nhật app lên bản <b>1.6.2</b> là có. Chưa cài thì tải về, đăng nhập bằng tài khoản Hubsell đang dùng."),
      `<p style="text-align:center;margin:24px 0">${storeBtn("Mở App Store", APP_STORE_URL)}${storeBtn("Mở Google Play", PLAY_STORE_URL)}</p>`,
    ].join("\n"),
    footnote:
      "Số trong hình là đơn mẫu. Thấy đơn nào số chưa đúng, bạn trả lời thư này kèm ảnh màn hình, Hubsell kiểm tra giúp. Hỗ trợ nhanh qua Zalo 0965863292 (Hiếu — Hubsell). Nếu không muốn nhận thư thông báo nữa, chỉ cần trả lời một chữ \"thôi\".",
  });
}

export const FEATURE_ORDER_PNL_SUBJECT = "Hubsell — Đơn vừa bán lãi hay lỗ? Mở app xem từng khoản phí";

/** Trả về true khi đã gửi — script một lần dựa vào đây để giữ / nhả vé chống trùng. */
export async function sendFeatureOrderPnlMail(to: string, input: { fullName: string }): Promise<boolean> {
  return safeSend("feature-order-pnl", to, {
    role: "noreply",
    subject: FEATURE_ORDER_PNL_SUBJECT,
    html: featureOrderPnlEmailHtml(input),
  });
}

// ---------------- 2. Mật khẩu vừa được đổi ----------------

export function passwordChangedEmailHtml(input: { fullName: string; changedAt: Date }): string {
  return shell({
    heading: "Mật khẩu Hubsell vừa được đổi",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(`Mật khẩu tài khoản của bạn vừa được đổi lúc <b>${vnDateTimeLabel(input.changedAt)}</b> (giờ Việt Nam).`),
      p("Nếu chính bạn thực hiện, bạn không cần làm gì thêm."),
    ].join("\n"),
    cta: { label: "Không phải tôi — đặt lại mật khẩu", url: `${FRONTEND_URL}/login?mode=forgot` },
    footnote:
      "Nếu không phải bạn, hãy đặt lại mật khẩu ngay bằng nút trên rồi trả lời email này để Hubsell hỗ trợ kiểm tra tài khoản.",
  });
}

export function sendPasswordChangedMail(user: { email: string | null; fullName: string }): void {
  void safeSend("password-changed", user.email, {
    role: "noreply",
    subject: "Hubsell — Mật khẩu của bạn vừa được đổi",
    html: passwordChangedEmailHtml({ fullName: user.fullName, changedAt: new Date() }),
  });
}

// ---------------- 3. Kích hoạt / gia hạn gói ----------------

export interface PlanActivatedMailInput {
  fullName: string;
  planName: string;
  cycleLabel: string;
  amount: number;
  periodStart: Date;
  periodEnd: Date;
  /** Mã chứng từ PackagePayment — khách đọc cho Hubsell khi cần tra soát. */
  paymentId: string;
  /** Mã giao dịch ngân hàng / cổng (nếu có). */
  externalRef: string | null;
  methodLabel: string;
}

export function planActivatedEmailHtml(input: PlanActivatedMailInput): string {
  const paid = input.amount > 0;
  return shell({
    heading: `Gói ${escapeHtml(input.planName)} đã kích hoạt`,
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      // HQ ghi nhận 0₫ (tặng kỳ, đổi gói không thu thêm) → không nói "thanh toán".
      p(paid ? "Hubsell đã ghi nhận thanh toán của bạn. Chi tiết:" : "Hubsell đã kích hoạt gói cho tài khoản của bạn. Chi tiết:"),
      `<table style="border-collapse:collapse;margin:0 0 12px">
        ${row("Gói", escapeHtml(input.planName))}
        ${row("Chu kỳ", input.cycleLabel)}
        ${paid ? row("Số tiền", money(input.amount)) : ""}
        ${paid ? row("Hình thức", input.methodLabel) : ""}
        ${row("Hiệu lực", `${vnDateLabel(input.periodStart)} – ${vnDateLabel(input.periodEnd)}`)}
        ${row("Mã chứng từ", input.paymentId)}
        ${input.externalRef ? row("Mã giao dịch", escapeHtml(input.externalRef)) : ""}
      </table>`,
    ].join("\n"),
    cta: { label: "Xem gói của tôi", url: `${FRONTEND_URL}/settings/plan` },
    footnote:
      "Cần hóa đơn hoặc thấy số liệu chưa đúng? Trả lời thẳng email này kèm mã chứng từ, bộ phận thanh toán của Hubsell sẽ xử lý.",
  });
}

export function sendPlanActivatedMail(to: string | null, input: PlanActivatedMailInput): void {
  void safeSend("plan-activated", to, {
    role: "billing",
    subject: `Hubsell — Gói ${input.planName} đã kích hoạt đến ${vnDateLabel(input.periodEnd)}`,
    html: planActivatedEmailHtml(input),
  });
}

// ---------------- 3b. Hóa đơn điện tử đã phát hành (kèm PDF) ----------------

export interface InvoiceIssuedMailInput {
  /** Tên người nhận thư (tên tài khoản) — KHÁC tên in trên hóa đơn (buyerName). */
  fullName: string;
  buyerName: string;
  buyerTaxCode: string | null;
  invoiceNo: string;
  /** Ký hiệu hóa đơn (VD "1C26THB") — khách cần khi tra cứu trên cổng CQT. */
  invoiceSeries: string | null;
  /** Mã tra cứu meInvoice (TransactionID) — tra bản gốc tại cổng meInvoice. */
  lookupCode: string | null;
  itemName: string;
  amount: number;
  /** Ngày phát hành / ngày thu tiền. */
  issuedAt: Date;
  /** Có PDF đính kèm hay không — không có thì thư chỉ hướng dẫn tra cứu. */
  hasPdf: boolean;
}

export const MEINVOICE_LOOKUP_URL = "https://www.meinvoice.vn/tra-cuu/";

export function invoiceIssuedSubject(input: { invoiceNo: string; itemName: string }): string {
  return `Hubsell — Hóa đơn điện tử số ${input.invoiceNo} (${input.itemName})`;
}

export function invoiceIssuedEmailHtml(input: InvoiceIssuedMailInput): string {
  return shell({
    heading: `Hóa đơn điện tử số ${escapeHtml(input.invoiceNo)}`,
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(
        input.hasPdf
          ? "Hubsell đã phát hành hóa đơn điện tử cho khoản thanh toán của bạn. Bản thể hiện (PDF, đã ký số) đính kèm thư này."
          : "Hubsell đã phát hành hóa đơn điện tử cho khoản thanh toán của bạn. Bạn tra bản thể hiện bằng mã tra cứu bên dưới."
      ),
      `<table style="border-collapse:collapse;margin:0 0 12px">
        ${row("Số hóa đơn", escapeHtml(input.invoiceNo))}
        ${input.invoiceSeries ? row("Ký hiệu", escapeHtml(input.invoiceSeries)) : ""}
        ${row("Người mua", escapeHtml(input.buyerName))}
        ${input.buyerTaxCode ? row("Mã số thuế", escapeHtml(input.buyerTaxCode)) : ""}
        ${row("Nội dung", escapeHtml(input.itemName))}
        ${row("Tổng tiền", money(input.amount))}
        ${row("Ngày", vnDateLabel(input.issuedAt))}
        ${input.lookupCode ? row("Mã tra cứu", escapeHtml(input.lookupCode)) : ""}
      </table>`,
      input.lookupCode
        ? p(
            `Tra cứu bản gốc tại <a href="${MEINVOICE_LOOKUP_URL}" style="color:#555">${MEINVOICE_LOOKUP_URL}</a> bằng mã tra cứu ở trên.`
          )
        : "",
    ].join("\n"),
    cta: { label: "Xem gói của tôi", url: `${FRONTEND_URL}/settings/plan` },
    footnote:
      "Thông tin trên hóa đơn chưa đúng (tên đơn vị, mã số thuế, địa chỉ)? Trả lời thẳng email này trong 3 ngày để Hubsell lập hóa đơn điều chỉnh. Cập nhật thông tin xuất hóa đơn cho lần sau tại Cấu hình → Gói dịch vụ.",
  });
}

/** Trả về true khi đã gửi — luồng tự động dựa vào đây để ghi mốc gửi / lỗi. */
export async function sendInvoiceIssuedMail(
  to: string,
  input: InvoiceIssuedMailInput,
  attachments?: MailAttachment[]
): Promise<boolean> {
  return safeSend("invoice-issued", to, {
    role: "billing",
    subject: invoiceIssuedSubject(input),
    html: invoiceIssuedEmailHtml(input),
    attachments,
  });
}

// ---------------- 4. Sắp hết hạn ----------------

export interface RenewalReminderMailInput {
  fullName: string;
  planName: string;
  daysLeft: number;
  periodEnd: Date;
  isTrial: boolean;
}

export function renewalReminderSubject(input: RenewalReminderMailInput): string {
  const what = input.isTrial ? "Kỳ dùng thử" : `Gói ${input.planName}`;
  return input.daysLeft <= 1
    ? `Hubsell — ${what} hết hạn ngày mai (${vnDateLabel(input.periodEnd)})`
    : `Hubsell — ${what} còn ${input.daysLeft} ngày (hết hạn ${vnDateLabel(input.periodEnd)})`;
}

export function renewalReminderEmailHtml(input: RenewalReminderMailInput): string {
  const when = input.daysLeft <= 1 ? "<b>ngày mai</b>" : `sau <b>${input.daysLeft} ngày</b>`;
  const lead = input.isTrial
    ? `Kỳ dùng thử gói <b>${escapeHtml(input.planName)}</b> của bạn sẽ hết hạn ${when}, vào ngày <b>${vnDateLabel(input.periodEnd)}</b>.`
    : `Gói <b>${escapeHtml(input.planName)}</b> của bạn sẽ hết hạn ${when}, vào ngày <b>${vnDateLabel(input.periodEnd)}</b>.`;
  return shell({
    heading: input.isTrial ? "Kỳ dùng thử sắp hết hạn" : "Gói Hubsell sắp hết hạn",
    bodyHtml: [
      p(`Xin chào ${escapeHtml(input.fullName)},`),
      p(lead),
      p(
        input.isTrial
          ? "Chọn gói trước ngày này để việc đồng bộ đơn, tồn kho và báo cáo lãi / lỗ không bị gián đoạn. Dữ liệu của bạn vẫn được giữ nguyên."
          : "Gia hạn trước ngày này để việc đồng bộ đơn, tồn kho và báo cáo lãi / lỗ không bị gián đoạn. Gia hạn sớm không mất ngày: kỳ mới được nối tiếp từ cuối kỳ hiện tại."
      ),
    ].join("\n"),
    cta: { label: input.isTrial ? "Chọn gói" : "Gia hạn ngay", url: `${FRONTEND_URL}/settings/plan` },
    footnote: "Đã thanh toán rồi? Bỏ qua email này. Cần hỗ trợ về thanh toán, trả lời thẳng email này.",
  });
}

/** Trả về true khi đã gửi — worker dựa vào đây để giữ / nhả vé chống trùng. */
export async function sendRenewalReminderMail(
  to: string,
  input: RenewalReminderMailInput
): Promise<boolean> {
  return safeSend("renewal-reminder", to, {
    role: "billing",
    subject: renewalReminderSubject(input),
    html: renewalReminderEmailHtml(input),
  });
}

// ---------------- Tiện ích ----------------

async function safeSend(
  kind: string,
  to: string | null | undefined,
  message: { role: MailRole; subject: string; html: string; attachments?: MailAttachment[] }
): Promise<boolean> {
  try {
    if (!to || !isMailerConfigured()) return false;
    await sendMail({ to, ...message });
    return true;
  } catch (err) {
    console.error(`[Customer mail] ${kind} → ${to} lỗi:`, (err as Error).message);
    return false;
  }
}
