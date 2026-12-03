"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { PosPrintPortal, PosReceiptBody, PosReturnBody, PosShiftBody, PosSummaryBody, type PosPrintJob } from "@/components/pos/pos-receipt";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { apiErrorMessage, savePosStore, type PosBank, type PosDaySummary, type PosReturn, type PosSale, type PosShift, type PosStore } from "@/lib/api";
import { loadPosPrintPrefs, POS_PAPERS, savePosPrintPrefs, type PosPaper, type PosPrintPrefs } from "@/lib/pos-print";
import { TEXT_SUB } from "@/lib/typography";

const EMPTY_STORE: PosStore = { name: null, address: null, phone: null };

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Việc in của một màn quầy (màn bán, màn lịch sử): giữ cài đặt in của MÁY này + lượt in đang chạy. Màn gọi
 * `printSale(sale)` / `printSummary(…)` / `printReturn(…)` / `printShift(…)` rồi đặt `portal` ở cuối cây — không màn nào tự đụng `window.print`.
 */
export function usePosPrint(store: PosStore | undefined, bank: PosBank | null) {
  const [prefs, setPrefs] = React.useState<PosPrintPrefs>({ paper: "K80", autoPrint: false });
  React.useEffect(() => setPrefs(loadPosPrintPrefs(storage())), []);
  const [job, setJob] = React.useState<PosPrintJob | null>(null);
  const tick = React.useRef(0);
  const head = store ?? EMPTY_STORE;

  const updatePrefs = React.useCallback((next: PosPrintPrefs) => {
    setPrefs(next);
    savePosPrintPrefs(storage(), next);
  }, []);

  const printSale = React.useCallback(
    (sale: PosSale) => {
      tick.current += 1;
      setJob({ n: tick.current, content: <PosReceiptBody sale={sale} store={head} bank={bank} /> });
    },
    [head, bank]
  );
  const printSummary = React.useCallback(
    (summary: PosDaySummary, scopeLabel: string) => {
      tick.current += 1;
      setJob({ n: tick.current, content: <PosSummaryBody summary={summary} store={head} scopeLabel={scopeLabel} /> });
    },
    [head]
  );

  const printReturn = React.useCallback(
    (ret: PosReturn, sale: PosSale) => {
      tick.current += 1;
      setJob({ n: tick.current, content: <PosReturnBody ret={ret} sale={sale} store={head} /> });
    },
    [head]
  );
  const printShift = React.useCallback(
    (shift: PosShift) => {
      tick.current += 1;
      setJob({ n: tick.current, content: <PosShiftBody shift={shift} store={head} /> });
    },
    [head]
  );

  const portal = <PosPrintPortal job={job} paper={prefs.paper} onDone={() => setJob(null)} />;
  return { prefs, updatePrefs, printSale, printSummary, printReturn, printShift, portal };
}

/**
 * HỘP CÀI ĐẶT IN PHIẾU. Khổ giấy + tự in: nhớ theo máy, ai cũng đổi được. Đầu phiếu (tên cửa hàng, địa chỉ, điện
 * thoại): lưu ở máy chủ cho cả shop, chỉ chủ shop sửa (máy chủ cũng chặn).
 */
export function PosPrintDialog({
  open,
  prefs,
  store,
  isOwner,
  onPrefs,
  onStoreSaved,
  onClose,
}: {
  open: boolean;
  prefs: PosPrintPrefs;
  store: PosStore;
  isOwner: boolean;
  onPrefs: (prefs: PosPrintPrefs) => void;
  onStoreSaved: (store: PosStore) => void;
  onClose: () => void;
}) {
  const [name, setName] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setName(store.name ?? "");
    setAddress(store.address ?? "");
    setPhone(store.phone ?? "");
  }, [open, store]);

  const clean = (v: string) => (v.replace(/\s+/g, " ").trim() ? v.replace(/\s+/g, " ").trim() : null);
  const draft: PosStore = { name: clean(name), address: clean(address), phone: clean(phone) };
  const dirty = draft.name !== store.name || draft.address !== store.address || draft.phone !== store.phone;

  async function save() {
    if (!dirty) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      const res = await savePosStore(draft);
      onStoreSaved(res.store);
      toast.success("Đã lưu đầu phiếu.");
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Chưa lưu được đầu phiếu."));
    } finally {
      setSaving(false);
    }
  }

  const paperHint = POS_PAPERS.find((p) => p.key === prefs.paper)?.hint;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>In phiếu thanh toán</DialogTitle>
          <DialogDescription>Khổ giấy và tự in được nhớ riêng cho máy này. Phiếu in ra không phải hóa đơn điện tử.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Khổ giấy</Label>
            <Segmented<PosPaper>
              ariaLabel="Khổ giấy"
              value={prefs.paper}
              onChange={(paper) => onPrefs({ ...prefs, paper })}
              items={POS_PAPERS.map((p) => ({ key: p.key, label: p.label }))}
              className="flex w-full [&>button]:flex-1 [&>button]:justify-center"
            />
            {paperHint && <p className={TEXT_SUB}>{paperHint}</p>}
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-4 text-sm">
            <span className="min-w-0">
              <span className="block font-medium text-slate-900">Tự in sau khi thanh toán</span>
              <span className={TEXT_SUB}>Tắt thì bấm “In phiếu” trên dải báo khi khách cần.</span>
            </span>
            <Switch checked={prefs.autoPrint} onCheckedChange={(autoPrint) => onPrefs({ ...prefs, autoPrint })} />
          </label>

          <div className="grid gap-3 border-t pt-4">
            <p className="text-sm font-medium text-slate-900">Đầu phiếu</p>
            {isOwner ? (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="pos-store-name">Tên cửa hàng</Label>
                  <Input id="pos-store-name" value={name} onChange={(e) => setName(e.target.value.slice(0, 80))} disabled={saving} autoComplete="off" />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="pos-store-address">Địa chỉ</Label>
                  <Input
                    id="pos-store-address"
                    value={address}
                    onChange={(e) => setAddress(e.target.value.slice(0, 160))}
                    disabled={saving}
                    autoComplete="off"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="pos-store-phone">Điện thoại</Label>
                  <Input
                    id="pos-store-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.slice(0, 30))}
                    disabled={saving}
                    inputMode="tel"
                    autoComplete="off"
                  />
                </div>
                <p className={TEXT_SUB}>Để trống thì phiếu không in dòng đó. Áp dụng cho mọi máy của shop.</p>
              </>
            ) : (
              <p className="text-sm text-slate-700">
                {store.name || store.address || store.phone
                  ? [store.name, store.address, store.phone].filter(Boolean).join(" · ")
                  : "Chưa có tên cửa hàng trên phiếu."}{" "}
                <span className="text-slate-500">Chủ shop sửa được ở màn này.</span>
              </p>
            )}
          </div>
        </div>

        <DialogFooter>
          {isOwner ? (
            <>
              <Button variant="outline" onClick={onClose} disabled={saving}>
                Hủy
              </Button>
              <Button onClick={() => void save()} disabled={saving}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                Lưu
              </Button>
            </>
          ) : (
            <Button onClick={onClose}>Xong</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
