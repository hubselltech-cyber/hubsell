"use client";

// ============================================================
// TRỢ LÝ QUẢNG CÁO TIKTOK — TAB "CÀI ĐẶT TỶ GIÁ" (21/12/2026)
// docs/ADS-TIKTOK-TAI-KHOAN-NGOAI-TE-KHAO-SAT.md
//
// Chỉ có khi gian đang chọn chạy quảng cáo bằng tài khoản NGOẠI TỆ (USD, GBP…). Anh Trung 21/12: "Làm thành một
// tab, cài đặt tỉ giá" — việc cấu hình một lần để tab riêng, không bày trên bảng chiến dịch.
// Mỗi tài khoản quảng cáo một thẻ:
//   · cách lấy tỷ giá: theo Vietcombank (giá bán của từng ngày tiêu tiền) hoặc khách tự nhập một tỷ giá cố định;
//   · phí nạp cộng thêm (%): phí đại lý cho thuê tài khoản / phí chuyển đổi của thẻ — Hubsell không tự đọc được;
//   · bảng "chi phí từng ngày trong kỳ": từng ngày tiêu bao nhiêu nguyên tệ, tỷ giá nào, ra bao nhiêu đồng — để khách dò lại.
// Phí nạp chỉ cộng vào CHI PHÍ. Doanh thu quảng cáo và ROI thực giữ đúng tỷ lệ TikTok báo.
// ============================================================

import { useState } from "react";
import { toast } from "sonner";

import { formatForeign } from "@/components/ads/tiktok-ads-format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { Segmented } from "@/components/ui/segmented";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, saveTiktokAdsFxConfig, type TiktokAdsFxAccount, type TiktokAdsFxMode } from "@/lib/api";
import { formatVND } from "@/lib/format";

const dayLabel = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`;
const pctLabel = (v: number) => `${v.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;

function FxAccountCard({
  channelId,
  shopName,
  account,
  rangeLabel,
  onSaved,
}: {
  channelId: string;
  shopName: string;
  account: TiktokAdsFxAccount;
  rangeLabel: string;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState<TiktokAdsFxMode>(account.mode);
  // Ô tỷ giá tự nhập: chuỗi chữ số thô; mở lần đầu điền sẵn tỷ giá Vietcombank gần nhất để khách chỉ phải sửa.
  const [fixedDraft, setFixedDraft] = useState(String(Math.round(account.fixedRate ?? account.rate)));
  const [feeDraft, setFeeDraft] = useState(String(account.feePct).replace(".", ","));
  const [saving, setSaving] = useState(false);

  const cur = account.currency;
  const fee = Number(feeDraft.replace(",", "."));
  const feeValid = feeDraft.trim() !== "" && Number.isFinite(fee) && fee >= 0 && fee <= 30;
  const fixed = Number(fixedDraft);
  const fixedValid = mode === "auto" || (Number.isFinite(fixed) && fixed > 0);
  const valid = feeValid && fixedValid;
  const feeRounded = Math.round(fee * 10) / 10;
  const dirty =
    valid &&
    (mode !== account.mode || feeRounded !== account.feePct || (mode === "fixed" && fixed !== Math.round(account.fixedRate ?? 0)));

  // Tỷ giá áp dụng cho hôm nay theo những gì ĐANG GÕ — khách thấy ngay kết quả trước khi bấm Lưu.
  const baseRate = mode === "fixed" ? (fixedValid ? fixed : 0) : account.rate;
  const effective = feeValid ? Math.round(baseRate * (1 + feeRounded / 100)) : null;

  async function save() {
    if (!dirty) return;
    setSaving(true);
    try {
      const r = await saveTiktokAdsFxConfig(channelId, cur, { mode, fixedRate: mode === "fixed" ? fixed : null, feePct: feeRounded });
      toast.success(r.message);
      onSaved();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không lưu được cài đặt tỷ giá");
    } finally {
      setSaving(false);
    }
  }

  const days = account.days ?? [];
  const totalOrig = days.reduce((s, d) => s + d.spendOrig, 0);
  const totalVnd = days.reduce((s, d) => s + d.spend, 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <span className="break-words">{account.advertiserName}</span>
          <Badge className="bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">{cur}</Badge>
        </CardTitle>
        <CardDescription className="mt-1.5">
          Tài khoản quảng cáo của gian {shopName} tiêu bằng {cur}. Hubsell đổi chi phí và doanh thu quảng cáo sang đồng để tính
          cùng với đơn hàng. ROI thực và ROI mục tiêu không đổi, vẫn đúng như TikTok báo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Nhãn 11rem + ô: từ lg xếp một hàng; dưới đó (điện thoại, máy tính bảng còn thanh bên) nhãn nằm trên để hai nút
            chọn cách lấy tỷ giá không bị bẻ chữ xuống dòng. */}
        <div className="grid gap-x-4 gap-y-2 lg:grid-cols-[11rem_minmax(0,1fr)] lg:items-start">
          <p className="text-sm font-medium text-slate-900 lg:pt-1.5">Cách lấy tỷ giá</p>
          <div className="min-w-0 max-w-3xl space-y-2">
            <Segmented
              ariaLabel={`Cách lấy tỷ giá ${cur}`}
              value={mode}
              onChange={setMode}
              items={[
                { key: "auto", label: "Theo Vietcombank" },
                { key: "fixed", label: "Tự nhập tỷ giá" },
              ]}
            />
            {mode === "auto" ? (
              <p className="text-sm text-muted-foreground">
                Giá bán {cur} của Vietcombank. Ngày nào tiêu tiền thì tính theo tỷ giá của ngày đó; thứ bảy, chủ nhật dùng tỷ giá
                thứ sáu. Ngày {dayLabel(account.rateDate)}: 1&nbsp;{cur} = {formatVND(account.rate)}.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
                <span className="whitespace-nowrap">1 {cur} =</span>
                <CurrencyInput
                  aria-label={`Tỷ giá tự nhập, đồng cho 1 ${cur}`}
                  value={fixedDraft}
                  onValueChange={setFixedDraft}
                  aria-invalid={!fixedValid}
                  className="h-8 w-28 text-right"
                />
                <span className="text-muted-foreground">₫</span>
                <span className="basis-full text-muted-foreground">
                  Dùng một tỷ giá này cho mọi ngày, tới khi anh/chị sửa lại. Hợp khi mua {cur} theo giá thỏa thuận với đại lý.
                </span>
              </div>
            )}
          </div>

          <label htmlFor={`fx-fee-${cur}`} className="text-sm font-medium text-slate-900 lg:pt-1.5">
            Phí nạp cộng thêm
          </label>
          <div className="min-w-0 max-w-3xl space-y-2">
            <div className="flex items-center gap-1.5 text-sm">
              <Input
                id={`fx-fee-${cur}`}
                inputMode="decimal"
                value={feeDraft}
                onChange={(e) => setFeeDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void save();
                }}
                aria-invalid={!feeValid}
                className="h-8 w-16 text-right"
              />
              <span className="text-muted-foreground">%</span>
            </div>
            <p className="text-sm text-muted-foreground">
              Phí của đại lý cho thuê tài khoản hoặc phí chuyển đổi ngoại tệ của thẻ. Chỉ cộng vào chi phí quảng cáo; không mất
              phí thì để&nbsp;0.
            </p>
          </div>

          <p className="text-sm font-medium text-slate-900 lg:pt-0.5">Tỷ giá áp dụng</p>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <p className="text-sm text-slate-700">
              {effective == null || effective <= 0 ? (
                <span className="text-red-500">Số vừa nhập chưa hợp lệ.</span>
              ) : (
                <>
                  1 {cur} = <Money value={effective} className="font-semibold text-slate-900" />
                  {feeRounded > 0 && (
                    <span className="text-muted-foreground">
                      {" "}
                      ({formatVND(baseRate)} + {pctLabel(feeRounded)} phí nạp)
                    </span>
                  )}
                </>
              )}
            </p>
            {dirty && (
              <Button size="sm" onClick={() => void save()} disabled={saving}>
                {saving ? "Đang lưu…" : "Lưu cài đặt"}
              </Button>
            )}
          </div>
        </div>

        {days.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-slate-900">Chi phí từng ngày trong kỳ đang xem ({rangeLabel})</p>
            <div className="max-w-3xl overflow-hidden rounded-lg border">
              {/* Dưới lg (kể cả máy tính bảng còn thanh bên): giấu hai cột Tỷ giá / Phí nạp để ba con số chính (ngày · nguyên tệ · đồng) vừa màn, không phải cuộn ngang.
                  Lề ô + cỡ chữ hẹp lại ở màn dưới 380 (đo 320: ký hiệu ₫ cuối dòng từng bị khuất). Nền tiêu đề dùng token muted: `bg-slate-50/60` mặc định của TableHeader không đổi theo bản tối (đo 21/12: vẫn ra xám sáng). */}
              <Table className="[&_td]:px-1 [&_th]:px-1 max-[379px]:[&_td]:text-xs min-[380px]:[&_td]:px-2.5 min-[380px]:[&_th]:px-2.5 lg:[&_td]:px-4 lg:[&_th]:px-4">
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead>Ngày</TableHead>
                    <TableHead className="text-right">TikTok báo</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">Tỷ giá</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">Phí nạp</TableHead>
                    <TableHead className="text-right">Quy đổi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {days.map((d) => (
                    <TableRow key={d.date}>
                      <TableCell className="whitespace-nowrap text-slate-700">{dayLabel(d.date)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums text-slate-700">{formatForeign(d.spendOrig, cur)}</TableCell>
                      <TableCell className="hidden text-right lg:table-cell">
                        <Money value={d.rate} className="text-slate-700" />
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-right tabular-nums text-slate-500 lg:table-cell">{pctLabel(d.feePct)}</TableCell>
                      <TableCell className="text-right">
                        <Money value={d.spend} className="text-slate-900" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="font-medium text-slate-900">Tổng</TableCell>
                    <TableCell className="whitespace-nowrap text-right font-medium tabular-nums text-slate-900">{formatForeign(totalOrig, cur)}</TableCell>
                    <TableCell className="hidden lg:table-cell" />
                    <TableCell className="hidden lg:table-cell" />
                    <TableCell className="text-right">
                      <Money value={totalVnd} className="font-semibold text-slate-900" />
                    </TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">
              Cột &quot;TikTok báo&quot; là chi phí nguyên tệ, khớp với Ads Manager của tài khoản. Đổi cài đặt ở trên thì các ngày cũ cũng được tính lại.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function TiktokFxSettingsTab({
  channelId,
  shopName,
  accounts,
  rangeLabel,
  onSaved,
}: {
  channelId: string;
  shopName: string;
  accounts: TiktokAdsFxAccount[];
  rangeLabel: string;
  onSaved: () => void;
}) {
  return (
    <div className="space-y-4">
      {accounts.map((a) => (
        <FxAccountCard
          // Đổi cài đặt đã lưu → dựng lại thẻ để các ô nhận số mới.
          key={`${channelId}-${a.currency}-${a.mode}-${a.fixedRate ?? ""}-${a.feePct}`}
          channelId={channelId}
          shopName={shopName}
          account={a}
          rangeLabel={rangeLabel}
          onSaved={onSaved}
        />
      ))}
    </div>
  );
}
