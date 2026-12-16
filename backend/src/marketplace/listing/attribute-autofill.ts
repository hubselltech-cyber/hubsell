// ============================================================
// SAO CHÉP SẢN PHẨM — TỰ ĐIỀN THUỘC TÍNH GIAN ĐÍCH TỪ SẢN PHẨM NGUỒN
// (docs/SAO-CHEP-SAN-PHAM.md mục 37 — 02/12/2026)
//
// Trước lát này: khớp `nguồn.name === đích.name`, mà tên đích đã qua viAttributeName
// ("Material" → "Chất liệu") còn tên nguồn giữ nguyên → khác sàn gần như không khớp.
// Số prod 35 ngày (đọc 02/12): Shopee → TikTok 272 bài còn chờ, 159 bài thiếu thuộc
// tính bắt buộc — 3 ô Quốc gia xuất xứ / Tên / Địa chỉ tổ chức chịu trách nhiệm, trong
// khi nguồn Shopee CÓ đủ ("Region of Origin", "Manufacturer/Trader Name / Address").
//
// Luật ghép (thuần, không gọi sàn):
//   1. Cùng sàn  → theo MÃ thuộc tính, giá trị theo MÃ giá trị (tên hiển thị có thể
//                  khác ngôn ngữ giữa API đọc sản phẩm và API luật danh mục).
//   2. Khác sàn  → theo KHÁI NIỆM: tên chuẩn hóa (bỏ dấu, hoa thường) sau khi dịch
//                  bằng từ điển chung + bảng tên tương đương bên dưới.
//   3. Ô kiểu CHỌN chỉ điền khi giá trị nguồn khớp một lựa chọn của đích (đúng chữ,
//      hoặc qua bảng giá trị tương đương) — không khớp thì ĐỂ TRỐNG cho khách chọn,
//      không điền chữ lạ để sàn từ chối "điền sai kiểu".
//   4. Ô kiểu SỐ chỉ điền khi nguồn là số; ô chữ điền nguyên văn.
//   5. Không ghi đè ô khách đã điền (`keep`).
// ============================================================

import { viAttributeName } from "./attribute-names-vi";
import type { AttributeDef, ListingAttribute } from "./types";

/** Bỏ dấu, hoa thường, gạch nối / gạch dưới / ngoặc → khoảng trắng, gộp khoảng trắng. */
export function normalizeAttrText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s*\/\s*/g, "/")
    .replace(/[()_\-–:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Tên thuộc tính CÙNG NGHĨA giữa các sàn (đã chuẩn hóa). Phần tử đầu là khóa khái niệm.
 * Căn cứ: tên thật trong `listing_copy_jobs.source.attributes` trên prod 35 ngày tới 02/12/2026
 * (Shopee trả tiếng Anh, TikTok trả tiếng Việt) + nhãn đã dịch ở attribute-names-vi.ts.
 * Chỉ ghi cặp CHẮC nghĩa; cặp còn ngờ (vd TikTok "Mẫu" ↔ Shopee "Pattern") cố ý chưa ghi.
 */
const NAME_GROUPS: string[][] = [
  ["xuat xu", "quoc gia xuat xu", "region of origin", "country of origin", "origin", "noi xuat xu"],
  [
    "ten to chuc chiu trach nhiem hang hoa",
    "ten to chuc chiu trach nhiem ve hang hoa",
    "manufacturer/trader name",
    "ten nha san xuat/don vi kinh doanh",
  ],
  [
    "dia chi to chuc chiu trach nhiem hang hoa",
    "dia chi to chuc chiu trach nhiem ve hang hoa",
    "manufacturer/trader address",
    "dia chi nha san xuat/don vi kinh doanh",
  ],
  ["gioi tinh", "gioi", "gender"],
  ["dip su dung", "dip", "occasion"],
  ["do cao got", "chieu cao got", "heel height", "heels height"],
  ["thoi gian bao hanh", "thoi han bao hanh", "warranty duration", "warranty period"],
  ["loai bao hanh", "warranty type"],
  ["chat lieu", "material"],
  ["phong cach", "style"],
  ["mua", "season"],
];

/**
 * GIÁ TRỊ cùng nghĩa (đã chuẩn hóa) — chỉ dùng để tìm đúng lựa chọn trong danh sách của
 * đích, không bao giờ tự sinh chữ. Căn cứ: giá trị thật trên prod (Shopee "Vietnam" /
 * "Female" / "Cotton", TikTok "Việt Nam" / "Nữ" / "Bông").
 */
const VALUE_GROUPS: string[][] = [
  ["viet nam", "vietnam"],
  ["trung quoc", "china", "mainland china"],
  ["han quoc", "korea", "south korea", "republic of korea"],
  ["nhat ban", "japan"],
  ["thai lan", "thailand"],
  ["dai loan", "taiwan"],
  ["hong kong", "hongkong", "hong kong sar"],
  ["my", "hoa ky", "usa", "united states", "america"],
  ["anh", "anh quoc", "united kingdom", "uk", "england"],
  ["phap", "france"],
  ["duc", "germany"],
  ["y", "italy", "italia"],
  ["uc", "australia"],
  ["an do", "india"],
  ["indonesia", "in do ne xi a"],
  ["malaysia", "ma lai xi a"],
  ["singapore", "xinh ga po"],
  ["nu", "female", "women", "woman", "nu gioi"],
  ["nam", "male", "men", "man", "nam gioi"],
  ["unisex", "phi gioi tinh", "nam nu", "nam va nu"],
  ["co", "yes"],
  ["khong", "no"],
  ["bong", "cotton"],
  ["len", "wool"],
  ["da", "leather", "da that", "genuine leather"],
  ["lua", "silk", "to tam"],
  ["vai lanh", "lanh", "linen"],
  ["khong bao hanh", "no warranty"],
];

function indexGroups(groups: string[][]): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of groups) for (const name of g) out.set(name, g[0]);
  return out;
}

const NAME_KEY = indexGroups(NAME_GROUPS);
const VALUE_KEY = indexGroups(VALUE_GROUPS);

/** Khóa khái niệm của một tên thuộc tính — hai sàn gọi khác nhau vẫn ra cùng khóa. */
export function attributeConceptKey(name: string): string {
  const raw = normalizeAttrText(name);
  const direct = NAME_KEY.get(raw);
  if (direct) return direct;
  const translated = normalizeAttrText(viAttributeName(name));
  return NAME_KEY.get(translated) ?? translated;
}

function valueKey(value: string): string {
  const n = normalizeAttrText(value);
  return VALUE_KEY.get(n) ?? n;
}

function sourceValues(a: ListingAttribute): string[] {
  const list = a.values?.length ? a.values : [a.value];
  return list.map((v) => String(v ?? "").trim()).filter(Boolean);
}

const NUMERIC = /^\d+(?:[.,]\d+)?$/;

/** Giá trị điền vào MỘT ô của đích từ thuộc tính nguồn đã ghép; null = không điền. */
function resolveValue(def: AttributeDef, src: ListingAttribute, byId: boolean): string | null {
  const values = sourceValues(src);
  if (values.length === 0) return null;
  const options = def.options ?? [];
  if (def.type === "select" && options.length > 0) {
    // Cùng sàn: mã giá trị là chắc nhất (tên hiển thị hai API có thể khác ngôn ngữ).
    if (byId && def.optionIds?.length && src.valueIds?.length) {
      for (const vid of src.valueIds) {
        const i = def.optionIds.indexOf(vid);
        if (i >= 0 && options[i]) return options[i];
      }
    }
    const optionByKey = new Map<string, string>();
    for (const o of options) {
      const k = valueKey(o);
      if (!optionByKey.has(k)) optionByKey.set(k, o);
    }
    for (const v of values) {
      const hit = optionByKey.get(valueKey(v));
      if (hit) return hit;
    }
    return null;
  }
  if (def.dateFormat) return UNIX_SECONDS.test(values[0]) ? values[0] : null;
  if (def.units) {
    const q = quantityWithUnit(values[0], def.units, src.units?.[0]);
    return q ? `${q.amount} ${q.unit}` : null;
  }
  if (def.type === "number") {
    const v = values[0].replace(/\s+/g, "");
    return NUMERIC.test(v) ? v : null;
  }
  // Ô chữ có danh sách gợi ý (TikTok cho gõ tự do): ưu tiên đúng chữ của sàn đích nếu khớp.
  if (options.length > 0) {
    const hit = options.find((o) => valueKey(o) === valueKey(values[0]));
    if (hit) return hit;
  }
  return values[0];
}

/**
 * Tách "480 ML" / "480.0" thành số + đơn vị cho thuộc tính ĐO LƯỜNG. Đơn vị lấy theo thứ tự:
 * chữ đi kèm số → đơn vị của nguồn (`fallbackUnit`) → đơn vị duy nhất sàn nhận. Không chắc đơn
 * vị thì trả null, KHÔNG đoán (480 ML khác 480 L).
 */
export function quantityWithUnit(value: string, units: string[], fallbackUnit?: string | null): { amount: string; unit: string } | null {
  const m = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(String(value ?? "").trim());
  if (!m) return null;
  const amount = String(Number(m[1].replace(",", ".")));
  const known = (u: string) => units.find((x) => x.toLowerCase() === u.toLowerCase()) ?? (units.length === 0 ? u : undefined);
  const typed = m[2].trim();
  if (typed) {
    const unit = known(typed);
    return unit ? { amount, unit } : null;
  }
  const unit = (fallbackUnit?.trim() && known(fallbackUnit.trim())) || (units.length === 1 ? units[0] : undefined);
  return unit ? { amount, unit } : null;
}

/** Dấu thời gian tính bằng giây — dạng Shopee trả và nhận ở ô ngày ("1622480400"). */
export const UNIX_SECONDS = /^\d{9,10}$/;

interface AutofillOptions {
  /** Gian nguồn và gian đích cùng sàn → ghép theo mã thuộc tính trước. */
  samePlatform: boolean;
  /** Ô đã có giá trị (khách điền / giữ lại khi đổi danh mục) — không ghi đè. */
  keep?: Record<string, string>;
}

/**
 * Điền sẵn thuộc tính danh mục của gian đích từ thuộc tính sản phẩm nguồn.
 * Trả `{ [id thuộc tính đích]: giá trị }` gồm cả phần `keep`.
 */
export function autofillAttributes(source: ListingAttribute[], defs: AttributeDef[], opts: AutofillOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, v] of Object.entries(opts.keep ?? {})) if (String(v ?? "").trim()) out[id] = v;
  if (source.length === 0) return out;
  const byConcept = new Map<string, ListingAttribute>();
  for (const a of source) {
    if (!a.name) continue;
    const k = attributeConceptKey(a.name);
    if (!byConcept.has(k)) byConcept.set(k, a);
  }
  for (const def of defs) {
    if (out[def.id]) continue;
    const sameId = opts.samePlatform ? source.find((a) => a.id !== undefined && a.id === def.id) : undefined;
    const src = sameId ?? byConcept.get(attributeConceptKey(def.name));
    if (!src) continue;
    const value = resolveValue(def, src, Boolean(sameId));
    if (value) out[def.id] = value;
  }
  return out;
}
