"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { QrFrame, tryBuildVietQr } from "@/components/pos/pos-transfer-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { apiErrorMessage, savePosBank, type PosBank } from "@/lib/api";
import { TEXT_SUB } from "@/lib/typography";
import { VIETQR_BANKS } from "@/lib/vietqr";

/** Số tiền của mã QR QUÉT THỬ trong hộp cài đặt — nhỏ để chủ shop yên tâm quét xem tên, không cần chuyển. */
const PREVIEW_AMOUNT = 10_000;
const ACCOUNT_MAX = 19;
const NAME_MAX = 80;

/**
 * HỘP CÀI TÀI KHOẢN NHẬN CHUYỂN KHOẢN của quầy — chỉ chủ shop mở được (máy chủ cũng chặn). Lưu xong màn bán vẽ
 * được mã QR có sẵn số tiền cho từng hóa đơn. Có mã QUÉT THỬ ngay trong hộp: app ngân hàng hiện đúng tên chủ tài
 * khoản là mã dùng được — em chưa thử được bằng app ngân hàng thật nên bước này là chốt chặn.
 */
export function PosBankDialog({
  open,
  bank,
  onClose,
  onSaved,
}: {
  open: boolean;
  bank: PosBank | null;
  onClose: () => void;
  onSaved: (bank: PosBank | null) => void;
}) {
  const [bin, setBin] = React.useState("");
  const [account, setAccount] = React.useState("");
  const [name, setName] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setBin(bank?.bankBin ?? "");
    setAccount(bank?.bankAccountNumber ?? "");
    setName(bank?.bankAccountName ?? "");
  }, [open, bank]);

  const cleanAccount = account.replace(/\s+/g, "");
  const cleanName = name.replace(/\s+/g, " ").trim();
  const accountOk = /^[A-Za-z0-9]{4,19}$/.test(cleanAccount);
  const valid = /^\d{6}$/.test(bin) && accountOk && cleanName !== "";
  const draft: PosBank | null = valid ? { bankBin: bin, bankAccountNumber: cleanAccount, bankAccountName: cleanName } : null;
  const preview = draft ? tryBuildVietQr(draft, PREVIEW_AMOUNT, "THU MA QR") : null;
  // Ngân hàng đã lưu mà không còn trong bảng (bảng đổi) vẫn phải chọn lại được.
  const unknownBin = bin !== "" && !VIETQR_BANKS.some((b) => b.bin === bin);

  async function save(next: PosBank | null) {
    setSaving(true);
    try {
      const res = await savePosBank(next);
      onSaved(res.bank);
      toast.success(next ? "Đã lưu tài khoản nhận tiền." : "Đã gỡ tài khoản nhận tiền.");
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Chưa lưu được tài khoản."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Tài khoản nhận chuyển khoản</DialogTitle>
          <DialogDescription>
            Dùng để vẽ mã QR có sẵn số tiền cho khách quét tại quầy. Mã dựng ngay trên máy này, không gửi số tài khoản đi đâu khác.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="pos-bank-bin">Ngân hàng</Label>
            <NativeSelect id="pos-bank-bin" value={bin} onChange={(e) => setBin(e.target.value)} disabled={saving}>
              <option value="">— Chọn ngân hàng —</option>
              {unknownBin && <option value={bin}>Ngân hàng mã {bin}</option>}
              {VIETQR_BANKS.map((b) => (
                <option key={b.bin} value={b.bin}>
                  {b.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pos-bank-account">Số tài khoản</Label>
            <Input
              id="pos-bank-account"
              value={account}
              onChange={(e) => setAccount(e.target.value.slice(0, ACCOUNT_MAX + 6))}
              inputMode="text"
              autoComplete="off"
              spellCheck={false}
              disabled={saving}
              aria-invalid={account !== "" && !accountOk}
              className="font-mono"
            />
            {account !== "" && !accountOk && <p className="text-xs text-red-500">Số tài khoản chỉ gồm chữ và số, dài 4–{ACCOUNT_MAX} ký tự.</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pos-bank-name">Tên chủ tài khoản</Label>
            <Input
              id="pos-bank-name"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, NAME_MAX))}
              autoComplete="off"
              disabled={saving}
              placeholder="Như trên app ngân hàng, vd NGUYEN VAN A"
            />
            <p className={TEXT_SUB}>Hiện dưới mã QR để khách đối chiếu trước khi chuyển.</p>
          </div>

          {preview && (
            <div className="space-y-2 rounded-xl border bg-muted/40 p-3">
              <QrFrame value={preview} size={148} />
              <p className="text-center text-sm text-slate-700">
                Mở app ngân hàng <span className="font-medium text-slate-900">quét thử</span> mã này: hiện đúng tên chủ tài khoản là dùng được —
                không cần chuyển tiền.
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          {bank && (
            <Button variant="destructive" className="sm:mr-auto" onClick={() => void save(null)} disabled={saving}>
              Gỡ tài khoản
            </Button>
          )}
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Hủy
          </Button>
          <Button onClick={() => draft && void save(draft)} disabled={!draft || saving}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            Lưu
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
