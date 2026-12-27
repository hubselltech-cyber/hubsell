"use client";

import { useCallback, useState } from "react";
import { Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCount, useAdminPage } from "@/components/admin/shared";
import {
  fetchRequestScoreboard,
  type RequestGroupReport,
  type RequestGroupRow,
  type RequestScoreboardDay,
  type RequestScoreboardReport,
} from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * HQ Sức khỏe — thẻ "Bảng điểm tốc độ" (lát 0, 26/12/2026 — docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md).
 *
 * Hai con số trả lời "khách có phải chờ không": lỗi hết kết nối database và yêu cầu chạy từ 5 giây.
 * Máy chủ web tự đếm theo giờ; thẻ này chỉ đọc. Trước đây phải đếm tay từ log (giữ 7 ngày).
 * Mọi việc chống chậm nghiệm thu bằng bảng này, không bằng số của riêng câu vừa sửa.
 */

const DAYS = 14;

const num = (n: number, digits = 0) =>
  n.toLocaleString("vi-VN", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** "2026-12-26" → "26/12". */
const dayLabel = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/** Cột Ngày đứng im khi bảng phải cuộn ngang (màn hẹp): nền đặc để số trượt phía dưới không lộ qua. */
const PIN = "sticky left-0 z-10 bg-card";
/** Ô tiêu đề ghim: phủ thêm đúng lớp nền mờ của hàng tiêu đề (bg-slate-50/60) lên nền đặc của thẻ. */
const PIN_HEAD = `${PIN} bg-linear-to-r from-slate-50/60 to-slate-50/60`;
const OVER = "font-semibold text-red-700";
const WITHIN = "text-emerald-700";

function verdict(d: RequestScoreboardDay, report: RequestScoreboardReport) {
  const pass = d.poolTimeouts < report.targets.poolTimeoutsPerDay && d.peakHourSlow < report.targets.slowPerPeakHour;
  // Hôm nay chưa hết ngày: đã vượt thì chắc chắn chưa đạt, còn trong đích thì chưa kết luận được.
  if (d.day === report.today && pass) return { label: "Đang đo", className: "border-slate-200 bg-slate-50 text-slate-700" };
  return pass
    ? { label: "Đạt", className: "border-emerald-200 bg-emerald-50 text-emerald-700" }
    : { label: "Chưa đạt", className: "border-red-200 bg-red-50 text-red-700" };
}

/** Ghi chú cạnh ngày khi ngày chưa đủ 24 giờ số đo. */
function coverage(d: RequestScoreboardDay, today: string): string | null {
  if (d.day === today) return "hôm nay";
  return d.hours < 24 ? `đo ${d.hours} giờ` : null;
}

/** Thời gian chạy cộng dồn: "42 giây" · "18 phút" · "3 giờ 05 phút". */
function durationLabel(ms: number): string {
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${num(sec)} giây`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${num(min)} phút`;
  return `${num(Math.floor(min / 60))} giờ ${String(min % 60).padStart(2, "0")} phút`;
}

const share = (part: number, total: number) => (total > 0 ? `${num((part / total) * 100, 1)} %` : "—");

/**
 * Bảng "Theo sản phẩm" (lát S1, 27/12/2026 — docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): mỗi nhóm lưu lượng đang chiếm bao
 * nhiêu yêu cầu và bao nhiêu thời gian chạy của máy chủ web. Dùng để biết sản phẩm con (Hubsell Packing) có đang lấn
 * Hubsell không, và làm mốc cho các ngưỡng tách tầng ở mục 8 của bản thiết kế.
 */
function GroupScoreboard({ report }: { report: RequestGroupReport }) {
  const [range, setRange] = useState<"today" | "range">("today");
  const rows = range === "today" ? report.todayRows : report.rangeRows;
  const total = rows.reduce(
    (t, r) => ({
      requests: t.requests + r.requests,
      durationMs: t.durationMs + r.durationMs,
      slowRequests: t.slowRequests + r.slowRequests,
      busy: t.busy + r.busy,
      errors: t.errors + r.errors,
      poolTimeouts: t.poolTimeouts + r.poolTimeouts,
    }),
    { requests: 0, durationMs: 0, slowRequests: 0, busy: 0, errors: 0, poolTimeouts: 0 }
  );
  const cells = (r: Omit<RequestGroupRow, "group" | "name">, strong = false) => {
    const base = cn("px-3 text-right tabular-nums whitespace-nowrap", strong ? "font-semibold text-slate-900" : "text-slate-700");
    return (
      <>
        <TableCell className={base}>{formatCount(r.requests)}</TableCell>
        <TableCell className={base}>{strong ? "100 %" : share(r.requests, total.requests)}</TableCell>
        <TableCell className={base}>{durationLabel(r.durationMs)}</TableCell>
        <TableCell className={base}>{strong ? "100 %" : share(r.durationMs, total.durationMs)}</TableCell>
        <TableCell className={base}>{formatCount(r.slowRequests)}</TableCell>
        <TableCell className={cn(base, r.busy > 0 && "text-amber-700")}>{formatCount(r.busy)}</TableCell>
        <TableCell className={cn(base, r.errors > 0 && OVER)}>{formatCount(r.errors)}</TableCell>
        <TableCell className={cn(base, r.poolTimeouts > 0 && OVER)}>{formatCount(r.poolTimeouts)}</TableCell>
      </>
    );
  };
  return (
    <div className="mt-6 border-t pt-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900">Theo sản phẩm</p>
        <div className="inline-flex rounded-full border bg-background p-0.5 text-xs font-medium">
          {(
            [
              ["today", "Hôm nay"],
              ["range", `${report.days} ngày`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={range === key}
              onClick={() => setRange(key)}
              className={cn(
                "rounded-full px-3 py-1 transition-colors",
                // Màu theo biến của giao diện (không dùng slate cứng): nền tối thì nút đang chọn vẫn đọc được.
                range === key ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {total.requests === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">Chưa có số theo sản phẩm trong khoảng này.</p>
      ) : (
        <Table className="min-w-[52rem]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className={cn("px-3", PIN_HEAD)}>Nhóm</TableHead>
              <TableHead className="px-3 text-right">Yêu cầu</TableHead>
              <TableHead className="px-3 text-right">Phần yêu cầu</TableHead>
              <TableHead className="px-3 text-right">Thời gian chạy</TableHead>
              <TableHead className="px-3 text-right">Phần thời gian</TableHead>
              <TableHead className="px-3 text-right">Chậm</TableHead>
              <TableHead className="px-3 text-right">Bị báo bận</TableHead>
              <TableHead className="px-3 text-right">Lỗi máy chủ</TableHead>
              <TableHead className="px-3 text-right">Lỗi hết kết nối</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.group}>
                <TableCell className={cn("px-3 whitespace-nowrap font-medium text-slate-900", PIN)}>{r.name}</TableCell>
                {cells(r)}
              </TableRow>
            ))}
            <TableRow className="hover:bg-transparent">
              <TableCell className={cn("px-3 whitespace-nowrap font-semibold text-slate-900", PIN)}>Tổng</TableCell>
              {cells(total, true)}
            </TableRow>
          </TableBody>
        </Table>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Nhóm xếp theo đường dẫn của yêu cầu: “Hubsell Packing” = các đường quay video đóng hàng; “Lõi chung” = đăng nhập,
        gói, thông báo, nhân viên (cả hai sản phẩm đều gọi); “Tin từ sàn” = webhook của sàn và cổng thanh toán. “Thời gian
        chạy” = tổng thời gian máy chủ web bận với nhóm đó. “Bị báo bận” = trả lời 503 hoặc 429. Chưa đo được thời gian
        database của từng sản phẩm.
      </p>
    </div>
  );
}

/**
 * Dòng báo "lỗi không ai bắt" (lát S4, 27/12/2026): chỉ hiện khi khác 0. Mỗi lượt là một lỗi lập trình mà trước đây
 * làm cả máy chủ web thoát; giờ máy chủ giữ lại, ghi log và đếm. Con số đích là 0.
 */
function UnhandledNote({ days }: { days: RequestScoreboardDay[] }) {
  const hit = days.filter((d) => (d.unhandledRejections ?? 0) > 0);
  if (hit.length === 0) return null;
  const total = hit.reduce((t, d) => t + (d.unhandledRejections ?? 0), 0);
  return (
    <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
      <span className="font-semibold">{formatCount(total)} lỗi không ai bắt</span> trong {DAYS} ngày (
      {hit.map((d) => `${dayLabel(d.day)}: ${formatCount(d.unhandledRejections ?? 0)}`).join(" · ")}). Máy chủ đã giữ lại thay vì
      thoát; tìm dòng “[Lưới] Lỗi không ai bắt” trong log để sửa.
    </p>
  );
}

export function RequestScoreboardCard() {
  const fetcher = useCallback(() => fetchRequestScoreboard(DAYS), []);
  const { data, loading, denied, error } = useAdminPage<RequestScoreboardReport>(fetcher);

  if (denied) return null;
  const slowSec = data ? data.slowMs / 1000 : 5;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          Bảng điểm tốc độ
          {loading && <Loader2 className="size-4 animate-spin text-slate-500" />}
        </CardTitle>
        <CardDescription>
          {data
            ? `Đích mỗi ngày: dưới ${data.targets.poolTimeoutsPerDay} lỗi hết kết nối, và giờ đông nhất dưới ${data.targets.slowPerPeakHour} yêu cầu chậm.`
            : "Lỗi hết kết nối database và yêu cầu chậm, đếm theo ngày."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="py-4 text-sm text-amber-700">{error}</p>
        ) : !data ? (
          <p className="py-4 text-sm text-muted-foreground">Đang tải…</p>
        ) : data.days.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            Chưa có số. Máy chủ web bắt đầu đếm từ lúc bản này chạy và ghi xuống mỗi phút.
          </p>
        ) : (
          <Table className="min-w-[46rem]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn("px-3", PIN_HEAD)}>Ngày</TableHead>
                <TableHead className="px-3">Kết quả</TableHead>
                <TableHead className="px-3 text-right">Lỗi hết kết nối</TableHead>
                <TableHead className="px-3 text-right">Webhook bị trả lại</TableHead>
                <TableHead className="px-3 text-right">Yêu cầu chậm</TableHead>
                <TableHead className="px-3 text-right">Giờ đông nhất</TableHead>
                <TableHead className="px-3 text-right">Tổng yêu cầu</TableHead>
                <TableHead className="px-3 text-right">Tỷ lệ chậm</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.days.map((d) => {
                const v = verdict(d, data);
                const note = coverage(d, data.today);
                const rate = d.requests > 0 ? (d.slowRequests / d.requests) * 100 : 0;
                return (
                  <TableRow key={d.day}>
                    <TableCell className={cn("px-3 whitespace-nowrap tabular-nums", PIN)}>
                      <span className="font-medium text-slate-900">{dayLabel(d.day)}</span>
                      {note && <span className="ml-2 text-xs text-muted-foreground">{note}</span>}
                    </TableCell>
                    <TableCell className="px-3">
                      <Badge variant="outline" className={cn("text-[11px] whitespace-nowrap", v.className)}>
                        {v.label}
                      </Badge>
                    </TableCell>
                    <TableCell
                      className={cn(
                        "px-3 text-right tabular-nums",
                        d.poolTimeouts >= data.targets.poolTimeoutsPerDay ? OVER : WITHIN
                      )}
                    >
                      {formatCount(d.poolTimeouts)}
                    </TableCell>
                    <TableCell className="px-3 text-right tabular-nums text-slate-700">{formatCount(d.webhookRejected)}</TableCell>
                    <TableCell className="px-3 text-right tabular-nums text-slate-900">{formatCount(d.slowRequests)}</TableCell>
                    <TableCell
                      className={cn(
                        "px-3 text-right tabular-nums",
                        d.peakHourSlow >= data.targets.slowPerPeakHour ? OVER : WITHIN
                      )}
                    >
                      {formatCount(d.peakHourSlow)}
                    </TableCell>
                    <TableCell className="px-3 text-right tabular-nums text-slate-700">{formatCount(d.requests)}</TableCell>
                    <TableCell className="px-3 text-right tabular-nums text-slate-700">
                      {rate > 0 && rate < 0.01 ? "< 0,01 %" : `${num(rate, 2)} %`}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          “Lỗi hết kết nối” = một việc không lấy được kết nối database kịp hạn, phần lớn là tin đơn từ sàn. “Webhook bị
          trả lại” = tin của sàn bị từ chối vì không ghi được; sàn sẽ gửi lại. “Yêu cầu chậm” = chạy từ {num(slowSec)} giây;
          “Giờ đông nhất” = số yêu cầu chậm của giờ nhiều nhất trong ngày. Ngày tính theo giờ Việt Nam, {DAYS} ngày gần
          nhất. Máy chủ khởi động lại thì mất tối đa một phút số đếm.
        </p>
        <UnhandledNote days={data?.days ?? []} />
        {data?.byGroup && <GroupScoreboard report={data.byGroup} />}
      </CardContent>
    </Card>
  );
}
