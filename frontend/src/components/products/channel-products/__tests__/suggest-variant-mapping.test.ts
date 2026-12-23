// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/components/products/channel-products/__tests__/*.test.ts"
// Hộp Nối kho — gợi ý ghép phân loại sàn → SKU kho (10/12/2026, docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md mục 16).
// Thứ tự anh Trung chốt: trùng mã → gần giống mã → tên. Hai ca đầu dựng theo đúng hai ảnh khách gửi (mã / tên
// trong ảnh bị cắt "…" nên phần đuôi là suy ra, không phải dữ liệu đọc từ production).
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ChannelProduct, Product } from "@/lib/api";

import {
  isMachineKey,
  isStandardSku,
  matchTokens,
  mergeLinesForBulkLink,
  sellerSkuOf,
  suggestVariantMapping,
  warehouseAffinity,
  warehouseCodeAffinity,
  warehouseSeedTerms,
  type ChannelGroup,
  type WarehouseGroup,
} from "../shared";

type Link = NonNullable<Product["channelLinks"]>[number];

function row(id: string, channelSku: string, variantName: string | null, productId: string | null = null): ChannelProduct {
  return { id, channelSku, variantName, productId, productName: "SP sàn" } as unknown as ChannelProduct;
}
function wh(id: string, skuCode: string, variantName: string | null, links: Partial<Link>[] = []): Product {
  return { id, skuCode, variantName, productName: "SP kho", channelLinks: links.map((l) => ({ channelName: "SHOPEE", shopName: "Gian 1", ...l })) } as unknown as Product;
}
function group(variants: Product[]): WarehouseGroup {
  return { key: "g", title: "SP kho", imageUrl: null, variants, rootGuess: "" };
}
/** Kết quả gọn để so: { idDòngSàn: "idKho" | "idKho~" } — dấu ~ = gợi ý gần đúng. */
function pairs(rows: ChannelProduct[], variants: Product[], all = rows): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of suggestVariantMapping(rows, variants, all)) out[k] = v.productId + (v.near ? "~" : "");
  return out;
}

test("matchTokens: bỏ dấu, viết hoa, cắt ở ranh chữ ↔ số, bỏ từ lặp", () => {
  assert.deepEqual(matchTokens("ST-DNEE-350ML"), ["ST", "DNEE", "350", "ML"]);
  assert.deepEqual(matchTokens("1 bịt VỊ SỮA"), ["1", "BIT", "VI", "SUA"]);
  assert.deepEqual(matchTokens("Đỏ gấu(2029)"), ["DO", "GAU", "2029"]);
  assert.deepEqual(matchTokens("  "), []);
});

test("isMachineKey: khóa Hubsell tự dựng + dãy số id phân loại TikTok không đem ra so", () => {
  assert.equal(isMachineKey("SPE-466123-395123"), true);
  assert.equal(isMachineKey("1729384756012345678"), true);
  assert.equal(isMachineKey(""), true);
  assert.equal(isMachineKey("JUMBO-1"), false);
  assert.equal(isMachineKey("VAY01 (Đen, M)"), false);
});

// ===== Ca khách 2 (ảnh 21:29): Shopee, kho JUMBO-1-SUA · 1_SỮA…, sàn "1 bịt VỊ SỮA" mã "JUMBO-1 bịt V…" =====
const jumboWh = [wh("k1c", "JUMBO-1-SOCOLA", "1_SOCOLA"), wh("k1s", "JUMBO-1-SUA", "1_SỮA"), wh("k2c", "JUMBO-2-SOCOLA", "2_SOCOLA"), wh("k2s", "JUMBO-2-SUA", "2_SỮA")];
const jumboRows = [
  row("r1c", "JUMBO-1 BỊT VỊ SOCOLA", "1 BỊT VỊ SOCOLA"),
  row("r1s", "JUMBO-1 bịt VỊ SỮA", "1 bịt VỊ SỮA"),
  row("r2c", "JUMBO-2 SOCOLA", "Set 2 SOCOLA"),
  row("r2s", "JUMBO- 2 sữa", "Set 2 sữa"),
  row("rmix", "JUMBO- sữa+ socola", "Set sữa+ socola"),
];

test("ca JUMBO: 4 / 5 dòng được gợi ý gần đúng theo MÃ, dòng 'sữa + socola' để trống vì kho không có", () => {
  assert.deepEqual(pairs(jumboRows, jumboWh), { r1c: "k1c~", r1s: "k1s~", r2c: "k2c~", r2s: "k2s~" });
});

test("ca JUMBO, sàn không đặt mã (khóa máy): vẫn ra 4 / 5 nhờ TÊN phân loại", () => {
  const noSku = jumboRows.map((r, i) => ({ ...r, channelSku: `SPE-4661230${i}-3951230${i}` }));
  assert.deepEqual(pairs(noSku, jumboWh), { r1c: "k1c~", r1s: "k1s~", r2c: "k2c~", r2s: "k2s~" });
});

test("số phải khớp: '1 bịt' không bao giờ rơi vào SKU kho của set 2 khi kho thiếu SKU set 1", () => {
  const only2 = jumboWh.filter((v) => v.id.startsWith("k2"));
  assert.deepEqual(pairs(jumboRows, only2), { r2c: "k2c~", r2s: "k2s~" });
});

test("kho chỉ có MỘT SKU 'set 2 socola': dòng '1 bịt socola' và 'sữa + socola' không được rơi vào nó", () => {
  const rows = jumboRows.filter((r) => r.id === "r1c" || r.id === "rmix");
  assert.deepEqual(pairs(rows, [jumboWh[2]]), {});
});

// ===== Ca khách 1 (ảnh 21:21): TikTok, kho ST-DNEE-350ML…, sàn DNEE_KISD_350…, tên "Đỏ gấu(2029)"… =====
const dneeRows = [
  row("rdg", "DNEE_KISD_350_DOGAU", "Đỏ gấu(2029)"),
  row("rd", "DNEE_KISD_350_DO", "Đỏ(date 2029)"),
  row("rv", "DNEE_KISD_350_VANG", "Vàng (date 2029)"),
  row("rx", "DNEE_KISD_350_XANH", "Xanh(2029)"),
];

test("ca Dnee, mã kho có đuôi màu: bỏ gốc chung hai bên (ST-DNEE-350ML / DNEE_KISD_350) rồi khớp phần riêng", () => {
  const whs = [wh("kdg", "ST-DNEE-350ML-DO-GAU", "Đỏ gấu"), wh("kd", "ST-DNEE-350ML-DO", "Đỏ"), wh("kv", "ST-DNEE-350ML-VANG", "Vàng"), wh("kx", "ST-DNEE-350ML-XANH", "Xanh")];
  assert.deepEqual(pairs(dneeRows, whs), { rdg: "kdg~", rd: "kd~", rv: "kv~", rx: "kx~" });
});

test("ca Dnee, mã kho đánh số (không so được theo mã): rơi xuống TÊN — '(2029)' ở mọi dòng là phần chung nên bỏ, 'Đỏ gấu' không lẫn 'Đỏ'", () => {
  const whs = [wh("kdg", "ST-DNEE-350ML-01", "Đỏ gấu"), wh("kd", "ST-DNEE-350ML-02", "Đỏ"), wh("kv", "ST-DNEE-350ML-03", "Vàng"), wh("kx", "ST-DNEE-350ML-04", "Xanh")];
  const noCode = dneeRows.map((r, i) => ({ ...r, channelSku: `172938475601234567${i}` }));
  assert.deepEqual(pairs(noCode, whs), { rdg: "kdg~", rd: "kd~", rv: "kv~", rx: "kx~" });
});

test("học từ gian đã nối: tên phân loại trùng HỆT tên ở gian trước → gợi ý chắc (không ~), dù tên kho khác hẳn", () => {
  const whs = [
    wh("kdg", "ST-DNEE-350ML-01", "Mẫu A", [{ channelSku: "SPE-1-1", variantName: "Đỏ gấu(2029)" }]),
    wh("kd", "ST-DNEE-350ML-02", "Mẫu B", [{ channelSku: "SPE-1-2", variantName: "Đỏ(date 2029)" }]),
  ];
  const noCode = dneeRows.slice(0, 2).map((r, i) => ({ ...r, channelSku: `172938475601234567${i}` }));
  assert.deepEqual(pairs(noCode, whs), { rdg: "kdg", rd: "kd" });
});

test("học từ gian đã nối: khách đặt CÙNG mã giữa hai gian, mã kho khác → trùng mã gian trước = gợi ý chắc", () => {
  const whs = [wh("ka", "KHO-0001", "A", [{ channelSku: "AOTHUN-DEN-M", variantName: "Đen, M" }]), wh("kb", "KHO-0002", "B", [{ channelSku: "AOTHUN-DEN-L", variantName: "Đen, L" }])];
  const rows = [row("ra", "aothun-den-m", "M đen"), row("rb", "AOTHUN-DEN-L", "L đen")];
  assert.deepEqual(pairs(rows, whs), { ra: "ka", rb: "kb" });
});

test("thứ tự ưu tiên: trùng mã hệt thắng mọi thứ, và không mang dấu gần đúng", () => {
  const whs = [wh("k1", "TUI002-DEN", "Xanh"), wh("k2", "TUI002-XANH", "Đen")];
  const rows = [row("r1", "tui002-den", "Xanh"), row("r2", "TUI002-XANH", "Đen")];
  assert.deepEqual(pairs(rows, whs), { r1: "k1", r2: "k2" });
});

test("thứ tự ưu tiên: gần giống MÃ đi trước TÊN — mã nói Đen, tên nói Xanh thì theo mã", () => {
  const whs = [wh("kden", "KHO-TUI-DEN", "Xanh"), wh("kxanh", "KHO-TUI-XANH", "Đen")];
  const rows = [row("r1", "TUI002_DEN", "Xanh"), row("r2", "TUI002_XANH", "Đen")];
  assert.deepEqual(pairs(rows, whs), { r1: "kden~", r2: "kxanh~" });
});

test("hòa điểm thì BỎ TRỐNG: kho chỉ có 'Sữa', sàn có '1 bịt sữa' và 'Set 2 sữa' → không đoán", () => {
  const whs = [wh("ks", "BANH-SUA", "Sữa"), wh("kc", "BANH-SOCOLA", "Socola")];
  const rows = [row("r1", "SPE-1-1", "1 bịt sữa"), row("r2", "SPE-1-2", "Set 2 sữa"), row("r3", "SPE-1-3", "Socola")];
  assert.deepEqual(pairs(rows, whs), { r3: "kc" });
});

test("size: 'L' không ăn 'XL', '3-5kg' không ăn '5-8kg'", () => {
  const whs = [wh("kxl", "AO-XL", "XL"), wh("k58", "BIM-5-8KG", "5-8kg")];
  const rows = [row("rl", "SPE-1-1", "L"), row("r35", "SPE-1-2", "3-5kg")];
  assert.deepEqual(pairs(rows, whs), {});
});

test("mỗi SKU kho chỉ gợi ý cho MỘT dòng; dòng đã nối không được gợi ý lại nhưng vẫn góp vào 'phần chung'", () => {
  const all = [...dneeRows.slice(0, 3), row("rx", "DNEE_KISD_350_XANH", "Xanh(2029)", "kx")];
  const whs = [wh("kdg", "ST-DNEE-350ML-01", "Đỏ gấu"), wh("kd", "ST-DNEE-350ML-02", "Đỏ"), wh("kv", "ST-DNEE-350ML-03", "Vàng"), wh("kx", "ST-DNEE-350ML-04", "Xanh")];
  const got = pairs(
    all.filter((r) => !r.productId),
    whs,
    all
  );
  assert.deepEqual(got, { rdg: "kdg~", rd: "kd~", rv: "kv~" });
  assert.equal(new Set(Object.values(got)).size, 3);
});

test("sản phẩm đơn ↔ nhóm kho một SKU: vẫn ghép như cũ, không mang dấu gần đúng", () => {
  assert.deepEqual(pairs([row("r", "SPE-9", null)], [wh("k", "KHO-9", null)]), { r: "k" });
});

test("warehouseCodeAffinity: trùng mã = exact; gốc mã cùng chữ + không lệch số = near; lệch số / chỉ giống tên = null", () => {
  const g350 = group([wh("a", "ST-DNEE-350ML-DO", "Đỏ"), wh("b", "ST-DNEE-350ML-XANH", "Xanh")]);
  const g800 = group([wh("c", "ST-DNEE-800ML-DO", "Đỏ"), wh("d", "ST-DNEE-800ML-XANH", "Xanh")]);
  const other = group([wh("e", "AO-THUN-DO", "Đỏ"), wh("f", "AO-THUN-XANH", "Xanh")]);
  const rows = [dneeRows[1], dneeRows[3]];
  assert.equal(warehouseCodeAffinity(rows, g350), "near");
  assert.equal(warehouseCodeAffinity(rows, g800), null);
  assert.equal(warehouseCodeAffinity(rows, other), null);
  assert.equal(warehouseCodeAffinity([row("r", "st-dnee-350ml-do", "x")], g350), "exact");
  assert.equal(warehouseCodeAffinity(jumboRows, group(jumboWh)), "near");
  // Sàn không đặt mã → không có gì để nói "giống theo mã".
  assert.equal(warehouseCodeAffinity([row("r", "SPE-1-2", "Đỏ")], g350), null);
});

test("warehouseAffinity: sàn không đặt mã — 'name' chỉ khi MỌI phân loại (≥ 2 dòng) ghép được theo tên", () => {
  const noSku = jumboRows.slice(0, 4).map((r, i) => ({ ...r, channelSku: `172938475601234000${i}` }));
  assert.equal(warehouseAffinity(noSku, group(jumboWh)), "name");
  // Thêm dòng "sữa + socola" kho không có → không đủ mọi dòng → không tự chọn.
  assert.equal(warehouseAffinity([...noSku, { ...jumboRows[4], channelSku: "1729384756012340009" }], group(jumboWh)), null);
  // Một dòng lẻ trùng tên "Đỏ" không đủ để nói sản phẩm kho này là nó.
  assert.equal(warehouseAffinity([row("r", "SPE-1-2", "Đỏ")], group([wh("a", "AO-DO", "Đỏ"), wh("b", "AO-XANH", "Xanh")])), null);
  // Có dính theo mã thì trả mức của mã.
  assert.equal(warehouseAffinity(jumboRows, group(jumboWh)), "near");
});

test("warehouseSeedTerms: mã chuẩn → từ chữ của gốc mã → 4 / 3 / 2 chữ đầu tên (bỏ ngoặc quảng cáo); sàn không đặt mã thì chỉ còn tên", () => {
  assert.deepEqual(warehouseSeedTerms("[ nội địa thái lan] sữa tắm cho em bé", dneeRows), ["DNEE_KISD_350_DOGAU", "DNEE", "KISD", "sữa tắm cho em", "sữa tắm cho", "sữa tắm"]);
  assert.deepEqual(warehouseSeedTerms("[HSD 8/2027] Bánh Jumbo phủ socola", jumboRows), ["JUMBO", "Bánh Jumbo phủ socola", "Bánh Jumbo phủ", "Bánh Jumbo"]);
  assert.deepEqual(warehouseSeedTerms("Áo thun nam cổ tròn basic", [row("r", "SPE-1-2", "Đỏ")]), ["Áo thun nam cổ", "Áo thun nam", "Áo thun"]);
  assert.deepEqual(warehouseSeedTerms("Jumbo", [row("r", "SPE-1-2", "Đỏ")]), ["Jumbo"]);
});

// ===== Ca khách 23/12/2026: một mặt hàng đăng thành NHIỀU sản phẩm trên cùng gian, mã người bán giống hệt nhau =====
// Mã trùng trong gian nên máy chủ gắn đuôi cho khóa (sku-key.ts). Khóa dưới đây chép đúng dạng đọc từ production
// (mã + tên phân loại + id phân loại); mã kho là mã người bán trơn.
const butWh = [wh("kx", "BM99-5H30", "Trai, Xanh"), wh("kd", "BM99-5H30TD", "Trai, Đen"), wh("kt", "BM99-5H30TT", "Trai, Tím")];
const butRows = [
  row("rx", "BM99-5H30 (Bút bé trai, Mưc Xanh) #441497173818", "Bút bé trai,Mưc Xanh"),
  row("rd", "BM99-5H30TD (Bút bé trai, Mực Đen) #441497173819", "Bút bé trai,Mực Đen"),
  row("rt", "BM99-5H30TT (Bút bé trai, Mực Tím) #441497173820", "Bút bé trai,Mực Tím"),
];

test("sellerSkuOf: bỏ đuôi '(phân loại) #id' / '#id' của khóa, mã trơn giữ nguyên", () => {
  assert.equal(sellerSkuOf("BM99-5H30 (Bút bé trai, Mưc Xanh) #441497173818"), "BM99-5H30");
  assert.equal(sellerSkuOf("LT075-HONG (Hồng, 3-5kg)"), "LT075-HONG");
  assert.equal(sellerSkuOf("LT075-HONG #1734732076211733760"), "LT075-HONG");
  assert.equal(sellerSkuOf("BM99-5H30"), "BM99-5H30");
  // Khóa có đuôi vẫn là mã người bán đặt — không được coi là "mã máy".
  assert.equal(isStandardSku(sellerSkuOf(butRows[0].channelSku)), true);
});

test("ca nhiều bài đăng cùng mã: khóa có đuôi vẫn ghép TRÙNG MÃ hệt (không phải gần đúng) đủ mọi phân loại", () => {
  assert.deepEqual(pairs(butRows, butWh), { rx: "kx", rd: "kd", rt: "kt" });
  assert.equal(warehouseCodeAffinity(butRows, group(butWh)), "exact");
  // Từ khóa mồi đầu tiên là MÃ NGƯỜI BÁN — tìm bằng nguyên khóa có đuôi thì Tổng kho không ra gì.
  assert.equal(warehouseSeedTerms("Combo 5 Bút Mực + Hộp 30 Ống Mực Tẩy Được", butRows)[0], "BM99-5H30");
});

test("ca nhiều bài đăng cùng mã, mã KHO khác mã sàn: bài thứ hai ăn theo bài đã nối (cùng mã người bán)", () => {
  const whs = [
    wh("kx", "BUT-XANH", "Xanh", [{ channelSku: "BM99-5H30 (Bút bé trai, Mưc Xanh) #396497185723", variantName: "Bút bé trai,Mưc Xanh" }]),
    wh("kd", "BUT-DEN", "Đen", [{ channelSku: "BM99-5H30TD (Bút bé trai, Mực Đen) #396497185724", variantName: "Bút bé trai,Mực Đen" }]),
    wh("kt", "BUT-TIM", "Tím", [{ channelSku: "BM99-5H30TT (Bút bé trai, Mực Tím) #396497185725", variantName: "Bút bé trai,Mực Tím" }]),
  ];
  assert.deepEqual(pairs(butRows, whs), { rx: "kx", rd: "kd", rt: "kt" });
});

test("mã người bán vốn có ngoặc: nguyên khóa trùng mã kho thì ghép theo nguyên khóa", () => {
  const whs = [wh("a", "AO01", "M"), wh("b", "AO01 (L)", "L")];
  assert.deepEqual(pairs([row("r", "AO01 (L)", "L")], whs), { r: "b" });
});

// ===== Nối NHIỀU sản phẩm sàn đã tích trong một lần (23/12/2026): gom phân loại cùng mã người bán thành một dòng =====
function listing(key: string, rows: ChannelProduct[]): ChannelGroup {
  return { key, channelId: key.split(":")[0], title: "SP sàn", rows } as unknown as ChannelGroup;
}
/** Kết quả gọn: mỗi dòng ghép = danh sách id phân loại, theo thứ tự dòng. */
const merged = (groups: ChannelGroup[]) => mergeLinesForBulkLink(groups).map((l) => l.members.map((m) => m.id).join("+"));

test("nối nhiều: 3 bài đăng cùng mã ở 2 gian, tên phân loại mỗi sàn viết một kiểu → mỗi mã MỘT dòng", () => {
  const groups = [
    listing("shopee:1", [row("a1", "BM99-5H30 (Bút bé trai, Mực Xanh) #11", "Bút bé trai,Mực Xanh"), row("a2", "BM99-5H30TD (Bút bé trai, Mực Đen) #12", "Bút bé trai,Mực Đen")]),
    listing("shopee:2", [row("b1", "BM99-5H30 (Bút bé trai, Mực Xanh) #21", "Bút bé trai,Mực Xanh"), row("b2", "BM99-5H30TD (Bút bé trai, Mực Đen) #22", "Bút bé trai,Mực Đen")]),
    listing("tiktok:9", [row("c1", "bm99-5h30", "Mẫu Trai, Xanh"), row("c2", "BM99-5H30TD", "Mẫu Trai, Đen")]),
  ];
  assert.deepEqual(merged(groups), ["a1+b1+c1", "a2+b2+c2"]);
  // Dòng đại diện đem đi gợi ý: 2 dòng ghép khớp TRÙNG MÃ với kho → nối đủ 6 phân loại.
  const lines = mergeLinesForBulkLink(groups);
  const sug = suggestVariantMapping(
    lines.map((l) => l.rep),
    butWh
  );
  assert.deepEqual(
    lines.map((l) => sug.get(l.id)?.productId),
    ["kx", "kd"]
  );
});

test("nối nhiều: phân loại ĐÃ nối không vào bảng; sản phẩm nối đủ không góp dòng nào", () => {
  const groups = [
    listing("s:1", [row("a1", "M1", "Xanh", "kho-1"), row("a2", "M2", "Đen")]),
    listing("s:2", [row("b1", "M1", "Xanh", "kho-1"), row("b2", "M2", "Đen", "kho-2")]),
  ];
  assert.deepEqual(merged(groups), ["a2"]);
});

test("nối nhiều: một sản phẩm có nhiều size CHUNG một mã → không gom các size vào một dòng, gom theo mã + tên", () => {
  const groups = [
    listing("s:1", [row("a1", "LT075-HONG (Hồng, 3-5kg)", "Hồng,3-5kg"), row("a2", "LT075-HONG (Hồng, 5-7kg)", "Hồng,5-7kg")]),
    listing("s:2", [row("b1", "LT075-HONG (Hồng, 3-5kg) #9", "Hồng, 3-5kg"), row("b2", "LT075-HONG (Hồng, 5-7kg) #8", "Hồng, 5-7kg")]),
  ];
  assert.deepEqual(merged(groups), ["a1+b1", "a2+b2"]);
});

test("nối nhiều: sàn không đặt mã (mã máy) → gom theo tên phân loại; trùng cả tên trong cùng một sản phẩm thì tách dòng", () => {
  const groups = [
    listing("s:1", [row("a1", "SPE-1-1", "Đỏ"), row("a2", "SPE-1-2", "Xanh")]),
    listing("t:2", [row("b1", "1729384756012345678", "đỏ"), row("b2", "1729384756012345679", "Đỏ")]),
  ];
  assert.deepEqual(merged(groups), ["a1+b1", "a2", "b2"]);
});
