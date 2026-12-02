// ============================================================
// ADAPTER ĐĂNG SẢN PHẨM — TIKTOK SHOP (đăng thật trên gian từ 29/10/2026)
//
// createListing: upload ảnh (chuẩn hóa sharp) → kho bán mặc định → Create Product
// save_mode LISTING → sàn trả product_id, trạng thái PENDING chờ duyệt → ta ghi
// "Chờ sàn duyệt" (review-check.ts hỏi lại). Gian ủy quyền trước 12/10/2026 thiếu
// Product Modify → báo nối lại gian (tiktok/scopes.ts).
// ============================================================

import type { Channel } from "@prisma/client";
import type { FetchedImage } from "../../lib/image-fetch";
import { TIKTOK_IMAGE } from "../../lib/image-normalize";
import { getProduct, getWarehouses } from "../../integrations/tiktok/client";
import * as api from "../../integrations/tiktok/listing-api";
import { tiktokNeedsReauthForStockPush } from "../../integrations/tiktok/scopes";
import { getValidAccessToken } from "../../integrations/tiktok/service";
import { viAttributeName } from "./attribute-names-vi";
import { dimsComplete, MAX_DESCRIPTION_IMAGES, normalizeDims, PLATFORM_LISTING_RULES } from "./rules";
import type {
  AttributeDef,
  Brand,
  CategoryRequirements,
  CategorySuggestion,
  CategoryTreeNode,
  CreateListingResult,
  ListingAdapter,
  ListingAttribute,
  ListingDraft,
  ListingOption,
  ListingVariant,
  LogisticOption,
  NormalizedListing,
  ReviewCheckResult,
} from "./types";
import { prepareImage, uploadImages } from "./upload-images";
import { appendHtmlImages, extractHtmlImages, gramsToKg, htmlToText, optionImages, reorderOptionsForImages, textToHtml, variantPairs, vndInt } from "./variant-map";

async function ctxOf(channel: Channel) {
  if (tiktokNeedsReauthForStockPush(channel)) {
    throw new Error("Gian TikTok ủy quyền trước khi app có quyền Product Modify — vào Kênh bán bấm Kết nối lại gian rồi đăng.");
  }
  return getValidAccessToken(channel);
}

function pickUrl(img?: { url?: string; urls?: string[] }): string | null {
  return img?.urls?.[0] ?? img?.url ?? null;
}

function attrDef(a: api.TikTokAttribute): AttributeDef {
  const named = (a.values ?? []).map((v) => ({ id: v.id ?? "", name: v.name ?? "" })).filter((v) => v.name);
  const options = named.map((v) => v.name);
  return {
    id: a.id,
    name: viAttributeName(a.name ?? a.id),
    required: Boolean(a.is_requried ?? a.is_required),
    type: options.length > 0 && !a.is_customizable ? "select" : "text",
    options: options.length ? options : undefined,
    optionIds: options.length ? named.map((v) => v.id) : undefined,
  };
}

/** Thuộc tính của sản phẩm nguồn: giữ mã thuộc tính + MỌI giá trị kèm mã (thuần, có test). */
export function tiktokSourceAttributes(list: { id?: string; name?: string; values?: { id?: string; name?: string }[] }[] | undefined): ListingAttribute[] {
  const out: ListingAttribute[] = [];
  for (const a of list ?? []) {
    const vals = (a.values ?? []).map((v) => ({ id: v.id ?? "", name: v.name?.trim() ?? "" })).filter((v) => v.name);
    const name = a.name?.trim() ?? "";
    if (!name || vals.length === 0) continue;
    out.push({ name, value: vals[0].name, ...(a.id ? { id: a.id } : {}), values: vals.map((v) => v.name), valueIds: vals.map((v) => v.id) });
  }
  return out;
}

/**
 * Trạng thái TikTok (docs 202309 Get Product `status`): DRAFT / PENDING / FAILED / ACTIVATE /
 * SELLER_DEACTIVATED / PLATFORM_DEACTIVATED / FREEZE / DELETED. Lý do từ chối nằm ở
 * `audit_failed_reasons[] {position, reasons[], suggestions[]}` (đọc phòng thủ — chưa thấy mẫu thật).
 */
export function mapTikTokReview(p: {
  status?: string;
  audit_failed_reasons?: { position?: string; reasons?: string[]; suggestions?: string[] }[];
  audit?: { status?: string; pre_approved_reasons?: string[] };
}): ReviewCheckResult {
  const st = String(p.status ?? "").toUpperCase();
  if (st === "ACTIVATE" || st === "SELLER_DEACTIVATED") return { status: "LISTED" };
  if (st === "PENDING" || st === "DRAFT" || st === "") return { status: "PENDING_REVIEW" };
  const reasons = (p.audit_failed_reasons ?? [])
    .flatMap((r) => [...(r.reasons ?? []), ...(r.suggestions ?? []).map((s) => `gợi ý: ${s}`)])
    .filter(Boolean);
  const why = reasons.length ? reasons.join("; ") : `sàn báo trạng thái ${st}`;
  const head =
    st === "FAILED"
      ? "TikTok Shop từ chối bài đăng khi duyệt"
      : st === "DELETED"
        ? "Sản phẩm đã bị xóa trên TikTok Shop"
        : "TikTok Shop khóa / ẩn sản phẩm sau khi duyệt";
  return { status: "FAILED", reason: `${head}: ${why} — sửa trên Seller Center hoặc chỉnh bài rồi đăng lại.` };
}

export const tiktokListingAdapter: ListingAdapter = {
  name: "tiktok",

  async checkReviewStatus(channel: Channel, remoteItemId: string): Promise<ReviewCheckResult | null> {
    const ctx = await ctxOf(channel);
    const p = await getProduct({ ...ctx, productId: remoteItemId });
    if (!p) return null;
    return mapTikTokReview(p as Parameters<typeof mapTikTokReview>[0]);
  },

  async fetchListing(channel: Channel, productId: string): Promise<NormalizedListing | null> {
    const ctx = await ctxOf(channel);
    const p = await getProduct({ ...ctx, productId });
    if (!p) return null;
    const optionMap = new Map<string, Set<string>>();
    const variants: ListingVariant[] = (p.skus ?? []).map((s) => {
      const pairs = (s.sales_attributes ?? []).filter((a) => a.name && a.value_name);
      for (const a of pairs) {
        const set = optionMap.get(a.name!) ?? new Set<string>();
        set.add(a.value_name!);
        optionMap.set(a.name!, set);
      }
      return {
        sku: s.seller_sku?.trim() || "",
        name: pairs.length ? pairs.map((a) => a.value_name).join(", ") : null,
        price: Number(s.price?.sale_price ?? s.price?.tax_exclusive_price ?? 0),
        stock: (s.inventory ?? []).reduce((sum, i) => sum + (i.quantity ?? 0), 0),
        imageUrl: pickUrl((s.sales_attributes ?? []).find((a) => a.sku_img)?.sku_img),
        ...(pairs.length ? { optionValues: Object.fromEntries(pairs.map((a) => [a.name!, a.value_name!])) } : {}),
      };
    });
    const options: ListingOption[] = [...optionMap.entries()].map(([name, values]) => ({ name, values: [...values] }));
    const extra = p as {
      description?: string;
      category_chains?: { id?: string; local_name?: string; is_leaf?: boolean }[];
      brand?: { id?: string; name?: string };
      package_weight?: { value?: string; unit?: string };
      package_dimensions?: { length?: string; width?: string; height?: string; unit?: string };
      product_attributes?: { id?: string; name?: string; values?: { id?: string; name?: string }[] }[];
      /** Docs 202309 Get Product (đọc 02/11/2026): image {uri, urls[], thumb_urls[], width, height} + template {id}. */
      size_chart?: { image?: { url?: string; urls?: string[] }; template?: { id?: string } };
    };
    const leaf = extra.category_chains?.find((c) => c.is_leaf) ?? extra.category_chains?.[extra.category_chains.length - 1];
    const w = extra.package_weight;
    const weightGrams = w?.value ? Math.round(Number(w.value) * (w.unit === "GRAM" ? 1 : 1000)) : null;
    const d = extra.package_dimensions;
    // Mô tả TikTok là HTML: tách <img> sang descriptionImages, chữ về text thuần.
    const descHtml = extractHtmlImages(extra.description ?? "");
    return {
      title: p.title ?? "",
      description: htmlToText(descHtml.html),
      images: (p.main_images ?? []).map(pickUrl).filter((u): u is string => Boolean(u)),
      descriptionImages: descHtml.images,
      categoryId: leaf?.id ?? null,
      categoryPath: extra.category_chains?.map((c) => c.local_name ?? "").filter(Boolean) ?? null,
      brandName: extra.brand?.name ?? null,
      weightGrams,
      // TikTok trả chuỗi "0" khi gian không khai kích thước → normalizeDims về null (sự cố 29/10).
      dimensionsCm: normalizeDims(d),
      options,
      variants,
      attributes: tiktokSourceAttributes(extra.product_attributes),
      sizeChartImageUrl: pickUrl(extra.size_chart?.image),
    };
  },

  async recommendCategory(channel: Channel, listing: NormalizedListing): Promise<CategorySuggestion[]> {
    const ctx = await ctxOf(channel);
    const [rec, all] = await Promise.all([
      api.recommendCategory(ctx, { title: listing.title, description: listing.description ? textToHtml(listing.description) : undefined }),
      api.getCategories(ctx),
    ]);
    const leaf = rec.filter((c) => c.is_leaf);
    const picked = (leaf.length ? leaf : rec.slice(-1)).slice(0, 3);
    return picked.map((c, i) => {
      const path = api.categoryPath(all, c.id);
      return { id: c.id, name: c.local_name ?? path[path.length - 1] ?? c.id, path: path.length ? path : [c.local_name ?? c.id], confidence: Math.max(0.5, 0.9 - i * 0.15) };
    });
  },

  async getCategoryTree(channel: Channel): Promise<CategoryTreeNode[]> {
    const ctx = await ctxOf(channel);
    const all = await api.getCategories(ctx);
    return all.map((c) => ({
      id: c.id,
      name: c.local_name ?? c.id,
      parentId: c.parent_id && c.parent_id !== "0" ? c.parent_id : null,
      leaf: Boolean(c.is_leaf),
    }));
  },

  async getCategoryRequirements(channel: Channel, categoryId: string): Promise<CategoryRequirements | null> {
    const ctx = await ctxOf(channel);
    const [attrs, rules] = await Promise.all([
      api.getCategoryAttributes(ctx, categoryId),
      api.getCategoryRules(ctx, categoryId).catch(() => ({}) as api.TikTokCategoryRules),
    ]);
    return {
      ...PLATFORM_LISTING_RULES.TIKTOK,
      dimensionsRequired: Boolean(rules.package_dimension?.is_required),
      attributes: attrs.filter((a) => a.type !== "SALES_PROPERTY").map(attrDef),
    };
  },

  async getLogistics(): Promise<LogisticOption[]> {
    return [];
  },

  async searchBrands(channel: Channel, categoryId: string | null, query: string): Promise<Brand[]> {
    const ctx = await ctxOf(channel);
    const list = await api.getBrands(ctx, { categoryId, name: query || undefined });
    return list.map((b) => ({ id: b.id, name: b.name ?? b.id }));
  },

  async createListing(channel: Channel, draft: ListingDraft): Promise<CreateListingResult> {
    const ctx = await ctxOf(channel);
    const upload = (useCase: "MAIN_IMAGE" | "ATTRIBUTE_IMAGE" | "DESCRIPTION_IMAGE" | "SIZE_CHART_IMAGE") => (img: FetchedImage) => api.uploadProductImage(ctx, img, useCase);
    const main_images = (await uploadImages(draft.listing.images.slice(0, 9), TIKTOK_IMAGE, upload("MAIN_IMAGE"))).map((up) => ({ uri: up.uri }));
    if (main_images.length === 0) throw new Error("Không tải được ảnh nào lên TikTok");
    // Ảnh chèn trong mô tả: upload use_case DESCRIPTION_IMAGE, lấy url trả về ghép <img> cuối mô tả.
    const descUrls: string[] = [];
    for (const up of await uploadImages(draft.listing.descriptionImages.slice(0, MAX_DESCRIPTION_IMAGES), TIKTOK_IMAGE, upload("DESCRIPTION_IMAGE"))) {
      if (up.url) descUrls.push(up.url);
      else console.warn(`[listing-copy] TikTok upload ảnh mô tả không trả url (uri ${up.uri}) — bỏ qua ảnh này`);
    }

    const warehouses = await getWarehouses(ctx);
    const wh =
      warehouses.find((w) => w.is_default && w.effect_status === "ENABLED" && (w.type ?? "SALES_WAREHOUSE") === "SALES_WAREHOUSE") ??
      warehouses.find((w) => w.effect_status === "ENABLED" && (w.type ?? "SALES_WAREHOUSE") === "SALES_WAREHOUSE") ??
      warehouses[0];
    if (!wh) throw new Error("Gian TikTok chưa có kho bán (warehouse) — tạo kho trên Seller Center trước.");

    const attrs = await api.getCategoryAttributes(ctx, draft.categoryId);
    const product_attributes = Object.entries(draft.attributes)
      .filter(([, v]) => String(v).trim())
      .map(([id, value]) => {
        const def = attrs.find((a) => a.id === id);
        const found = def?.values?.find((v) => (v.name ?? "").toLowerCase() === String(value).toLowerCase());
        return { id, values: [found?.id ? { id: found.id, name: found.name } : { name: String(value) }] };
      });

    // Nhóm có ảnh (Màu) lên đầu; ảnh phân loại gắn sku_img ở sales attribute ĐẦU (TikTok chỉ nhận một nhóm có ảnh).
    // Ảnh phân loại thiếu vẫn đăng được → ảnh nào lỗi thì bỏ ảnh đó.
    const options = reorderOptionsForImages(draft.listing.options, draft.variants).slice(0, 3);
    const { byOption } = optionImages(draft.variants, options);
    const skuImgUris = new Map<string, string>();
    for (const [value, url] of byOption[0] ?? []) {
      try {
        skuImgUris.set(value, (await upload("ATTRIBUTE_IMAGE")(await prepareImage(url, TIKTOK_IMAGE))).uri);
      } catch (err) {
        console.warn(`[listing-copy] ${channel.shopName}: ảnh phân loại "${value}" không tải được (${(err as Error).message}) — bỏ ảnh này`);
      }
    }
    // Ảnh bảng size của nguồn → gửi kèm (TikTok bắt buộc ở nhiều danh mục thời trang/giày: lỗi thật
    // 12052673 "`size_chart_image` is required", 5 lượt 16–19/11/2026 dù nguồn CÓ ảnh bảng size mà
    // adapter không gửi). Danh mục không hỗ trợ thì khỏi tải; ảnh hỏng thì bỏ, để sàn tự báo nếu bắt buộc.
    let sizeChartUri: string | null = null;
    if (draft.listing.sizeChartImageUrl) {
      const rules = await api.getCategoryRules(ctx, draft.categoryId).catch(() => ({}) as api.TikTokCategoryRules);
      if (rules.size_chart?.is_supported !== false) {
        try {
          sizeChartUri = (await upload("SIZE_CHART_IMAGE")(await prepareImage(draft.listing.sizeChartImageUrl, TIKTOK_IMAGE))).uri;
        } catch (err) {
          console.warn(`[listing-copy] ${channel.shopName}: ảnh bảng size nguồn không tải lên TikTok được (${(err as Error).message}) — đăng không kèm bảng size`);
        }
      }
    }

    const skus: api.TikTokCreateProductBody["skus"] = draft.variants.map((v) => ({
      ...(options.length
        ? {
            sales_attributes: variantPairs(v, options).map((p, i) => {
              const uri = i === 0 ? skuImgUris.get(p.value) : undefined;
              return { name: p.name, value_name: p.value, ...(uri ? { sku_img: { uri } } : {}) };
            }),
          }
        : {}),
      ...(v.sku ? { seller_sku: v.sku } : {}),
      price: { amount: String(vndInt(v.price)), currency: "VND" },
      inventory: [{ warehouse_id: wh.id, quantity: Math.max(0, v.stock) }],
    }));

    const body: api.TikTokCreateProductBody = {
      save_mode: "LISTING",
      title: draft.listing.title,
      description: appendHtmlImages(textToHtml(draft.listing.description), descUrls),
      category_id: draft.categoryId,
      category_version: "v2",
      ...(draft.brandId ? { brand_id: draft.brandId } : {}),
      main_images,
      skus,
      package_weight: { value: gramsToKg(draft.weightGrams).toFixed(3), unit: "KILOGRAM" },
      ...(dimsComplete(draft.dimensionsCm)
        ? { package_dimensions: { length: String(draft.dimensionsCm.length), width: String(draft.dimensionsCm.width), height: String(draft.dimensionsCm.height), unit: "CENTIMETER" } }
        : {}),
      ...(product_attributes.length ? { product_attributes } : {}),
      ...(sizeChartUri ? { size_chart: { image: { uri: sizeChartUri } } } : {}),
    };
    const r = await api.createProduct(ctx, body);
    const variants = (r.skus ?? []).map((s) => ({ sku: s.seller_sku ?? "", remoteId: `${r.product_id}-${s.id}` }));
    if (variants.length === 0) variants.push({ sku: draft.variants[0]?.sku ?? "", remoteId: r.product_id });
    return { remoteItemId: r.product_id, remoteUrl: null, status: "PENDING_REVIEW", variants };
  },
};
