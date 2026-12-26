"use client";

import { Fragment, useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { sessionSlotLabel, sessionTone } from "@/components/operations/flash-sale/shared";
import { Card } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { apiErrorMessage, fetchFlashSaleSession, type FlashSaleChannelDetail, type FlashSaleSessionDetail, type FlashSaleSessionResult } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { TEXT_SUB, TEXT_TABLE_HEAD } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * NHẬT KÝ ĐỢT — mỗi dòng là một lần một chiến dịch được đưa lên sàn (một khung giờ của một ngày): Hubsell
 * đã tạo gì, sàn từ chối gì và vì sao. Chi tiết một đợt (từng phân loại) chỉ tải khi bấm vào dòng. Lý do
 * sàn từ chối nằm ở ĐÚNG phân loại bị từ chối.
 *
 * Bốn cột kết quả (Đơn, Đã bán, Doanh thu, Lãi ước tính) chỉ có ở sàn ghi mã đợt trên đơn
 * (`data.traits.sessionResults`). Sàn không ghi (TikTok) thì ẨN bốn cột và nói rõ một dòng, không để gạch
 * trống làm khách tưởng đợt không ra đơn.
 */

const LEAF_STATE: Record<string, { label: string; className: string }> = {
  ok: { label: "Trong đợt", className: "text-emerald-700" },
  rejected: { label: "Sàn từ chối", className: "text-red-600" },
  released: { label: "Đã gỡ", className: "text-amber-700" },
};

export function FlashSaleSessions({ data, now }: { data: FlashSaleChannelDetail; /** Mốc "bây giờ" lấy lúc tải dữ liệu. */ now: number }) {
  const campaignName = new Map(data.campaigns.map((c) => [c.id, c.name]));
  const showResults = data.traits.sessionResults;
  const seesProfit = showResults && data.seesCost;
  const enabledIds = new Set(data.campaigns.filter((c) => c.enabled).map((c) => c.id));
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Record<string, FlashSaleSessionDetail>>({});
  const [loading, setLoading] = useState<string | null>(null);

  async function toggle(id: string) {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    if (detail[id]) return;
    setLoading(id);
    try {
      const d = await fetchFlashSaleSession(data.channel.id, id);
      setDetail((prev) => ({ ...prev, [id]: d }));
    } catch (err) {
      toast.error(apiErrorMessage(err, "Không tải được chi tiết đợt"));
    } finally {
      setLoading(null);
    }
  }

  if (data.sessions.length === 0) return null;

  return (
    <Card className="gap-0 overflow-hidden p-0">
      <div className="border-b px-4 py-3">
        <h2 className="text-sm font-semibold text-slate-900">Đợt gần đây</h2>
        {!showResults && (
          <p className={cn(TEXT_SUB, "mt-0.5")}>Sàn này không ghi mã đợt trên đơn hàng nên Hubsell chưa tính được số đơn và lãi của từng đợt.</p>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className={cn("w-full text-sm", showResults ? "min-w-[860px]" : "min-w-[560px]")}>
          <thead>
            <tr className={cn(TEXT_TABLE_HEAD, "border-b text-left whitespace-nowrap")}>
              <th className="sticky left-0 z-10 bg-card py-2.5 pr-3 pl-4 font-medium">Khung giờ</th>
              <th className="px-3 py-2.5 font-medium">Chiến dịch</th>
              <th className="px-3 py-2.5 font-medium">Trạng thái</th>
              {showResults && (
                <>
                  <th className="px-3 py-2.5 text-right font-medium" title="Mọi đơn có sản phẩm mua trong đợt, kể cả đơn về sau bị hủy hoặc hoàn">
                    Đơn
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium" title="Số cái của các đơn không hủy, không hoàn">
                    Đã bán
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium" title="Số cái × giá bán trong đợt, không tính đơn hủy hoặc hoàn">
                    Doanh thu
                  </th>
                </>
              )}
              {seesProfit && (
                <th className="px-3 py-2.5 text-right font-medium" title="Doanh thu trừ phí sàn và giá vốn. Chưa trừ mã giảm giá, phí vận chuyển, quảng cáo.">
                  Lãi ước tính
                </th>
              )}
              <th className="w-full py-2.5 pr-4 pl-3 font-medium">Trong đợt</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.sessions.map((s) => {
              const tone = sessionTone(s.status, s.startAt, s.endAt, now, !s.campaignId || !enabledIds.has(s.campaignId));
              const open = openId === s.id;
              const slot = sessionSlotLabel(s.startAt, s.endAt);
              const [day, hours] = slot.split(" · ");
              const d = detail[s.id];
              return (
                <Fragment key={s.id}>
                  <tr className="group cursor-pointer hover:bg-slate-50" onClick={() => toggle(s.id)}>
                    <td className="sticky left-0 z-10 bg-card py-3 pr-3 pl-4 whitespace-nowrap group-hover:bg-slate-50">
                      <span className="flex items-center gap-2">
                        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
                        {/* Hai dòng (giờ · ngày) để bảng vừa khung 1280 không phải cuộn ngang. */}
                        <span className="tabular-nums">
                          <span className="block text-slate-900">{hours ?? slot}</span>
                          {hours && <span className={cn(TEXT_SUB, "block")}>{day}</span>}
                        </span>
                      </span>
                    </td>
                    <td className={cn("truncate px-3 py-3 text-slate-900", showResults ? "max-w-[10rem]" : "max-w-[20rem]")} title={s.campaignId ? campaignName.get(s.campaignId) : undefined}>
                      {s.campaignId ? (campaignName.get(s.campaignId) ?? "—") : <span className="text-muted-foreground">đã xóa</span>}
                    </td>
                    <td className="px-3 py-3">
                      <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", tone.className)} title={tone.hint}>
                        {tone.label}
                      </span>
                    </td>
                    {showResults && <ResultCells r={s.result} seesCost={data.seesCost} />}
                    <td className="min-w-[11rem] py-3 pr-4 pl-3 text-slate-900">
                      <span className="block tabular-nums">
                        {formatNumber(s.productCount)} sản phẩm · {formatNumber(s.leafCount)} phân loại
                      </span>
                      {s.failedCount > 0 && <span className="block text-xs tabular-nums text-red-600">{formatNumber(s.failedCount)} phân loại bị sàn từ chối</span>}
                      {s.reason && <span className="block text-xs text-muted-foreground">{s.reason}</span>}
                    </td>
                  </tr>
                  {open && (
                    <tr className="bg-slate-50/60">
                      <td colSpan={4 + (showResults ? 3 : 0) + (seesProfit ? 1 : 0)} className="px-4 py-3">
                        {loading === s.id || !d ? (
                          <span className="flex items-center gap-2 text-muted-foreground">
                            <Loader2 className="size-4 animate-spin" /> Đang tải…
                          </span>
                        ) : (
                          <SessionDetail d={d} seesCost={data.seesCost} />
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const DASH = <span className="text-muted-foreground">—</span>;

/** Bốn ô kết quả của một đợt. Đợt chưa lên sàn (result = null) thì để gạch — không có đơn nào để gom. */
function ResultCells({ r, seesCost }: { r: FlashSaleSessionResult | null; seesCost: boolean }) {
  const cell = "px-3 py-3 text-right tabular-nums whitespace-nowrap text-slate-900";
  if (!r) {
    return (
      <>
        <td className={cell}>{DASH}</td>
        <td className={cell}>{DASH}</td>
        <td className={cell}>{DASH}</td>
        {seesCost && <td className={cell}>{DASH}</td>}
      </>
    );
  }
  return (
    <>
      <td className={cell}>
        <span className="block">{formatNumber(r.orders)}</span>
        {r.cancelledOrders > 0 && <span className="block text-xs text-red-600">{formatNumber(r.cancelledOrders)} hủy / hoàn</span>}
      </td>
      <td className={cell}>{formatNumber(r.units)}</td>
      <td className={cell}>
        <Money value={r.revenue} />
      </td>
      {seesCost && (
        <td className={cell}>
          {r.profit === null ? (
            DASH
          ) : (
            <>
              <span className={cn("block", r.profit < 0 && "text-red-500")}>
                <Money value={r.profit} />
              </span>
              {r.missingCostUnits > 0 && (
                <span className="block max-w-[7.5rem] text-xs whitespace-normal text-amber-700 ml-auto" title="Những cái này đang được tính với giá vốn 0 đ nên lãi ước tính cao hơn thật. Nhập giá vốn cho sản phẩm để số đúng hơn.">
                  {formatNumber(r.missingCostUnits)} cái chưa có giá vốn
                </span>
              )}
            </>
          )}
        </td>
      )}
    </>
  );
}

function SessionDetail({ d, seesCost }: { d: FlashSaleSessionDetail; seesCost: boolean }) {
  return (
    <div className="space-y-3">
      {d.products.map((p) => (
        <div key={p.itemId} className="rounded-lg border bg-card">
          <p className="border-b px-3 py-2 text-sm font-medium text-slate-900">
            {p.name} <span className={cn(TEXT_SUB, "font-mono font-normal")}>{p.itemId}</span>
          </p>
          <ul className="divide-y">
            {p.leaves.map((l) => {
              const st = LEAF_STATE[l.state] ?? LEAF_STATE.ok;
              return (
                <li key={l.externalId} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 px-3 py-2 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1.4fr)_6.5rem_minmax(0,1fr)_minmax(0,1.6fr)]">
                  <span className="min-w-0 text-slate-900 [overflow-wrap:anywhere]">{l.variantName ?? "Không phân loại"}</span>
                  <span className="text-right tabular-nums text-slate-900 sm:text-left">
                    <span className="text-muted-foreground">{formatNumber(l.listPrice)} → </span>
                    <Money value={l.promoPrice} />
                  </span>
                  <span
                    className="tabular-nums whitespace-nowrap text-slate-900"
                    title={l.unlimited ? "Không giới hạn số bán ở giá Flash Sale" : l.sold === null ? "Số lượng đặt cho đợt" : "Đã bán trong đợt (không tính đơn hủy hoặc hoàn) / số lượng đặt cho đợt"}
                  >
                    {/* Phân loại sàn từ chối / đã gỡ mà không bán cái nào: chỉ nêu số đặt, không ghi "bán 0". */}
                    {l.unlimited
                      ? l.sold === null || (l.state !== "ok" && l.sold === 0)
                        ? "không giới hạn"
                        : `bán ${formatNumber(l.sold)}`
                      : l.sold === null || (l.state !== "ok" && l.sold === 0)
                        ? `${formatNumber(l.promoStock)} cái`
                        : `bán ${formatNumber(l.sold)} / ${formatNumber(l.promoStock)}`}
                  </span>
                  <span className="text-right tabular-nums sm:text-left">
                    {seesCost && l.profit !== null ? (
                      <span className={l.profit < 0 ? "text-red-500" : "text-slate-900"} title="Lãi ước tính mỗi cái, sau phí sàn">
                        lãi <Money value={l.profit} />
                      </span>
                    ) : null}
                  </span>
                  <span className={cn("col-span-2 sm:col-span-1", st.className)}>
                    {st.label}
                    {l.reason ? <span className="block text-xs">{l.reason}</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {d.skipped.length > 0 && (
        <div className="text-sm">
          <p className="font-medium text-slate-900">Không vào đợt này</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
            {d.skipped.map((s) => (
              <li key={s.itemId}>
                {s.name}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.products.length === 0 && d.skipped.length === 0 && <p className="text-sm text-muted-foreground">{d.reason ?? "Không có sản phẩm nào trong đợt này."}</p>}
    </div>
  );
}
