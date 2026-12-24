// ============================================================
// SẢN PHẨM TRÊN SÀN — thiết kế lại 05/11/2026 (docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md).
// Phần thuần dùng chung: gom dòng ChannelProduct thành SẢN PHẨM sàn, trạng thái nối,
// luật mã chuẩn. Không gọi API, không React.
// ============================================================

import type { ChannelName, ChannelProduct, Product } from "@/lib/api";

/** Mã máy Hubsell tự sinh khi sàn không có SKU người bán — không coi là mã chuẩn. */
export function isFallbackSku(sku: string): boolean {
  return /^(SPE|TTK|LZD)-\d/.test(sku);
}

/** Mã kho hợp lệ: chữ/số/-/_/., 1–50 ký tự (giữ mã sàn ngắn, khớp backend /warehouse-only skuMin 1). */
export const SKU_PATTERN_LOOSE = /^[A-Za-z0-9._-]{1,50}$/;

/** Mã sàn "chuẩn" = có, không phải mã máy, đúng mẫu ký tự. */
export function isStandardSku(sku: string): boolean {
  const s = sku.trim();
  return Boolean(s) && !isFallbackSku(s) && SKU_PATTERN_LOOSE.test(s);
}

/**
 * MÃ NGƯỜI BÁN của một dòng sàn = khóa `channelSku` đã bỏ đuôi. Cùng một gian có từ 2 phân loại trùng mã (một
 * mặt hàng đăng thành nhiều bài, hay bấm "áp dụng cho tất cả phân loại") thì máy chủ gắn đuôi cho khóa duy nhất:
 * "BM99-5H30 (Bút bé trai, Mực Xanh) #441497173818" → mã người bán là "BM99-5H30". Cùng luật với
 * backend/src/marketplace/sku-key.ts › baseSkuOf — sửa một bên phải sửa bên kia.
 * So mã với Tổng kho: LUÔN thử nguyên khóa trước (mã người bán vốn có ngoặc), không ra mới dùng hàm này
 * (23/12/2026: bản cũ chỉ so nguyên khóa nên khách đăng nhiều bài cùng mã không dòng nào khớp).
 */
export function sellerSkuOf(key: string): string {
  return key.replace(/\s\(.*\)(\s#[^\s]+)?$/, "").replace(/\s#[^\s]+$/, "");
}

/** Khóa đã bỏ riêng đuôi "#id phân loại" — dãy số id không mang nghĩa, đem so gần khớp là hỏng luật "số phải khớp". */
function withoutLeafId(key: string): string {
  return key.replace(/\s#[^\s]+$/, "");
}

/** Tên phân loại để hiện — sàn không trả tên thì lấy mã sàn. */
export function variantLabel(r: Pick<ChannelProduct, "variantName" | "channelSku">): string {
  const v = (r.variantName ?? "").trim();
  return v || r.channelSku;
}

/** Id sản phẩm sàn (phần trước dấu "-" của externalId) — cùng khóa gom với backend. */
export function channelItemId(externalId: string | null | undefined): string | null {
  const head = (externalId ?? "").split("-")[0];
  return head || null;
}

/** Id phân loại sàn (model / SKU id — phần sau dấu "-" đầu tiên của externalId); sản phẩm không phân loại → null. */
export function channelModelId(externalId: string | null | undefined): string | null {
  const s = externalId ?? "";
  const i = s.indexOf("-");
  const tail = i >= 0 ? s.slice(i + 1) : "";
  return tail && tail !== "0" ? tail : null;
}

/**
 * Phân loại này có đang được kho điều khiển tồn không (06/11/2026): phải ĐÃ NỐI, rồi lấy công tắc
 * riêng của phân loại; chưa đặt riêng thì theo công tắc của gian.
 */
export function isStockSyncOn(r: Pick<ChannelProduct, "productId" | "stockSyncEnabled" | "channel">): boolean {
  if (!r.productId) return false;
  return r.stockSyncEnabled ?? r.channel.stockSyncEnabled ?? false;
}

/** Một phân loại sẽ ĐỔI SỐ trên sàn khi bật đồng bộ tồn: số sàn đang hiện → số "có thể bán" của kho. */
export interface StockSyncChange {
  id: string;
  label: string;
  shopName: string;
  skuCode: string;
  from: number;
  to: number;
}

/** Trong các dòng sắp bật, dòng nào số sàn khác số kho (sàn chưa trả số thì không tính là đổi). */
export function stockSyncChanges(rows: ChannelProduct[]): StockSyncChange[] {
  const out: StockSyncChange[] = [];
  for (const r of rows) {
    if (!r.product || r.channelStock == null || r.product.availableToSell == null) continue;
    // Số sàn sẽ nhận cho chính phân loại này (không âm; gồm phần gian đang giữ cho Flash Sale).
    const target = r.expectedChannelStock ?? Math.max(0, r.product.availableToSell);
    if (r.channelStock === target) continue;
    out.push({
      id: r.id,
      label: `${r.productName}${r.variantName ? ` · ${r.variantName}` : ""}`,
      shopName: r.channel.shopName,
      skuCode: r.product.skuCode,
      from: r.channelStock,
      to: target,
    });
  }
  return out;
}

export type GroupLinkStatus = "unlinked" | "partial" | "linked";

export interface ChannelGroup {
  /** gian:idSảnPhẩmSàn (hoặc gian:idDòng khi sàn không cấp id). */
  key: string;
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  itemId: string | null;
  title: string;
  imageUrl: string | null;
  rows: ChannelProduct[];
  total: number;
  linkedCount: number;
  /** Số phân loại đã nối đang bật đồng bộ tồn. */
  syncOnCount: number;
  status: GroupLinkStatus;
  /** Mọi phân loại đều DELISTED (sàn đã gỡ cả sản phẩm). */
  delisted: boolean;
  /** Mọi phân loại đều bị Bỏ qua. */
  ignored: boolean;
  minPrice: number;
  maxPrice: number;
  totalStock: number | null;
}

const collator = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });

/** Gom dòng (đã về theo thứ tự nhóm của backend) thành sản phẩm sàn, giữ thứ tự xuất hiện. */
export function groupChannelProducts(items: ChannelProduct[]): ChannelGroup[] {
  const map = new Map<string, ChannelGroup>();
  for (const r of items) {
    const itemId = channelItemId(r.externalId);
    const key = `${r.channel.id}:${itemId ?? r.id}`;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        channelId: r.channel.id,
        channelName: r.channel.channelName,
        shopName: r.channel.shopName,
        itemId,
        title: r.productName,
        imageUrl: r.imageUrl,
        rows: [],
        total: 0,
        linkedCount: 0,
        syncOnCount: 0,
        status: "unlinked",
        delisted: true,
        ignored: true,
        minPrice: Number.POSITIVE_INFINITY,
        maxPrice: 0,
        totalStock: null,
      };
      map.set(key, g);
    }
    g.rows.push(r);
    if (!g.imageUrl && r.imageUrl) g.imageUrl = r.imageUrl;
    g.total += 1;
    if (r.productId) g.linkedCount += 1;
    if (isStockSyncOn(r)) g.syncOnCount += 1;
    if (r.status !== "DELISTED") g.delisted = false;
    if (!r.ignoredAt) g.ignored = false;
    const price = Number(r.price) || 0;
    g.minPrice = Math.min(g.minPrice, price);
    g.maxPrice = Math.max(g.maxPrice, price);
    if (r.channelStock != null) g.totalStock = (g.totalStock ?? 0) + r.channelStock;
  }
  const out = [...map.values()];
  for (const g of out) {
    if (!Number.isFinite(g.minPrice)) g.minPrice = 0;
    g.status = g.linkedCount === 0 ? "unlinked" : g.linkedCount === g.total ? "linked" : "partial";
    g.rows.sort((a, b) => collator.compare(variantLabel(a), variantLabel(b)));
  }
  return out;
}

/** Nhóm sản phẩm KHO (cha–con theo groupKey) cho hộp chọn trong ngăn kéo. */
export interface WarehouseGroup {
  key: string;
  title: string;
  imageUrl: string | null;
  variants: Product[];
  /** Mã gốc đoán: tiền tố chung dài nhất của các mã (bỏ dấu "-" cuối); sản phẩm đơn = chính mã. */
  rootGuess: string;
}

export function groupWarehouseProducts(items: Product[]): WarehouseGroup[] {
  const map = new Map<string, WarehouseGroup>();
  for (const p of items) {
    const key = p.groupKey ?? p.id;
    let g = map.get(key);
    if (!g) {
      g = { key, title: p.productName, imageUrl: p.imageUrl ?? null, variants: [], rootGuess: "" };
      map.set(key, g);
    }
    g.variants.push(p);
    if (!g.imageUrl && p.imageUrl) g.imageUrl = p.imageUrl;
  }
  for (const g of map.values()) {
    g.variants.sort((a, b) => collator.compare(a.variantName ?? a.skuCode, b.variantName ?? b.skuCode));
    g.rootGuess = commonSkuRoot(g.variants.map((v) => v.skuCode));
  }
  return [...map.values()];
}

export function commonSkuRoot(codes: string[]): string {
  if (codes.length === 0) return "";
  if (codes.length === 1) return codes[0];
  let prefix = codes[0];
  for (const c of codes.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < c.length && prefix[i].toUpperCase() === c[i].toUpperCase()) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix.replace(/[-_.]+$/, "");
}

/** Chuẩn hóa tên phân loại để so khớp: bỏ dấu, thường, bỏ khoảng trắng / dấu câu. */
function normName(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    // Cả "Đ" hoa: chữ này không tách dấu được, bỏ sót thì "Đỏ" thành "o" còn "đỏ" thành "do" (sửa 23/12/2026).
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/** Mã sàn do MÁY dựng (khóa Hubsell `SPE-…` / `TTK-…` / `LZD-…`, hoặc dãy số id phân loại của TikTok) — không mang nghĩa để so. */
export function isMachineKey(sku: string): boolean {
  const s = sku.trim();
  return !s || isFallbackSku(s) || /^\d{8,}$/.test(s);
}

/**
 * Tách một mã / tên thành TỪ để so gần khớp: bỏ dấu, viết hoa, cắt ở mọi ký tự không phải chữ-số và ở ranh
 * chữ ↔ số ("350ML" → 350, ML; "1_SỮA" → 1, SUA). Giữ thứ tự xuất hiện, bỏ từ lặp.
 */
export function matchTokens(s: string | null | undefined): string[] {
  const flat = (s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toUpperCase();
  const out: string[] = [];
  for (const t of flat.match(/[A-Z]+|\d+/g) ?? []) if (!out.includes(t)) out.push(t);
  return out;
}

const isNum = (t: string) => /^\d+$/.test(t);

interface TokenSide {
  id: string;
  /** Mọi từ của mã / tên. */
  full: string[];
  /** Phần RIÊNG: bỏ phần gốc chung của phía mình (gốc mã, "(2029)" ghi ở mọi phân loại…). */
  own: string[];
}

type TextItem = { id: string; text: string | null | undefined };

const tokenize = (items: TextItem[]) => items.map((it) => ({ id: it.id, full: matchTokens(it.text) })).filter((x) => x.full.length > 0);

/**
 * Dựng phần riêng cho một phía, có nhìn sang phía bên kia. "Gốc chung" = từ mà MỌI dòng phía mình đều có
 * (≥ 2 dòng mới có gốc chung). Nhưng một từ gốc chỉ được bỏ khi bên kia cũng coi nó là gốc (mọi dòng bên kia
 * đều có) hoặc bên kia không hề có nó (rác riêng của một phía: ST, ML, KISD, 2029). Từ gốc mà bên kia chỉ
 * MỘT SỐ dòng có thì vẫn là phần riêng — ca kho chỉ có hai SKU "set 2": số 2 là gốc chung của kho nhưng lại là
 * thứ phân biệt "Set 2" với "1 bịt" bên sàn, bỏ đi là ghép nhầm.
 */
function ownSides(mine: { id: string; full: string[] }[], theirs: { id: string; full: string[] }[]): TokenSide[] {
  const root = mine.length >= 2 ? mine[0].full.filter((t) => mine.every((x) => x.full.includes(t))) : [];
  const drop = root.filter((t) => {
    const n = theirs.filter((x) => x.full.includes(t)).length;
    return n === 0 || n === theirs.length;
  });
  return mine.map((x) => ({ ...x, own: x.full.filter((t) => !drop.includes(t)) }));
}

/**
 * Điểm gần khớp của MỘT dòng sàn với MỘT SKU kho (0 = không nhận):
 *   · phần riêng của bên này phải nằm TRỌN trong bên kia (hoặc hai phần riêng viết liền thì bằng nhau: DO + GAU = DOGAU);
 *   · SỐ phải khớp: số trong phần riêng của mỗi bên phải có ở bên kia (1 bịt ≠ Set 2, 3-5kg ≠ 5-8kg) —
 *     sai số là sai size / sai set, sai tồn;
 *   · điểm = độ trùng của hai phần riêng (0..1), để "Đỏ gấu" thắng "Đỏ" khi dòng sàn là "Đỏ gấu".
 */
function nearScore(r: TokenSide, v: TokenSide): number {
  if (r.own.length === 0 || v.own.length === 0) return 0;
  if (!v.own.filter(isNum).every((n) => r.full.includes(n))) return 0;
  if (!r.own.filter(isNum).every((n) => v.full.includes(n))) return 0;
  if (r.own.join("") === v.own.join("")) return 1;
  const vInR = v.own.every((t) => r.full.includes(t));
  const rInV = r.own.every((t) => v.full.includes(t));
  if (!vInR && !rInV) return 0;
  const inter = v.own.filter((t) => r.own.includes(t)).length;
  const union = new Set([...v.own, ...r.own]).size;
  // Trùng trọn nhưng phần riêng không giao nhau (hiếm) vẫn cho điểm nhỏ để còn xếp hạng.
  return Math.max(inter / union, 0.01);
}

/**
 * Ghép theo điểm, CHỈ nhận cặp "chắc nhất hai chiều": SKU kho điểm cao nhất của dòng sàn (không hòa với SKU
 * khác) đồng thời dòng sàn điểm cao nhất của SKU kho đó (không hòa với dòng khác). Lặp tới khi hết cặp —
 * dòng "Đỏ gấu" lấy "Đỏ gấu" xong thì "Đỏ" mới còn đúng một chủ. Hòa điểm = BỎ TRỐNG, để khách chọn.
 */
function mutualBest(scores: Map<string, Map<string, number>>, usedVariants: Set<string>): Map<string, string> {
  const out = new Map<string, string>();
  const best = (cands: [string, number][]) => {
    const sorted = cands.filter(([, sc]) => sc > 0).sort((a, b) => b[1] - a[1]);
    if (sorted.length === 0) return null;
    if (sorted.length > 1 && sorted[1][1] === sorted[0][1]) return null;
    return sorted[0][0];
  };
  for (;;) {
    let found = false;
    for (const [rowId, row] of scores) {
      if (out.has(rowId)) continue;
      const taken = new Set([...usedVariants, ...out.values()]);
      const v = best([...row].filter(([vid]) => !taken.has(vid)));
      if (!v) continue;
      const back = best([...scores].filter(([rid]) => !out.has(rid)).map(([rid, m]) => [rid, m.get(v) ?? 0] as [string, number]));
      if (back !== rowId) continue;
      out.set(rowId, v);
      found = true;
    }
    if (!found) return out;
  }
}

/** Tên / mã của các phân loại sàn ĐÃ NỐI vào SKU kho này, gom theo gian (máy chủ trả sẵn ở `channelLinks`). */
function linkedAliases(variants: Product[], field: "channelSku" | "variantName"): Map<string, { id: string; text: string }[]> {
  const byShop = new Map<string, { id: string; text: string }[]>();
  for (const v of variants) {
    for (const l of v.channelLinks ?? []) {
      const raw = (l[field] ?? "").trim();
      // Mã: bỏ đuôi "#id" (dãy số vô nghĩa); phần "(tên phân loại)" giữ lại cho bước gần khớp.
      const text = field === "channelSku" ? withoutLeafId(raw) : raw;
      if (!text || (field === "channelSku" && isMachineKey(sellerSkuOf(text)))) continue;
      const key = `${l.channelName}:${l.shopName}`;
      const list = byShop.get(key) ?? [];
      list.push({ id: v.id, text });
      byShop.set(key, list);
    }
  }
  return byShop;
}

/** Một gợi ý: SKU kho + mức chắc. `near` = gần đúng (máy suy từ mã / tên giống một phần) — khách phải kiểm lại. */
export interface VariantSuggestion {
  productId: string;
  near: boolean;
}

/**
 * Gợi ý ghép phân loại sàn → SKU kho trong một nhóm kho đã chọn. Thứ tự anh Trung chốt 10/12/2026:
 * MÃ trước, GẦN GIỐNG MÃ, rồi mới tới TÊN (docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md mục 16):
 *   1. trùng mã: mã sàn = mã kho (không phân biệt hoa thường). Không trùng mã kho thì xét tiếp: mã sàn = mã của
 *      một phân loại sàn ở gian KHÁC đang nối vào SKU kho X → gợi ý chính SKU kho X (khách đặt cùng mã giữa các
 *      gian, mã kho thì khác). Dòng đã nối chỉ là MANH MỐI tìm SKU kho — đích nối luôn là SKU kho, không nối sàn ↔ sàn;
 *   2. GẦN GIỐNG MÃ — so phần riêng của mã (bỏ gốc chung), số phải khớp → `near`;
 *   3. trùng tên phân loại (chuẩn hóa): với tên kho, rồi với tên phân loại sàn gian khác đang nối vào SKU kho đó;
 *   4. GẦN GIỐNG TÊN — cùng luật bước 2 trên tên phân loại (tên kho + tên các gian đã nối) → `near`;
 *   5. sản phẩm đơn ↔ nhóm kho một SKU.
 * Mỗi SKU kho chỉ gợi ý cho MỘT dòng sàn. Bước 2 và 4 hòa điểm thì bỏ trống.
 *
 * Phạm vi: CHỈ hộp Nối kho (khách nhìn từng dòng rồi mới bấm Nối). "Tự khớp mã trùng" hàng loạt vẫn chỉ
 * trùng mã hệt — đừng mang luật gần khớp sang đó.
 *
 * @param allRows mọi phân loại của sản phẩm sàn (cả dòng đã nối) — để biết phần nào là gốc chung của các dòng.
 */
export function suggestVariantMapping(rows: ChannelProduct[], variants: Product[], allRows: ChannelProduct[] = rows): Map<string, VariantSuggestion> {
  const out = new Map<string, VariantSuggestion>();
  const used = new Set<string>();
  const take = (rowId: string, productId: string, near: boolean) => {
    out.set(rowId, { productId, near });
    used.add(productId);
  };
  const exact = (key: (r: ChannelProduct) => string, index: Map<string, string[]>) => {
    for (const r of rows) {
      if (out.has(r.id)) continue;
      const k = key(r);
      if (!k) continue;
      const id = (index.get(k) ?? []).find((x) => !used.has(x));
      if (id) take(r.id, id, false);
    }
  };
  const push = (index: Map<string, string[]>, k: string, id: string) => {
    if (!k) return;
    const list = index.get(k) ?? [];
    if (!list.includes(id)) list.push(id);
    index.set(k, list);
  };
  /** Bước gần khớp: thử từng "nguồn" (kho, rồi từng gian đã nối), mỗi cặp lấy điểm cao nhất. */
  const near = (rowText: (r: ChannelProduct) => string | null, sources: TextItem[][]) => {
    const rowTokens = tokenize(allRows.map((r) => ({ id: r.id, text: rowText(r) })));
    const isOpen = (id: string) => rows.some((r) => r.id === id) && !out.has(id);
    if (!rowTokens.some((x) => isOpen(x.id))) return;
    const scores = new Map<string, Map<string, number>>(rowTokens.filter((x) => isOpen(x.id)).map((x) => [x.id, new Map()]));
    for (const src of sources) {
      const srcTokens = tokenize(src);
      const rowSides = ownSides(rowTokens, srcTokens).filter((x) => isOpen(x.id));
      for (const v of ownSides(srcTokens, rowTokens)) {
        if (used.has(v.id)) continue;
        for (const r of rowSides) {
          const sc = nearScore(r, v);
          const m = scores.get(r.id)!;
          if (sc > (m.get(v.id) ?? 0)) m.set(v.id, sc);
        }
      }
    }
    for (const [rowId, productId] of mutualBest(scores, used)) take(rowId, productId, true);
  };

  // 1. Trùng mã: mã kho, rồi mã của phân loại gian khác đã nối. Mỗi lượt so NGUYÊN KHÓA trước, rồi MÃ NGƯỜI BÁN
  //    (khóa bỏ đuôi) — khách đăng một mặt hàng thành nhiều bài cùng mã thì khóa nào cũng mang đuôi.
  const up = (s: string) => s.trim().toUpperCase();
  const fullKey = (r: ChannelProduct) => up(r.channelSku);
  const sellerKey = (r: ChannelProduct) => up(sellerSkuOf(r.channelSku.trim()));
  const skuAliases = linkedAliases(variants, "channelSku");
  const bySku = new Map<string, string[]>();
  for (const v of variants) push(bySku, up(v.skuCode), v.id);
  exact(fullKey, bySku);
  exact(sellerKey, bySku);
  const byAliasSku = new Map<string, string[]>();
  for (const list of skuAliases.values()) {
    for (const a of list) {
      push(byAliasSku, up(a.text), a.id);
      push(byAliasSku, up(sellerSkuOf(a.text)), a.id);
    }
  }
  const real = (key: (r: ChannelProduct) => string) => (r: ChannelProduct) => (isMachineKey(sellerSkuOf(r.channelSku.trim())) ? "" : key(r));
  exact(real(fullKey), byAliasSku);
  exact(real(sellerKey), byAliasSku);

  // 2. Gần giống mã (mã máy không mang nghĩa → bỏ qua; đuôi "#id" của khóa cũng bỏ).
  near((r) => (isMachineKey(sellerSkuOf(r.channelSku.trim())) ? null : withoutLeafId(r.channelSku.trim())), [variants.map((v) => ({ id: v.id, text: v.skuCode })), ...skuAliases.values()]);

  // 3. Trùng tên phân loại: tên kho, rồi tên phân loại gian khác đã nối.
  const nameAliases = linkedAliases(variants, "variantName");
  const byName = new Map<string, string[]>();
  for (const v of variants) push(byName, normName(v.variantName), v.id);
  exact((r) => normName(r.variantName), byName);
  const byAliasName = new Map<string, string[]>();
  for (const list of nameAliases.values()) for (const a of list) push(byAliasName, normName(a.text), a.id);
  exact((r) => normName(r.variantName), byAliasName);

  // 4. Gần giống tên.
  near((r) => r.variantName, [variants.map((v) => ({ id: v.id, text: v.variantName })), ...nameAliases.values()]);

  // 5. Sản phẩm đơn ↔ nhóm kho một SKU.
  if (rows.length === 1 && variants.length === 1 && !out.has(rows[0].id) && !used.has(variants[0].id)) {
    take(rows[0].id, variants[0].id, false);
  }
  return out;
}

/**
 * MỘT DÒNG GHÉP trong hộp Nối kho. Nối một sản phẩm sàn: mỗi phân loại một dòng (`members` đúng một phần tử).
 * Nối NHIỀU sản phẩm sàn đã tích: các phân loại cùng mã người bán gom thành một dòng, chọn SKU kho một lần cho cả dòng.
 */
export interface LinkLine {
  /** = id của dòng đại diện. */
  id: string;
  /** Dòng đại diện: tên phân loại + mã đem đi gợi ý ghép. */
  rep: ChannelProduct;
  /** Mọi phân loại sàn sẽ nối về cùng SKU kho với dòng này. */
  members: ChannelProduct[];
}

/**
 * NỐI NHIỀU SẢN PHẨM SÀN MỘT LẦN (anh Trung 23/12/2026: khách tích các sản phẩm họ cho là cùng một mặt hàng rồi bấm
 * một nút nối). Lấy các phân loại CHƯA nối của những sản phẩm đã tích, gom thành dòng ghép:
 *   · cùng MÃ NGƯỜI BÁN (khóa bỏ đuôi, không phân biệt hoa thường) → một dòng, dù tên phân loại mỗi sàn viết một kiểu;
 *   · mã mà trong CÙNG một sản phẩm sàn có từ 2 phân loại dùng chung (bấm "áp dụng cho tất cả phân loại"), hoặc sàn
 *     không đặt mã (mã máy) → mã không đủ phân biệt, gom theo mã + TÊN phân loại (đã chuẩn hóa);
 *   · hai phân loại của cùng một sản phẩm sàn không bao giờ bị gom vào một dòng (vẫn trùng khóa thì tách riêng).
 * Phân loại đã nối giữ nguyên, không vào bảng. Thứ tự dòng = thứ tự xuất hiện.
 */
export function mergeLinesForBulkLink(groups: ChannelGroup[]): LinkLine[] {
  const codeOf = (r: ChannelProduct) => {
    const s = sellerSkuOf(r.channelSku.trim());
    return isMachineKey(s) ? "" : s.toUpperCase();
  };
  const open = (g: ChannelGroup) => g.rows.filter((r) => !r.productId);
  const sharedInOneListing = new Set<string>();
  for (const g of groups) {
    const seen = new Map<string, number>();
    for (const r of open(g)) {
      const c = codeOf(r);
      if (c) seen.set(c, (seen.get(c) ?? 0) + 1);
    }
    for (const [c, n] of seen) if (n > 1) sharedInOneListing.add(c);
  }
  const lines = new Map<string, LinkLine>();
  for (const g of groups) {
    const usedHere = new Set<string>();
    for (const r of open(g)) {
      const c = codeOf(r);
      let key = c && !sharedInOneListing.has(c) ? `sku:${c}` : `sku:${c}|name:${normName(r.variantName)}`;
      if (usedHere.has(key)) key = `${key}|row:${r.id}`;
      usedHere.add(key);
      const line = lines.get(key);
      if (line) line.members.push(r);
      else lines.set(key, { id: r.id, rep: r, members: [r] });
    }
  }
  return [...lines.values()];
}

export type WarehouseAffinity = "exact" | "near" | "name" | null;

/**
 * Mức giống của một sản phẩm kho với sản phẩm sàn (để tự chọn sẵn + xếp danh sách gợi ý trong hộp Nối kho),
 * theo thứ tự mã → gần giống mã → tên.
 * "name" = không dính gì theo mã nhưng MỌI phân loại sàn chưa nối (từ 2 dòng trở lên) đều ghép được vào một SKU
 * kho của sản phẩm này theo tên. Phải đủ mọi dòng: "Đỏ / Xanh" lẻ tẻ thì trùng với hàng trăm sản phẩm kho.
 */
export function warehouseAffinity(rows: ChannelProduct[], g: WarehouseGroup): WarehouseAffinity {
  const code = warehouseCodeAffinity(rows, g);
  if (code) return code;
  return rows.length >= 2 && suggestVariantMapping(rows, g.variants).size === rows.length ? "name" : null;
}

/**
 * Sản phẩm kho này giống sản phẩm sàn tới đâu theo MÃ:
 *   "exact" = có phân loại trùng mã hệt · "near" = gốc mã của hai bên cùng chữ, không lệch số (ST-DNEE-350ML ↔ DNEE_KISD_350)
 *   và có ít nhất một phân loại ghép được theo mã · null = không dính gì theo mã.
 */
export function warehouseCodeAffinity(rows: ChannelProduct[], g: WarehouseGroup): "exact" | "near" | null {
  const skus = new Set(rows.flatMap((r) => [r.channelSku.trim().toUpperCase(), sellerSkuOf(r.channelSku.trim()).toUpperCase()]).filter(Boolean));
  if (g.variants.some((v) => skus.has(v.skuCode.trim().toUpperCase()))) return "exact";
  const real = rows.filter((r) => !isMachineKey(sellerSkuOf(r.channelSku.trim())));
  if (real.length === 0) return null;
  const root = (lists: string[][]) => lists[0].filter((t) => lists.every((l) => l.includes(t)));
  const rowRoot = root(real.map((r) => matchTokens(withoutLeafId(r.channelSku.trim()))));
  const whRoot = root(g.variants.map((v) => matchTokens(v.skuCode)));
  // Gốc mã phải chung ít nhất một TỪ CHỮ ≥ 3 ký tự, và số ở gốc hai bên không được lệch (350 ≠ 800).
  if (!rowRoot.some((t) => !isNum(t) && t.length >= 3 && whRoot.includes(t))) return null;
  const rowNums = rowRoot.filter(isNum);
  const whNums = whRoot.filter(isNum);
  if (rowNums.length > 0 && whNums.length > 0 && !rowNums.every((n) => whNums.includes(n))) return null;
  const codeOnly = real.map((r) => ({ ...r, variantName: null }));
  const sug = suggestVariantMapping(
    codeOnly,
    g.variants.map((v) => ({ ...v, variantName: null })),
    codeOnly
  );
  return sug.size > 0 || (real.length === 1 && g.variants.length === 1) ? "near" : null;
}

/**
 * Từ khóa để máy TỰ TÌM sản phẩm kho khi ô tìm còn trống, thử lần lượt tới khi ra kết quả — cùng thứ tự
 * mã → gần giống mã → tên: (1) mã sàn chuẩn đầu tiên; (2) tối đa hai từ chữ (≥ 3 ký tự) của GỐC mã chung,
 * từ dài trước ("DNEE_KISD_350…" → DNEE, KISD; "JUMBO-1 bịt…" → JUMBO); (3) 4 → 3 → 2 chữ đầu của tên sản phẩm sàn
 * (đã bỏ ngoặc quảng cáo ở đầu). Tối đa 6 từ khóa = 6 lượt tìm, chỉ khi các từ trước không ra gì.
 */
export function warehouseSeedTerms(title: string, rows: ChannelProduct[]): string[] {
  const out: string[] = [];
  const add = (t: string | undefined) => {
    const s = (t ?? "").trim();
    if (s && !out.some((x) => x.toUpperCase() === s.toUpperCase())) out.push(s);
  };
  const open = rows.filter((r) => !r.productId);
  // Mã người bán (khóa bỏ đuôi) mới là thứ nằm trong Tổng kho — tìm bằng nguyên khóa có đuôi thì không ra gì.
  const sellerSkus = open.map((r) => sellerSkuOf(r.channelSku.trim()));
  add(sellerSkus.find((s) => isStandardSku(s)));
  const real = sellerSkus.filter((s) => !isMachineKey(s)).map((s) => matchTokens(s));
  if (real.length > 0) {
    const root = real[0].filter((t) => real.every((l) => l.includes(t)));
    for (const t of root.filter((x) => !isNum(x) && x.length >= 3).sort((a, b) => b.length - a.length).slice(0, 2)) add(t);
  }
  // Tên: bỏ phần quảng cáo trong ngoặc ở đầu ("[HSD 8/2027]", "[ nội địa thái lan]") rồi thử 4 → 3 → 2 chữ đầu —
  // tên kho thường ngắn hơn tên đăng sàn ("BÁNH JUMBO" ↔ "Bánh Jumbo Thái Lan vị sữa…").
  const words = title
    .replace(/^(\s*[\[(【][^\])】]*[\])】])+/u, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const n of [4, 3, 2]) if (words.length >= n) add(words.slice(0, n).join(" "));
  if (words.length === 1) add(words[0]);
  return out;
}
