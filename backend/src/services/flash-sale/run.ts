// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — MỘT LƯỢT CHẠY CỦA MỘT GIAN
// docs/FLASH-SALE-TU-DONG.md · worker gọi: workers/flash-sale.ts (vé theo gian, nextRunAt)
//
// Một lượt làm theo thứ tự:
//   1. Đợt đã hết khung → đóng, đọc lại phần sàn giữ (hàng không bán hết về lại bể chung).
//   2. Đợt CHƯA chạy phải gỡ: chiến dịch vừa bị sửa (STALE) / tắt / xóa, hoặc gian không còn được chạy.
//      Đợt ĐANG chạy mà chiến dịch bị TẮT / XÓA → dừng đợt trên sàn (STOPPED). Chỉ SỬA thì đợt đang chạy giữ nguyên.
//   3. Lưới đỡ: phân loại đã nối kho mà Tổng kho không còn đủ hàng (Có thể bán < 0) → gỡ khỏi đợt chưa
//      chạy để sàn nhả tồn trước khi Hubsell hạ tồn ("nhả trước, hạ sau").
//   4. Chiến dịch nào TỚI LÚC đưa lên sàn (giờ chạy − số phút khách đặt) thì tính (rules.ts) → tạo đợt →
//      đọc lại phần sàn giữ → Tổng kho + các gian khác nhận số mới. Sàn giữ tồn từ lúc tạo nên KHÔNG tạo sớm.
//   5. Ghi kết quả vào dòng vé của gian + hẹn lượt kế (mốc đưa lên sàn kế tiếp / cuối đợt đang chạy).
//
// HAI SÀN KHÁC NHAU Ở ĐÂU thì đọc từ rules.ts › PLATFORM_TRAITS, không rẽ nhánh theo tên sàn: sàn không
// giữ tồn cho đợt (TikTok) thì bỏ hẳn các bước về phần sàn giữ (đọc lại, lưới đỡ, tính vào Đang giữ);
// sàn cho shop tự đặt giờ (TikTok) thì khung giờ dựng từ chính chiến dịch, không hỏi sàn.
//
// CHẾ ĐỘ (flashSaleMode): "live" = gửi lệnh GHI lên sàn; "shadow" = CHẠY THỬ: tính và ghi lại đợt sẽ tạo
// (trạng thái SHADOW) để soi, không gọi lệnh ghi nào. Không đặt biến FLASH_SALE_MODE thì theo từng sàn
// (rules.ts › PLATFORM_TRAITS.liveByDefault — từ 29/12/2026 Shopee gửi thật, TikTok chạy thử).
//
// RÀO QUY MÔ (docs mục "Quy mô"): không giữ trạng thái trong RAM — khóa lượt = nextRunAt của dòng vé
// (worker giành bằng UPDATE có điều kiện); mỗi chiến dịch ≤ 10 sản phẩm nên mọi câu đọc đều có trần; lệnh
// sàn đi qua cổng có trần riêng; lỗi của một gian chỉ ghi vào dòng của gian đó, không ném ra vòng worker.
// ============================================================

import { Prisma, type Channel, type FlashSaleCampaign, type FlashSaleSession } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { availableNet, getSafetyStockDefault } from "../../integrations/inventory-push";
import { isGatewayDefer } from "../marketplace-gateway";
import { notify } from "../notifications";
import { campaignDrafts, feeRateOf, loadProducts, refreshFeeRateIfStale, traitsOf } from "./data";
import { driverFor, type FlashSaleDriver } from "./driver";
import { healPromoHold, setReservedCounted, writeChannelReserved } from "./reserved";
import {
  freeSlots,
  isDue,
  planProduct,
  platformTraits,
  SYNTHETIC_SLOT_PREFIX,
  upcomingSessions,
  type CampaignSchedule,
  type DueSession,
  type PlatformTraits,
  type ProductPlan,
  type SlotLike,
} from "./rules";
import { upcomingSlots } from "./slots";

export type FlashSaleMode = "live" | "shadow";

/**
 * Chế độ chạy của MỘT SÀN. Biến FLASH_SALE_MODE ép cả hệ thống: "shadow" = mọi sàn chạy thử (ĐƯỜNG LUI,
 * không cần deploy lại mã), "live" = mọi sàn gửi thật. Không đặt = theo từng sàn: sàn đã đo đủ lệnh ghi
 * trên gian nhà thì gửi thật, sàn chưa đo thì chạy thử (PLATFORM_TRAITS.liveByDefault).
 */
export function flashSaleMode(platform: string, env: NodeJS.ProcessEnv = process.env): FlashSaleMode {
  if (env.FLASH_SALE_MODE === "live") return "live";
  if (env.FLASH_SALE_MODE === "shadow") return "shadow";
  return platformTraits(platform)?.liveByDefault ? "live" : "shadow";
}

export type LeafState = "ok" | "rejected" | "released";

export interface SessionPayload {
  products: {
    itemId: string;
    name: string;
    leaves: {
      externalId: string;
      variantName: string | null;
      listPrice: number;
      promoPrice: number;
      /** Số lượng đưa vào đợt; 0 khi `unlimited`. */
      promoStock: number;
      /** Không giới hạn số bán (chỉ sàn cho bỏ trống số lượng). Vắng = có giới hạn. */
      unlimited?: boolean;
      profit: number | null;
      state: LeafState;
      reason?: string;
    }[];
  }[];
  /** Sản phẩm của chiến dịch mà không vào đợt, kèm lý do. */
  skipped: { itemId: string; name: string; reason: string }[];
}

export interface RunDeps {
  /** undefined = lấy theo sàn của gian; null = sàn chưa hỗ trợ. */
  driver?: FlashSaleDriver | null;
  mode?: FlashSaleMode;
  /** Các quãng chờ trước mỗi lần đọc lại phần sàn giữ (mặc định RESERVED_WAITS_MS). Test đặt [0]. */
  reservedWaitsMs?: number[];
  /**
   * Khung giờ đưa thẳng vào (test): bỏ qua bảng bộ đệm flash_sale_time_slots — bảng đó dùng CHUNG cả hệ
   * thống nên test không được đọc / ghi nó.
   */
  slots?: SlotLike[];
}

export interface RunResult {
  status: "ok" | "shadow" | "partial" | "failed" | "skipped" | "off";
  created: number;
  skipped: number;
  error: string | null;
  nextRunAt: Date | null;
}

/**
 * Sàn ghi phần giữ CHẬM hơn lệnh tạo / gỡ đợt vài giây, và không đều. Đo trên gian nhà: tạo đợt → 5 giây
 * sau đã thấy phần giữ (24/12/2026, hai lần); xóa đợt → nhả trong 3 giây (22/12) nhưng 24/12 tới giây
 * thứ 5 VẪN chưa nhả; tắt đợt đang chạy → 5 giây sau đã nhả. Vì vậy không đọc một lần rồi tin: đọc lại
 * cho tới khi số đổi đúng chiều chờ đợi, nhiều nhất ba lần (giây thứ 4, 10, 20 — các mốc là số TỰ CHỌN
 * quanh số đo). Hết ba lần mà chưa đổi thì ghi số đọc được, lượt đối soát tồn 6 giờ đọc lại sau.
 */
const RESERVED_WAITS_MS = [4_000, 6_000, 10_000];
/** Lỗi tạm lúc đưa lên sàn: thử lại sau ngần này (đợt được tạo sát giờ nên không chờ lâu được). */
const RETRY_MS = 45_000;
const IDLE_MS = 6 * 60 * 60 * 1000;
const KEEP_SESSIONS_MS = 30 * 86_400_000;
const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/**
 * Độ lệch cố định của gian: mọi gian chung giờ khung của sàn, nên mốc đưa lên sàn của từng gian được đẩy
 * SỚM hơn 0 … FLASH_SALE_SPREAD_SEC giây (mặc định 60) để lệnh không dồn vào một giây. Nhiều gian thì nới
 * số này ra (đổi lại sàn giữ tồn thêm đúng ngần ấy giây) — một con số cấu hình, không phải sửa mã.
 */
export function spreadOffsetMs(channelId: string, env: NodeJS.ProcessEnv = process.env): number {
  const spread = Math.max(1, Math.min(3600, Number(env.FLASH_SALE_SPREAD_SEC) || 60));
  let h = 0;
  for (let i = 0; i < channelId.length; i++) h = (h * 31 + channelId.charCodeAt(i)) >>> 0;
  return (h % spread) * 1000;
}

/**
 * Lượt kế của gian: mốc đưa lên sàn gần nhất còn ở phía trước, hoặc cuối đợt gần nhất đang giữ tồn (phải
 * đọc lại phần sàn giữ) — cái nào tới trước. Lượt vừa rồi còn việc dở (sàn lỗi tạm) thì thử lại sau 45
 * giây. Không có gì chờ → 6 giờ (để bộ đệm khung giờ được làm mới và ngày mới có mốc mới).
 */
export function nextRunTime(now: Date, upcoming: { createAt: Date }[], activeEnds: Date[], retry: boolean): Date {
  const t = now.getTime();
  const marks = [t + IDLE_MS];
  for (const u of upcoming) if (u.createAt.getTime() > t) marks.push(u.createAt.getTime());
  for (const e of activeEnds) if (e.getTime() > t) marks.push(e.getTime() + 1_000);
  if (retry) marks.push(t + RETRY_MS);
  return new Date(Math.min(...marks));
}

function okLeafIds(session: Pick<FlashSaleSession, "payload">): string[] {
  const p = session.payload as unknown as SessionPayload | null;
  return (p?.products ?? []).flatMap((x) => x.leaves.filter((l) => l.state === "ok").map((l) => l.externalId));
}

/**
 * Đọc phần sàn đang giữ của các lá rồi ghi qua MỘT cửa (reserved.ts) → Tổng kho + số đẩy tự cập nhật.
 * `expect`: chiều số phải đổi so với số Hubsell đang ghi — "up" vừa tạo đợt, "down" vừa gỡ / hết khung.
 * Lá nào sàn chưa đổi số thì chờ rồi đọc lại (chỉ đọc lại những lá đó). Vì sao: xem RESERVED_WAITS_MS —
 * tin số đọc sớm thì "Đang giữ" kẹt số cũ, gian đang giữ nhận số đẩy thừa đúng phần lẽ ra đã nhả.
 */
async function refreshReserved(
  channel: Channel,
  driver: FlashSaleDriver,
  externalIds: string[],
  source: string,
  expect: "up" | "down",
  waits: number[]
): Promise<void> {
  const ids = [...new Set(externalIds)];
  if (ids.length === 0) return;
  const rows = await prisma.channelProduct.findMany({
    where: { channelId: channel.id, externalId: { in: ids } },
    select: { id: true, externalId: true, channelReservedStock: true },
  });
  if (rows.length === 0) return;
  const moved = (was: number, now: number) => (expect === "up" ? now > was : now < was || was <= 0);
  const stock = new Map<string, number>();
  let pending = rows;
  for (const wait of waits) {
    await sleep(wait);
    const read = await driver.readStock!(channel, pending.map((r) => r.externalId!));
    for (const [id, v] of read) stock.set(id, v.reserved);
    pending = pending.filter((r) => stock.has(r.externalId!) && !moved(r.channelReservedStock, stock.get(r.externalId!)!));
    if (pending.length === 0) break;
  }
  if (pending.length > 0) {
    console.warn(`[Flash-sale] gian ${channel.id}: ${pending.length} phân loại sàn chưa đổi phần giữ sau ${waits.length} lần đọc — lượt đối soát tồn sẽ đọc lại`);
  }
  await writeChannelReserved(
    rows.filter((r) => stock.has(r.externalId!)).map((r) => ({ channelProductId: r.id, reserved: stock.get(r.externalId!)! })),
    source
  );
}

/**
 * LƯỚI ĐỠ "nhả trước, hạ sau": sản phẩm có phân loại đã nối kho mà Có thể bán của Tổng kho đã âm → gỡ
 * sản phẩm đó khỏi các đợt CHƯA chạy. Đợt đang chạy sàn không cho sửa nên không đụng. Trả các lá vừa gỡ.
 */
async function releaseOversold(channel: Channel, driver: FlashSaleDriver, now: Date): Promise<string[]> {
  const sessions = await prisma.flashSaleSession.findMany({
    where: { channelId: channel.id, status: "CREATED", platformId: { not: null }, startAt: { gt: new Date(now.getTime() + 60_000) } },
  });
  const leafIds = [...new Set(sessions.flatMap(okLeafIds))];
  if (leafIds.length === 0) return [];
  const [links, safetyDefault] = await Promise.all([
    prisma.channelProduct.findMany({
      where: { channelId: channel.id, externalId: { in: leafIds }, productId: { not: null } },
      select: { externalId: true, product: { select: { quantityInStock: true, holdQuantity: true, safetyStock: true, promoHoldQuantity: true } } },
    }),
    getSafetyStockDefault(channel.userId),
  ]);
  const shortItems = new Set(links.filter((l) => l.product && availableNet(l.product, safetyDefault) < 0).map((l) => l.externalId!.split("-")[0]));
  if (shortItems.size === 0) return [];

  const released: string[] = [];
  for (const s of sessions) {
    const payload = s.payload as unknown as SessionPayload;
    const hit = payload.products.filter((p) => shortItems.has(p.itemId) && p.leaves.some((l) => l.state === "ok"));
    if (hit.length === 0) continue;
    await driver.removeProducts(channel, s.platformId!, hit.map((p) => p.itemId));
    for (const p of hit) {
      for (const l of p.leaves) {
        if (l.state !== "ok") continue;
        l.state = "released";
        l.reason = "Tổng kho không còn đủ hàng — Hubsell đã gỡ khỏi đợt để không bán vượt";
        released.push(l.externalId);
      }
    }
    await prisma.flashSaleSession.update({
      where: { id: s.id },
      data: { payload: payload as unknown as Prisma.InputJsonValue, leafCount: okLeafIds({ payload: payload as unknown as Prisma.JsonValue }).length },
    });
  }
  return released;
}

function buildPayload(plans: ProductPlan[]): SessionPayload {
  return {
    products: plans
      .filter((p) => p.inSession)
      .map((p) => ({
        itemId: p.itemId,
        name: p.name,
        leaves: p.leaves
          .filter((l) => l.ok)
          .map((l) => ({
            externalId: l.externalId,
            variantName: l.variantName,
            listPrice: l.listPrice,
            promoPrice: l.promoPrice,
            promoStock: l.promoStock,
            ...(l.unlimited ? { unlimited: true } : {}),
            profit: l.profit,
            state: "ok" as LeafState,
          })),
      })),
    skipped: plans.filter((p) => !p.inSession).map((p) => ({ itemId: p.itemId, name: p.name, reason: p.reason ?? "Không đủ điều kiện" })),
  };
}

const jsonOf = (p: SessionPayload) => p as unknown as Prisma.InputJsonValue;

/** Chiến dịch (dòng database) → lịch cho rules.ts. */
export function scheduleOf(c: FlashSaleCampaign): CampaignSchedule & { row: FlashSaleCampaign } {
  return {
    id: c.id,
    slotStartMin: c.slotStartMin,
    slotEndMin: c.slotEndMin,
    repeatDaily: c.repeatDaily,
    runDateKey: c.runDate ? c.runDate.toISOString().slice(0, 10) : null,
    leadMinutes: c.leadMinutes,
    enabled: c.enabled,
    row: c,
  };
}

/** Chạy một lượt cho một gian. Không ném: lỗi ghi vào dòng vé của gian, lượt kế tự thử lại. */
export async function runFlashSaleForChannel(channelId: string, now: Date = new Date(), deps: RunDeps = {}): Promise<RunResult> {
  const found = await prisma.flashSaleChannel.findUnique({ where: { channelId }, include: { channel: true } });
  if (!found) return { status: "off", created: 0, skipped: 0, error: null, nextRunAt: null };
  const { channel, ...row0 } = found;
  const mode = deps.mode ?? flashSaleMode(channel.channelName);
  const driver = deps.driver !== undefined ? deps.driver : driverFor(channel.channelName);
  const traits = traitsOf(channel);
  /** Sàn có cắt riêng tồn cho đợt không — không thì mọi bước về "phần sàn giữ" đều bỏ. */
  const holdsStock = traits?.holdsStock ?? false;
  const live = mode === "live" && driver !== null;
  const source = `Flash Sale tự động — ${channel.shopName}`;
  const offset = spreadOffsetMs(channelId);
  const touched = new Set<string>();
  const reservedWaits = deps.reservedWaitsMs ?? RESERVED_WAITS_MS;
  let created = 0;
  let skipped = 0;
  let error: string | null = null;
  let retry = false;

  const finish = async (status: RunResult["status"], nextRunAt: Date | null): Promise<RunResult> => {
    await prisma.flashSaleChannel.update({
      where: { channelId },
      data: { lastRunAt: now, lastRunStatus: status, lastRunCreated: created, lastRunSkipped: skipped, lastRunError: error, nextRunAt },
    });
    return { status, created, skipped, error, nextRunAt };
  };

  try {
    const campaigns = (await prisma.flashSaleCampaign.findMany({ where: { channelId } })).map(scheduleOf);
    const enabledIds = new Set(campaigns.filter((c) => c.enabled).map((c) => c.id));
    const gateOpen = channel.status === "ACTIVE" && !channel.hibernatedAt && traits !== null;

    // 1. Đợt đã hết khung.
    const ended = await prisma.flashSaleSession.findMany({ where: { channelId, status: { in: ["CREATED", "SHADOW"] }, endAt: { lte: now } } });
    if (ended.length > 0) {
      await prisma.flashSaleSession.updateMany({ where: { id: { in: ended.map((s) => s.id) } }, data: { status: "ENDED" } });
      for (const s of ended) if (s.status === "CREATED") okLeafIds(s).forEach((id) => touched.add(id));
    }

    // 2. Đợt chưa chạy phải gỡ: chiến dịch vừa sửa (STALE), đã tắt / xóa, hoặc gian không còn được chạy.
    const upcoming = await prisma.flashSaleSession.findMany({
      where: { channelId, startAt: { gt: now }, status: { in: ["CREATED", "STALE", "SHADOW", "SKIPPED", "FAILED"] } },
    });
    for (const s of upcoming) {
      const orphan = !gateOpen || !s.campaignId || !enabledIds.has(s.campaignId);
      // Dòng CHẠY THỬ của khung chưa tới mà nay gian đã gửi sàn thật (vừa chuyển chế độ): bỏ để bước 4 tạo đợt thật.
      const rehearsal = live && s.status === "SHADOW" && !s.platformId;
      if (s.status !== "STALE" && !orphan && !rehearsal) continue;
      if (s.platformId) {
        // Đợt đang có trên sàn mà lượt này không được gửi lệnh ghi → để nguyên, không coi như đã gỡ.
        if (!live) {
          if (s.status === "STALE") await prisma.flashSaleSession.update({ where: { id: s.id }, data: { status: "CREATED" } });
          continue;
        }
        try {
          await driver!.cancel(channel, s.platformId);
        } catch (err) {
          error ??= `Chưa gỡ được đợt ${s.platformId} trên sàn: ${short(err)}`;
          retry = true;
          continue;
        }
        okLeafIds(s).forEach((id) => touched.add(id));
      }
      await prisma.flashSaleSession.delete({ where: { id: s.id } });
    }

    // Đợt ĐANG chạy mà chiến dịch đã bị tắt / xóa → dừng luôn đợt trên sàn (anh Trung 24/12/2026: "Dừng luôn
    // đợt"). Sàn cho TẮT đợt đang chạy, nhả tồn + trả giá thường trong ~5 giây, KHÔNG cho xóa (đo 24/12, khảo
    // sát mục 7.8) → dòng đợt ở lại với trạng thái STOPPED, khung đó không tạo lại. Chiến dịch chỉ bị SỬA thì
    // đợt đang chạy giữ nguyên (sàn không cho sửa đợt đang chạy), bản sửa có hiệu lực từ khung kế.
    if (live) {
      const runningNow = await prisma.flashSaleSession.findMany({
        where: { channelId, status: "CREATED", platformId: { not: null }, startAt: { lte: now }, endAt: { gt: now } },
      });
      for (const s of runningNow) {
        if (s.campaignId && enabledIds.has(s.campaignId)) continue;
        try {
          await driver!.stop(channel, s.platformId!);
        } catch (err) {
          error ??= `Chưa dừng được đợt đang chạy ${s.platformId} trên sàn: ${short(err)}`;
          retry = true;
          continue;
        }
        okLeafIds(s).forEach((id) => touched.add(id));
        await prisma.flashSaleSession.update({
          where: { id: s.id },
          data: { status: "STOPPED", reason: `Bạn đã ${s.campaignId ? "tắt" : "xóa"} chiến dịch lúc đợt đang chạy — Hubsell đã dừng đợt trên sàn` },
        });
      }
    }

    // Gian có tính phần sàn giữ vào "Đang giữ" khi còn chiến dịch bật hoặc còn đợt của Hubsell trên sàn.
    const running = await prisma.flashSaleSession.findMany({ where: { channelId, status: "CREATED", endAt: { gt: now } }, select: { endAt: true } });
    const active = gateOpen && enabledIds.size > 0;
    if (holdsStock && (active || running.length > 0)) await setReservedCounted(channel.userId, channelId, true, source);

    // 3. Lưới đỡ + đọc lại phần sàn giữ cho những lá vừa có biến động, TRƯỚC khi tính đợt mới.
    if (live && holdsStock) {
      try {
        (await releaseOversold(channel, driver!, now)).forEach((id) => touched.add(id));
        if (touched.size > 0) await refreshReserved(channel, driver!, [...touched], source, "down", reservedWaits);
      } catch (err) {
        error ??= short(err);
        retry = true;
      }
    }

    if (!active || !traits) {
      if (running.length === 0 && !retry) await setReservedCounted(channel.userId, channelId, false, source);
      return await finish("off", running.length > 0 || retry ? nextRunTime(now, [], running.map((r) => r.endAt), retry) : null);
    }

    // 4. Chiến dịch tới lúc đưa lên sàn.
    const row = await refreshFeeRateIfStale(row0, now);
    const feeRate = feeRateOf(channel, row);
    const askPlatform = driver?.slots && channel.refreshToken ? (from: number, to: number) => driver.slots!(channel, from, to) : undefined;
    const slotSource = deps.slots
      ? { slots: deps.slots, synthetic: false }
      : traits.slotMode === "free"
        ? { slots: freeSlots(campaigns, now), synthetic: false }
        : await upcomingSlots(channel.channelName, now, askPlatform);
    const plan: DueSession<(typeof campaigns)[number]>[] = upcomingSessions(campaigns, slotSource.slots, now, offset);
    const due = plan.filter((p) => isDue(p, now));
    const have = new Set(
      due.length
        ? (await prisma.flashSaleSession.findMany({ where: { channelId, timeslotId: { in: due.map((d) => d.slot.timeslotId) } }, select: { timeslotId: true } })).map((s) => s.timeslotId)
        : []
    );

    for (const { campaign, slot } of due) {
      if (have.has(slot.timeslotId)) continue;
      const outcome = await openSession({ channel, campaign: campaign.row, slot, now, feeRate, traits, live, synthetic: slotSource.synthetic, driver, source, reservedWaits });
      if (outcome.kind === "created") created++;
      else if (outcome.kind === "skipped") skipped++;
      else {
        error ??= outcome.error;
        if (outcome.kind === "retry") {
          retry = true;
          break; // sàn đang lỗi tạm → dừng lượt, không gọi dồn; 45 giây sau thử lại nếu còn kịp giờ
        }
      }
    }

    // 5. Soát số dẫn xuất, dọn nhật ký cũ, hẹn lượt kế.
    if (holdsStock) await healPromoHold(channel.userId, channelId, source);
    await prisma.flashSaleSession.deleteMany({ where: { channelId, startAt: { lt: new Date(now.getTime() - KEEP_SESSIONS_MS) } } });
    const ends = (await prisma.flashSaleSession.findMany({ where: { channelId, status: { in: ["CREATED", "SHADOW"] }, endAt: { gt: now } }, select: { endAt: true } })).map((s) => s.endAt);
    const status: RunResult["status"] = error ? (created > 0 ? "partial" : "failed") : created === 0 && skipped > 0 ? "skipped" : live ? "ok" : "shadow";
    if (live && error && !retry) {
      await notify(channel.userId, {
        type: "flash-sale-failed",
        title: "Flash Sale tự động: có khung chưa tạo được",
        body: `${channel.shopName}: ${error}`.slice(0, 300),
        link: "/operations-assistant/flash-sale",
        channelIds: [channelId],
      }).catch(() => {});
    }
    return await finish(status, nextRunTime(now, plan.filter((p) => !isDue(p, now)), ends, retry));
  } catch (err) {
    error = short(err);
    console.error(`[Flash-sale] gian ${channelId} lỗi:`, error);
    return await finish("failed", new Date(now.getTime() + RETRY_MS)).catch(() => ({ status: "failed" as const, created, skipped, error, nextRunAt: null }));
  }
}

type Outcome = { kind: "created" } | { kind: "skipped" } | { kind: "failed"; error: string } | { kind: "retry"; error: string };

/** Đưa MỘT đợt (một chiến dịch ở một khung của một ngày) lên sàn, hoặc ghi lại bản chạy thử. */
async function openSession(a: {
  channel: Channel;
  campaign: FlashSaleCampaign;
  slot: SlotLike;
  now: Date;
  feeRate: number;
  traits: PlatformTraits;
  live: boolean;
  synthetic: boolean;
  driver: FlashSaleDriver | null;
  source: string;
  reservedWaits: number[];
}): Promise<Outcome> {
  const { channel, campaign, slot } = a;
  const products = await loadProducts(channel, await campaignDrafts(campaign.id), a.now);
  const plans = products.map((p) => planProduct(p, a.feeRate, a.traits));
  const payload = buildPayload(plans);
  const base = {
    channelId: channel.id,
    campaignId: campaign.id,
    timeslotId: slot.timeslotId,
    startAt: slot.startAt,
    endAt: slot.endAt,
    productCount: payload.products.length,
    leafCount: payload.products.reduce((n, p) => n + p.leaves.length, 0),
  };

  if (payload.products.length === 0) {
    await prisma.flashSaleSession.create({
      data: { ...base, status: "SKIPPED", reason: plans.length === 0 ? "Chiến dịch chưa có sản phẩm" : "Không có sản phẩm nào đủ điều kiện cho khung này", payload: jsonOf(payload) },
    });
    return { kind: "skipped" };
  }
  if (!a.live) {
    await prisma.flashSaleSession.create({ data: { ...base, status: "SHADOW", payload: jsonOf(payload) } });
    return { kind: "created" };
  }
  if (a.synthetic || slot.timeslotId.startsWith(SYNTHETIC_SLOT_PREFIX)) return { kind: "retry", error: "Chưa lấy được khung giờ Flash Sale từ sàn" };

  try {
    const res = await a.driver!.create(
      channel,
      { timeslotId: slot.timeslotId, startAt: slot.startAt, endAt: slot.endAt, name: campaign.name },
      payload.products.map((p) => ({
        itemId: p.itemId,
        purchaseLimit: campaign.purchaseLimit,
        leaves: p.leaves.map((l) => ({ externalId: l.externalId, price: l.promoPrice, stock: l.unlimited ? null : l.promoStock })),
      }))
    );
    const rejected = new Map(res.failed.map((f) => [f.externalId, f.reason]));
    // Sàn từ chối ở cấp sản phẩm (không kèm mã lá) → mọi lá của sản phẩm đó coi như bị từ chối.
    for (const p of payload.products) {
      for (const l of p.leaves) {
        const why = rejected.get(l.externalId) ?? rejected.get(p.itemId);
        if (why) {
          l.state = "rejected";
          l.reason = why;
        }
      }
    }
    const okIds = payload.products.flatMap((p) => p.leaves.filter((l) => l.state === "ok").map((l) => l.externalId));
    // Đếm theo PHÂN LOẠI (màn hình ghi "n phân loại bị sàn từ chối"): sàn từ chối một sản phẩm là mọi lá của nó.
    const rejectedCount = payload.products.reduce((n, p) => n + p.leaves.filter((l) => l.state === "rejected").length, 0);
    if (okIds.length === 0) {
      await a.driver!.cancel(channel, res.platformId).catch(() => {});
      const why = `Sàn từ chối mọi phân loại: ${res.failed[0]?.reason ?? "không nêu lý do"}`.slice(0, 300);
      await prisma.flashSaleSession.create({ data: { ...base, status: "FAILED", leafCount: 0, failedCount: rejectedCount, reason: why, payload: jsonOf(payload) } });
      return { kind: "failed", error: why };
    }
    await prisma.flashSaleSession.create({
      data: { ...base, status: "CREATED", platformId: res.platformId, leafCount: okIds.length, failedCount: rejectedCount, payload: jsonOf(payload) },
    });
    // Sàn vừa cắt tồn khuyến mãi ra khỏi tồn bán thường → đọc lại để Tổng kho + các gian khác biết.
    if (a.traits.holdsStock) {
      await refreshReserved(channel, a.driver!, okIds, a.source, "up", a.reservedWaits).catch((e) =>
        console.warn(`[Flash-sale] gian ${channel.id}: đã tạo đợt nhưng chưa đọc được phần sàn giữ: ${short(e)}`)
      );
    }
    return { kind: "created" };
  } catch (err) {
    // Cổng gọi sàn bảo "chưa gọi được, quay lại sau" luôn là lỗi tạm, bất kể sàn nào.
    const kind = isGatewayDefer(err) ? "transient" : a.driver!.errorKind(err);
    if (kind === "slot_taken") {
      await prisma.flashSaleSession.create({
        data: { ...base, status: "SKIPPED", productCount: 0, leafCount: 0, reason: "Khung này đã có đợt Flash Sale bạn tạo trên Kênh người bán — Hubsell không đụng vào", payload: Prisma.JsonNull },
      });
      return { kind: "skipped" };
    }
    if (kind === "business") {
      await prisma.flashSaleSession.create({ data: { ...base, status: "FAILED", leafCount: 0, reason: short(err), payload: jsonOf(payload) } });
      return { kind: "failed", error: short(err) };
    }
    // Lỗi tạm (mạng, sàn bận, cổng bảo chờ): KHÔNG ghi dòng — lượt sau thử lại khung này nếu còn kịp giờ;
    // quá giờ thì khung tự qua, không ai phải dọn.
    return { kind: "retry", error: short(err) };
  }
}
