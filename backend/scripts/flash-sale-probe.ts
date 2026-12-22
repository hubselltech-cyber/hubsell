// ============================================================
// PROBE CHI DOC: API "Flash Sale cua shop" tren Shopee / TikTok Shop / Lazada.
//
// Vi sao co tep nay (21/12/2026, docs/FLASH-SALE-TU-DONG-KHAO-SAT.md muc 7): truoc khi viet tinh nang
// "Tao Flash Sale tu dong" phai do 7 gia thuyet G1–G7 tren gian that. Tai lieu ba san da doc, nhung
// chua goi lenh nao. Script nay CHI goi lenh DOC cua san va CHI SELECT database — khong tao / sua /
// xoa dot Flash Sale nao, khong ghi database, khong doi trang thai gi tren san.
//
//   npx tsx scripts/flash-sale-probe.ts shopee <shop> [<shop thu hai>] [order=<order_sn>]
//     G1 app goi duoc mo-dun ShopFlashSale khong · G2 so khung / ngay, lay xa duoc bao nhieu ngay,
//     so san pham moi dot · G3 ton khuyen mai co lam lech seller_stock ma verifyStockPush dang so
//     khong · G4 promotion_type / promotion_id tren dong don · G7 (khi co hai gian) timeslot_id co
//     chung giua cac gian khong.
//     order=<order_sn>: chi dinh mot don da ban trong khung Flash Sale (khong co thi script tu tim).
//   npx tsx scripts/flash-sale-probe.ts shopee --find [n, mac dinh 3, toi da 6]
//     Quet moi gian Shopee dang noi (1 lenh doc / gian), dem gian dang co Flash Sale cua Shop, roi do
//     ton khuyen mai (G3) tren n gian co nhieu dot nhat. Chi in 6 so cuoi ma gian.
//   npx tsx scripts/flash-sale-probe.ts tiktok <shop>
//     G5 token hien co doc duoc danh sach khuyen mai khong, gian co dot FLASHSALE nao, phi dich vu
//     Flash Sale (feeFlashSale) co roi vao don nam trong khung dot shop tu tao khong.
//   npx tsx scripts/flash-sale-probe.ts lazada <shop>
//     G6 (phan doc): app dang cau hinh co goi duoc nhom Store Flash Sale khong, dot co hinh dang gi.
//   <shop> = external_shop_id HOAC mot doan ten gian (khong phan biet hoa thuong).
//
// SO LENH GOI SAN (nhieu nhat, mot gian)
//   shopee: get_time_slot_id 3 + get_item_criteria 1 + get_shop_flash_sale_list 1
//           + get_shop_flash_sale_items 2 + get_item_base_info 1 + get_model_list 1
//           + get_order_detail 1  → 11 lenh. Gian thu hai chi them 1 lenh get_time_slot_id.
//   tiktok: activities/search 2 + activities/{id} 1 → 3 lenh.
//   lazada: storeflashsale/list 1 + storeflashsale/get 1 → 2 lenh.
//
// KHONG lam moi token: token gian con duoi 5 phut thi BO QUA gian do (refresh_token dung mot lan,
// tien trinh ngoai worker ma lam moi se tranh voi worker). Chay lai sau vai phut.
//
// KHONG in ten gian, ten san pham, ten dot, ten / dia chi nguoi mua: chi in ma so, gio, so luong, gia.
// Chu in ra KHONG DAU (Render Shell hien loi ky tu co dau). Chay tren Render shell worker (token gian
// chi co o database production).
// ============================================================

import "dotenv/config";
import type { Channel } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import {
  callShopGet,
  getItemBaseInfo,
  getModelList,
  shopeeSellerStock,
  type ShopeeEnvelope,
} from "../src/integrations/shopee/client";
import { getShopeeConfig, SHOPEE_PATHS } from "../src/integrations/shopee/config";
import { shopeeLineExternalId } from "../src/integrations/order-line-keys";
import { callApi as callTiktok } from "../src/integrations/tiktok/client";
import { callLazada, type LazadaEnvelope } from "../src/integrations/lazada/client";
import { getLazadaConfig, LAZADA_ENDPOINTS } from "../src/integrations/lazada/config";

const MIN_TOKEN_TTL_MS = 5 * 60_000;
const DAY = 86_400;
const VN_OFFSET_SEC = 7 * 3600;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/[^ -~]/g, "?").slice(0, 260);
const nowSec = () => Math.floor(Date.now() / 1000);
/** Gio Viet Nam "MM-DD HH:mm" cua mot moc giay Unix. */
const vn = (sec: unknown) =>
  typeof sec === "number" && sec > 0 ? new Date((sec + VN_OFFSET_SEC) * 1000).toISOString().slice(5, 16).replace("T", " ") : "-";
const vnDay = (sec: number) => new Date((sec + VN_OFFSET_SEC) * 1000).toISOString().slice(0, 10);
const tail = (s: unknown) => String(s ?? "").slice(-6);
const keysOf = (o: unknown) => (o && typeof o === "object" ? Object.keys(o as object).join(", ") : "(khong co)");
function tally<T>(rows: T[], key: (r: T) => string): string {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return [...m].map(([k, n]) => `${k}=${n}`).join(" ") || "(khong co)";
}

/** Token dang con han cua gian — KHONG lam moi (xem dau tep). null = bo qua gian. */
function liveToken(channel: Channel): string | null {
  if (!channel.apiToken) return null;
  const ttl = (channel.accessTokenExpireAt?.getTime() ?? 0) - Date.now();
  return ttl < MIN_TOKEN_TTL_MS ? null : channel.apiToken;
}

async function findChannels(platform: "SHOPEE" | "TIKTOK" | "LAZADA", arg: string): Promise<Channel[]> {
  return prisma.channel.findMany({
    where: {
      channelName: platform,
      status: "ACTIVE",
      refreshToken: { not: null },
      OR: [{ externalShopId: arg }, { shopName: { contains: arg, mode: "insensitive" } }],
    },
    take: 2,
  });
}

// ============================================================
// SHOPEE
// ============================================================

const SP = {
  timeSlots: "/api/v2/shop_flash_sale/get_time_slot_id",
  criteria: "/api/v2/shop_flash_sale/get_item_criteria",
  list: "/api/v2/shop_flash_sale/get_shop_flash_sale_list",
  items: "/api/v2/shop_flash_sale/get_shop_flash_sale_items",
};

interface SpSlot {
  timeslot_id: number;
  start_time: number;
  end_time: number;
}
interface SpSlotData extends ShopeeEnvelope {
  response?: SpSlot[] | { time_slot_list?: SpSlot[] };
}
interface SpCriteriaData extends ShopeeEnvelope {
  response?: {
    criteria?: Record<string, unknown>[];
    pair_ids?: { criteria_id?: number; category_list?: { category_id?: number }[] }[];
    overlap_block_category_ids?: number[];
  };
}
interface SpSale {
  timeslot_id: number;
  flash_sale_id: number;
  status?: number;
  start_time: number;
  end_time: number;
  enabled_item_count?: number;
  item_count?: number;
  type?: number;
  remindme_count?: number;
  click_count?: number;
}
interface SpListData extends ShopeeEnvelope {
  response?: { total_count?: number; flash_sale_list?: SpSale[] };
  flash_sale_list?: SpSale[];
}
interface SpSaleModel {
  item_id: number;
  model_id?: number;
  status?: number;
  original_price?: number;
  input_promotion_price?: number;
  promotion_price_with_tax?: number;
  purchase_limit?: number;
  campaign_stock?: number;
  stock?: number;
  reject_reason?: string;
}
interface SpSaleItem extends SpSaleModel {
  item_status?: number;
}
interface SpItemsData extends ShopeeEnvelope {
  response?: { total_count?: number; models?: SpSaleModel[]; item_info?: SpSaleItem[] };
}
interface SpOrderItem {
  item_id?: number;
  model_id?: number;
  promotion_type?: string;
  promotion_id?: number;
  promotion_group_id?: number;
}
interface SpOrderData extends ShopeeEnvelope {
  response?: { order_list?: { order_sn: string; create_time?: number; item_list?: SpOrderItem[] }[] };
}

const spCfg = () => getShopeeConfig();

async function spSlots(token: string, shopId: string, fromSec: number, toSec: number): Promise<SpSlot[]> {
  const d = await callShopGet<SpSlotData>(
    SP.timeSlots,
    token,
    shopId,
    [
      ["start_time", fromSec],
      ["end_time", toSec],
    ],
    "get_time_slot_id",
    spCfg()
  );
  const r = d.response;
  return Array.isArray(r) ? r : (r?.time_slot_list ?? []);
}

async function spSaleItems(token: string, shopId: string, flashSaleId: number) {
  const d = await callShopGet<SpItemsData>(
    SP.items,
    token,
    shopId,
    [
      ["flash_sale_id", flashSaleId],
      ["offset", 0],
      ["limit", 100],
    ],
    "get_shop_flash_sale_items",
    spCfg()
  );
  return { total: d.response?.total_count ?? 0, models: d.response?.models ?? [], items: d.response?.item_info ?? [] };
}

const pct = (promo?: number, orig?: number) => (promo && orig ? `${Math.round((1 - promo / orig) * 100)}%` : "-");

/** Tra ve tap timeslot_id 7 ngay toi (de so giua hai gian — G7); null neu gian bi bo qua / loi. */
async function probeShopee(channel: Channel, full: boolean, orderArg: string | null): Promise<Set<number> | null> {
  console.log(`\n===== SHOPEE gian ..${tail(channel.externalShopId)} =====`);
  const token = liveToken(channel);
  if (!token || !channel.externalShopId) {
    console.log("  BO QUA: token con duoi 5 phut — chay lai sau vai phut (script khong lam moi token).");
    return null;
  }
  const shopId = channel.externalShopId;
  const now = nowSec();

  // A. Khung gio (G1, G2, G7).
  let slotIds: Set<number> | null = null;
  try {
    const week = await spSlots(token, shopId, now + 120, now + 7 * DAY);
    slotIds = new Set(week.map((s) => s.timeslot_id));
    console.log(`A. [G1] get_time_slot_id 7 ngay: GOI DUOC, ${week.length} khung`);
    const perDay = new Map<string, number>();
    for (const s of week) perDay.set(vnDay(s.start_time), (perDay.get(vnDay(s.start_time)) ?? 0) + 1);
    console.log(`   [G2] khung / ngay (gio VN): ${[...perDay].map(([d, n]) => `${d.slice(5)}=${n}`).join(" ")}`);
    for (const s of week.slice(0, 12)) {
      console.log(`     ${s.timeslot_id}  ${vn(s.start_time)} -> ${vn(s.end_time)}  (${((s.end_time - s.start_time) / 3600).toFixed(1)} gio)`);
    }
  } catch (e) {
    console.log(`A. [G1] get_time_slot_id LOI: ${errMsg(e)}`);
    console.log("   → neu loi quyen (permission / marketing_error_no_premission) thi G1 KHONG dat, dung o day.");
    return null;
  }
  if (!full) return slotIds;

  for (const days of [30, 90]) {
    try {
      const far = await spSlots(token, shopId, now + 120, now + days * DAY);
      const last = far.reduce((m, s) => Math.max(m, s.start_time), 0);
      console.log(`   [G2] xin ${days} ngay: ${far.length} khung, khung xa nhat bat dau ${last ? vnDay(last) : "-"} (${last ? ((last - now) / DAY).toFixed(1) : "-"} ngay toi)`);
    } catch (e) {
      console.log(`   [G2] xin ${days} ngay LOI: ${errMsg(e)}`);
    }
    await sleep(300);
  }

  // B. Dieu kien san pham.
  try {
    const d = await callShopGet<SpCriteriaData>(SP.criteria, token, shopId, [], "get_item_criteria", spCfg());
    const crit = d.response?.criteria ?? [];
    console.log(`B. get_item_criteria: ${crit.length} bo dieu kien, ${d.response?.pair_ids?.length ?? 0} cap nganh hang, nganh bi cam: ${d.response?.overlap_block_category_ids?.length ?? 0}`);
    for (const c of crit.slice(0, 6)) {
      console.log(`     ${Object.entries(c).map(([k, v]) => `${k}=${String(v)}`).join(" ")}`);
    }
  } catch (e) {
    console.log(`B. get_item_criteria LOI: ${errMsg(e)}`);
  }

  // C. Cac dot da / dang / sap chay (G2).
  let sales: SpSale[] = [];
  try {
    const d = await callShopGet<SpListData>(
      SP.list,
      token,
      shopId,
      [
        ["type", 0],
        ["start_time", now - 30 * DAY],
        ["end_time", now + 30 * DAY],
        ["offset", 0],
        ["limit", 100],
      ],
      "get_shop_flash_sale_list",
      spCfg()
    );
    sales = d.response?.flash_sale_list ?? d.flash_sale_list ?? [];
    const maxItems = sales.reduce((m, s) => Math.max(m, s.item_count ?? 0), 0);
    const maxEnabled = sales.reduce((m, s) => Math.max(m, s.enabled_item_count ?? 0), 0);
    console.log(
      `C. get_shop_flash_sale_list ±30 ngay: tong ${d.response?.total_count ?? "?"}, trang nay ${sales.length}` +
        `  theo loai (1 sap 2 dang 3 het): ${tally(sales, (s) => String(s.type))}  theo status (1 bat 2 tat 3 bi tu choi): ${tally(sales, (s) => String(s.status))}`
    );
    console.log(`   [G2] so san pham nhieu nhat mot dot: item_count=${maxItems}, enabled_item_count=${maxEnabled}`);
    for (const s of sales.slice(0, 8)) {
      console.log(
        `     ${s.flash_sale_id}  loai=${s.type} status=${s.status}  ${vn(s.start_time)} -> ${vn(s.end_time)}  sp=${s.enabled_item_count}/${s.item_count}  nhac=${s.remindme_count ?? "-"} bam=${s.click_count ?? "-"}`
      );
    }
    if (sales.length === 0) console.log("   Gian nay chua tung tao Flash Sale cua Shop trong ±30 ngay → G3, G4 khong do duoc o gian nay.");
  } catch (e) {
    console.log(`C. get_shop_flash_sale_list LOI: ${errMsg(e)}`);
  }

  // D. Ton khuyen mai so voi seller_stock (G3) — uu tien dot SAP chay, roi dot DANG chay.
  const holding = sales.find((s) => s.type === 1 && (s.enabled_item_count ?? 0) > 0) ?? sales.find((s) => s.type === 2 && (s.enabled_item_count ?? 0) > 0);
  if (holding) {
    try {
      const { total, models, items } = await spSaleItems(token, shopId, holding.flash_sale_id);
      console.log(`D. [G3] dot ${holding.flash_sale_id} (loai=${holding.type}, ${vn(holding.start_time)}): ${total} dong, ${items.length} san pham, ${models.length} phan loai`);
      const rows: SpSaleModel[] = models.length > 0 ? models : items;
      for (const m of rows.slice(0, 10)) {
        console.log(
          `     item=${m.item_id} model=${m.model_id ?? "-"} status=${m.status ?? (m as SpSaleItem).item_status ?? "-"} goc=${m.original_price ?? "-"} km=${m.input_promotion_price ?? "-"} (${pct(m.input_promotion_price, m.original_price)})` +
            ` ton_km=${m.campaign_stock ?? "-"} ton_ban=${m.stock ?? "-"} gioi_han=${m.purchase_limit ?? "-"}`
        );
      }
      // Uu tien phan loai DANG BAT trong dot (status 1): do 22/12 tren DarkMan cho thay phan loai tat
      // (status 0) co ton_km nhung san co the khong giu ton → lay nham thi ket luan sai.
      const enabledRow = (m: SpSaleModel) => (m.status ?? (m as SpSaleItem).item_status) === 1 && (m.campaign_stock ?? 0) > 0;
      const pick = rows.find(enabledRow) ?? rows.find((m) => (m.campaign_stock ?? 0) > 0) ?? rows[0];
      if (pick) {
        const [info] = await getItemBaseInfo(token, shopId, [pick.item_id], spCfg());
        console.log(`   item ${pick.item_id}: has_model=${String(info?.has_model)}  stock_info_v2 cap san pham = ${JSON.stringify(info?.stock_info_v2 ?? null)}`);
        const inSale = new Map(rows.filter((m) => m.item_id === pick.item_id).map((m) => [m.model_id ?? 0, m]));
        const compare = (label: string, sellerStock: number | null, raw: unknown, m?: SpSaleModel) => {
          console.log(
            `   ${label}: seller_stock(tong) = ${sellerStock ?? "null"} | Flash Sale ton_ban=${m?.stock ?? "-"} ton_km=${m?.campaign_stock ?? "-"} | stock_info_v2 = ${JSON.stringify(raw ?? null)}`
          );
          // Ket luan theo so san DANG GIU (summary_info.total_reserved_stock), khong theo ton_km cua dot:
          // phan loai tat trong dot van co ton_km nhung reserved co the = 0.
          const sum = (raw as { summary_info?: { total_reserved_stock?: number; total_available_stock?: number } } | undefined)?.summary_info;
          const reserved = sum?.total_reserved_stock;
          const available = sum?.total_available_stock;
          if (sellerStock !== null && typeof reserved === "number" && typeof available === "number") {
            const verdict =
              reserved === 0
                ? `san KHONG giu ton cho phan loai nay (reserved 0, status trong dot = ${m?.status ?? "-"})`
                : sellerStock === available + reserved
                  ? `seller_stock = available ${available} + reserved ${reserved} → seller_stock VAN GOM ton khuyen mai`
                  : sellerStock === available
                    ? `seller_stock = available → seller_stock DA TRU ton khuyen mai (lech ${reserved} so voi so Hubsell day)`
                    : "KHONG khop ca hai cach cong — doc so tho o tren";
            console.log(`     [G3] ${verdict}`);
          }
        };
        if (info?.has_model) {
          const list = await getModelList(token, shopId, pick.item_id, spCfg());
          for (const mod of list.filter((x) => inSale.has(x.model_id)).slice(0, 4)) {
            compare(`model ${mod.model_id}`, shopeeSellerStock(mod.stock_info_v2), mod.stock_info_v2, inSale.get(mod.model_id));
          }
        } else {
          compare("san pham don", shopeeSellerStock(info?.stock_info_v2), info?.stock_info_v2, inSale.get(0) ?? pick);
        }
        // Hubsell dang giu so nao cho san pham nay (so verifyStockPush se doi chieu). Tra theo ID LA cua
        // mo hinh cay (docs/MO-HINH-CAY-SAN-PHAM-SAN.md B1: ChannelProduct.externalId = "item-la", SP don = "item").
        const ext = [...inSale.keys()].map((id) => shopeeLineExternalId(pick.item_id, id || undefined)).filter((x): x is string => Boolean(x));
        if (ext.length === 0) ext.push(String(pick.item_id));
        const cps = await prisma.channelProduct.findMany({
          where: { channelId: channel.id, externalId: { in: ext } },
          select: { externalId: true, channelStock: true, productId: true, stockSyncEnabled: true },
          take: 10,
        });
        for (const cp of cps) {
          console.log(`   Hubsell ChannelProduct ${cp.externalId}: channelStock=${cp.channelStock ?? "null"} da_noi_kho=${cp.productId ? "co" : "khong"} stockSyncEnabled=${String(cp.stockSyncEnabled)}`);
        }
      }
    } catch (e) {
      console.log(`D. [G3] LOI: ${errMsg(e)}`);
    }
  } else if (sales.length > 0) {
    console.log("D. [G3] khong co dot SAP / DANG chay nao co san pham bat → chua do duoc ton khuyen mai. Tao tay mot dot tren Kenh nguoi ban roi chay lai.");
  }

  // E. Ma khuyen mai tren dong don (G4).
  try {
    let sns: string[] = orderArg ? [orderArg] : [];
    let sale: SpSale | undefined;
    if (!orderArg) {
      const expired = sales.filter((s) => s.type === 3 && (s.item_count ?? 0) > 0).sort((a, b) => b.start_time - a.start_time);
      for (const s of expired.slice(0, 5)) {
        // Di chi muc (channelId, createdAt); Order.createdAt = gio dat hang cua san.
        const rows = await prisma.order.findMany({
          where: { channelId: channel.id, createdAt: { gte: new Date(s.start_time * 1000), lt: new Date(s.end_time * 1000) } },
          select: { orderCode: true },
          take: 50,
        });
        if (rows.length > 0) {
          sale = s;
          sns = rows.map((r) => r.orderCode);
          break;
        }
      }
    }
    if (sns.length === 0) {
      console.log("E. [G4] khong tim thay don nao dat trong khung mot dot da het → chay lai voi order=<order_sn> cua mot don da ban gia Flash Sale.");
    } else {
      const saleItemIds = new Set<number>();
      const saleLeafIds = new Set<string>();
      if (sale) {
        const it = await spSaleItems(token, shopId, sale.flash_sale_id);
        for (const m of [...it.models, ...it.items]) {
          saleItemIds.add(m.item_id);
          const leaf = shopeeLineExternalId(m.item_id, m.model_id || undefined);
          if (leaf) saleLeafIds.add(leaf);
        }
        // Mo hinh cay: dong don cua Hubsell da mang id la (OrderItem.externalId) chua, va co noi duoc
        // vao la cua dot khong — neu co thi bao ket qua tung dot gom duoc theo id, khong can goi san.
        const dbLines = await prisma.orderItem.findMany({
          where: { order: { channelId: channel.id, orderCode: { in: sns } } },
          select: { externalId: true },
          take: 500,
        });
        const withId = dbLines.filter((l) => l.externalId);
        console.log(
          `E. [cay] dong don Hubsell cua ${sns.length} don nay: ${dbLines.length} dong, ${withId.length} co id la, ${withId.filter((l) => saleLeafIds.has(l.externalId!)).length} trung la cua dot (${saleLeafIds.size} la)`
        );
      }
      const d = await callShopGet<SpOrderData>(
        SHOPEE_PATHS.orderDetail,
        token,
        shopId,
        [
          ["order_sn_list", sns.join(",")],
          ["response_optional_fields", "item_list"],
        ],
        "get_order_detail",
        spCfg()
      );
      const lines = (d.response?.order_list ?? []).flatMap((o) => (o.item_list ?? []).map((it) => ({ sn: o.order_sn, at: o.create_time, ...it })));
      console.log(
        `E. [G4] ${sns.length} don${sale ? ` trong khung dot ${sale.flash_sale_id} (${vn(sale.start_time)} -> ${vn(sale.end_time)}, ${saleItemIds.size} san pham)` : " (chi dinh)"}: ${lines.length} dong hang`
      );
      console.log(`   promotion_type: ${tally(lines, (l) => l.promotion_type || "(rong)")}`);
      if (sale) {
        const inSale = lines.filter((l) => l.item_id !== undefined && saleItemIds.has(l.item_id));
        console.log(`   dong thuoc san pham cua dot: ${inSale.length}; promotion_type cua chung: ${tally(inSale, (l) => l.promotion_type || "(rong)")}`);
        console.log(`   promotion_id == flash_sale_id: ${inSale.filter((l) => l.promotion_id === sale!.flash_sale_id).length}/${inSale.length}; == timeslot_id: ${inSale.filter((l) => l.promotion_id === sale!.timeslot_id).length}/${inSale.length}`);
      }
      for (const l of lines.slice(0, 10)) {
        console.log(
          `     don ..${tail(l.sn)} ${vn(l.at)} item=${l.item_id} model=${l.model_id ?? "-"} promotion_type=${l.promotion_type || "-"} promotion_id=${l.promotion_id ?? "-"} group=${l.promotion_group_id ?? "-"}${sale ? ` thuoc_dot=${l.item_id !== undefined && saleItemIds.has(l.item_id) ? "co" : "khong"}` : ""}`
        );
      }
    }
  } catch (e) {
    console.log(`E. [G4] LOI: ${errMsg(e)}`);
  }
  return slotIds;
}

// ------------------------------------------------------------
// shopee --find [n]: quet MOI gian Shopee dang noi, tim gian dang co Flash Sale cua Shop (sap / dang chay),
// roi do ton khuyen mai tren n gian co nhieu dot nhat (mac dinh 3). Them 22/12/2026: gian nha khong do duoc
// (san pham da noi kho thi anh khong cai duoc so luong Flash Sale tren Kenh nguoi ban).
// So lenh: 1 lenh / gian khi quet (cach nhau 200 ms) + moi gian duoc do toi da 5 lenh. CHI DOC.
// Chi in 6 so cuoi cua ma gian / ma san pham; khong in ten.
// ------------------------------------------------------------

async function measureReserved(channel: Channel, token: string, shopId: string, sale: SpSale) {
  const { models, items } = await spSaleItems(token, shopId, sale.flash_sale_id);
  const rows: SpSaleModel[] = models.length > 0 ? models : items;
  const on = rows.filter((m) => (m.status ?? (m as SpSaleItem).item_status) === 1 && (m.campaign_stock ?? 0) > 0);
  console.log(`  dot ${sale.flash_sale_id} loai=${sale.type} ${vn(sale.start_time)} -> ${vn(sale.end_time)}: ${items.length} san pham, ${models.length} phan loai, ${on.length} dong dang bat co ton_km`);
  const itemIds = [...new Set(on.map((m) => m.item_id))].slice(0, 3);
  const leaves: { ext: string; m: SpSaleModel; raw: { summary_info?: { total_reserved_stock?: number; total_available_stock?: number } } | undefined; seller: number | null }[] = [];
  for (const itemId of itemIds) {
    const mine = on.filter((m) => m.item_id === itemId);
    if (mine.some((m) => m.model_id)) {
      const list = await getModelList(token, shopId, itemId, spCfg());
      const byId = new Map(list.map((x) => [x.model_id, x]));
      for (const m of mine.slice(0, 4)) {
        const mod = m.model_id ? byId.get(m.model_id) : undefined;
        leaves.push({ ext: shopeeLineExternalId(itemId, m.model_id || undefined) ?? String(itemId), m, raw: mod?.stock_info_v2, seller: shopeeSellerStock(mod?.stock_info_v2) });
      }
    } else {
      const [info] = await getItemBaseInfo(token, shopId, [itemId], spCfg());
      leaves.push({ ext: String(itemId), m: mine[0], raw: info?.stock_info_v2, seller: shopeeSellerStock(info?.stock_info_v2) });
    }
    await sleep(200);
  }
  const cps = await prisma.channelProduct.findMany({
    where: { channelId: channel.id, externalId: { in: leaves.map((l) => l.ext) } },
    select: { externalId: true, channelStock: true, productId: true, stockSyncEnabled: true },
  });
  const cpBy = new Map(cps.map((c) => [c.externalId, c]));
  let sumOk = 0;
  let reservedEqCampaign = 0;
  for (const l of leaves) {
    const r = l.raw?.summary_info?.total_reserved_stock;
    const a = l.raw?.summary_info?.total_available_stock;
    const ok = l.seller !== null && typeof r === "number" && typeof a === "number" && l.seller === a + r;
    if (ok) sumOk++;
    if (typeof r === "number" && r === l.m.campaign_stock) reservedEqCampaign++;
    const cp = cpBy.get(l.ext);
    console.log(
      `    la ..${l.ext.slice(-13)}: ton_km=${l.m.campaign_stock} ton_ban=${l.m.stock ?? "-"} | reserved=${r ?? "-"} available=${a ?? "-"} seller_stock=${l.seller ?? "-"} | seller=avail+reserved: ${ok ? "DUNG" : "SAI"}` +
        ` | Hubsell: ${cp ? `channelStock=${cp.channelStock ?? "null"} noi_kho=${cp.productId ? "co" : "khong"} sync=${String(cp.stockSyncEnabled)}` : "chua co dong"}`
    );
  }
  console.log(`  → ${leaves.length} la: seller_stock = available + reserved o ${sumOk}/${leaves.length}; reserved = ton_km cua dot o ${reservedEqCampaign}/${leaves.length}`);
}

async function probeFind(maxMeasure: number) {
  const channels = await prisma.channel.findMany({
    where: { channelName: "SHOPEE", status: "ACTIVE", refreshToken: { not: null } },
    orderBy: { id: "asc" },
  });
  const now = nowSec();
  console.log(`--find: ${channels.length} gian Shopee ACTIVE; tim dot Flash Sale cua Shop tu ${vn(now - DAY)} den ${vn(now + 8 * DAY)}`);
  const found: { channel: Channel; token: string; sale: SpSale; upcoming: number }[] = [];
  const errors = new Map<string, number>();
  let skipped = 0;
  let maxItems = 0;
  let maxEnabled = 0;
  for (const channel of channels) {
    const token = liveToken(channel);
    if (!token || !channel.externalShopId) {
      skipped++;
      continue;
    }
    try {
      const d = await callShopGet<SpListData>(
        SP.list,
        token,
        channel.externalShopId,
        [
          ["type", 0],
          ["start_time", now - DAY],
          ["end_time", now + 8 * DAY],
          ["offset", 0],
          ["limit", 100],
        ],
        "get_shop_flash_sale_list",
        spCfg()
      );
      const sales = (d.response?.flash_sale_list ?? d.flash_sale_list ?? []).filter((s) => (s.type === 1 || s.type === 2) && s.status === 1 && (s.enabled_item_count ?? 0) > 0);
      if (sales.length > 0) {
        const perDay = new Map<string, number>();
        for (const s of sales) perDay.set(vnDay(s.start_time), (perDay.get(vnDay(s.start_time)) ?? 0) + 1);
        const mi = sales.reduce((m, s) => Math.max(m, s.item_count ?? 0), 0);
        const me = sales.reduce((m, s) => Math.max(m, s.enabled_item_count ?? 0), 0);
        maxItems = Math.max(maxItems, mi);
        maxEnabled = Math.max(maxEnabled, me);
        console.log(
          `  gian ..${tail(channel.externalShopId)}: ${sales.length} dot (sap ${sales.filter((s) => s.type === 1).length}, dang ${sales.filter((s) => s.type === 2).length}); nhieu nhat ${Math.max(...perDay.values())} dot / ngay; san pham / dot nhieu nhat ${me} bat / ${mi}`
        );
        found.push({ channel, token, sale: sales.find((s) => s.type === 1) ?? sales[0], upcoming: sales.length });
      }
    } catch (e) {
      const key = errMsg(e).slice(0, 70);
      errors.set(key, (errors.get(key) ?? 0) + 1);
    }
    await sleep(200);
  }
  console.log(`TONG: ${found.length} gian dang co Flash Sale cua Shop / ${channels.length - skipped} gian quet duoc (bo qua vi token sap het: ${skipped}); san pham / dot nhieu nhat thay duoc: ${maxEnabled} bat / ${maxItems}`);
  for (const [k, n] of errors) console.log(`  loi x${n}: ${k}`);
  for (const f of found.sort((a, b) => b.upcoming - a.upcoming).slice(0, maxMeasure)) {
    console.log(`\n== do ton khuyen mai: gian ..${tail(f.channel.externalShopId)} ==`);
    try {
      await measureReserved(f.channel, f.token, f.channel.externalShopId!, f.sale);
    } catch (e) {
      console.log(`  LOI: ${errMsg(e)}`);
    }
  }
}

// ============================================================
// TIKTOK
// ============================================================

interface TtActivity {
  id: string;
  activity_type?: string;
  status?: string;
  begin_time?: number;
  end_time?: number;
  product_level?: string;
  products?: Record<string, unknown>[];
}
interface TtSearchData {
  total_count?: number;
  next_page_token?: string;
  activities?: TtActivity[];
}

async function probeTiktok(channel: Channel) {
  console.log(`\n===== TIKTOK gian ..${tail(channel.externalShopId)} =====`);
  const token = liveToken(channel);
  if (!token || !channel.shopCipher) {
    console.log("  BO QUA: token con duoi 5 phut hoac thieu shop_cipher (script khong lam moi token).");
    return;
  }
  const search = (body: Record<string, unknown>) =>
    callTiktok<TtSearchData>({
      method: "POST",
      path: "/promotion/202309/activities/search",
      accessToken: token,
      shopCipher: channel.shopCipher!,
      body,
      kind: "read",
    });

  // A. Dot FLASHSALE cua gian (G5).
  let flash: TtActivity[] = [];
  try {
    const d = await search({ activity_type: "FLASHSALE", page_size: 100, page_token: "" });
    flash = d.activities ?? [];
    console.log(`A. [G5] activities/search FLASHSALE: GOI DUOC, tong ${d.total_count ?? "?"}, trang nay ${flash.length}  theo status: ${tally(flash, (a) => a.status ?? "?")}`);
    for (const a of flash.slice(0, 10)) {
      const hours = a.begin_time && a.end_time ? ((a.end_time - a.begin_time) / 3600).toFixed(1) : "-";
      console.log(`     ${a.id}  ${a.status}  ${vn(a.begin_time)} -> ${vn(a.end_time)}  (${hours} gio)  cap=${a.product_level ?? "-"}`);
    }
  } catch (e) {
    console.log(`A. [G5] activities/search LOI: ${errMsg(e)}`);
    console.log("   → ma 105005 = gian nay chua cap scope Promotion Information cho app (gian uy quyen truoc khi bat scope phai Ket noi lai).");
    return;
  }

  // B. Moi loai khuyen mai gian dang co.
  try {
    const d = await search({ page_size: 100, page_token: "" });
    const all = d.activities ?? [];
    console.log(`B. activities/search moi loai: tong ${d.total_count ?? "?"}, trang nay ${all.length}  loai × status: ${tally(all, (a) => `${a.activity_type}/${a.status}`)}`);
  } catch (e) {
    console.log(`B. activities/search moi loai LOI: ${errMsg(e)}`);
  }

  // C. Hinh dang mot dot FLASHSALE.
  const one = flash[0];
  if (one) {
    try {
      const d = await callTiktok<{ activity?: TtActivity } & TtActivity>({
        path: `/promotion/202309/activities/${one.id}`,
        accessToken: token,
        shopCipher: channel.shopCipher,
      });
      const act = d.activity ?? d;
      const products = act.products ?? [];
      console.log(`C. activities/${one.id}: truong cap 1 = ${keysOf(act)}`);
      console.log(`   ${products.length} san pham; truong cua san pham = ${keysOf(products[0])}; truong cua SKU = ${keysOf((products[0]?.skus as unknown[] | undefined)?.[0])}`);
    } catch (e) {
      console.log(`C. activities/${one.id} LOI: ${errMsg(e)}`);
    }
  } else {
    console.log("C. gian chua co dot FLASHSALE nao → khong co mau de xem hinh dang.");
  }

  // D. Phi dich vu Flash Sale tren so quyet toan (chi SELECT).
  try {
    const since = new Date(Date.now() - 60 * DAY * 1000);
    const fee = await prisma.order.findMany({
      where: { channelId: channel.id, createdAt: { gte: since }, tiktokSettlement: { is: { feeFlashSale: { not: 0 } } } },
      select: { orderCode: true, createdAt: true, tiktokSettlement: { select: { feeFlashSale: true, estimated: true } } },
      take: 300,
    });
    const windows = flash.filter((a) => a.begin_time && a.end_time).map((a) => [a.begin_time! * 1000, a.end_time! * 1000] as const);
    const inWindow = (t: Date) => windows.some(([b, e]) => t.getTime() >= b && t.getTime() < e);
    const inside = fee.filter((o) => inWindow(o.createdAt));
    console.log(`D. [G5] 60 ngay: ${fee.length}${fee.length === 300 ? "+" : ""} don co feeFlashSale khac 0; trong do ${inside.length} don dat TRONG khung mot dot FLASHSALE shop tu tao, ${fee.length - inside.length} don NGOAI khung`);
    for (const o of fee.slice(0, 6)) {
      console.log(`     don ..${tail(o.orderCode)} ${vn(Math.floor(o.createdAt.getTime() / 1000))} feeFlashSale=${Number(o.tiktokSettlement?.feeFlashSale ?? 0)} uoc_tinh=${String(o.tiktokSettlement?.estimated)} trong_khung=${inWindow(o.createdAt) ? "co" : "khong"}`);
    }
    for (const [b, e] of windows.filter(([, end]) => end < Date.now()).slice(0, 5)) {
      const range = { channelId: channel.id, createdAt: { gte: new Date(b), lt: new Date(e) } };
      const total = await prisma.order.count({ where: range });
      const settled = await prisma.order.count({ where: { ...range, tiktokSettlement: { is: { estimated: false } } } });
      const withFee = await prisma.order.count({ where: { ...range, tiktokSettlement: { is: { feeFlashSale: { not: 0 } } } } });
      console.log(`     khung ${vn(b / 1000)} -> ${vn(e / 1000)}: ${total} don, ${settled} da quyet toan, ${withFee} co feeFlashSale`);
    }
    console.log("   Luu y: don trong khung chua chac la don cua san pham Flash Sale — so nay chi de biet co / khong, khong phai ti le.");
  } catch (e) {
    console.log(`D. [G5] doc so quyet toan LOI: ${errMsg(e)}`);
  }
}

// ============================================================
// LAZADA
// ============================================================

interface LzSale {
  id?: number | string;
  status?: string;
  period_start_time?: string;
  period_end_time?: string;
  sku_model_list?: Record<string, unknown>[];
}
interface LzListData extends LazadaEnvelope {
  data?: { total?: number | string; data_list?: LzSale[] };
  success?: boolean | string;
  error_code?: string | number | null;
  error_msg?: string | null;
}
interface LzGetData extends LazadaEnvelope {
  data?: LzSale;
  success?: boolean | string;
  error_code?: string | number | null;
  error_msg?: string | null;
}

async function probeLazada(channel: Channel) {
  const cfg = getLazadaConfig();
  console.log(`\n===== LAZADA gian ..${tail(channel.externalShopId)} (app_key ${cfg.appKey}) =====`);
  const token = liveToken(channel);
  if (!token) {
    console.log("  BO QUA: token con duoi 5 phut (script khong lam moi token).");
    return;
  }
  let rows: LzSale[] = [];
  try {
    const d = await callLazada<LzListData>(
      LAZADA_ENDPOINTS.api,
      "/promotion/storeflashsale/list",
      { access_token: token, cur_page: "1", page_size: "20" },
      "storeflashsale/list",
      cfg
    );
    rows = d.data?.data_list ?? [];
    console.log(`A. [G6] storeflashsale/list: GOI DUOC  success=${String(d.success)} error_code=${String(d.error_code ?? "-")} error_msg=${String(d.error_msg ?? "-").slice(0, 120)}`);
    console.log(`   tong ${String(d.data?.total ?? "?")}, trang nay ${rows.length}  theo status: ${tally(rows, (r) => r.status ?? "?")}`);
    for (const r of rows.slice(0, 10)) {
      const b = Date.parse(`${r.period_start_time ?? ""}`.replace(" ", "T"));
      const e = Date.parse(`${r.period_end_time ?? ""}`.replace(" ", "T"));
      const hours = Number.isFinite(b) && Number.isFinite(e) ? ((e - b) / 3_600_000).toFixed(1) : "-";
      console.log(`     ${String(r.id)}  ${r.status}  ${r.period_start_time} -> ${r.period_end_time}  (${hours} gio)  sku=${r.sku_model_list?.length ?? 0}`);
    }
    if (rows.length === 0) console.log("   Gian chua co dot Store Flash Sale nao → chua biet thoi luong / khung gio that; can tao tay mot dot tren Seller Center roi chay lai.");
  } catch (e) {
    console.log(`A. [G6] storeflashsale/list LOI: ${errMsg(e)}`);
    console.log("   → loi quyen (InsufficientPermission / khong co goi API) = app nay chua duoc cap nhom Store Flash Sale.");
    return;
  }
  const one = rows[0];
  if (one?.id !== undefined) {
    try {
      const d = await callLazada<LzGetData>(
        LAZADA_ENDPOINTS.api,
        "/promotion/storeflashsale/get",
        { access_token: token, id: String(one.id) },
        "storeflashsale/get",
        cfg
      );
      console.log(`B. storeflashsale/get ${String(one.id)}: truong = ${keysOf(d.data)}; truong cua SKU = ${keysOf(d.data?.sku_model_list?.[0])}`);
    } catch (e) {
      console.log(`B. storeflashsale/get LOI: ${errMsg(e)}`);
    }
  }
}

// ============================================================

(async () => {
  const [platform, ...rest] = process.argv.slice(2).map((a) => a.trim());
  const orderArg = rest.find((a) => a.startsWith("order="))?.slice(6) || null;
  const shops = rest.filter((a) => a && !a.startsWith("order="));
  if (!["shopee", "tiktok", "lazada"].includes(platform ?? "") || shops.length === 0) {
    console.log("Dung: npx tsx scripts/flash-sale-probe.ts <shopee|tiktok|lazada> <external_shop_id | doan ten gian> [<gian thu hai, chi shopee>] [order=<order_sn>, chi shopee]");
    await prisma.$disconnect();
    return;
  }
  try {
    if (platform === "shopee" && shops[0] === "--find") {
      await probeFind(Math.min(6, Math.max(1, Number(shops[1]) || 3)));
    } else if (platform === "shopee") {
      const slotSets: { tail: string; ids: Set<number> }[] = [];
      for (const [i, arg] of shops.slice(0, 2).entries()) {
        const [channel, extra] = await findChannels("SHOPEE", arg);
        if (!channel) {
          console.log(`Khong thay gian Shopee ACTIVE nao khop "${arg.replace(/[^ -~]/g, "?")}".`);
          continue;
        }
        if (extra) console.log(`(co hon mot gian khop tham so thu ${i + 1} — lay gian ..${tail(channel.externalShopId)}; muon chinh xac thi dua external_shop_id)`);
        const ids = await probeShopee(channel, i === 0, i === 0 ? orderArg : null);
        if (ids) slotSets.push({ tail: tail(channel.externalShopId), ids });
      }
      if (slotSets.length === 2) {
        const [a, b] = slotSets;
        const common = [...a.ids].filter((id) => b.ids.has(id)).length;
        console.log(`\n[G7] timeslot_id 7 ngay: gian ..${a.tail} co ${a.ids.size}, gian ..${b.tail} co ${b.ids.size}, CHUNG ${common}`);
        console.log(common === a.ids.size && common === b.ids.size ? "     → ma khung GIONG nhau giua hai gian." : common === 0 ? "     → ma khung KHAC nhau hoan toan (moi gian phai tu hoi)." : "     → chi trung mot phan — xem danh sach khung o tren.");
      }
    } else {
      const [channel, extra] = await findChannels(platform === "tiktok" ? "TIKTOK" : "LAZADA", shops[0]);
      if (!channel) console.log("Khong thay gian ACTIVE nao khop.");
      else {
        if (extra) console.log(`(co hon mot gian khop — lay gian ..${tail(channel.externalShopId)})`);
        await (platform === "tiktok" ? probeTiktok(channel) : probeLazada(channel));
      }
    }
  } catch (e) {
    console.log(`LOI: ${errMsg(e)}`);
  } finally {
    await prisma.$disconnect();
  }
})();
