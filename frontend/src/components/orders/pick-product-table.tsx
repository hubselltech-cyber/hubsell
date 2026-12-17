"use client";

import type { ReactNode } from "react";

import { ExpressMark, PickSku, PickThumb } from "@/components/orders/pick-product-grid";
import type { PickProductGroup } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { hasVariantImages } from "@/lib/pick-groups";

/**
 * PHIẾU NHẶT HÀNG THEO SẢN PHẨM, DẠNG BẢNG (17/12/2026): mỗi sản phẩm một dòng đầu có tên + tổng,
 * các phân loại thụt vào bên dưới. Sản phẩm một phân loại gọn trong đúng một dòng.
 */
export function PickProductTable({ groups, qtyHeader }: { groups: PickProductGroup[]; qtyHeader: ReactNode }) {
  return (
    <table className="w-full table-fixed border-collapse">
      <thead className="sticky top-0 z-10 bg-muted text-left text-xs text-muted-foreground">
        <tr>
          <th className="px-3 py-2 font-medium">Sản phẩm</th>
          <th className="hidden w-[34%] px-3 py-2 font-medium sm:table-cell">Mã SKU</th>
          <th className="w-24 px-3 sm:w-28 py-2 text-right">{qtyHeader}</th>
        </tr>
      </thead>
      {groups.map((g) => {
        const many = g.variants.length > 1;
        const withImage = many && hasVariantImages(g);
        const only = many ? null : g.variants[0];
        return (
          <tbody key={g.key} className="border-t">
            <tr className={many ? "bg-muted/50" : undefined}>
              <td className="px-3 py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <PickThumb url={g.imageUrl} className="size-10" />
                  <div className="min-w-0">
                    <p className="line-clamp-2 break-words" title={g.baseName}>
                      {g.baseName}
                    </p>
                    {only?.variantName && <p className="break-words font-semibold">{only.variantName}</p>}
                    {only && (
                      <div className="mt-0.5 sm:hidden">
                        <PickSku line={only} />
                      </div>
                    )}
                  </div>
                </div>
              </td>
              {/* Không gộp cột (colSpan): cột SKU ẩn trên điện thoại, gộp thì sinh cột ma làm tràn bảng */}
              <td className="hidden px-3 py-2 sm:table-cell">{only && <PickSku line={only} />}</td>
              <td className="px-3 py-2 text-right">
                {many ? (
                  <span className="whitespace-nowrap text-muted-foreground">
                    Tổng{" "}
                    <b className="text-base font-semibold tabular-nums text-foreground">{formatNumber(g.qty)}</b>
                  </span>
                ) : (
                  <Qty qty={g.qty} expressQty={g.expressQty} />
                )}
              </td>
            </tr>
            {many &&
              g.variants.map((v) => (
                <tr key={`${v.variantName ?? ""}|${v.sellerSku ?? ""}`} className="border-t">
                  {/* Thụt bằng ảnh (40px) + khe (10px) của dòng sản phẩm để chữ thẳng một cột; điện thoại hẹp nên không thụt */}
                  <td className="py-2 pr-2 pl-3 sm:pr-3 sm:pl-[62px]">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {withImage && <PickThumb url={v.imageUrl} className="size-8" />}
                      <div className="min-w-0">
                        {v.variantName && <p className="break-words font-semibold">{v.variantName}</p>}
                        <div className="sm:hidden">
                          <PickSku line={v} />
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-3 py-2 sm:table-cell">
                    <PickSku line={v} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Qty qty={v.qty} expressQty={v.expressQty} />
                  </td>
                </tr>
              ))}
          </tbody>
        );
      })}
    </table>
  );
}

function Qty({ qty, expressQty }: { qty: number; expressQty: number }) {
  return (
    <span className="inline-flex items-center justify-end gap-2">
      {expressQty > 0 && <ExpressMark qty={expressQty} />}
      <span className="text-base font-semibold tabular-nums">{formatNumber(qty)}</span>
    </span>
  );
}
