"use client";

import * as React from "react";
import { Minus, Plus, ScanBarcode, X } from "lucide-react";

import { PosThumb } from "@/components/pos/pos-thumb";
import { Button } from "@/components/ui/button";
import { useThousandsInput } from "@/components/ui/currency-input";
import { formatNumber, formatVND } from "@/lib/format";
import { cartTotals, POS_MAX_QUANTITY, type PosCart, type PosCartLine } from "@/lib/pos-cart";
import { POS_MAX_CARTS } from "@/lib/pos-held-store";
import { PRODUCT_NAME_CLAMP, TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

// ------------------------------------------------------------
// HÀNG TAB HÓA ĐƠN — hóa đơn đang bán + các hóa đơn chờ (khách ra lấy thêm đồ, khách sau thanh toán trước).
// ------------------------------------------------------------

function cartTabLabel(cart: PosCart): string {
  if (cart.lines.length === 0) return "Hóa đơn mới";
  const d = new Date(cart.createdAt);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${time} · ${formatNumber(cartTotals(cart).totalQuantity)} món`;
}

export function PosCartTabs({
  carts,
  activeId,
  onSwitch,
  onNew,
  onClose,
}: {
  carts: PosCart[];
  activeId: string;
  onSwitch: (id: string) => void;
  onNew: () => void;
  /** Bấm × trên một tab (màn bán hỏi lại khi giỏ còn hàng). */
  onClose: (cart: PosCart) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5">
      <div role="tablist" aria-label="Hóa đơn đang mở" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {carts.map((cart) => {
          const active = cart.id === activeId;
          const label = cartTabLabel(cart);
          const closable = carts.length > 1 || cart.lines.length > 0;
          return (
            <div
              key={cart.id}
              className={cn(
                "flex h-8 shrink-0 items-center rounded-lg text-sm transition-colors",
                active ? "bg-primary text-primary-foreground" : "bg-muted text-slate-700 hover:text-slate-900"
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSwitch(cart.id)}
                title={cart.lines.length === 0 ? label : `Hóa đơn mở lúc ${label}`}
                className={cn("h-full whitespace-nowrap rounded-lg pl-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50", closable ? "pr-1" : "pr-3", active && "font-medium")}
              >
                {label}
              </button>
              {closable && (
                <button
                  type="button"
                  onClick={() => onClose(cart)}
                  aria-label={`Bỏ hóa đơn ${label}`}
                  title="Bỏ hóa đơn này"
                  className="mr-1 flex size-6 items-center justify-center rounded-md opacity-70 outline-none hover:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <Button
        variant="outline"
        size="icon"
        className="shrink-0"
        onClick={onNew}
        disabled={carts.length >= POS_MAX_CARTS && carts.every((c) => c.lines.length > 0)}
        aria-label="Hóa đơn mới (Alt+N)"
        title={`Hóa đơn mới (Alt+N) — tối đa ${POS_MAX_CARTS} hóa đơn mở cùng lúc`}
      >
        <Plus className="size-4" />
      </Button>
    </div>
  );
}

// ------------------------------------------------------------
// CÁC DÒNG CỦA GIỎ
// ------------------------------------------------------------

function QuantityStepper({
  line,
  onChange,
  onAskRemove,
}: {
  line: PosCartLine;
  onChange: (quantity: number) => void;
  /** Bấm − khi đang là 1: hỏi bỏ món (không tự xóa). */
  onAskRemove: () => void;
}) {
  // Nháp chỉ sống trong lúc ô đang được gõ — để xóa trắng rồi gõ số mới mà giỏ không nhảy về 1 giữa chừng.
  const [draft, setDraft] = React.useState<string | null>(null);
  const shown = draft ?? String(line.quantity);
  return (
    <div className="flex h-8 shrink-0 items-center rounded-lg border bg-background">
      <button
        type="button"
        onClick={() => (line.quantity > 1 ? onChange(line.quantity - 1) : onAskRemove())}
        aria-label="Giảm số lượng"
        className="flex h-full w-8 items-center justify-center rounded-l-lg text-slate-700 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Minus className="size-3.5" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label="Số lượng"
        value={shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, String(POS_MAX_QUANTITY).length);
          setDraft(digits);
          const n = Number(digits);
          if (digits !== "" && n >= 1) onChange(n);
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className="h-full w-11 min-w-0 border-x bg-transparent text-center text-sm font-medium tabular-nums text-slate-900 outline-none focus-visible:bg-muted"
      />
      <button
        type="button"
        onClick={() => onChange(line.quantity + 1)}
        disabled={line.quantity >= POS_MAX_QUANTITY}
        aria-label="Tăng số lượng"
        className="flex h-full w-8 items-center justify-center rounded-r-lg text-slate-700 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-40"
      >
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

/** Ô đơn giá đang sửa — tách riêng để hook ô chấm nghìn chỉ chạy khi ô thật sự mở. */
function PriceEditor({ initial, onDone }: { initial: number; onDone: (price: number | null) => void }) {
  const [digits, setDigits] = React.useState(String(initial));
  const done = React.useRef(false);
  const finish = (price: number | null) => {
    if (done.current) return;
    done.current = true;
    onDone(price);
  };
  const field = useThousandsInput(digits, setDigits, { onBlur: () => finish(digits === "" ? null : Number(digits)) });
  React.useEffect(() => {
    field.ref.current?.focus();
    field.ref.current?.select();
    // chỉ chạy một lần khi ô mở
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <input
      {...field}
      aria-label="Đơn giá"
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.stopPropagation();
          finish(null);
        }
      }}
      className="h-8 w-28 min-w-0 rounded-lg border border-ring bg-background px-2 text-right text-sm tabular-nums text-slate-900 outline-none ring-3 ring-ring/50"
    />
  );
}

function PriceCell({ line, askToken, onChange }: { line: PosCartLine; /** Đổi giá trị = mở sẵn ô sửa (món chưa có giá bán vừa vào giỏ). */ askToken: number | null; onChange: (price: number) => void }) {
  const [editing, setEditing] = React.useState(false);
  React.useEffect(() => {
    if (askToken !== null) setEditing(true);
  }, [askToken]);
  if (editing) {
    return (
      <PriceEditor
        initial={line.price}
        onDone={(price) => {
          setEditing(false);
          if (price !== null && price !== line.price) onChange(price);
        }}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title={line.priceEdited ? `Giá đã sửa tay — giá niêm yết ${formatVND(line.listPrice)}. Bấm để sửa.` : "Bấm để sửa đơn giá cho hóa đơn này"}
      className="relative h-8 shrink-0 rounded-lg px-2 text-sm tabular-nums text-slate-700 underline decoration-slate-300 decoration-dotted underline-offset-4 outline-none hover:bg-muted hover:text-slate-900 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {formatNumber(line.price)}
      {line.priceEdited && <span aria-hidden className="absolute right-0.5 top-1 size-1.5 rounded-full bg-amber-500" />}
    </button>
  );
}

/** Cột của chế độ Bán nhanh — tiêu đề và từng dòng dùng CHUNG để không bao giờ lệch nhau. */
const WIDE_COLUMNS = "grid grid-cols-[minmax(0,1fr)_7rem_7.5rem_7.5rem_1.75rem] gap-3";

function LineRow({
  line,
  wide,
  selected,
  confirmingRemove,
  priceAskToken,
  onSelect,
  onQuantity,
  onPrice,
  onRemove,
  onAskRemove,
  onCancelRemove,
}: {
  line: PosCartLine;
  wide: boolean;
  selected: boolean;
  confirmingRemove: boolean;
  priceAskToken: number | null;
  onSelect: () => void;
  onQuantity: (q: number) => void;
  onPrice: (p: number) => void;
  onRemove: () => void;
  onAskRemove: () => void;
  onCancelRemove: () => void;
}) {
  const sub = [line.variantName, line.skuCode].filter(Boolean).join(" · ");
  const short = line.quantity > line.available;
  const name = (
    <div className="min-w-0">
      <p className={cn(wide ? PRODUCT_NAME_CLAMP : "truncate", "text-sm text-slate-900")} title={line.productName}>
        {line.productName}
      </p>
      <p className={cn(TEXT_SUB, "truncate")} title={sub}>
        {sub}
      </p>
      {short && (
        <p className={cn("text-xs", line.available > 0 ? "text-amber-600" : "text-red-500")}>
          Sổ còn {formatNumber(line.available)} — bán {formatNumber(line.quantity)}
        </p>
      )}
    </div>
  );
  const removeButton = (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Bỏ ${line.productName} khỏi giỏ`}
      title="Bỏ món này"
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-red-500 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <X className="size-4" />
    </button>
  );
  const controls = confirmingRemove ? (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-slate-700">Bỏ món này khỏi giỏ?</span>
      <Button size="sm" variant="destructive" onClick={onRemove} autoFocus>
        Bỏ
      </Button>
      <Button size="sm" variant="outline" onClick={onCancelRemove}>
        Giữ
      </Button>
    </div>
  ) : null;
  const amount = (
    <span className="shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900">{formatNumber(line.quantity * line.price)}</span>
  );

  return (
    <li
      data-line-id={line.productId}
      onPointerDown={onSelect}
      onFocusCapture={onSelect}
      className={cn("relative border-b px-3", wide ? "py-2.5" : "py-2", selected && "bg-muted/60")}
    >
      {selected && <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary" />}
      {wide ? (
        <div className={cn(WIDE_COLUMNS, "items-center")}>
          <div className="flex min-w-0 items-center gap-3">
            <PosThumb src={line.imageUrl} alt="" className="size-10" />
            {name}
          </div>
          {controls ? (
            <div className="col-span-3 flex justify-end">{controls}</div>
          ) : (
            <>
              <div className="flex justify-center">
                <QuantityStepper line={line} onChange={onQuantity} onAskRemove={onAskRemove} />
              </div>
              <div className="flex justify-end">
                <PriceCell line={line} askToken={priceAskToken} onChange={onPrice} />
              </div>
              {amount}
            </>
          )}
          {removeButton}
        </div>
      ) : (
        <div className="flex min-w-0 gap-3">
          <PosThumb src={line.imageUrl} alt="" className="size-11" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start gap-2">
              <div className="min-w-0 flex-1">{name}</div>
              {removeButton}
            </div>
            <div className="mt-1 flex min-w-0 items-center gap-2">
              {controls ?? (
                <>
                  <QuantityStepper line={line} onChange={onQuantity} onAskRemove={onAskRemove} />
                  <span className={TEXT_SUB}>×</span>
                  <PriceCell line={line} askToken={priceAskToken} onChange={onPrice} />
                  <span className="min-w-0 flex-1" />
                  {amount}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * DANH SÁCH DÒNG CỦA GIỎ. Dòng mới nhất đứng đầu; dòng vừa thêm / vừa cộng số lượng nháy nền nhẹ và được cuộn vào
 * tầm mắt (`flash`). `wide` = chế độ Bán nhanh: mỗi món một dòng ngang có tiêu đề cột.
 */
export function PosCartLines({
  cart,
  wide,
  selectedId,
  flash,
  priceAsk,
  onSelect,
  onQuantity,
  onPrice,
  onRemove,
}: {
  cart: PosCart;
  wide: boolean;
  selectedId: string | null;
  /** Dòng vừa đổi + số đếm tăng dần (cùng một dòng được quét hai lần liền vẫn nháy lại). */
  flash: { id: string; n: number } | null;
  /** Dòng cần mở sẵn ô đơn giá (món chưa có giá bán vừa vào giỏ). */
  priceAsk: { id: string; n: number } | null;
  onSelect: (productId: string) => void;
  onQuantity: (productId: string, quantity: number) => void;
  onPrice: (productId: string, price: number) => void;
  onRemove: (productId: string) => void;
}) {
  const listRef = React.useRef<HTMLUListElement>(null);
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  // Đổi giỏ (chuyển tab) thì bỏ câu hỏi đang treo.
  React.useEffect(() => setConfirmId(null), [cart.id]);

  React.useEffect(() => {
    if (!flash) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-line-id="${CSS.escape(flash.id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "nearest" });
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate([{ backgroundColor: "color-mix(in oklch, var(--color-emerald-500) 22%, transparent)" }, { backgroundColor: "transparent" }], {
      duration: 900,
      easing: "ease-out",
    });
  }, [flash]);

  if (cart.lines.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-8 text-center">
        <ScanBarcode className="size-10 text-muted-foreground" />
        <p className="text-sm font-medium text-slate-900">Chưa có món nào</p>
        <p className="max-w-xs text-sm text-muted-foreground">Quét mã vạch, gõ tên hoặc mã vào ô tìm (F3){wide ? "" : ", hoặc bấm vào thẻ hàng"}.</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {wide && (
        <div className={cn(TEXT_SUB, WIDE_COLUMNS, "shrink-0 border-b bg-muted/40 px-3 py-1.5 font-medium")}>
          <span>Sản phẩm</span>
          <span className="text-center">Số lượng</span>
          <span className="text-right">Đơn giá</span>
          <span className="text-right">Thành tiền</span>
          <span />
        </div>
      )}
      <ul ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {cart.lines.map((line) => (
          <LineRow
            key={line.productId}
            line={line}
            wide={wide}
            selected={line.productId === selectedId}
            confirmingRemove={confirmId === line.productId}
            priceAskToken={priceAsk?.id === line.productId ? priceAsk.n : null}
            onSelect={() => onSelect(line.productId)}
            onQuantity={(q) => onQuantity(line.productId, q)}
            onPrice={(p) => onPrice(line.productId, p)}
            onRemove={() => {
              setConfirmId(null);
              onRemove(line.productId);
            }}
            onAskRemove={() => setConfirmId(line.productId)}
            onCancelRemove={() => setConfirmId(null)}
          />
        ))}
      </ul>
    </div>
  );
}
