"use client";

import * as React from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search, UserPlus } from "lucide-react";

import { POS_SEARCH_DEBOUNCE_MS } from "@/components/pos/use-pos-groups";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, apiErrorMessage, createPosCustomer, searchPosCustomers, type DebtCustomer } from "@/lib/api";
import { formatVND } from "@/lib/format";
import type { PosCartCustomer } from "@/lib/pos-cart";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

function useDebounced(value: string, ms: number): string {
  const [out, setOut] = React.useState(value);
  React.useEffect(() => {
    if (value === "") {
      setOut("");
      return;
    }
    const t = window.setTimeout(() => setOut(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return out;
}

const toCartCustomer = (c: DebtCustomer): PosCartCustomer => ({ id: c.id, name: c.name, phone: c.phone, debtBalance: c.debtBalance });

/**
 * HỘP CHỌN KHÁCH (F4) của màn Bán tại quầy. Chưa gõ gì → khách giao dịch gần đây; gõ tên / số điện thoại → tìm.
 * Không thấy thì thêm khách ngay tại đây (chỉ cần tên; số điện thoại để lần sau tìm cho nhanh). Trùng số điện thoại
 * → máy chủ trả khách cũ, hộp mời chọn luôn khách đó thay vì tạo hai người một số.
 */
export function PosCustomerDialog({
  open,
  current,
  reason,
  onPick,
  onClear,
  onClose,
}: {
  open: boolean;
  current: PosCartCustomer | null;
  /** Câu dẫn khi hộp mở vì một việc cụ thể (vd khách trả thiếu → cần chọn khách để ghi nợ). */
  reason?: string | null;
  onPick: (customer: PosCartCustomer) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [adding, setAdding] = React.useState(false);
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [existing, setExisting] = React.useState<DebtCustomer | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setText("");
    setAdding(false);
    setError(null);
    setExisting(null);
  }, [open]);

  const term = useDebounced(text.trim(), POS_SEARCH_DEBOUNCE_MS);
  const query = useQuery({
    queryKey: qk.posCustomers(term),
    queryFn: ({ signal }) => searchPosCustomers(term, signal),
    enabled: open,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.customers ?? [];
  React.useEffect(() => setActiveIndex(0), [term]);

  function startAdd() {
    const q = text.trim();
    const digits = q.replace(/[\s.\-+()]/g, "");
    const looksLikePhone = /^\d{6,}$/.test(digits);
    setName(looksLikePhone ? "" : q);
    setPhone(looksLikePhone ? q : "");
    setError(null);
    setExisting(null);
    setAdding(true);
  }

  async function saveNew() {
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    setExisting(null);
    try {
      const res = await createPosCustomer({ name: name.trim(), phone: phone.trim() || null });
      void queryClient.invalidateQueries({ queryKey: qk.posCustomersAll() });
      onPick(toCartCustomer(res.customer));
    } catch (err) {
      if (err instanceof ApiError && err.code === "PHONE_EXISTS" && err.body?.customer) {
        setExisting(err.body.customer as DebtCustomer);
      } else {
        setError(apiErrorMessage(err, "Chưa thêm được khách."));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{adding ? "Thêm khách mới" : "Chọn khách"}</DialogTitle>
          <DialogDescription>
            {reason ?? (adding ? "Chỉ cần tên. Có số điện thoại thì lần sau gõ số là ra." : "Hóa đơn có khách thì mới ghi nợ được. Khách trả đủ không cần chọn.")}
          </DialogDescription>
        </DialogHeader>

        {adding ? (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void saveNew();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="pos-new-customer-name">Tên khách</Label>
              <Input
                id="pos-new-customer-name"
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, 120))}
                disabled={saving}
                autoComplete="off"
                autoFocus
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pos-new-customer-phone">Số điện thoại (không bắt buộc)</Label>
              <Input
                id="pos-new-customer-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value.slice(0, 20))}
                disabled={saving}
                inputMode="tel"
                autoComplete="off"
              />
            </div>
            {existing && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                Số này đã có khách <span className="font-medium">{existing.name}</span>
                {existing.debtBalance > 0 ? ` (đang nợ ${formatVND(existing.debtBalance)})` : ""}.
                <Button type="button" size="sm" className="ml-2" onClick={() => onPick(toCartCustomer(existing))}>
                  Chọn khách này
                </Button>
              </div>
            )}
            {error && (
              <p role="alert" className="text-sm text-red-500">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setAdding(false)} disabled={saving}>
                Quay lại tìm
              </Button>
              <Button type="submit" disabled={!name.trim() || saving}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                Thêm và chọn
              </Button>
            </div>
          </form>
        ) : (
          <div className="grid gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveIndex((i) => (e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1)));
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    // Chỉ lấy dòng đang sáng khi danh sách đã là kết quả của đúng chữ đang gõ.
                    if (!query.isPlaceholderData && term === text.trim() && rows[activeIndex]) onPick(toCartCustomer(rows[activeIndex]));
                  }
                }}
                placeholder="Tên hoặc số điện thoại"
                aria-label="Tìm khách"
                autoComplete="off"
                spellCheck={false}
                autoFocus
                className="h-10 pl-9"
              />
            </div>

            <ul className="-mx-4 max-h-[min(19rem,45dvh)] min-h-24 divide-y overflow-y-auto border-y" aria-label="Khách hàng">
              {rows.map((c, i) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => onPick(toCartCustomer(c))}
                    onMouseEnter={() => setActiveIndex(i)}
                    className={cn(
                      "flex w-full items-center gap-3 px-4 py-2 text-left outline-none",
                      i === activeIndex ? "bg-muted" : "hover:bg-muted/60",
                      query.isPlaceholderData && "opacity-60"
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-900" title={c.name}>
                        {c.name}
                        {current?.id === c.id && <span className="ml-2 text-xs font-normal text-slate-500">đang chọn</span>}
                      </span>
                      <span className={cn(TEXT_SUB, "block truncate tabular-nums")}>{c.phone ?? "Chưa có số điện thoại"}</span>
                    </span>
                    {c.debtBalance > 0 && (
                      <span className="shrink-0 text-right text-sm tabular-nums text-red-500">
                        <span className={cn(TEXT_SUB, "block")}>Đang nợ</span>
                        {formatVND(c.debtBalance)}
                      </span>
                    )}
                  </button>
                </li>
              ))}
              {rows.length === 0 && (
                <li className="px-4 py-6 text-center text-sm text-slate-500">
                  {query.isPending
                    ? "Đang tìm…"
                    : query.error
                      ? apiErrorMessage(query.error, "Chưa tìm được khách.")
                      : term
                        ? `Chưa có khách nào khớp “${term}”.`
                        : "Chưa có khách nào. Thêm khách đầu tiên ở nút bên dưới."}
                </li>
              )}
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" onClick={startAdd}>
                <UserPlus className="size-4" />
                Thêm khách mới
              </Button>
              {current && (
                <Button type="button" variant="ghost" onClick={onClear}>
                  Bỏ chọn — bán cho khách lẻ
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
