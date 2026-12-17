"use client";

import { ImageIcon, Zap } from "lucide-react";

import { CopyIconButton } from "@/components/ui/copy-icon-button";
import type { PickProductGroup, PickVariantLine } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { arrangePickGroups, hasVariantImages } from "@/lib/pick-groups";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * PHIẾU NHẶT HÀNG DẠNG LƯỚI (16/12/2026, khách xin theo Salework): mỗi sản phẩm một thẻ,
 * trong thẻ là từng phân loại + số lượng. Kho tìm mẫu theo ảnh rồi lấy đủ các size một lượt.
 *
 * Khác Salework có chủ ý: in kèm mã SKU (hai dòng "11-13kg" giống hệt nhau thì không biết
 * khác ở đâu), phân loại khác ảnh thì hiện ảnh riêng, thẻ lẻ cuối không kéo hết hàng.
 *
 * 17/12/2026: KHÔNG ghi "N phân loại" dưới tên — dòng đó đẩy phần đầu thẻ cao hơn ảnh nên
 * đường kẻ các thẻ cùng hàng lệch nhau. Thứ tự thẻ ở lib/pick-groups.ts.
 */

/** Sản phẩm nhiều phân loại hơn mức này thì thẻ chiếm trọn hàng và chia cột bên trong, để khỏi kéo cao cả hàng thẻ. */
const WIDE_CARD_VARIANTS = 10;

export function PickThumb({ url, className }: { url: string | null; className: string }) {
  if (!url) {
    return (
      <div
        className={cn(
          "flex shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground",
          className
        )}
      >
        <ImageIcon className="size-4" />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      loading="lazy"
      className={cn("shrink-0 rounded-md object-cover ring-1 ring-foreground/10", className)}
    />
  );
}

/** Mã SKU + nút chép; không có mã thì chỉ nói ra khi dòng cũng không có tên phân loại để nhận hàng. */
export function PickSku({ line }: { line: PickVariantLine }) {
  if (!line.sellerSku) return line.variantName ? null : <p className={TEXT_SUB}>Không có SKU</p>;
  return (
    <div className={cn(TEXT_SUB, "flex min-w-0 items-center gap-1")}>
      <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{line.sellerSku}</span>
      <CopyIconButton value={line.sellerSku} what="mã SKU" />
    </div>
  );
}

export function ExpressMark({ qty }: { qty: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-rose-50 px-1.5 py-0.5 text-xs font-medium tabular-nums text-rose-700 dark:bg-rose-50/40"
      title={`${formatNumber(qty)} sản phẩm thuộc đơn hỏa tốc, lấy trước`}
    >
      <Zap className="size-3" />
      {formatNumber(qty)}
    </span>
  );
}

function VariantLine({ line, withImage }: { line: PickVariantLine; withImage: boolean }) {
  return (
    <li className="flex break-inside-avoid items-center gap-2.5 border-t py-2">
      {withImage && <PickThumb url={line.imageUrl} className="size-9" />}
      <div className="min-w-0 flex-1">
        {line.variantName && <p className="break-words font-medium">{line.variantName}</p>}
        <PickSku line={line} />
      </div>
      {line.expressQty > 0 && <ExpressMark qty={line.expressQty} />}
      <span className="min-w-7 shrink-0 text-right text-lg font-semibold tabular-nums">
        {formatNumber(line.qty)}
      </span>
    </li>
  );
}

function ProductCard({ group }: { group: PickProductGroup }) {
  const many = group.variants.length > 1;
  const wide = group.variants.length > WIDE_CARD_VARIANTS;
  const withImage = hasVariantImages(group);

  return (
    <article
      className={cn(
        // content-visibility: phiếu vài nghìn sản phẩm chỉ vẽ những thẻ đang trong tầm nhìn
        "flex min-w-0 flex-col rounded-xl border bg-card px-3.5 pt-3.5 pb-1.5 [contain-intrinsic-size:auto_160px] [content-visibility:auto]",
        wide && "col-span-full"
      )}
    >
      {/* Tên tối đa 3 dòng = vừa bằng chiều cao ảnh, nên đường kẻ bên dưới luôn ở cùng một mức */}
      <div className="flex gap-3 pb-3">
        <PickThumb url={group.imageUrl} className="size-16" />
        <p className="line-clamp-3 min-w-0 flex-1 self-start break-words" title={group.baseName}>
          {group.baseName}
        </p>
      </div>
      <ul className={cn(wide && "gap-x-8 [columns:15rem]")}>
        {group.variants.map((v) => (
          <VariantLine key={`${v.variantName ?? ""}|${v.sellerSku ?? ""}`} line={v} withImage={withImage} />
        ))}
      </ul>
      {many && (
        <div className="mt-auto flex items-center justify-between border-t border-foreground/25 py-2 font-semibold">
          <span>Tổng</span>
          <span className="text-lg tabular-nums">{formatNumber(group.qty)}</span>
        </div>
      )}
    </article>
  );
}

function Cards({ groups }: { groups: PickProductGroup[] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] gap-3">
      {groups.map((g) => (
        <ProductCard key={g.key} group={g} />
      ))}
    </div>
  );
}

export function PickProductGrid({ groups }: { groups: PickProductGroup[] }) {
  const { express, rest } = arrangePickGroups(groups);
  if (express.length === 0 || rest.length === 0) return <Cards groups={[...express, ...rest]} />;
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h3 className="flex items-center gap-1 font-medium text-rose-700">
          <Zap className="size-4" />
          Hỏa tốc
        </h3>
        <Cards groups={express} />
      </section>
      <section className="space-y-2">
        <h3 className="font-medium text-muted-foreground">Còn lại</h3>
        <Cards groups={rest} />
      </section>
    </div>
  );
}
