// Hàm thuần của thư tự động gửi khách (19/09/2026): người gửi theo vai, nội
// dung từng thư, cửa sổ ngày VN của worker nhắc hạn. Không chạm DB / SMTP.
import { existsSync } from "fs";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveSender } from "../../lib/mailer";
import {
  escapeHtml,
  passwordChangedEmailHtml,
  planActivatedEmailHtml,
  renewalReminderEmailHtml,
  renewalReminderSubject,
  vnDateLabel,
  vnDateTimeLabel,
  welcomeEmailHtml,
  connectReminderEmailHtml,
  CONNECT_REMINDER_SUBJECT,
  storeReminderEmailHtml,
  STORE_REMINDER_SUBJECT,
  connectNudgeEmailHtml,
  CONNECT_NUDGE_SUBJECT,
  featurePackVideoEmailHtml,
  FEATURE_PACK_VIDEO_SUBJECT,
  featurePosEmailHtml,
  FEATURE_POS_SUBJECT,
  featureOrderPnlEmailHtml,
  FEATURE_ORDER_PNL_SUBJECT,
} from "../customer-mails";
import { ANNOUNCE_FEATURES } from "../feature-announce";
import { PACK_VIDEO_HOUR_PRICE_VND, PACK_VIDEO_WELCOME_HOURS } from "../../config/pack-video";
import { RETENTION_DAYS } from "../../lib/pack-video-retention";
import { vnDayWindow } from "../../workers/subscription-reminder";
import { reminderFor, signupWindow } from "../../workers/onboarding-reminder";

const ENV_KEYS = [
  "MAIL_FROM",
  "MAIL_FROM_NOREPLY",
  "MAIL_FROM_BILLING",
  "MAIL_REPLY_TO_SUPPORT",
  "MAIL_REPLY_TO_BILLING",
  "SMTP_USER",
] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("resolveSender — người gửi theo vai", () => {
  it("chưa đặt env vai → rơi về MAIL_FROM nhưng Reply-To vẫn về đúng hộp", () => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.MAIL_FROM = "Hubsell <hubselltech@gmail.com>";
    expect(resolveSender("noreply")).toEqual({
      from: "Hubsell <hubselltech@gmail.com>",
      replyTo: "support@hubsell.vn",
    });
    expect(resolveSender("billing")).toEqual({
      from: "Hubsell <hubselltech@gmail.com>",
      replyTo: "billing@hubsell.vn",
    });
  });
  it("đặt env vai → dùng đúng địa chỉ từng vai", () => {
    process.env.MAIL_FROM = "Hubsell <dev@hubsell.vn>";
    process.env.MAIL_FROM_NOREPLY = "Hubsell <no-reply@hubsell.vn>";
    process.env.MAIL_FROM_BILLING = "Hubsell Thanh toán <billing@hubsell.vn>";
    expect(resolveSender("noreply").from).toBe("Hubsell <no-reply@hubsell.vn>");
    expect(resolveSender("billing").from).toBe("Hubsell Thanh toán <billing@hubsell.vn>");
  });
  it("thư nội bộ (không vai) giữ MAIL_FROM, không gắn Reply-To", () => {
    process.env.MAIL_FROM = "Hubsell <dev@hubsell.vn>";
    expect(resolveSender()).toEqual({ from: "Hubsell <dev@hubsell.vn>" });
  });
  it("không có MAIL_FROM → Hubsell <SMTP_USER>", () => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.SMTP_USER = "dev@hubsell.vn";
    expect(resolveSender().from).toBe("Hubsell <dev@hubsell.vn>");
  });
});

describe("nhãn ngày giờ Việt Nam", () => {
  it("17:30Z ngày 19/09 = 00:30 ngày 20/09 giờ VN", () => {
    const d = new Date("2026-09-19T17:30:00Z");
    expect(vnDateLabel(d)).toBe("20/09/2026");
    expect(vnDateTimeLabel(d)).toBe("00:30 20/09/2026");
  });
});

describe("nội dung thư", () => {
  it("họ tên khách luôn được escape — không chèn được HTML vào thư", () => {
    expect(escapeHtml(`<b>"A" & B</b>`)).toBe("&lt;b&gt;&quot;A&quot; &amp; B&lt;/b&gt;");
    const html = welcomeEmailHtml({ fullName: "<script>x</script>", trialDays: 14 });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
  it("thư chào nêu số ngày dùng thử khi có, bỏ hẳn câu đó khi không", () => {
    expect(welcomeEmailHtml({ fullName: "Lan", trialDays: 14 })).toContain("dùng thử <b>14 ngày</b>");
    expect(welcomeEmailHtml({ fullName: "Lan", trialDays: null })).not.toContain("dùng thử");
  });
  it("thư chào nguồn Google chỉ đường đặt mật khẩu cho app điện thoại; nguồn form thì không", () => {
    expect(welcomeEmailHtml({ fullName: "Lan", trialDays: 14, source: "google" })).toContain(
      "Đặt mật khẩu</a> rồi đăng nhập app bằng email này"
    );
    expect(welcomeEmailHtml({ fullName: "Lan", trialDays: 14, source: "form" })).not.toContain("app điện thoại");
    expect(welcomeEmailHtml({ fullName: "Lan", trialDays: 14 })).not.toContain("app điện thoại");
  });
  it("thư chào nói cả hai lối (sàn / cửa hàng) và nút mở trang chủ có màn chọn, không ép sang Kênh bán (04/12/2026)", () => {
    const html = welcomeEmailHtml({ fullName: "Lan", trialDays: 14, source: "form" });
    expect(html).toContain("<b>Bán trên sàn</b>");
    expect(html).toContain("<b>Bán tại cửa hàng</b>");
    expect(html.indexOf("Bán trên sàn")).toBeLessThan(html.indexOf("Bán tại cửa hàng"));
    expect(html.match(/<a href=/g)?.length).toBe(1);
    expect(html).not.toContain("/channels");
    expect(html).toMatch(/<a href="[^"/]+:\/\/[^"/]+"/); // đúng gốc trang, không kèm đường dẫn con
  });
  it("thư đổi mật khẩu ghi giờ VN và dẫn về form Quên mật khẩu", () => {
    const html = passwordChangedEmailHtml({ fullName: "Lan", changedAt: new Date("2026-09-19T12:11:00Z") });
    expect(html).toContain("19:11 19/09/2026");
    expect(html).toContain("/login?mode=forgot");
  });
  const base = {
    fullName: "Lan",
    planName: "Growth",
    cycleLabel: "1 tháng",
    periodStart: new Date("2026-09-19T03:00:00Z"),
    periodEnd: new Date("2026-10-19T03:00:00Z"),
    paymentId: "pay_123",
    externalRef: "payos:FT26",
    methodLabel: "Cổng thanh toán payOS",
  };
  it("thư kích hoạt gói: có tiền thì nêu số tiền + hình thức + mã giao dịch", () => {
    const html = planActivatedEmailHtml({ ...base, amount: 199000 });
    expect(html).toContain("199.000₫");
    expect(html).toContain("Cổng thanh toán payOS");
    expect(html).toContain("payos:FT26");
    expect(html).toContain("19/09/2026 – 19/10/2026");
    expect(html).toContain("ghi nhận thanh toán");
  });
  it("thư kích hoạt gói 0₫ (HQ tặng kỳ): không nói thanh toán, không hiện số tiền", () => {
    const html = planActivatedEmailHtml({ ...base, amount: 0, externalRef: null });
    expect(html).not.toContain("ghi nhận thanh toán");
    expect(html).not.toContain("Số tiền");
    expect(html).not.toContain("Mã giao dịch");
  });
  it("thư nhắc hạn: mốc 1 ngày nói ngày mai, dùng thử nói kỳ dùng thử", () => {
    const end = new Date("2026-09-26T03:00:00Z");
    const paid7 = { fullName: "Lan", planName: "Growth", daysLeft: 7, periodEnd: end, isTrial: false };
    expect(renewalReminderSubject(paid7)).toBe("Hubsell — Gói Growth còn 7 ngày (hết hạn 26/09/2026)");
    expect(renewalReminderEmailHtml(paid7)).toContain("Gia hạn ngay");
    const trial1 = { ...paid7, daysLeft: 1, isTrial: true };
    expect(renewalReminderSubject(trial1)).toBe("Hubsell — Kỳ dùng thử hết hạn ngày mai (26/09/2026)");
    expect(renewalReminderEmailHtml(trial1)).toContain("Chọn gói");
  });
});

describe("vnDayWindow — cửa sổ ngày lịch VN của worker nhắc hạn", () => {
  // 19/09/2026 09:00 VN = 02:00Z
  const now = new Date("2026-09-19T02:00:00Z");
  it("mốc 7 ngày = trọn ngày 26/09 giờ VN", () => {
    const w = vnDayWindow(now, 7);
    expect(w.from.toISOString()).toBe("2026-09-25T17:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-09-26T17:00:00.000Z");
  });
  it("hết hạn hôm qua = trọn ngày 18/09 giờ VN", () => {
    const w = vnDayWindow(now, -1);
    expect(w.from.toISOString()).toBe("2026-09-17T17:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-09-18T17:00:00.000Z");
  });
});

describe("thư nhắc nối gian (khách mới 1 ngày chưa nối gian, 09/10/2026)", () => {
  it("một nút duy nhất về trang Kênh bán, tên khách được escape, mời trả lời thư", () => {
    const html = connectReminderEmailHtml({ fullName: "<b>Lan</b>" });
    expect(html).toContain("&lt;b&gt;Lan&lt;/b&gt;");
    expect(html).not.toContain("<b>Lan</b>");
    expect(html.match(/<a href=/g)?.length).toBe(1);
    expect(html).toContain("/channels");
    expect(html).toContain("Nối gian hàng");
    expect(html).toContain("Trả lời thẳng email này");
    expect(CONNECT_REMINDER_SUBJECT).toContain("lãi hay lỗ");
  });
});

describe("thư nhắc thêm sản phẩm (khách chọn bán tại cửa hàng, 1 ngày kho còn trống, 04/12/2026)", () => {
  it("một nút duy nhất về Tổng kho, không nhắc nối gian, tên khách được escape, mời trả lời thư", () => {
    const html = storeReminderEmailHtml({ fullName: "<b>Lan</b>" });
    expect(html).toContain("&lt;b&gt;Lan&lt;/b&gt;");
    expect(html).not.toContain("<b>Lan</b>");
    expect(html.match(/<a href=/g)?.length).toBe(1);
    expect(html).toContain('/products"');
    expect(html).toContain("Thêm sản phẩm");
    expect(html).not.toContain("/channels");
    expect(html).not.toContain("Nối gian");
    expect(html).toContain("Trả lời thẳng email này");
    expect(STORE_REMINDER_SUBJECT).toContain("hóa đơn đầu tiên");
    expect(STORE_REMINDER_SUBJECT).not.toBe(CONNECT_REMINDER_SUBJECT);
  });
});

describe("reminderFor — thư nào cho khách chưa nối sàn ở mốc nhắc (04/12/2026)", () => {
  it("chưa có gian nào (chưa chọn, hoặc chọn sàn rồi bỏ dở) → thư nhắc nối gian", () => {
    expect(reminderFor({ hasStoreChannel: false, hasProducts: false })).toBe("connect");
    // Không có gian thì máy chủ không cho tạo sản phẩm; nếu có dữ liệu lạ vẫn coi là chưa bắt đầu.
    expect(reminderFor({ hasStoreChannel: false, hasProducts: true })).toBe("connect");
  });
  it("đã chọn bán tại cửa hàng, kho còn trống → thư nhắc thêm sản phẩm", () => {
    expect(reminderFor({ hasStoreChannel: true, hasProducts: false })).toBe("store");
  });
  it("đã chọn bán tại cửa hàng và kho đã có sản phẩm → không gửi thư nào", () => {
    expect(reminderFor({ hasStoreChannel: true, hasProducts: true })).toBeNull();
  });
});

describe("thư nhắc một lần khách đăng ký lâu chưa nối gian (25/10/2026)", () => {
  it("nêu ngày đăng ký theo giờ VN, một nút về trang Kênh bán, tên khách được escape, mời trả lời", () => {
    const html = connectNudgeEmailHtml({
      fullName: "<b>Lan</b>",
      signedUpAt: new Date("2026-10-01T17:30:00Z"), // 00:30 02/10 giờ VN
    });
    expect(html).toContain("&lt;b&gt;Lan&lt;/b&gt;");
    expect(html).toContain("02/10/2026");
    expect(html).not.toContain("Hôm qua");
    expect(html.match(/<a href=/g)?.length).toBe(1);
    expect(html).toContain("/channels");
    expect(html).toContain("Shopee, TikTok Shop hoặc Lazada");
    expect(html).toContain("Trả lời thẳng email này");
    expect(CONNECT_NUDGE_SUBJECT).toContain("để trống");
  });
});

describe("thư thông báo Quay video đóng hàng (27/11/2026)", () => {
  const html = featurePackVideoEmailHtml({ fullName: "<b>Lan</b>" });

  it("một nút duy nhất về trang Video đóng hàng, tên khách được escape, mời trả lời thư", () => {
    expect(html).toContain("&lt;b&gt;Lan&lt;/b&gt;");
    expect(html).not.toContain("<b>Lan</b>");
    expect(html.match(/<a href=/g)?.length).toBe(1);
    expect(html).toContain("/orders/videos");
    expect(html).toContain("Đồng ý và bắt đầu");
    expect(html).toContain("trả lời thư này");
    expect(FEATURE_PACK_VIDEO_SUBJECT).toContain("Quay video đóng hàng");
  });

  it("giá, giờ tặng, trần ngày lưu đọc từ hằng số — không gõ tay", () => {
    expect(html).toContain(`${PACK_VIDEO_HOUR_PRICE_VND.toLocaleString("vi-VN")}₫ một giờ`);
    expect(html).toContain(`${PACK_VIDEO_WELCOME_HOURS} giờ quay`);
    expect(html).toContain(`tối đa ${RETENTION_DAYS.HARD_CAP} ngày`);
    // 2.000 đ / giờ, 36 giây / đơn → 100 đơn / giờ, 20 đ / đơn — khớp bảng giá landing.
    expect(html).toContain("đủ cho 100 đơn, khoảng 20₫ một đơn");
  });

  it("chỉ nói điều đang chạy: webcam trên máy tính, điện thoại sắp có, không hứa thắng khiếu nại", () => {
    expect(html).toContain("webcam USB");
    expect(html).toContain("sắp có");
    expect(html).not.toMatch(/thắng khiếu nại|đòi lại|camera an ninh/i);
  });

  it("hai ảnh ở guide-assets (khung video vẽ + ô chọn camera), ảnh nào cũng có alt", () => {
    expect(html).toContain("/guide-assets/pack-video-khung-hinh.png");
    expect(html).toContain("/guide-assets/pack-video-chon-camera.png");
    const imgs = html.match(/<img [^>]*>/g) ?? [];
    expect(imgs.length).toBe(2);
    for (const img of imgs) expect(img).toMatch(/alt="[^"]+"/);
  });

  it("camera cận cảnh nói rõ là tùy chọn — một webcam vẫn quay được", () => {
    expect(html).toContain("camera cận cảnh");
    expect(html).toContain("Không bắt buộc, một webcam vẫn quay được");
  });

  it("ảnh trong thư có tệp thật trong frontend/public/guide-assets", () => {
    for (const file of ["pack-video-khung-hinh.png", "pack-video-chon-camera.png"]) {
      expect(existsSync(join(__dirname, "../../../../frontend/public/guide-assets", file))).toBe(true);
    }
  });
});

describe("thư thông báo Bán tại quầy — bản web (03/12/2026)", () => {
  const html = featurePosEmailHtml({ fullName: "<b>Lan</b>" });

  it("một nút duy nhất về /pos, tên khách được escape, mời trả lời thư", () => {
    expect(html).toContain("&lt;b&gt;Lan&lt;/b&gt;");
    expect(html).not.toContain("<b>Lan</b>");
    expect(html.match(/<a href=/g)?.length).toBe(1);
    expect(html).toMatch(/href="[^"]*\/pos"/);
    expect(html).toContain("trả lời thư này");
    expect(FEATURE_POS_SUBJECT).toContain("Bán tại quầy");
  });

  it("chỉ nói điều đang chạy: không mất mạng, không hóa đơn điện tử, không app điện thoại, phiếu không gọi là hóa đơn", () => {
    expect(html).not.toMatch(/mất mạng|offline|hóa đơn điện tử|hóa đơn VAT|hóa đơn đỏ|App Store|CH Play|điện thoại/i);
    expect(html).toContain("phiếu thanh toán");
  });

  it("một ảnh màn bán ở guide-assets, có alt, có tệp thật", () => {
    const imgs = html.match(/<img [^>]*>/g) ?? [];
    expect(imgs.length).toBe(1);
    expect(imgs[0]).toContain("/guide-assets/pos-man-ban.png");
    expect(imgs[0]).toMatch(/alt="[^"]+"/);
    expect(existsSync(join(__dirname, "../../../../frontend/public/guide-assets/pos-man-ban.png"))).toBe(true);
  });

  it("đã có khóa gửi \"pos\" (vé feature-pos)", () => {
    expect(ANNOUNCE_FEATURES.pos?.kind).toBe("feature-pos");
  });
});

describe("featureOrderPnlEmailHtml — thư tab Lãi lỗ đơn hàng trên app (16/12)", () => {
  const html = featureOrderPnlEmailHtml({ fullName: "<b>Lan</b>" });

  it("hai nút về hai kho, tên khách được escape, mời trả lời thư", () => {
    expect(html).toContain("&lt;b&gt;Lan&lt;/b&gt;");
    expect(html).not.toContain("<b>Lan</b>");
    expect(html.match(/<a href=/g)?.length).toBe(2);
    expect(html).toContain("apps.apple.com/vn/app/id6819512670");
    expect(html).toContain("id=vn.hubsell.app");
    expect(html).toContain("trả lời thư này");
    expect(FEATURE_ORDER_PNL_SUBJECT).toContain("lãi hay lỗ");
  });

  it("hai ảnh app có alt, có tệp thật, và thư nói rõ là đơn mẫu", () => {
    const imgs = html.match(/<img [^>]*>/g) ?? [];
    expect(imgs.length).toBe(2);
    for (const tag of imgs) {
      expect(tag).toMatch(/alt="[^"]+"/);
      const file = tag.match(/guide-assets\/([\w-]+\.png)/)?.[1] ?? "thieu";
      expect(existsSync(join(__dirname, "../../../../frontend/public/guide-assets", file))).toBe(true);
    }
    expect(html).toContain("đơn mẫu");
  });

  it("số của đơn mẫu tự khép: 159.000 − 10.000 − 38.740 − 2.235 − 115.000 = −6.975", () => {
    expect(159000 - 115000).toBe(44000);
    expect(159000 - 10000 - 38740 - 2235 - 115000).toBe(-6975);
    for (const s of ["159.000₫", "115.000₫", "44.000₫", "6.975₫"]) expect(html).toContain(s);
  });

  it("đã có khóa gửi \"order-pnl\" (vé feature-order-pnl)", () => {
    expect(ANNOUNCE_FEATURES["order-pnl"]?.kind).toBe("feature-order-pnl");
  });
});

describe("signupWindow — cửa sổ đăng ký của worker nhắc nối gian", () => {
  it("mốc 24 giờ = đăng ký từ 48 giờ tới 24 giờ trước", () => {
    const now = new Date("2026-10-09T03:00:00Z");
    const w = signupWindow(now, 24);
    expect(w.from.toISOString()).toBe("2026-10-07T03:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-10-08T03:00:00.000Z");
  });
});
