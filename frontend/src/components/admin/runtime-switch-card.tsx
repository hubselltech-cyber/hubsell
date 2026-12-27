"use client";

// THẺ "CÔNG TẮC VẬN HÀNH" trên trang HQ › Sức khỏe (27/12/2026).
//
// Các công tắc đổi được lúc đang chạy (van tổng / cổng / trần đăng ký của Hubsell Packing, tắt gấp Video đóng hàng…) trước
// đây phải sửa bảng platform_switches bằng tay. Thẻ này cho xem giá trị ĐANG DÙNG và đổi ngay trên HQ.
//   · Chỉ quản trị nền tảng: máy chủ trả 403 cho người khác → thẻ tự ẩn, không báo lỗi.
//   · Mỗi lần đổi phải ghi lý do và đi qua một hộp xác nhận nêu rõ "đang là … → sẽ là …" (rào = cảnh báo, không khóa cứng).
//   · Máy chủ kiểm lại giá trị (backend/src/lib/runtime-switch-spec.ts) và ghi nhật ký HQ.

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, SlidersHorizontal } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, fetchRuntimeSwitches, saveRuntimeSwitch, type RuntimeSwitchItem } from "@/lib/api";
import { cn } from "@/lib/utils";

/** Khớp NOTE_MIN của máy chủ (routes/admin-switches.ts). */
const NOTE_MIN = 5;

/** Lựa chọn đặc biệt trong hộp đổi: bỏ dòng đè, quay về giá trị mặc định của máy chủ. */
const CLEAR = "\u0000clear";

function vnDateTime(iso: string): string {
  return new Date(iso).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Nhãn của một giá trị sắp đặt, tính ở máy khách để hộp xác nhận nói được "sẽ là …" trước khi gửi. */
export function previewLabel(item: RuntimeSwitchItem, value: string): string {
  const v = value.trim();
  if (item.kind === "choice") return item.choices.find((c) => c.value === v)?.label ?? v;
  if (item.kind === "int") return v === "" ? item.emptyLabel : v === "0" ? item.zeroLabel : `${Number(v).toLocaleString("vi-VN")} mỗi ngày`;
  return v === "" ? item.emptyLabel : v;
}

export function RuntimeSwitchCard() {
  const [items, setItems] = useState<RuntimeSwitchItem[] | null>(null);
  const [refreshSeconds, setRefreshSeconds] = useState(30);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<RuntimeSwitchItem | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await fetchRuntimeSwitches();
      setItems(data.switches);
      setRefreshSeconds(data.refreshSeconds);
      setError("");
    } catch (err) {
      // Nhân viên HQ không phải quản trị nền tảng: không có quyền xem → ẩn thẻ.
      if (err instanceof ApiError && err.status === 403) setHidden(true);
      else setError(err instanceof Error ? err.message : "Không tải được danh sách công tắc");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (hidden) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <SlidersHorizontal className="size-4" />
          Công tắc vận hành
        </CardTitle>
        <CardDescription>
          Đổi ở đây có hiệu lực ngay trên máy web này và trong tối đa {refreshSeconds} giây ở các tiến trình khác, không cần khởi động lại.
          Mỗi lần đổi được ghi vào nhật ký HQ.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-rose-600">{error}</p>
        ) : !items ? (
          <p className="text-sm text-muted-foreground">Đang tải…</p>
        ) : (
          <ul className="divide-y">
            {items.map((item) => (
              <li key={item.key} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-sm font-medium">{item.label}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{item.help}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.override ? (
                      <>
                        Đã đổi lúc {vnDateTime(item.override.updatedAt)}
                        {item.override.note ? ` · lý do: ${item.override.note}` : ""} · mặc định của máy chủ: {item.envLabel}
                      </>
                    ) : (
                      "Đang theo mặc định của máy chủ"
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      "max-w-64 whitespace-normal text-left",
                      item.override ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200" : ""
                    )}
                  >
                    {item.effectiveLabel}
                  </Badge>
                  <Button size="sm" variant="outline" onClick={() => setEditing(item)}>
                    Đổi
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {editing && (
        <SwitchDialog
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            setItems((cur) => (cur ? cur.map((it) => (it.key === next.key ? next : it)) : cur));
            setEditing(null);
          }}
        />
      )}
    </Card>
  );
}

function SwitchDialog(props: { item: RuntimeSwitchItem; onClose: () => void; onSaved: (next: RuntimeSwitchItem) => void }) {
  const { item } = props;
  // Giá trị đang chọn trong hộp: bắt đầu từ giá trị ĐANG DÙNG, để "không đổi gì" là trạng thái mặc định.
  const [value, setValue] = useState<string>(item.effective.trim());
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const clearing = value === CLEAR;
  const nextLabel = clearing ? item.envLabel : previewLabel(item, value);
  // "Không đổi" = chọn đúng giá trị đang dùng (đặt một dòng đè trùng giá trị hiện tại chỉ làm rối nhật ký).
  const sameAsNow = !clearing && value.trim() === item.effective.trim();
  const noChange = clearing ? !item.override : sameAsNow;
  const noteOk = note.trim().length >= NOTE_MIN;

  const save = async () => {
    if (saving || noChange || !noteOk) return;
    setSaving(true);
    setError("");
    try {
      const res = await saveRuntimeSwitch(item.key, clearing ? null : value.trim(), note.trim());
      toast.success(`${item.label}: ${res.switch.effectiveLabel}`);
      props.onSaved(res.switch);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được");
    } finally {
      setSaving(false);
    }
  };

  const optionCls = (active: boolean) =>
    cn(
      "flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors",
      active ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950" : "hover:bg-muted"
    );

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && props.onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{item.label}</DialogTitle>
          <DialogDescription>{item.help}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {item.kind === "choice" ? (
            item.choices.map((c) => (
              <button key={c.value || "(trống)"} type="button" className={optionCls(value === c.value)} onClick={() => setValue(c.value)} aria-pressed={value === c.value}>
                <span className={cn("mt-1 size-2 shrink-0 rounded-full", value === c.value ? "bg-emerald-600" : "bg-slate-300")} />
                <span>
                  {c.label}
                  {c.value === item.effective.trim() && <span className="ml-1.5 text-xs text-muted-foreground">(đang dùng)</span>}
                </span>
              </button>
            ))
          ) : (
            <div>
              <Input
                value={clearing ? "" : value}
                onChange={(e) => setValue(e.target.value)}
                inputMode={item.kind === "int" ? "numeric" : "url"}
                placeholder={item.kind === "int" ? "Ví dụ 20" : "https://packing-api.hubsell.vn"}
                aria-label={item.label}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {item.kind === "int" ? `Để trống = ${item.emptyLabel.toLowerCase()} · 0 = ${item.zeroLabel.toLowerCase()}.` : `Để trống = ${item.emptyLabel.toLowerCase()}.`}
              </p>
            </div>
          )}
          {item.override && (
            <button type="button" className={optionCls(clearing)} onClick={() => setValue(CLEAR)} aria-pressed={clearing}>
              <span className={cn("mt-1 size-2 shrink-0 rounded-full", clearing ? "bg-emerald-600" : "bg-slate-300")} />
              <span>
                Bỏ thay đổi, về mặc định của máy chủ
                <span className="ml-1.5 text-xs text-muted-foreground">({item.envLabel})</span>
              </span>
            </button>
          )}
        </div>

        {/* Rào = hộp cảnh báo "đang là → sẽ là", không khóa cứng. */}
        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          <p>
            Đang là: <span className="font-semibold">{item.effectiveLabel}</span>
          </p>
          <p>
            Sẽ là: <span className="font-semibold">{nextLabel}</span>
            {sameAsNow ? " (không đổi)" : ""}
          </p>
        </div>

        <div>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={300}
            placeholder="Lý do đổi (bắt buộc) — người sau đọc nhật ký sẽ thấy dòng này"
            aria-label="Lý do đổi"
          />
        </div>

        {error && <p className="text-sm text-rose-600">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={props.onClose} disabled={saving}>
            Thôi
          </Button>
          <Button onClick={save} disabled={saving || noChange || !noteOk}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            Xác nhận đổi
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
