"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";

import { ApiError, setInventoryQuantity, type Product } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { isOnHand, stockShown } from "@/lib/stock-model";
import { cn } from "@/lib/utils";

interface InlineStockEditorProps {
  product: Product;
  /** SKU đang ở/dưới ngưỡng cảnh báo → tô vàng. */
  low: boolean;
  /** Ngưỡng cảnh báo đang áp (0 = không đặt) — cho tooltip. */
  threshold: number;
  /** Người dùng có quyền sửa tồn không (nhân viên chỉ xem thì false). */
  editable: boolean;
  /** Làm tươi bảng sau khi lưu. Trả Promise thì ô giữ vòng xoay tới khi bảng có số mới (xem `save`). */
  onSaved: () => void | Promise<unknown>;
}

/**
 * Ô TỒN KHO SỬA TRỰC TIẾP (anh Trung 05/09: "phải sửa số lượng được trực tiếp
 * mới thực sự là trải nghiệm tốt"). Bấm vào số → ô nhập, gõ số mới, Enter lưu,
 * Esc hủy, bấm ra ngoài cũng hủy (tránh lưu nhầm). Server tự tính chênh lệch,
 * ghi sổ kho như nhập/xuất tay, rồi đẩy Có thể bán mới lên các gian đã nối.
 *
 * 19/11/2026 (anh Trung: "nhập tồn rồi Enter thì bị load lại cả trang"): bảng nay làm tươi NGẦM, không
 * gỡ ra tải lại — nên ô này tự chờ số mới về rồi mới đóng, và phải được vẽ bằng một component có danh
 * tính cố định (StockCell ở trang Tổng kho) để ô đang gõ dở ở dòng khác không bị dựng lại giữa chừng.
 *
 * 20/11/2026 (kho chuẩn quốc tế): shop chạy cách ON_HAND thì số trong viên là hàng TRONG KHO (gồm cả
 * hàng đang giữ cho đơn) và số gõ cũng là số trong kho. Gõ thấp hơn phần đang giữ → máy chủ cảnh báo
 * (409 BELOW_HELD), ô hiện thông báo có nút "Vẫn lưu" — cảnh báo, không khóa cứng. Màu viên vẫn theo
 * hàng CÒN BÁN ĐƯỢC (sổ − giữ tạm) như trước.
 */
export function InlineStockEditor({
  product,
  low,
  threshold,
  editable,
  onSaved,
}: InlineStockEditorProps) {
  const onHandModel = isOnHand(product);
  // SKU chưa cài ngưỡng riêng → số đang áp là mặc định cả shop; nói ra để khách hiểu vì sao sản phẩm MỚI đã có cảnh báo.
  const fromShopDefault = threshold > 0 && product.lowStockThreshold == null;
  // Số hiện trong viên và số so khi lưu: hàng trong kho (ON_HAND) hoặc sổ tồn bán (LEGACY).
  const qty = stockShown(product);
  const held = product.holdQuantity ?? 0;
  // Còn bán được ngay = sổ − giữ tạm: quyết định màu viên ở cả hai cách.
  const sellableLeft = product.quantityInStock - held;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(qty));
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setValue(String(qty));
      // Focus + bôi đen sẵn để gõ đè số mới ngay.
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [editing, qty]);

  async function save(force = false, forced?: number) {
    const n = forced ?? Number(value.trim());
    if (!Number.isInteger(n) || n < 0) {
      toast.error("Tồn kho phải là số nguyên không âm");
      inputRef.current?.focus();
      return;
    }
    if (n === qty) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      const r = await setInventoryQuantity(product.id, n, { force });
      toast.success(
        `${product.skuCode}: ${onHandModel ? "trong kho " : ""}${formatNumber(qty)} → ${formatNumber(n)} (${r.delta > 0 ? "nhập" : "xuất"} ${formatNumber(Math.abs(r.delta))}) — đang đẩy lên các gian đã nối.`
      );
    } catch (err) {
      setSaving(false);
      if (err instanceof ApiError && err.status === 409 && err.code === "BELOW_HELD") {
        // Cảnh báo, không khóa cứng: nói rõ thiếu bao nhiêu, cho lưu tiếp bằng một nút.
        setEditing(false);
        toast.warning(`${product.skuCode}: ${err.message}.`, {
          description: "Lưu số này thì kho thiếu hàng cho đơn đã chốt.",
          duration: 15_000,
          action: { label: "Vẫn lưu", onClick: () => void save(true, n) },
        });
        return;
      }
      toast.error(err instanceof ApiError ? err.message : "Không lưu được tồn kho");
      return;
    }
    // Đã lưu. Giữ ô ở trạng thái đang lưu tới khi bảng nhận số mới: đóng ngay thì viên số hiện lại số CŨ
    // một nhịp rồi mới nhảy. Cả dòng (Có thể bán, Giá trị tồn, màu cảnh báo) đổi cùng lúc theo máy chủ.
    try {
      await onSaved();
    } finally {
      setSaving(false);
      setEditing(false);
    }
  }

  if (editing) {
    return (
      <div className="flex flex-col items-center gap-1">
        <input
          ref={inputRef}
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
          value={value}
          disabled={saving}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void save();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setEditing(false);
            }
          }}
          onBlur={() => {
            if (!saving) setEditing(false);
          }}
          aria-label={`Tồn kho mới của ${product.skuCode}`}
          className="h-8 w-20 rounded-md border border-primary bg-background px-2 text-center text-sm font-semibold tabular-nums outline-none ring-2 ring-primary/30"
        />
        <span className="text-[11px] text-muted-foreground">
          {saving ? (
            <Loader2 className="inline size-3 animate-spin" />
          ) : (
            "Enter lưu · Esc hủy"
          )}
        </span>
      </div>
    );
  }

  const tone =
    sellableLeft <= 0
      ? "border-rose-200 bg-rose-50 text-rose-700"
      : low
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : "border-emerald-200 bg-emerald-50 text-emerald-700";

  return (
    <div className="text-center">
      <button
        type="button"
        disabled={!editable}
        onClick={() => editable && setEditing(true)}
        title={
          (onHandModel
            ? editable
              ? "Hàng trong kho, gồm cả hàng đang giữ cho đơn — bấm để sửa (gõ số hàng thực có trong kho)"
              : "Hàng trong kho, gồm cả hàng đang giữ cho đơn"
            : editable
              ? "Bấm để sửa tồn trực tiếp"
              : "Tồn kho") + (threshold > 0 ? ` · ngưỡng cảnh báo ${formatNumber(threshold)}${fromShopDefault ? " (mặc định cả shop)" : ""}` : "")
        }
        className={cn(
          "group inline-flex min-w-12 items-center justify-center gap-1 rounded-full border py-0.5 text-sm font-semibold tabular-nums transition-colors",
          // Số từ 5 chữ số ("11.020") thu đệm ngang để viên không tràn sang cột bên ở màn 1280.
          formatNumber(qty).length >= 6 ? "px-1.5" : "px-2.5",
          tone,
          editable && "cursor-text hover:ring-2 hover:ring-primary/30"
        )}
      >
        {formatNumber(qty)}
        {/* Bút chì CHỈ chiếm chỗ khi rê chuột: opacity-0 vẫn giữ 16px bề ngang, viên
            "9.998" thành 78px tràn sang cột Có thể bán ở 1280–1440 (đo 22/10 tối). */}
        {editable && <Pencil className="hidden size-3 opacity-70 group-hover:inline" />}
      </button>
      {/* Cách ON_HAND đã có cột "Đang giữ" riêng → không lặp dòng "Giữ N" ở đây. */}
      {!onHandModel && held > 0 && (
        <p className="mt-1 text-xs text-amber-600">Giữ {formatNumber(held)}</p>
      )}
      {low && sellableLeft > 0 && (
        <p
          className="mt-0.5 text-xs font-medium text-amber-700"
          title={
            fromShopDefault
              ? `Ngưỡng ${formatNumber(threshold)} là mặc định cả shop, áp cho mọi SKU chưa cài riêng (kể cả sản phẩm mới tạo). Cài riêng SKU này ở ⋯; đổi mặc định ở Sản phẩm trên sàn › Đồng bộ tồn theo gian.`
              : undefined
          }
        >
          ≤ ngưỡng {formatNumber(threshold)}
        </p>
      )}
    </div>
  );
}
