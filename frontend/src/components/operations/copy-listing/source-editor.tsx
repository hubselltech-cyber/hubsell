"use client";

// ============================================================
// Khung "Sửa bài đăng": ảnh (bìa + phụ, bỏ / tải mới, ≤ 9) bên trái · tên + mô tả rộng bên
// phải · bảng phân loại bên dưới (SKU / giá / tồn / bỏ đăng từng dòng) — sửa một lần áp
// cho MỌI gian đích của sản phẩm. Giới hạn tên / mô tả / ảnh gom từ luật các sàn đích.
// ============================================================

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { CopyIconButton } from "@/components/ui/copy-icon-button";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { apiErrorMessage, updateCopyListingSource, type CopyListingJob } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { stripDiacritics } from "@/lib/text";
import { TEXT_SUB, TEXT_TABLE_HEAD } from "@/lib/typography";
import { useInvalidate } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

import { ImageGrid, useImageUploads } from "./image-grid";
import { FieldLabel, WARN_INPUT } from "./primitives";
import { duplicateSkus, MAX_LISTING_IMAGES, skusFromRoot, WARNING_LABELS } from "./shared";

/** Ảnh chèn trong mô tả hiện tối đa ngần này (sàn nhận 12 ảnh đầu). */
const DESC_IMAGE_PREVIEW = 12;
/** Shopee đòi ảnh mô tả rộng từ 700 px (nguyên văn add_item 26/11: "width … between 700 and 100000 pixels") — hẹp hơn thì Hubsell phóng lên khi đăng. */
const DESC_IMAGE_MIN_WIDTH = 700;
/** Chỉ xem (đã đăng): hiện ngần này phân loại đầu. */
const VIEW_VARIANT_ROWS = 12;

/** Giá / tồn / mã SKU / bỏ đăng từng phân loại đang sửa, theo vị trí trong source.variants (chỉ ô khách đã gõ). */
type SourceVariantEdit = { price?: number; stock?: number; sku?: string; excluded?: boolean };

export function SourceEditor({ job, batchId, editable }: { job: CopyListingJob; batchId: string; editable: boolean }) {
  const invalidate = useInvalidate();
  const s = job.source;
  const [title, setTitle] = useState(s.title);
  const [description, setDescription] = useState(s.description);
  const [variantEdits, setVariantEdits] = useState<Record<number, SourceVariantEdit>>({});
  const [saving, setSaving] = useState(false);
  /**
   * Mã gốc SKU (05/12/2026, anh: "lúc trước có chỗ nhập SKU xong nó tự nhảy theo phân loại" — ô này vốn chỉ có ở form
   * Tạo sản phẩm mới): gõ mã gốc → phân loại CHƯA có mã tự nhận mã theo tên phân loại; phân loại đã có mã sàn giữ nguyên
   * cho tới khi khách bấm "Áp lại mã theo mã gốc" (`rootOverride`) — khi đó mọi dòng theo mã gốc, gõ tay từng ô vẫn thắng.
   */
  const [rootSku, setRootSku] = useState("");
  const [rootOverride, setRootOverride] = useState(false);
  const rootCodes = useMemo(() => (rootSku.trim() ? skusFromRoot(rootSku, s.variants.map((v) => v.name)) : null), [rootSku, s.variants]);
  /** Ảnh bài đăng (anh chốt 30/10: khách xóa ảnh cũ / tải ảnh mới ngay tại đây, tối đa 9). Lưu → thay toàn bộ danh sách. */
  const photos = useImageUploads(s.images, MAX_LISTING_IMAGES);
  const imagesDirty = photos.urls.length !== s.images.length || photos.urls.some((u, i) => u !== s.images[i]);
  /** Ảnh chèn trong mô tả còn giữ (27/11: khách bỏ được từng ảnh — ảnh nào sàn chê thì bỏ ảnh đó). Chỉ bỏ, không thêm. */
  const [descImages, setDescImages] = useState(s.descriptionImages);
  const descImagesDirty = descImages.length !== s.descriptionImages.length;
  /** Bề ngang thật của từng ảnh mô tả (đo khi ảnh tải xong) — để gắn nhãn "Nhỏ" cho ảnh hẹp hơn mức Shopee đòi. */
  const [descWidths, setDescWidths] = useState<Record<string, number>>({});
  const descNarrow = (url: string) => (descWidths[url] ?? DESC_IMAGE_MIN_WIDTH) < DESC_IMAGE_MIN_WIDTH;

  /** Mã SKU đang hiện ở một dòng: ô khách gõ tay → mã sàn nguồn / mã theo mã gốc (thứ tự theo `rootOverride`). */
  const variantSku = (i: number) => {
    const typed = variantEdits[i]?.sku;
    if (typed !== undefined) return typed;
    const fromSource = s.variants[i]?.sku ?? "";
    const fromRoot = rootCodes?.[i] ?? "";
    return rootOverride ? fromRoot || fromSource : fromSource || fromRoot;
  };
  // Phần gửi đi: chỉ ô KHÁC bản đã lưu — mã lấy theo giá trị đang hiện (gồm cả mã sinh từ mã gốc, không chỉ ô gõ tay).
  const variantPatch = s.variants
    .map((v, i) => {
      const e = variantEdits[i] ?? {};
      const sku = variantSku(i).trim();
      return {
        index: i,
        ...(e.price !== undefined && e.price !== v.price ? { price: e.price } : {}),
        ...(e.stock !== undefined && e.stock !== v.stock ? { stock: e.stock } : {}),
        ...(sku !== (v.sku ?? "").trim() ? { sku } : {}),
        ...(e.excluded !== undefined && e.excluded !== Boolean(v.excluded) ? { excluded: e.excluded } : {}),
      };
    })
    .filter((e) => Object.keys(e).length > 1);
  const dirty = title !== s.title || description !== s.description || variantPatch.length > 0 || imagesDirty || descImagesDirty;
  const setVariant = (i: number, k: "price" | "stock", raw: string) =>
    setVariantEdits((m) => ({ ...m, [i]: { ...(m[i] ?? {}), [k]: raw === "" ? 0 : Math.max(0, Number(raw) || 0) } }));
  const setVariantSku = (i: number, raw: string) => setVariantEdits((m) => ({ ...m, [i]: { ...(m[i] ?? {}), sku: raw } }));
  const variantExcluded = (i: number) => variantEdits[i]?.excluded ?? Boolean(s.variants[i]?.excluded);
  const toggleExcluded = (i: number) => setVariantEdits((m) => ({ ...m, [i]: { ...(m[i] ?? {}), excluded: !variantExcluded(i) } }));
  const activeIdx = s.variants.map((_, i) => i).filter((i) => !variantExcluded(i));
  const skuMissingCount = activeIdx.filter((i) => !variantSku(i).trim()).length;
  const skuDuplicate = duplicateSkus(activeIdx.map(variantSku)).size > 0;
  /** Trùng mã có sẵn từ sàn nguồn (chưa ai sửa) — nói rõ để khách không tưởng Hubsell tự đặt. */
  const skuDuplicateFromSource = job.sourceType === "CHANNEL" && duplicateSkus(activeIdx.map((i) => s.variants[i]?.sku ?? "")).size > 0;
  /** Còn dòng đang đăng chưa theo mã gốc → hiện nút "Áp lại mã theo mã gốc". */
  const rootPending = rootCodes != null && activeIdx.some((i) => variantSku(i).trim() !== rootCodes[i]);
  const applyRootToAll = () => {
    setRootOverride(true);
    setVariantEdits((m) => Object.fromEntries(Object.entries(m).map(([k, e]) => [k, { ...e, sku: undefined }])));
  };

  /**
   * Tự đặt mã cho phân loại chưa có: chữ cái đầu các từ trong tên (≤6 ký tự, không dấu) + số thứ tự,
   * vd "TKBTNC-07". Khách sửa lại từng ô được; mã trùng gian đích thì bước xem trước vẫn báo.
   */
  function autoFillSkus() {
    const initials = stripDiacritics(title)
      .replace(/[^A-Za-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0].toUpperCase())
      .join("")
      .slice(0, 6);
    const prefix = initials || "SP";
    const taken = new Set(s.variants.map((_, i) => variantSku(i).trim().toLowerCase()).filter(Boolean));
    setVariantEdits((m) => {
      const next = { ...m };
      let n = 0;
      s.variants.forEach((v, i) => {
        if (variantSku(i).trim()) return;
        let code: string;
        do {
          n += 1;
          code = `${prefix}-${String(n).padStart(2, "0")}`;
        } while (taken.has(code.toLowerCase()));
        taken.add(code.toLowerCase());
        next[i] = { ...(next[i] ?? {}), sku: code };
      });
      return next;
    });
  }

  const reqs = job.targets.map((t) => t.requirements).filter((r): r is NonNullable<typeof r> => r != null);
  const titleMin = reqs.length ? Math.max(...reqs.map((r) => r.titleMin)) : null;
  const titleMax = reqs.length ? Math.min(...reqs.map((r) => r.titleMax)) : null;
  const descMax = reqs.length ? Math.min(...reqs.map((r) => r.descriptionMax)) : null;
  const maxImages = reqs.length ? Math.min(...reqs.map((r) => r.maxImages)) : null;
  const titleLen = title.trim().length;
  const descLen = description.trim().length;
  const titleBad = (titleMin != null && titleLen < titleMin) || (titleMax != null && titleLen > titleMax);
  const descBad = descMax != null && descLen > descMax;

  async function save() {
    setSaving(true);
    try {
      await updateCopyListingSource(job.id, {
        title,
        description,
        ...(variantPatch.length ? { variants: variantPatch } : {}),
        ...(imagesDirty ? { images: photos.urls } : {}),
        ...(descImagesDirty ? { descriptionImages: descImages } : {}),
      });
      toast.success("Đã cập nhật bài đăng cho mọi gian đích của sản phẩm này.");
      await invalidate(qk.copyListingBatch(batchId));
      setVariantEdits({});
      setRootSku("");
      setRootOverride(false);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-5 md:grid-cols-[14rem_1fr]">
        {/* Ảnh bài đăng: ảnh đầu = bìa; còn sửa được thì bỏ ảnh cũ / thêm ảnh mới, tối đa 9. */}
        <div className="space-y-2">
          <FieldLabel label={`Ảnh (${photos.images.length}/${MAX_LISTING_IMAGES})`} meta={maxImages != null && photos.images.length > maxImages ? `sàn nhận ${maxImages} ảnh đầu` : undefined} warn />
          {photos.input}
          {photos.images.length === 0 && <p className="text-sm text-amber-700">Chưa có ảnh — sàn sẽ từ chối.</p>}
          <ImageGrid images={photos.images} max={MAX_LISTING_IMAGES} editable={editable} tile="square" onRemove={photos.remove} onSetCover={photos.setCover} onAdd={photos.pick} />
          {editable && <p className={TEXT_SUB}>Bỏ ảnh có chữ khuyến mãi cũ, khung sàn khác; ảnh mới nén tự động. Lazada chỉ lấy 8 ảnh đầu.</p>}
        </div>

        <div className="space-y-3">
          <div className="space-y-1">
            <FieldLabel label="Tên sản phẩm" meta={`${titleLen} ký tự${titleMin != null && titleMax != null ? ` · sàn đích nhận ${titleMin}–${titleMax}` : ""}`} warn={titleBad} />
            <Input className={cn(titleBad && WARN_INPUT)} value={title} disabled={!editable} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1">
            <FieldLabel label="Mô tả" meta={`${formatNumber(descLen)} ký tự${descMax != null ? ` · tối đa ${formatNumber(descMax)}` : ""}`} warn={descBad} />
            <Textarea
              className={cn(descBad && WARN_INPUT)}
              rows={Math.min(14, Math.max(6, description.split("\n").length + 1))}
              value={description}
              disabled={!editable}
              onChange={(e) => setDescription(e.target.value)}
            />
            <p className={TEXT_SUB}>Shopee nhận chữ thuần; TikTok, Lazada giữ xuống dòng. Video không chép theo — bổ sung trên sàn sau khi đăng.</p>
          </div>
          {/* Ảnh chèn trong mô tả của nguồn: chép theo, ghép vào CUỐI mô tả trên gian đích. */}
          {s.descriptionImages.length > 0 && (
            <div className="space-y-1">
              <FieldLabel
                label={`Ảnh trong mô tả (${descImages.length})`}
                meta={
                  descImages.length === 0
                    ? "đã bỏ hết — bài đăng chỉ còn mô tả chữ"
                    : `chép theo, xếp cuối mô tả trên gian đích${descImages.length > DESC_IMAGE_PREVIEW ? ` · sàn nhận ${DESC_IMAGE_PREVIEW} ảnh đầu` : ""}`
                }
              />
              <div className="flex flex-wrap gap-2">
                {descImages.slice(0, DESC_IMAGE_PREVIEW).map((url, i) => (
                  <div key={url + i} className="group relative size-16 overflow-hidden rounded-lg border border-slate-200 bg-card">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={url}
                      alt={`Ảnh mô tả ${i + 1}`}
                      className="size-full object-cover"
                      loading="lazy"
                      onLoad={(e) => {
                        const w = e.currentTarget.naturalWidth;
                        if (w > 0) setDescWidths((m) => (m[url] === w ? m : { ...m, [url]: w }));
                      }}
                    />
                    <span className="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 text-[10px] font-medium leading-4 text-white">{i + 1}</span>
                    {descNarrow(url) && (
                      <span
                        className="absolute left-0.5 top-0.5 rounded bg-amber-500/90 px-1 text-[10px] font-medium leading-4 text-white"
                        title={`Ảnh rộng ${descWidths[url]} px — Shopee đòi ảnh mô tả rộng từ ${DESC_IMAGE_MIN_WIDTH} px. Hubsell tự phóng to khi đăng nên ảnh có thể hơi mờ; không muốn thì bỏ ảnh này.`}
                      >
                        Nhỏ
                      </span>
                    )}
                    {editable && (
                      <button
                        type="button"
                        aria-label={`Bỏ ảnh mô tả ${i + 1}`}
                        title="Bỏ ảnh này khỏi mô tả"
                        onClick={() => setDescImages((prev) => prev.filter((u) => u !== url))}
                        className="absolute right-0.5 top-0.5 flex size-5 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </div>
                ))}
                {descImages.length > DESC_IMAGE_PREVIEW && (
                  <div className={cn(TEXT_SUB, "flex size-16 items-center justify-center rounded-lg border border-dashed border-slate-200")}>
                    +{descImages.length - DESC_IMAGE_PREVIEW}
                  </div>
                )}
              </div>
              {editable && descImages.length > 0 && (
                <p className={cn(TEXT_SUB, "whitespace-normal")}>
                  Rê chuột vào ảnh rồi bấm ✕ để bỏ ảnh khỏi mô tả.
                  {descImages.some(descNarrow) && ` Ảnh gắn nhãn Nhỏ rộng dưới ${DESC_IMAGE_MIN_WIDTH} px — Shopee đòi từ ${DESC_IMAGE_MIN_WIDTH} px, Hubsell tự phóng to khi đăng.`}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Phân loại: giá / tồn nguồn SỬA ĐƯỢC từng dòng (anh 29/10) — % giá và Tồn đăng ở dòng gian áp chồng lên. */}
      <div className="space-y-1">
        <FieldLabel
          label={`Phân loại (${activeIdx.length} đăng${activeIdx.length < s.variants.length ? ` · ${s.variants.length - activeIdx.length} bỏ` : ""})`}
          meta={s.options.length > 0 ? s.options.map((o) => `${o.name}: ${o.values.join(" / ")}`).join(" · ") : undefined}
        />
        {editable && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={TEXT_SUB}>
              Gõ thẳng vào ô Mã SKU / Giá / Tồn để sửa. Bỏ tick cột Đăng để không đưa phân loại đó lên gian đích (khi vượt trần phân loại của sàn).
            </span>
            {skuMissingCount > 0 && (
              <span className="inline-flex items-center gap-2 text-sm text-amber-700">
                {skuMissingCount} phân loại chưa có mã SKU — Shopee / TikTok vẫn đăng được nhưng không tự nối kho, Lazada bắt buộc có mã
                <Button size="xs" variant="outline" onClick={autoFillSkus}>
                  Tự đặt mã cho phân loại thiếu
                </Button>
              </span>
            )}
            {skuDuplicate && (
              <span className="text-sm text-amber-700" title={WARNING_LABELS.sku_duplicate.detail}>
                {skuDuplicateFromSource && !rootOverride ? "Mã SKU lấy nguyên từ sàn nguồn, đang trùng nhau" : "Có mã SKU trùng nhau"} — Shopee/TikTok vẫn
                đăng được, Lazada từ chối; nối kho từng phân loại cần mã riêng.
                {s.variants.length > 1 && " Muốn mỗi phân loại một mã: gõ Mã gốc SKU bên dưới."}
              </span>
            )}
          </div>
        )}
        {/* Mã gốc SKU: chỉ khi bài có nhiều phân loại (sản phẩm đơn gõ thẳng ô Mã SKU). */}
        {editable && s.variants.length > 1 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pb-1">
            <label className="inline-flex items-center gap-2">
              <span className={TEXT_TABLE_HEAD}>Mã gốc SKU</span>
              <Input className="h-8 w-44 font-mono uppercase placeholder:normal-case" placeholder="Vd: TC113" value={rootSku} onChange={(e) => setRootSku(e.target.value)} />
            </label>
            {rootPending && (
              <Button size="xs" variant="outline" title="Đặt lại mã của MỌI phân loại theo mã gốc, kể cả phân loại đang mang mã của sàn nguồn" onClick={applyRootToAll}>
                Áp lại mã theo mã gốc
              </Button>
            )}
            {rootOverride && s.variants.some((v) => (v.sku ?? "").trim()) && (
              <Button size="xs" variant="ghost" onClick={() => setRootOverride(false)}>
                Dùng lại mã sàn nguồn
              </Button>
            )}
            <span className={cn(TEXT_SUB, "whitespace-normal")}>
              {rootOverride
                ? "Mọi phân loại đang lấy mã theo mã gốc + tên phân loại; sửa tay từng ô vẫn được."
                : "Phân loại chưa có mã tự nhận mã theo mã gốc + tên phân loại; phân loại đã có mã của sàn nguồn giữ nguyên."}
            </span>
          </div>
        )}
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                {editable && <TableHead className="w-[6%]">Đăng</TableHead>}
                <TableHead className={editable ? "w-[34%]" : "w-[40%]"}>Phân loại</TableHead>
                <TableHead className="w-[28%]">Mã SKU</TableHead>
                <TableHead className="w-[16%] text-right">Giá nguồn</TableHead>
                <TableHead className="w-[16%] text-right">Tồn nguồn</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(editable ? s.variants : s.variants.slice(0, VIEW_VARIANT_ROWS)).map((v, i) => {
                const price = variantEdits[i]?.price ?? v.price;
                const stock = variantEdits[i]?.stock ?? v.stock;
                const excluded = variantExcluded(i);
                const sku = variantSku(i);
                return (
                  <TableRow key={i} className={cn(excluded && "opacity-50")}>
                    {editable && (
                      <TableCell>
                        <input type="checkbox" className="size-4 accent-primary" aria-label={`Đăng phân loại ${v.name ?? i + 1}`} checked={!excluded} onChange={() => toggleExcluded(i)} />
                      </TableCell>
                    )}
                    <TableCell className="whitespace-normal text-sm text-slate-900">
                      <span className="inline-flex items-center gap-2">
                        {/* Ảnh riêng của phân loại (ảnh màu) — chép sang gian đích: Shopee tier 1, TikTok sku_img, Lazada ảnh SKU. */}
                        {v.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={v.imageUrl} alt="" className="size-8 shrink-0 rounded border border-slate-200 object-cover" loading="lazy" />
                        )}
                        {v.name ?? "Sản phẩm đơn"}
                        {excluded && <span className={TEXT_SUB}>· không đăng</span>}
                      </span>
                    </TableCell>
                    <TableCell>
                      {editable && !excluded ? (
                        <Input className={cn("h-8 w-full max-w-56 font-mono", !sku.trim() && WARN_INPUT)} placeholder="Nhập mã SKU" value={sku} onChange={(e) => setVariantSku(i, e.target.value)} />
                      ) : v.sku ? (
                        <span className="inline-flex items-center gap-1 font-mono text-sm">
                          {v.sku}
                          <CopyIconButton value={v.sku} what="mã SKU" />
                        </span>
                      ) : (
                        <span className="text-sm text-amber-700">Thiếu SKU</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {editable && !excluded ? (
                        <Input type="number" min={0} step={1000} className={cn("ml-auto h-8 w-32 text-right", price <= 0 && WARN_INPUT)} value={price} onChange={(e) => setVariant(i, "price", e.target.value)} />
                      ) : (
                        <Money value={price} />
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {editable && !excluded ? (
                        <Input type="number" min={0} className="ml-auto h-8 w-24 text-right" value={stock} onChange={(e) => setVariant(i, "stock", e.target.value)} />
                      ) : (
                        formatNumber(stock)
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!editable && s.variants.length > VIEW_VARIANT_ROWS && (
                <TableRow>
                  <TableCell colSpan={4} className={cn(TEXT_SUB, "py-2 text-center")}>
                    +{s.variants.length - VIEW_VARIANT_ROWS} phân loại nữa
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {s.attributes.length > 0 && (
        <div className="space-y-1">
          <div className={TEXT_TABLE_HEAD}>Thuộc tính nguồn (điền sẵn sang gian đích khi trùng tên)</div>
          <div className="flex flex-wrap gap-1.5">
            {s.attributes.map((a) => (
              <span key={a.name} className="rounded-md border border-slate-200 bg-card px-2 py-0.5 text-xs text-slate-900">
                <span className="text-slate-500">{a.name}:</span> {a.value}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <span className={cn(TEXT_SUB, "whitespace-normal")}>
          Tên, mô tả, giá và tồn sửa ở đây áp cho MỌI gian đích của sản phẩm này; muốn giá / tồn khác cho riêng một gian thì
          dùng % điều chỉnh giá và Tồn đăng ở dòng gian đó.
        </span>
        {editable && (
          <Button size="sm" disabled={!dirty || saving || photos.uploading} onClick={save}>
            {saving ? "Đang lưu…" : "Lưu bài đăng"}
          </Button>
        )}
      </div>
    </div>
  );
}
