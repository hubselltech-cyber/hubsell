// Kéo danh mục song song tối đa MAX_PARALLEL gian (03/11/2026). Giả prisma + giả lượt kéo.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  shopName: string;
  channelName: string;
  nextProductSyncAt: Date | null;
  productSyncRequestedAt: Date | null;
};

const state = vi.hoisted(() => ({
  rows: [] as Row[],
  release: new Map<string, () => void>(),
  active: 0,
  peak: 0,
  started: [] as string[],
  /** Số dòng ChannelProduct của từng gian (vắng = 0) — để kiểm "gian ít dòng trước". */
  rowCounts: new Map<string, number>(),
  /** Danh sách gian mà worker đem đi đếm ở mỗi lượt nhận việc. */
  counted: [] as string[][],
}));

vi.mock("../../lib/prisma", () => ({
  prisma: {
    // Đếm dòng theo DANH SÁCH gian đang chờ (lib/relation-count.ts) — không còn `orderBy: { channelProducts: { _count } }`.
    channelProduct: {
      groupBy: async ({ where }: { where: { channelId: { in: string[] } } }) => {
        state.counted.push([...where.channelId.in]);
        return where.channelId.in
          .filter((id) => state.rowCounts.has(id))
          .map((id) => ({ channelId: id, _count: { _all: state.rowCounts.get(id)! } }));
      },
    },
    channel: {
      // Làn khách bấm nút: các gian đến hạn có mốc xin, chờ lâu trước, tối đa `take`.
      findMany: async ({ where, take }: { where: { nextProductSyncAt: { lte: Date } }; take: number }) =>
        state.rows
          .filter((r) => r.nextProductSyncAt && r.nextProductSyncAt <= where.nextProductSyncAt.lte && r.productSyncRequestedAt)
          .sort((a, b) => a.productSyncRequestedAt!.getTime() - b.productSyncRequestedAt!.getTime())
          .slice(0, take),
      findFirst: async ({ where }: { where: { productSyncRequestedAt?: unknown; nextProductSyncAt: { lte: Date } } }) =>
        state.rows.find(
          (r) =>
            r.nextProductSyncAt &&
            r.nextProductSyncAt <= where.nextProductSyncAt.lte &&
            (where.productSyncRequestedAt === undefined || r.productSyncRequestedAt)
        ) ?? null,
      updateMany: async ({ where, data }: { where: { id: string | { notIn: string[] }; nextProductSyncAt: unknown }; data: { nextProductSyncAt: Date } }) => {
        if (typeof where.id !== "string") {
          // recoverStrandedClaims: có xin kéo + lịch trong cửa sổ + không do tiến trình này giữ.
          const { notIn } = where.id;
          const win = where.nextProductSyncAt as { gt: Date; lte: Date };
          const hit = state.rows.filter(
            (x) =>
              !notIn.includes(x.id) &&
              x.productSyncRequestedAt &&
              x.nextProductSyncAt &&
              x.nextProductSyncAt > win.gt &&
              x.nextProductSyncAt <= win.lte
          );
          for (const x of hit) x.nextProductSyncAt = data.nextProductSyncAt;
          return { count: hit.length };
        }
        const r = state.rows.find((x) => x.id === where.id);
        if (!r) return { count: 0 };
        // Trả về hàng chờ khi tắt: điều kiện { gt: now }.
        const cond = where.nextProductSyncAt as { gt?: Date } | Date;
        const ok =
          cond instanceof Date
            ? r.nextProductSyncAt?.getTime() === cond.getTime()
            : Boolean(cond?.gt && r.nextProductSyncAt && r.nextProductSyncAt > cond.gt);
        if (!ok) return { count: 0 };
        r.nextProductSyncAt = data.nextProductSyncAt;
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const r = state.rows.find((x) => x.id === where.id);
        if (r) Object.assign(r, data);
        return r;
      },
    },
  },
}));

vi.mock("../../marketplace/product-sync", () => ({
  syncChannelProducts: (ch: Row) => {
    state.active++;
    state.peak = Math.max(state.peak, state.active);
    state.started.push(ch.id);
    return new Promise((resolve, reject) => {
      state.release.set(ch.id, () => {
        state.active--;
        if (ch.id === "loi") reject(new Error("sàn bận"));
        else resolve({ scanned: 1, created: 0, updated: 1, delisted: 0, deactivated: 0, costAutoFilled: 0 });
      });
    });
  },
}));

vi.mock("../../lib/cost-price", () => ({
  invalidateOwnerCostCaches: async () => {},
  repairZeroCostLinesForChannel: async () => ({ byId: 0, byCode: 0 }),
}));

const tick = () => new Promise((r) => setTimeout(r, 15));
const past = () => new Date(Date.now() - 1000);
const row = (id: string): Row => ({
  id,
  shopName: id,
  channelName: "TIKTOK",
  nextProductSyncAt: past(),
  productSyncRequestedAt: past(),
});
const finish = async (id: string) => {
  state.release.get(id)!();
  state.release.delete(id);
  await tick();
};

describe("runProductCatalogSync song song", () => {
  beforeEach(() => {
    state.rows = [];
    state.release.clear();
    state.active = 0;
    state.peak = 0;
    state.started = [];
    state.rowCounts.clear();
    state.counted = [];
  });

  it("gian khách bấm nút: gian ÍT DÒNG được kéo trước, bằng nhau thì gian chờ lâu trước; chỉ đếm đúng các gian đang chờ", async () => {
    const { runProductCatalogSync } = await import("../product-catalog-sync");
    const at = (id: string, secondsAgo: number): Row => ({ ...row(id), productSyncRequestedAt: new Date(Date.now() - secondsAgo * 1000) });
    // Chờ lâu nhất là gian 9.000 dòng; hai gian 40 dòng; một gian chưa có dòng nào; một gian lịch đêm (không bấm nút).
    state.rows = [at("to", 50), at("nho", 40), at("nho-sau", 30), at("moi-noi", 20), { ...row("dem"), productSyncRequestedAt: null }];
    state.rowCounts = new Map([["to", 9000], ["nho", 40], ["nho-sau", 40]]);
    void runProductCatalogSync();
    await tick();
    expect(state.started).toEqual(["moi-noi", "nho", "nho-sau"]);
    expect(state.counted[0]).toEqual(["to", "nho", "nho-sau", "moi-noi"]);
    await finish("moi-noi");
    expect(state.started).toEqual(["moi-noi", "nho", "nho-sau", "to"]);
    await finish("nho");
    // Hết gian bấm nút mới tới lịch đêm; còn một gian chờ thì không cần đếm.
    expect(state.started).toEqual(["moi-noi", "nho", "nho-sau", "to", "dem"]);
    expect(state.counted.every((ids) => ids.length > 1 && !ids.includes("dem"))).toBe(true);
    for (const id of ["nho-sau", "to", "dem"]) await finish(id);
    expect(state.active).toBe(0);
  });

  it("kéo tối đa MAX_PARALLEL gian; một gian kéo lâu không chặn các gian khác; hết việc thì dừng", async () => {
    const { MAX_PARALLEL, runProductCatalogSync } = await import("../product-catalog-sync");
    expect(MAX_PARALLEL).toBe(3);
    state.rows = ["lau", "a", "b", "c", "d"].map(row);
    void runProductCatalogSync();
    await tick();
    expect(state.started).toEqual(["lau", "a", "b"]);

    // "lau" chưa xong mà c, d vẫn được chạy khi có chỗ trống.
    await finish("a");
    expect(state.started).toEqual(["lau", "a", "b", "c"]);
    await finish("b");
    expect(state.started).toEqual(["lau", "a", "b", "c", "d"]);
    await finish("c");
    await finish("d");
    expect(state.peak).toBe(3);
    await finish("lau");
    expect(state.active).toBe(0);
    expect(state.release.size).toBe(0);
  });

  it("không nhận trùng một gian; gian lỗi không chặn gian khác và ghi lịch thử lại", async () => {
    const { runProductCatalogSync } = await import("../product-catalog-sync");
    state.rows = ["loi", "x"].map(row);
    void runProductCatalogSync();
    await tick();
    void runProductCatalogSync(); // poll đến giữa chừng
    await tick();
    expect(state.started).toEqual(["loi", "x"]);
    await finish("loi");
    await finish("x");
    const loi = state.rows.find((r) => r.id === "loi") as Row & { productSyncError?: string };
    expect(loi.productSyncError).toBe("sàn bận");
    expect(loi.productSyncRequestedAt).toBeNull();
    expect(loi.nextProductSyncAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("gian bị worker cũ bỏ rơi: nhịp poll kế trả về và kéo; gian mới nhận dưới 90 giây, lịch đêm, gian đang kéo không bị đụng", async () => {
    const { runProductCatalogSync } = await import("../product-catalog-sync");
    const inMin = (m: number) => new Date(Date.now() + m * 60_000);
    state.rows = [
      { ...row("bo-roi"), nextProductSyncAt: inMin(56) }, // nhận từ 4 phút trước, không ai giữ
      { ...row("vua-nhan"), nextProductSyncAt: inMin(59.5) }, // nhận 30 giây trước, có thể worker khác đang kéo
      { ...row("lich-dem"), nextProductSyncAt: inMin(30), productSyncRequestedAt: null },
    ];
    void runProductCatalogSync();
    await tick();
    expect(state.started).toEqual(["bo-roi"]);
    // Đang kéo: lịch đã đẩy xa. Giả lịch lọt lại vào cửa sổ, poll kế cũng không được trả về.
    const running = state.rows.find((r) => r.id === "bo-roi")!;
    running.nextProductSyncAt = inMin(50);
    void runProductCatalogSync();
    await tick();
    expect(state.started).toEqual(["bo-roi"]);
    await finish("bo-roi");
    expect(state.rows.find((r) => r.id === "lich-dem")!.nextProductSyncAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("tắt worker: trả MỌI gian đang kéo về hàng chờ, không nhận gian mới", async () => {
    const { runProductCatalogSync, stopProductCatalogSync } = await import("../product-catalog-sync");
    state.rows = ["p", "q", "r", "s"].map(row);
    void runProductCatalogSync();
    await tick();
    await stopProductCatalogSync();
    const now = Date.now();
    for (const id of ["p", "q", "r"]) {
      expect(state.rows.find((x) => x.id === id)!.nextProductSyncAt!.getTime()).toBeLessThanOrEqual(now);
    }
    for (const id of ["p", "q", "r"]) await finish(id);
    expect(state.started).not.toContain("s");
  });
});
