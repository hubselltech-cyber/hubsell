"use client";

import * as React from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  ApiError,
  createPrintTemplateOverride,
  deletePrintTemplateOverride,
  updatePrintTemplateOverride,
  type PrintTemplateOverride,
  type PrintTemplateState,
} from "@/lib/api";
import { CHANNEL_META } from "@/lib/channel-meta";
import { assignableChannels } from "@/lib/print-template";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * MẪU RIÊNG CHO GIAN (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.14). Mặc định một mẫu cho mọi
 * gian; shop chưa bấm "Tạo mẫu riêng" thì chỉ thấy MỘT dòng chữ — không có khái niệm "mẫu" nào
 * trên màn. Có mẫu riêng rồi mới hiện danh sách để chọn mẫu đang chỉnh.
 */

export type TemplateTarget = "default" | string;

const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

function OverrideDialog({
  open,
  onOpenChange,
  state,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: PrintTemplateState;
  /** null = tạo mới. */
  editing: PrintTemplateOverride | null;
  onSaved: (id: string) => Promise<void>;
}) {
  const [name, setName] = React.useState("");
  const [picked, setPicked] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? "");
    setPicked(editing?.channelIds ?? []);
  }, [open, editing]);

  const channels = assignableChannels(state, editing?.id);
  const toggle = (id: string, on: boolean) => setPicked((cur) => (on ? [...cur, id] : cur.filter((x) => x !== id)));

  async function save() {
    setBusy(true);
    try {
      let id = editing?.id;
      if (id) {
        await updatePrintTemplateOverride(id, { name: name.trim() || editing!.name, channelIds: picked });
      } else {
        // Mẫu riêng bắt đầu từ mẫu chung đang lưu, bật sẵn — khách chỉ phải sửa chỗ khác đi.
        const made = await createPrintTemplateOverride({
          name: name.trim(),
          template: { ...state.template, enabled: true },
          channelIds: picked,
        });
        id = made.id;
      }
      await onSaved(id);
      onOpenChange(false);
    } catch (err) {
      toast.error(errorText(err, "Chưa lưu được mẫu riêng"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Tên và gian của mẫu riêng" : "Tạo mẫu riêng cho gian"}</DialogTitle>
          <DialogDescription>
            Các gian được chọn in theo mẫu này. Gian không chọn vẫn in theo mẫu chung.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <label htmlFor="print-template-name" className="text-sm">
              Tên mẫu
            </label>
            <Input
              id="print-template-name"
              value={name}
              maxLength={state.limits.nameMax}
              placeholder="Ví dụ: Gian hàng dễ vỡ"
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <p className="text-sm">Gian dùng mẫu này</p>
            <div className="max-h-64 divide-y overflow-y-auto rounded-lg border">
              {channels.map((c) => (
                <label key={c.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/50">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={picked.includes(c.id)}
                    disabled={busy}
                    onChange={(e) => toggle(c.id, e.target.checked)}
                  />
                  <span
                    className={cn(
                      "w-14 shrink-0 rounded border py-0.5 text-center text-[11px] font-medium leading-none",
                      CHANNEL_META[c.platform].className
                    )}
                  >
                    {CHANNEL_META[c.platform].label}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm" title={c.shopName}>
                      {c.shopName}
                    </span>
                    {c.takenBy && (
                      <span className={cn(TEXT_SUB, "block truncate")} title={c.takenBy}>
                        Đang dùng mẫu “{c.takenBy}” — chọn thì chuyển sang mẫu này
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Hủy
          </Button>
          <Button onClick={save} disabled={busy || (!editing && picked.length === 0)}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {editing ? "Lưu" : "Tạo mẫu riêng"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ShopTemplatePicker({
  state,
  target,
  onTarget,
  locked,
  onChanged,
}: {
  state: PrintTemplateState;
  target: TemplateTarget;
  onTarget: (next: TemplateTarget) => void;
  /** Đang có thay đổi chưa lưu → không cho đổi mẫu đang chỉnh (tránh mất bản nháp). */
  locked: boolean;
  /** Tải lại dữ liệu sau khi tạo / sửa / xóa mẫu riêng. */
  onChanged: () => Promise<void>;
}) {
  const [dialog, setDialog] = React.useState<{ editing: PrintTemplateOverride | null } | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const { overrides, canEdit } = state;
  const canAdd = canEdit && overrides.length < state.limits.overrideMax;
  const lockHint = locked ? "Lưu hoặc bỏ thay đổi đang dở trước đã" : undefined;

  // Kèm tên sàn: một shop hay đặt các gian cùng một tên.
  const channelNames = (o: PrintTemplateOverride) =>
    state.channels
      .filter((c) => o.channelIds.includes(c.id))
      .map((c) => `${CHANNEL_META[c.platform].label} · ${c.shopName}`);
  const defaultCount = state.channels.filter((c) => !c.templateId).length;

  async function remove(id: string) {
    setDeleting(true);
    try {
      await deletePrintTemplateOverride(id);
      if (target === id) onTarget("default");
      await onChanged();
      toast.success("Đã xóa mẫu riêng — các gian đó in theo mẫu chung");
    } catch (err) {
      toast.error(errorText(err, "Chưa xóa được mẫu riêng"));
    } finally {
      setDeleting(false);
      setConfirmDelete(null);
    }
  }

  const dialogNode = (
    <OverrideDialog
      open={dialog !== null}
      onOpenChange={(o) => !o && setDialog(null)}
      state={state}
      editing={dialog?.editing ?? null}
      onSaved={async (id) => {
        await onChanged();
        onTarget(id);
      }}
    />
  );

  if (overrides.length === 0) {
    if (!canEdit || state.channels.length < 2) return null;
    return (
      <>
        <p className="text-sm text-slate-700">
          Mẫu này dùng cho mọi gian. Có gian cần in khác?{" "}
          <button
            type="button"
            className="font-medium text-primary underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-60"
            disabled={locked}
            title={lockHint}
            onClick={() => setDialog({ editing: null })}
          >
            Tạo mẫu riêng
          </button>
        </p>
        {dialogNode}
      </>
    );
  }

  const row = (key: TemplateTarget, title: string, sub: string, actions?: React.ReactNode) => {
    const active = target === key;
    return (
      <div
        key={key}
        className={cn(
          "flex items-center gap-2 rounded-lg border px-3 py-2",
          active ? "border-primary/40 bg-primary/5" : "border-border"
        )}
      >
        <button
          type="button"
          className="min-w-0 flex-1 text-left disabled:cursor-not-allowed"
          disabled={locked && !active}
          title={locked && !active ? lockHint : undefined}
          aria-pressed={active}
          onClick={() => onTarget(key)}
        >
          <span className={cn("block truncate text-sm", active && "font-medium")} title={title}>
            {title}
          </span>
          <span className={cn(TEXT_SUB, "block truncate")} title={sub}>
            {sub}
          </span>
        </button>
        {actions}
      </div>
    );
  };

  return (
    <div className="space-y-2">
      <p className="text-sm">Mẫu đang chỉnh</p>
      {row("default", "Mẫu chung", defaultCount > 0 ? `${defaultCount} gian còn lại` : "Không còn gian nào dùng")}
      {overrides.map((o) => {
        const names = channelNames(o);
        return row(
          o.id,
          o.name,
          names.length > 0 ? names.join(", ") : "Chưa gán gian nào — chưa in ở đâu",
          canEdit &&
            (confirmDelete === o.id ? (
              <span className="flex shrink-0 items-center gap-1">
                <Button variant="destructive" size="sm" disabled={deleting} onClick={() => remove(o.id)}>
                  {deleting && <Loader2 className="size-4 animate-spin" />}
                  Xóa
                </Button>
                <Button variant="ghost" size="sm" disabled={deleting} onClick={() => setConfirmDelete(null)}>
                  Không
                </Button>
              </span>
            ) : (
              <span className="flex shrink-0 items-center">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Đổi tên và gian của mẫu ${o.name}`}
                  title="Đổi tên và gian"
                  onClick={() => setDialog({ editing: o })}
                >
                  <Pencil className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Xóa mẫu ${o.name}`}
                  title="Xóa mẫu riêng"
                  onClick={() => setConfirmDelete(o.id)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </span>
            ))
        );
      })}
      {canAdd && (
        <Button variant="ghost" size="sm" disabled={locked} title={lockHint} onClick={() => setDialog({ editing: null })}>
          <Plus className="size-4" />
          Tạo mẫu riêng
        </Button>
      )}
      {dialogNode}
    </div>
  );
}
