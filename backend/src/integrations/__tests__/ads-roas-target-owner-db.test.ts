// ============================================================
// CHỦ SHOP ĐỔI MỤC TIÊU ROAS TRONG HUBSELL — chặn theo trạng thái chiến dịch (08/12/2026).
//
// Ca thật 25/11: khách bấm "Nâng lên 4,6x" trên chiến dịch đang tạm dừng, Shopee
// trả error_server, sổ ghi "Sàn từ chối" kèm câu tiếng Anh. Đo prod: 4/4 lệnh
// hỏng đều là chiến dịch không chạy; một gian bật lại rồi bấm lại thì thành công.
// Nay: chiến dịch tạm dừng / đã kết thúc → trả câu tiếng Việt, KHÔNG gọi sàn,
// KHÔNG ghi sổ. Chiến dịch đang chạy → đi đúng đường cũ, sổ vẫn giữ nguyên văn mã sàn.
// DB dev + gian tự dựng; tầng gọi sàn và cấp quyền được MOCK.
// ============================================================
import "./load-env";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";

vi.mock("../shopee/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../shopee/client")>();
  return { ...mod, editManualProductAdsRaw: vi.fn() };
});
vi.mock("../hubsell-ads", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../hubsell-ads")>();
  return {
    ...mod,
    resolveShopeeAdsAccess: vi.fn().mockResolvedValue({ accessToken: "t", shopId: "1", cfg: {} }),
  };
});

import { editManualProductAdsRaw } from "../shopee/client";
import { setRoasTargetByOwner } from "../shopee/ads-auto-execute";
import { adsWriteErrorText } from "../shopee/ads-error-text";

const edit = vi.mocked(editManualProductAdsRaw);

describe("setRoasTargetByOwner — chặn theo trạng thái chiến dịch", () => {
  let fx: StockFixture;
  let seq = 0;
  const channel = () => prisma.channel.findUniqueOrThrow({ where: { id: fx.channelId } });
  const logsOf = (rowId: string) =>
    prisma.adsActionLog.findMany({ where: { adsCampaignId: rowId, action: "change_roas_target" } });

  async function addCampaign(status: string) {
    seq += 1;
    return prisma.adsCampaign.create({
      data: {
        channelId: fx.channelId,
        campaignId: `${Date.now()}${seq}`,
        name: `roas-${status}-${seq}`,
        status,
        biddingMethod: "auto",
        roasTarget: 4.2,
        budget: 100_000,
      },
    });
  }

  beforeAll(async () => {
    fx = await createStockFixture("adsroasowner");
  });
  beforeEach(() => {
    edit.mockReset();
  });
  afterAll(async () => {
    await fx?.cleanup();
  });

  it.each(["paused", "ended", "closed", "deleted"])(
    "chiến dịch %s → câu tiếng Việt, không gọi sàn, không ghi sổ, mục tiêu giữ nguyên",
    async (status) => {
      const row = await addCampaign(status);
      const out = await setRoasTargetByOwner(await channel(), row.id, 4.6);

      expect(out.ok).toBe(false);
      expect(out.error).toMatch(/^Chiến dịch (đang tạm dừng|đã kết thúc|đã đóng|đã xóa)/);
      expect(out.error).not.toMatch(/error_server|Something wrong/);
      expect(edit).not.toHaveBeenCalled();
      expect(await logsOf(row.id)).toHaveLength(0);
      const after = await prisma.adsCampaign.findUniqueOrThrow({ where: { id: row.id } });
      expect(Number(after.roasTarget)).toBe(4.2);
    }
  );

  it("chiến dịch tạm dừng: câu nói rõ phải bật lại trước", async () => {
    const row = await addCampaign("paused");
    const out = await setRoasTargetByOwner(await channel(), row.id, 4.6);
    expect(out.error).toContain("đang tạm dừng");
    expect(out.error).toContain("Bật lại chiến dịch");
  });

  it("chiến dịch đang chạy → gửi lệnh thật như cũ, ghi sổ SUCCESS, cập nhật mục tiêu", async () => {
    const row = await addCampaign("ongoing");
    edit.mockResolvedValue({ error: "" });

    const out = await setRoasTargetByOwner(await channel(), row.id, 4.6);
    expect(out).toMatchObject({ ok: true, roasTarget: 4.6 });
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0][0]).toMatchObject({ editAction: "change_roas_target", roasTarget: 4.6 });
    const logs = await logsOf(row.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "SUCCESS", mode: "manual", error: null });
    const after = await prisma.adsCampaign.findUniqueOrThrow({ where: { id: row.id } });
    expect(Number(after.roasTarget)).toBe(4.6);
    expect(Number(after.roasTargetPrev)).toBe(4.2);
  });

  it("chiến dịch chưa tới ngày chạy (scheduled): chưa có căn cứ nên KHÔNG chặn, vẫn gửi lên sàn", async () => {
    const row = await addCampaign("scheduled");
    edit.mockResolvedValue({ error: "" });
    const out = await setRoasTargetByOwner(await channel(), row.id, 4.6);
    expect(out.ok).toBe(true);
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it("sàn vẫn từ chối chiến dịch đang chạy → sổ GIỮ NGUYÊN VĂN mã sàn, câu tiếng Việt chỉ ở mép hiển thị", async () => {
    const row = await addCampaign("ongoing");
    edit.mockResolvedValue({ error: "error_server", message: "Something wrong. Please try later." });

    const out = await setRoasTargetByOwner(await channel(), row.id, 4.6);
    expect(out.ok).toBe(false);
    const logs = await logsOf(row.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "FAILED", error: "error_server: Something wrong. Please try later." });
    expect(adsWriteErrorText(logs[0].error)).toContain("Shopee chưa nhận lệnh");
    const after = await prisma.adsCampaign.findUniqueOrThrow({ where: { id: row.id } });
    expect(Number(after.roasTarget)).toBe(4.2);
  });
});
