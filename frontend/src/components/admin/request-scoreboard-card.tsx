"use client";

import { useCallback } from "react";
import { Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCount, useAdminPage } from "@/components/admin/shared";
import { fetchRequestScoreboard, type RequestScoreboardDay, type RequestScoreboardReport } from "@/lib/api";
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
      </CardContent>
    </Card>
  );
}
