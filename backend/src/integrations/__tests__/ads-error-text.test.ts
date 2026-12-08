// ============================================================
// TEST câu lỗi tiếng Việt của lệnh ghi quảng cáo + luật chặn đổi mục tiêu ROAS
// theo trạng thái chiến dịch (08/12/2026) — THUẦN, không DB, không gọi sàn.
// ============================================================

import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { adsWriteErrorText, roasTargetWriteBlock } from "../shopee/ads-error-text";
import { isAdsWriteRateLimited } from "../shopee/ads-auto-execute";

describe("roasTargetWriteBlock — chiến dịch không chạy thì không gửi lệnh đổi mục tiêu", () => {
  it("đang chạy / chưa tới ngày chạy / trạng thái lạ: không chặn", () => {
    for (const status of ["ongoing", "scheduled", "", "trang_thai_moi", null, undefined]) {
      expect(roasTargetWriteBlock(status)).toBeNull();
    }
  });

  it("tạm dừng: chặn, câu chỉ đúng việc cần làm", () => {
    const msg = roasTargetWriteBlock("paused");
    expect(msg).toContain("đang tạm dừng");
    expect(msg).toContain("Bật lại chiến dịch");
  });

  it("đã kết thúc / đã đóng / đã xóa: chặn", () => {
    expect(roasTargetWriteBlock("ended")).toContain("đã kết thúc");
    expect(roasTargetWriteBlock("closed")).toContain("đã đóng");
    expect(roasTargetWriteBlock("deleted")).toContain("đã xóa");
  });
});

describe("adsWriteErrorText — đổi mã sàn thành câu tiếng Việt ở mép hiển thị", () => {
  it("ca thật 25/11: error_server khi đổi mục tiêu trên chiến dịch tạm dừng", () => {
    const out = adsWriteErrorText("error_server: Something wrong. Please try later.");
    expect(out).toContain("Shopee chưa nhận lệnh");
    expect(out).toContain("không ở trạng thái đang chạy");
    expect(out).toContain("(mã sàn: error_server)");
    expect(out).not.toContain("Something wrong");
  });

  it("mã đã có căn cứ: mỗi mã một câu, luôn kèm mã sàn", () => {
    expect(
      adsWriteErrorText("ads.edit.invalid_action: Edit Action is invalid as per the current status of the campaign.")
    ).toBe(
      "Shopee không cho làm thao tác này ở trạng thái hiện tại của chiến dịch. Bấm Làm mới để xem trạng thái mới nhất. (mã sàn: ads.edit.invalid_action)"
    );
    expect(adsWriteErrorText("ads.campaign.error_daily_budget_range: The budget set is invalid.")).toBe(
      "Ngân sách ngày nằm ngoài khoảng Shopee cho phép. (mã sàn: ads.campaign.error_daily_budget_range)"
    );
  });

  it("mã quá nhịp (cả dạng chấm lẫn gạch dưới, lời sàn trống): câu sàn đang giới hạn", () => {
    for (const raw of [
      "ads.rate_limit.campaign_level: Too many requests at the moment, please try again later.",
      "ads_rate_limit_shop_api: ",
    ]) {
      expect(adsWriteErrorText(raw)).toContain("Shopee đang giới hạn số lệnh");
    }
  });

  it("mã lạ: không đoán nghĩa, giữ nguyên lời sàn + mã", () => {
    expect(adsWriteErrorText("ads.campaign.something_new: Brand new reason.")).toBe(
      'Sàn từ chối lệnh, lời của sàn: "Brand new reason." (mã sàn: ads.campaign.something_new)'
    );
    expect(adsWriteErrorText("ads.campaign.something_new: ")).toBe(
      "Sàn từ chối lệnh, không kèm lý do (mã sàn: ads.campaign.something_new)"
    );
  });

  it("không phải mã sàn → trả nguyên: câu của Hubsell, lỗi mạng, Lazada, HTTP", () => {
    for (const raw of [
      "Cổng gọi sàn: gian đang bị hạn chế, quay lại sau 60 giây",
      "Chiến dịch không đang chạy — không có gì để tạm dừng.",
      "Shopee refresh token lỗi: error_server — busy",
      "fetch failed",
      "socket hang up",
      "HTTP 429",
      "E0500 campaign not found",
      "ApiCallLimit App call limit",
      "partner.shopeemobile.com unreachable",
    ]) {
      expect(adsWriteErrorText(raw)).toBe(raw);
    }
  });

  it("rỗng / null → null", () => {
    expect(adsWriteErrorText(null)).toBeNull();
    expect(adsWriteErrorText(undefined)).toBeNull();
    expect(adsWriteErrorText("   ")).toBeNull();
  });

  it("KHÔNG được dùng câu đã dịch để phân loại quá nhịp — sổ phải giữ nguyên văn", () => {
    // Chuỗi gốc: executor nhận ra quá nhịp → DEFERRED, xung kế thử lại.
    const raw = "ads.rate_limit.exceed_shop_api: Too many requests for the shop at the moment";
    expect(isAdsWriteRateLimited(ChannelName.SHOPEE, raw)).toBe(true);
    // error_server là từ chối nghiệp vụ: trước và sau khi dịch đều không thành "quá nhịp".
    const serverErr = "error_server: Something wrong. Please try later.";
    expect(isAdsWriteRateLimited(ChannelName.SHOPEE, serverErr)).toBe(false);
    expect(isAdsWriteRateLimited(ChannelName.SHOPEE, adsWriteErrorText(serverErr))).toBe(false);
  });
});
