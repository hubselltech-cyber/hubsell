"use client";

import * as React from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { AppShell } from "@/components/shell/app-shell";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeaderBand } from "@/components/ui/page-tabs";
import { Switch } from "@/components/ui/switch";
import {
  ApiError,
  fetchPrintTemplateState,
  savePrintTemplateDefault,
  updatePrintTemplateOverride,
  type PrintTemplate,
  type PrintTemplateState,
} from "@/lib/api";
import {
  availableLayouts,
  knownLayouts,
  layoutScope,
  notesScope,
  tailOnlyScope,
  notesSwitchOn,
  printsNothing,
  sameTemplate,
  setNotesSwitch,
} from "@/lib/print-template";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

import { BlockList } from "./block-list";
import { LayoutPicker } from "./layout-picker";
import { PreviewPane } from "./sheet-preview";
import { ShopTemplatePicker, type TemplateTarget } from "./shop-template-picker";

/**
 * TRANG CHỈNH CHÚ THÍCH TRÊN VẬN ĐƠN — /orders/print-template (09/12/2026,
 * docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.2 + 10.14).
 *
 * Hai nửa: trái là tờ in xem trước (đổi theo từng ô tích), phải là các công tắc + "In những
 * gì". Không có "In ở đâu" (anh Trung chốt 09/12: một tờ cho mọi sàn, chỗ in do Hubsell đo).
 * Nhân viên xem được, chỉ chủ shop lưu được.
 *
 * 10/12/2026 — HAI công tắc tách nhau (anh Trung: "chú thích của shop và của khách hàng nên là một mẫu riêng…
 * không thể sửa hay chèn thêm mà chỉ có một nút bật"): thẻ đầu "In ghi chú của đơn" là mẫu CỐ ĐỊNH, bật sẵn,
 * không có gì để chỉnh; thẻ sau "In thêm thông tin đóng hàng" mới mở ra phần tùy chỉnh (Mẫu phiếu, In những gì).
 */

function Editor({ state }: { state: PrintTemplateState }) {
  const qc = useQueryClient();
  const [target, setTarget] = React.useState<TemplateTarget>("default");
  const [edits, setEdits] = React.useState<{ key: TemplateTarget; template: PrintTemplate } | null>(null);
  const [saving, setSaving] = React.useState(false);

  const override = target === "default" ? undefined : state.overrides.find((o) => o.id === target);
  // Mẫu riêng đang chỉnh vừa bị xóa ở tab khác → quay về mẫu chung.
  const key: TemplateTarget = override ? override.id : "default";
  const baseline = override ? override.template : state.template;
  const draft = edits && edits.key === key ? edits.template : baseline;
  const dirty = !sameTemplate(draft, baseline);
  const canEdit = state.canEdit;
  const tooLong = [...draft.shopMessage].length > state.limits.shopMessageMax;

  const change = (template: PrintTemplate) => setEdits({ key, template });

  async function save() {
    setSaving(true);
    try {
      if (override) {
        await updatePrintTemplateOverride(override.id, { template: draft });
        await qc.invalidateQueries({ queryKey: qk.printTemplate() });
      } else {
        const saved = await savePrintTemplateDefault(draft);
        qc.setQueryData<PrintTemplateState>(qk.printTemplate(), (cur) =>
          cur ? { ...cur, saved: true, fromLegacy: false, template: saved.template } : cur
        );
      }
      setEdits(null);
      toast.success("Đã lưu — áp dụng từ lượt in kế tiếp");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Chưa lưu được mẫu phiếu in");
    } finally {
      setSaving(false);
    }
  }

  const layouts = availableLayouts(state, override?.channelIds);
  const notesWhere = notesScope(state, override?.channelIds);
  const tailWhere = tailOnlyScope(state, override?.channelIds);
  const showPicker = state.overrides.length > 0 || (canEdit && state.channels.length >= 2);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,372px)_minmax(0,1fr)] xl:gap-6">
      <div className="lg:sticky lg:top-4">
        <PreviewPane state={state} template={draft} channelIds={override?.channelIds} />
      </div>

      <div className="max-w-2xl space-y-4">
        {!canEdit && (
          <p className="rounded-lg border bg-muted/50 px-3 py-2 text-sm text-slate-700">
            Chỉ chủ shop đổi được mẫu phiếu in. Anh/chị xem được mẫu đang áp dụng.
          </p>
        )}

        {showPicker && (
          <Card className="shadow-sm">
            <CardContent>
              <ShopTemplatePicker
                state={state}
                target={key}
                onTarget={setTarget}
                locked={dirty || saving}
                onChanged={async () => {
                  await qc.invalidateQueries({ queryKey: qk.printTemplate() });
                }}
              />
            </CardContent>
          </Card>
        )}

        <Card className="shadow-sm">
          <CardContent>
            <label className={cn("flex cursor-pointer items-start justify-between gap-4", !canEdit && "cursor-not-allowed")}>
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium text-slate-900">In ghi chú của đơn lên vận đơn</span>
                <span className={TEXT_SUB}>
                  Lời nhắn của người mua và ghi chú của shop in ở đuôi vận đơn, chỉ khi đơn có ghi chú. Tem của sàn giữ
                  nguyên. Mẫu cố định, không cần chỉnh gì thêm.
                </span>
                <span className={TEXT_SUB}>
                  {notesWhere
                    ? `Áp dụng cho đơn ${notesWhere}. Đơn khác in ghi chú khi bật phần in thêm thông tin đóng hàng bên dưới.`
                    : "Vận đơn của các gian này in ghi chú khi bật phần in thêm thông tin đóng hàng bên dưới."}
                </span>
              </span>
              <Switch
                className="mt-0.5"
                checked={notesSwitchOn(draft)}
                disabled={!canEdit || saving}
                onCheckedChange={(on) => change(setNotesSwitch(draft, on))}
                aria-label="In ghi chú của đơn lên vận đơn"
              />
            </label>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardContent>
            <label className={cn("flex cursor-pointer items-start justify-between gap-4", !canEdit && "cursor-not-allowed")}>
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium text-slate-900">
                  {override ? `In thêm thông tin đóng hàng cho các gian dùng mẫu “${override.name}”` : "In thêm thông tin đóng hàng lên vận đơn"}
                </span>
                <span className={TEXT_SUB}>
                  Sản phẩm cần nhặt, dấu số món, dấu hỏa tốc, dòng nhắn của shop… in vào đúng ô hàng hóa trên vận đơn
                  của sàn — vẫn một tờ, không che mã vạch. Chọn nội dung ở bên dưới.
                </span>
                {tailWhere && (
                  <span className={TEXT_SUB}>
                    Riêng vận đơn {tailWhere}, mẫu Chuẩn giữ nguyên ô hàng hóa của sàn: chỉ in ghi chú của đơn và dòng
                    nhắn của shop ở đuôi vận đơn.
                  </span>
                )}
              </span>
              <Switch
                className="mt-0.5"
                checked={draft.enabled}
                disabled={!canEdit || saving}
                onCheckedChange={(enabled) => change({ ...draft, enabled })}
                aria-label="In thêm thông tin đóng hàng lên vận đơn"
              />
            </label>
          </CardContent>
        </Card>

        {layouts.length > 1 && (
          <Card className={cn("shadow-sm transition-opacity", !draft.enabled && "opacity-60")}>
            <CardHeader>
              <CardTitle>Mẫu phiếu</CardTitle>
            </CardHeader>
            <CardContent>
              <LayoutPicker
                value={draft.layout}
                onChange={(layout) => change({ ...draft, layout })}
                available={layouts}
                shown={knownLayouts(state)}
                scope={(l) => layoutScope(state, l, override?.channelIds)}
                disabled={!canEdit || saving || !draft.enabled}
              />
            </CardContent>
          </Card>
        )}

        <Card className={cn("shadow-sm transition-opacity", !draft.enabled && "opacity-60")}>
          <CardHeader>
            <CardTitle>In những gì</CardTitle>
          </CardHeader>
          <CardContent>
            <BlockList
              value={draft}
              onChange={change}
              disabled={!canEdit || saving || !draft.enabled}
              messageMax={state.limits.shopMessageMax}
            />
          </CardContent>
        </Card>

        {canEdit && (
          // Nút đứng bên TRÁI: góc phải dưới màn là nút Trợ lý nổi, đặt nút Lưu ở đó sẽ bị che.
          <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-x-3 gap-y-2 bg-background/95 px-1 py-3 backdrop-blur">
            <Button disabled={!dirty || saving || tooLong} onClick={save}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Lưu &amp; áp dụng
            </Button>
            {dirty && (
              <Button variant="outline" disabled={saving} onClick={() => setEdits(null)}>
                Bỏ thay đổi
              </Button>
            )}
            <p className={cn(TEXT_SUB, "min-w-0")}>
              {tooLong
                ? `Dòng nhắn dài quá ${state.limits.shopMessageMax} ký tự`
                : dirty && draft.enabled && printsNothing(draft)
                  ? "Chưa chọn nội dung nào — tờ in sẽ giống phiếu sàn"
                  : dirty
                    ? "Có thay đổi chưa lưu"
                    : "Mẫu đang áp dụng cho các lượt in"}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export function PrintTemplateScreen() {
  const query = useApiQuery({ queryKey: qk.printTemplate(), queryFn: fetchPrintTemplateState });
  return (
    <AppShell>
      <div className="space-y-5">
        <PageHeaderBand className="pb-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="max-w-3xl text-sm text-muted-foreground">
              Chọn thông tin đóng hàng in thêm lên vận đơn: sản phẩm cần nhặt, lời nhắn của người mua, ghi chú của shop.
              Người gói nhìn một tờ là đủ, không phải mở lại đơn.
            </p>
            <Link href="/orders" className={cn(buttonVariants({ variant: "outline" }))}>
              <ArrowLeft className="size-4" />
              Về Đơn hàng
            </Link>
          </div>
        </PageHeaderBand>

        {query.data ? (
          <Editor state={query.data} />
        ) : query.loading ? (
          <div className="flex h-64 items-center justify-center text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : (
          <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-slate-700">
            {query.denied
              ? "Anh/chị chưa được phân quyền Đơn hàng nên không xem được mẫu phiếu in."
              : (query.error ?? "Chưa tải được mẫu phiếu in. Hãy tải lại trang.")}
          </p>
        )}
      </div>
    </AppShell>
  );
}
