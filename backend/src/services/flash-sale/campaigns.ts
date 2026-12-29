// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — CHIẾN DỊCH (tạo, sửa, sao chép, bật / tắt, xóa)
//
// Một chiến dịch = MỘT khung giờ của một gian (anh Trung chốt 23/12/2026), lưu trọn trong một lần bấm
// Lưu của màn một trang: khung giờ → tên → sản phẩm → giá và số lượng. Muốn chạy khung khác thì sao chép.
// Trần sản phẩm, khoảng mức giảm, số lượng có bắt buộc không… lấy theo sàn của gian (rules.ts › PLATFORM_TRAITS).
//
// Tệp này KHÔNG gọi sàn (request không chờ sàn): chỉ ghi database rồi hẹn worker (dòng vé của gian,
// flash_sale_channels.nextRunAt). Việc đưa đợt lên sàn / gỡ đợt do services/flash-sale/run.ts làm.
// ============================================================

import { ChannelProductStatus, Prisma, type FlashSaleCampaign } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ITEM_ID_RE, stockModeOf, type ProductDraft } from "./data";
import {
  LEAD_MINUTES_DEFAULT,
  LEAD_MINUTES_OPTIONS,
  MIN_CREATE_MARGIN_MS,
  STOCK_PERCENT_MAX,
  STOCK_PERCENT_MIN,
  platformTraits,
  slotLabel,
  slotsOverlap,
  percentInputMin,
  validDiscount,
  validSlotMinutes,
  validStock,
  type DiscountMode,
  type PlatformTraits,
} from "./rules";

export const CAMPAIGN_NAME_MAX = 80;
/** Trần số chiến dịch một gian: ngày thường 8 khung + ngày sale 12 khung, dư chỗ cho sàn đổi khung (số tự chọn). */
export const MAX_CAMPAIGNS_PER_CHANNEL = 40;

/** Lỗi do dữ liệu khách nhập — route trả 400 kèm đúng câu này. */
export class CampaignInputError extends Error {}

/** Gian mà chiến dịch thuộc về: đủ để biết chủ shop và sàn. */
export interface CampaignChannel {
  id: string;
  userId: string;
  channelName: string;
}

function traitsOrThrow(channel: Pick<CampaignChannel, "channelName">): PlatformTraits {
  const traits = platformTraits(channel.channelName);
  if (!traits) throw new CampaignInputError("Sàn này chưa hỗ trợ tạo Flash Sale tự động.");
  return traits;
}

/**
 * Bảo đảm gian có dòng vé (chưa hẹn lượt nào). MỘT câu INSERT … ON CONFLICT DO NOTHING — hai request cùng
 * lúc không tranh nhau (upsert của Prisma là tìm-rồi-ghi, hai lượt song song thì một lượt vỡ khóa duy
 * nhất — gặp thật ở máy local 23/12/2026). Chỉ gọi ở đường GHI; đường đọc không tạo dòng.
 */
export async function ensureChannelRow(channelId: string, ownerId: string): Promise<void> {
  await prisma.flashSaleChannel.createMany({ data: [{ channelId, ownerId }], skipDuplicates: true });
}

/** Hẹn worker chạy gian này ngay (lượt sau trong vòng một nhịp hỏi). */
export async function wakeChannel(channelId: string, now = new Date()): Promise<void> {
  await prisma.flashSaleChannel.updateMany({ where: { channelId }, data: { nextRunAt: now } });
}

/**
 * Chiến dịch vừa đổi / tắt / xóa: đợt CHƯA chạy của nó đã lên sàn → STALE (worker gỡ rồi tạo lại nếu
 * còn kịp); đợt chạy thử / bị bỏ / lỗi của các khung chưa tới → xóa để tính lại. Đợt đang chạy và đợt
 * sắp chạy trong vài chục giây: ở đây để yên (sàn không cho sửa đợt đang chạy). Chiến dịch bị TẮT / XÓA
 * thì lượt chạy kế của worker tự dừng đợt đang chạy của nó (run.ts) — không cần đánh dấu gì ở đây.
 */
async function invalidateSessions(tx: Prisma.TransactionClient, campaignId: string, now: Date): Promise<void> {
  const soon = new Date(now.getTime() + MIN_CREATE_MARGIN_MS);
  await tx.flashSaleSession.updateMany({ where: { campaignId, status: "CREATED", startAt: { gt: soon } }, data: { status: "STALE" } });
  await tx.flashSaleSession.deleteMany({ where: { campaignId, status: { in: ["SHADOW", "SKIPPED", "FAILED"] }, startAt: { gt: now } } });
}

export interface CampaignInput {
  name?: unknown;
  slotStartMin?: unknown;
  slotEndMin?: unknown;
  repeatDaily?: unknown;
  /** "2026-12-24" — bắt buộc khi không lặp lại. */
  runDate?: unknown;
  leadMinutes?: unknown;
  purchaseLimit?: unknown;
  enabled?: unknown;
  products?: unknown;
}

interface CleanCampaign {
  name: string;
  slotStartMin: number;
  slotEndMin: number;
  repeatDaily: boolean;
  runDate: Date | null;
  leadMinutes: number;
  purchaseLimit: number;
  enabled: boolean;
  products: ProductDraft[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Tên mặc định theo ngày giờ (anh Trung: "để mặc định là định dạng ngày giờ"), khách sửa được. */
export function defaultCampaignName(startMin: number, endMin: number, runDateKey: string | null): string {
  const day = runDateKey ? ` ${runDateKey.slice(8, 10)}/${runDateKey.slice(5, 7)}` : "";
  return `Flash Sale${day} ${slotLabel(startMin, endMin)}`;
}

function cleanProducts(raw: unknown, traits: PlatformTraits): ProductDraft[] {
  if (!Array.isArray(raw)) throw new CampaignInputError("Chưa chọn sản phẩm nào.");
  const seen = new Set<string>();
  const out: ProductDraft[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const itemId = String(r?.itemId ?? "");
    if (!ITEM_ID_RE.test(itemId) || seen.has(itemId)) continue;
    seen.add(itemId);
    if (!validDiscount(r.discountMode, r.discountValue, traits)) {
      throw new CampaignInputError(`Mức giảm không hợp lệ: theo % phải từ ${percentInputMin(traits)} đến ${traits.discountMaxPercent}, theo số tiền phải lớn hơn 0.`);
    }
    // Số lượng: số cái mỗi phân loại (sàn cho bỏ trống thì 0 = không giới hạn), hoặc % của số còn bán được.
    const stockMode = stockModeOf(r.stockMode);
    const promoStock = Math.floor(Number(r.promoStock) || 0);
    if (!validStock(stockMode, promoStock, traits)) {
      throw new CampaignInputError(
        stockMode === "PERCENT"
          ? `Số lượng theo % tồn kho phải từ ${STOCK_PERCENT_MIN} đến ${STOCK_PERCENT_MAX}.`
          : `Số lượng mỗi phân loại phải từ 1 đến ${traits.promoStockMax}${traits.stockLimitOptional ? ", hoặc bỏ trống nếu không giới hạn" : ""}.`
      );
    }
    const leaves = (Array.isArray(r.leaves) ? (r.leaves as Record<string, unknown>[]) : [])
      .map((l) => {
        const price = Number(l?.promoPrice);
        const stock = Number(l?.promoStock);
        return {
          externalId: String(l?.externalId ?? ""),
          promoPrice: price > 0 ? Math.floor(price) : null,
          promoStock: stock > 0 ? Math.min(traits.promoStockMax, Math.floor(stock)) : null,
          excluded: l?.excluded === true,
        };
      })
      // Lá phải thuộc đúng sản phẩm (ID sàn bắt đầu bằng id sản phẩm) và phải có gì đó được ghi đè.
      .filter((l) => (l.externalId === itemId || l.externalId.startsWith(`${itemId}-`)) && (l.promoPrice !== null || l.promoStock !== null || l.excluded))
      .slice(0, 300);
    out.push({ itemId, discountMode: r.discountMode as DiscountMode, discountValue: Number(r.discountValue), stockMode, promoStock, allowLoss: r.allowLoss === true, leaves });
  }
  if (out.length === 0) throw new CampaignInputError("Chưa chọn sản phẩm nào.");
  if (out.length > traits.maxProducts) {
    throw new CampaignInputError(`Mỗi chiến dịch tối đa ${traits.maxProducts} sản phẩm. Bớt sản phẩm, hoặc tạo chiến dịch khác cho khung khác.`);
  }
  return out;
}

function cleanCampaign(raw: CampaignInput, traits: PlatformTraits): CleanCampaign {
  const slotStartMin = Number(raw.slotStartMin);
  const slotEndMin = Number(raw.slotEndMin);
  if (!validSlotMinutes(slotStartMin, slotEndMin)) throw new CampaignInputError("Chưa chọn khung giờ.");
  const repeatDaily = raw.repeatDaily !== false;
  const runDateKey = typeof raw.runDate === "string" && DATE_RE.test(raw.runDate) ? raw.runDate : null;
  if (!repeatDaily && !runDateKey) throw new CampaignInputError("Chiến dịch không lặp lại phải chọn ngày chạy.");
  const lead = Number(raw.leadMinutes);
  const name = (typeof raw.name === "string" ? raw.name.trim() : "").slice(0, CAMPAIGN_NAME_MAX);
  return {
    name: name || defaultCampaignName(slotStartMin, slotEndMin, repeatDaily ? null : runDateKey),
    slotStartMin,
    slotEndMin,
    repeatDaily,
    runDate: repeatDaily ? null : new Date(`${runDateKey}T00:00:00Z`),
    leadMinutes: (LEAD_MINUTES_OPTIONS as readonly number[]).includes(lead) ? lead : LEAD_MINUTES_DEFAULT,
    purchaseLimit: Math.min(traits.purchaseLimitMax, Math.max(0, Math.floor(Number(raw.purchaseLimit) || 0))),
    enabled: raw.enabled !== false,
    products: cleanProducts(raw.products, traits),
  };
}

interface TimedCampaign {
  slotStartMin: number;
  slotEndMin: number;
  repeatDaily: boolean;
  runDate: Date | null;
}

/** Hai chiến dịch có lúc nào cùng chạy không: chồng giờ trong ngày, và có ngày chung (một bên lặp lại hằng ngày, hoặc cùng ngày chạy). */
function runTogether(a: TimedCampaign, b: TimedCampaign): boolean {
  if (!slotsOverlap({ startMin: a.slotStartMin, endMin: a.slotEndMin }, { startMin: b.slotStartMin, endMin: b.slotEndMin })) return false;
  return a.repeatDaily || b.repeatDaily || a.runDate?.getTime() === b.runDate?.getTime();
}

/**
 * SÀN CHO SHOP TỰ ĐẶT GIỜ: hai chiến dịch của một gian được chồng giờ lên nhau, nhưng một sản phẩm không
 * được nằm trong hai đợt cùng lúc (TikTok từ chối, mã 17029022) → chặn ngay lúc lưu, nêu đúng chiến dịch
 * đang trùng, thay vì để tới giờ chạy sàn mới từ chối. Tính cả chiến dịch đang tắt (bật lại là trùng).
 * Sàn tự định khung không cần: một gian một khung chỉ có một chiến dịch (khóa duy nhất ở database).
 * Trả câu báo, hoặc null khi không trùng. Một gian tối đa 40 chiến dịch → một câu đọc có trần.
 */
async function overlapConflict(channelId: string, exceptId: string | null, c: TimedCampaign, itemIds: string[]): Promise<string | null> {
  const others = await prisma.flashSaleCampaign.findMany({
    where: { channelId, ...(exceptId ? { id: { not: exceptId } } : {}), products: { some: { itemId: { in: itemIds } } } },
    select: { name: true, slotStartMin: true, slotEndMin: true, repeatDaily: true, runDate: true, products: { where: { itemId: { in: itemIds } }, select: { itemId: true } } },
  });
  const hit = others.find((o) => runTogether(c, o));
  if (!hit) return null;
  const hours = slotLabel(hit.slotStartMin, hit.slotEndMin);
  return `Có ${hit.products.length} sản phẩm đã nằm trong chiến dịch “${hit.name}”${hit.name.includes(hours) ? "" : ` (${hours})`} trùng giờ với chiến dịch này. Một sản phẩm không chạy được hai Flash Sale cùng lúc: bỏ các sản phẩm đó, hoặc đổi giờ cho không chồng nhau.`;
}

/** Sản phẩm phải ĐANG BÁN trên chính gian này (tra bằng ID sàn, một câu cho cả lô). */
async function assertItemsOnChannel(channelId: string, itemIds: string[]): Promise<void> {
  const rows = await prisma.channelProduct.findMany({
    where: { channelId, status: ChannelProductStatus.ACTIVE, OR: itemIds.flatMap((id) => [{ externalId: id }, { externalId: { startsWith: `${id}-` } }]) },
    select: { externalId: true },
  });
  const real = new Set(rows.map((r) => r.externalId!.split("-")[0]));
  const missing = itemIds.filter((id) => !real.has(id));
  if (missing.length > 0) throw new CampaignInputError(`Có ${missing.length} sản phẩm không còn bán trên gian này. Bỏ chúng khỏi chiến dịch rồi lưu lại.`);
}

/** Ghi các sản phẩm (kèm ghi đè phân loại) của một chiến dịch — dùng chung cho Lưu và Sao chép. */
async function writeProducts(tx: Prisma.TransactionClient, campaignId: string, products: ProductDraft[]): Promise<void> {
  for (const p of products) {
    await tx.flashSaleCampaignProduct.create({
      data: {
        campaignId,
        itemId: p.itemId,
        discountMode: p.discountMode,
        discountValue: p.discountValue,
        stockMode: p.stockMode,
        promoStock: p.promoStock,
        allowLoss: p.allowLoss,
        leaves: { create: p.leaves.map((l) => ({ campaignId, externalId: l.externalId, promoPrice: l.promoPrice, promoStock: l.promoStock, excluded: l.excluded })) },
      },
    });
  }
}

const isSlotTaken = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
const SLOT_TAKEN = "Gian này đã có chiến dịch ở khung giờ đó. Sửa chiến dịch đang có, hoặc chọn khung khác.";

/**
 * Lưu trọn một chiến dịch (tạo mới khi không có `id`). Sản phẩm + ghi đè phân loại được thay TOÀN BỘ
 * bằng nội dung form — một giao dịch, hoặc lưu hết hoặc không lưu gì.
 */
export async function saveCampaign(channel: CampaignChannel, id: string | null, raw: CampaignInput, now = new Date()): Promise<FlashSaleCampaign> {
  const traits = traitsOrThrow(channel);
  const c = cleanCampaign(raw, traits);
  const itemIds = c.products.map((p) => p.itemId);
  await assertItemsOnChannel(channel.id, itemIds);
  if (traits.slotMode === "free") {
    // Shop tự đặt giờ: chiến dịch một ngày mà giờ bắt đầu đã qua (hoặc quá sát) thì không bao giờ chạy → báo ngay lúc lưu.
    // Sàn tự định khung không cần: màn hình chỉ cho chọn ngày sàn còn mở khung đó.
    if (c.runDate && c.runDate.getTime() - VN_OFFSET_MS + c.slotStartMin * 60_000 - MIN_CREATE_MARGIN_MS <= now.getTime()) {
      throw new CampaignInputError("Giờ bắt đầu của ngày đã chọn đã qua hoặc còn quá sát. Chọn ngày khác, đổi giờ, hoặc bật Lặp lại mỗi ngày.");
    }
    const conflict = await overlapConflict(channel.id, id, c, itemIds);
    if (conflict) throw new CampaignInputError(conflict);
  }
  await ensureChannelRow(channel.id, channel.userId);
  const { products, ...fields } = c;
  try {
    const saved = await prisma.$transaction(async (tx) => {
      let row: FlashSaleCampaign;
      if (id) {
        const found = await tx.flashSaleCampaign.findFirst({ where: { id, channelId: channel.id }, select: { id: true } });
        if (!found) throw new CampaignInputError("Không tìm thấy chiến dịch này.");
        row = await tx.flashSaleCampaign.update({ where: { id }, data: fields });
        await tx.flashSaleCampaignProduct.deleteMany({ where: { campaignId: id } });
        await invalidateSessions(tx, id, now);
      } else {
        if ((await tx.flashSaleCampaign.count({ where: { channelId: channel.id } })) >= MAX_CAMPAIGNS_PER_CHANNEL) {
          throw new CampaignInputError(`Mỗi gian tối đa ${MAX_CAMPAIGNS_PER_CHANNEL} chiến dịch.`);
        }
        row = await tx.flashSaleCampaign.create({ data: { ...fields, channelId: channel.id } });
      }
      await writeProducts(tx, row.id, products);
      return row;
    });
    await wakeChannel(channel.id, now);
    return saved;
  } catch (err) {
    if (isSlotTaken(err)) throw new CampaignInputError(SLOT_TAKEN);
    throw err;
  }
}

/**
 * SAO CHÉP SANG KHUNG GIỜ KHÁC (anh Trung 23/12/2026): mỗi khung đích thành một chiến dịch riêng, cùng
 * sản phẩm + giá + số lượng, sau đó sửa riêng được. Khung đích đã có chiến dịch thì bỏ qua (không ghi đè).
 * Bản sao luôn lặp lại hằng ngày theo đúng khung của nó — ngày nào sàn mở khung đó thì chạy.
 */
export async function copyCampaign(
  channel: Pick<CampaignChannel, "id" | "channelName">,
  sourceId: string,
  targets: { startMin: number; endMin: number }[],
  now = new Date()
): Promise<{ created: number; skipped: number }> {
  const traits = traitsOrThrow(channel);
  const channelId = channel.id;
  const source = await prisma.flashSaleCampaign.findFirst({ where: { id: sourceId, channelId }, include: { products: { include: { leaves: true } } } });
  if (!source) throw new CampaignInputError("Không tìm thấy chiến dịch này.");
  const wanted = targets.filter((t) => validSlotMinutes(t.startMin, t.endMin)).slice(0, 24);
  if (wanted.length === 0) throw new CampaignInputError("Chưa chọn khung giờ nào để sao chép sang.");
  const taken = new Set((await prisma.flashSaleCampaign.findMany({ where: { channelId }, select: { slotStartMin: true, slotEndMin: true } })).map((c) => `${c.slotStartMin}-${c.slotEndMin}`));
  const fresh = wanted.filter((t) => !taken.has(`${t.startMin}-${t.endMin}`)).slice(0, Math.max(0, MAX_CAMPAIGNS_PER_CHANNEL - taken.size));
  const sourceDefault = defaultCampaignName(source.slotStartMin, source.slotEndMin, source.runDate ? source.runDate.toISOString().slice(0, 10) : null);
  const drafts: ProductDraft[] = source.products.map((p) => ({
    itemId: p.itemId,
    discountMode: p.discountMode === "AMOUNT" ? "AMOUNT" : "PERCENT",
    discountValue: p.discountValue,
    stockMode: stockModeOf(p.stockMode),
    promoStock: p.promoStock,
    allowLoss: p.allowLoss,
    leaves: p.leaves.map((l) => ({ externalId: l.externalId, promoPrice: l.promoPrice === null ? null : Number(l.promoPrice), promoStock: l.promoStock, excluded: l.excluded })),
  }));
  const itemIds = drafts.map((d) => d.itemId);
  let created = 0;
  for (const t of fresh) {
    // Bản sao mang cùng sản phẩm nên khung đích chồng giờ với chiến dịch gốc (hay chiến dịch khác có chung sản phẩm) thì bỏ qua.
    if (traits.slotMode === "free" && (await overlapConflict(channelId, null, { slotStartMin: t.startMin, slotEndMin: t.endMin, repeatDaily: true, runDate: null }, itemIds))) continue;
    // Tên theo ngày giờ thì đổi theo khung mới; tên khách tự đặt thì giữ, thêm khung mới cho khỏi trùng.
    const name = source.name === sourceDefault ? defaultCampaignName(t.startMin, t.endMin, null) : `${source.name} · ${slotLabel(t.startMin, t.endMin)}`.slice(0, CAMPAIGN_NAME_MAX);
    try {
      await prisma.$transaction(async (tx) => {
        const row = await tx.flashSaleCampaign.create({
          data: { channelId, name, slotStartMin: t.startMin, slotEndMin: t.endMin, repeatDaily: true, leadMinutes: source.leadMinutes, purchaseLimit: source.purchaseLimit, enabled: source.enabled },
        });
        await writeProducts(tx, row.id, drafts);
      });
      created++;
    } catch (err) {
      if (!isSlotTaken(err)) throw err;
    }
  }
  if (created > 0) await wakeChannel(channelId, now);
  return { created, skipped: targets.length - created };
}

/** Bật / tắt một chiến dịch. Tắt: worker gỡ đợt chưa chạy của nó khỏi sàn và DỪNG đợt đang chạy (anh Trung 24/12/2026). */
export async function setCampaignEnabled(channelId: string, id: string, enabled: boolean, now = new Date()): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    const r = await tx.flashSaleCampaign.updateMany({ where: { id, channelId }, data: { enabled } });
    if (r.count > 0 && !enabled) await invalidateSessions(tx, id, now);
    return r.count > 0;
  });
  if (done) await wakeChannel(channelId, now);
  return done;
}

/** Xóa một chiến dịch. Đợt của nó còn trên sàn mất chủ (campaignId null) → worker gỡ đợt chưa chạy, dừng đợt đang chạy. */
export async function deleteCampaign(channelId: string, id: string, now = new Date()): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    const found = await tx.flashSaleCampaign.findFirst({ where: { id, channelId }, select: { id: true } });
    if (!found) return false;
    await invalidateSessions(tx, id, now);
    await tx.flashSaleCampaign.delete({ where: { id } });
    return true;
  });
  if (done) await wakeChannel(channelId, now);
  return done;
}
