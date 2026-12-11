"use client";

import { Fragment, useCallback, useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CopyIconButton } from "@/components/ui/copy-icon-button";
import { Segmented } from "@/components/ui/segmented";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SortHeader } from "@/components/shared/sort-header";
import { formatCount, useAdminPage } from "@/components/admin/shared";
import {
  fetchDbStatementReport,
  type DbStatementRange,
  type DbStatementReport,
  type DbStatementRow,
  type DbStatementSort,
} from "@/lib/api";
import { describeStatement } from "@/lib/db-statement-label";
import { cn } from "@/lib/utils";

/**
 * HQ Sức khỏe — thẻ "Câu lệnh đọc đĩa nhiều nhất" (lát 4.0, 11/12/2026 —
 * docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.3, docs/HQ-SUC-KHOE.md).
 *
 * Worker chụp chênh thống kê câu lệnh của Postgres mỗi giờ; thẻ này chỉ đọc bảng mẫu đó. Dùng để trả
 * lời "giờ vừa rồi / giờ đỉnh, câu nào ăn đĩa" mà không phải mở SQL Editor đo tay. Chỉ là thước đo:
 * không có mức đỏ / vàng, không nút nào đổi cấu hình.
 */

const TZ = "Asia/Ho_Chi_Minh";

const num = (n: number, digits = 0) =>
  n.toLocaleString("vi-VN", { minimumFractionDigits: digits, maximumFractionDigits: digits });

function fmtRead(mb: number): string {
  if (mb <= 0) return "0";
  if (mb >= 1000) return `${num(mb / 1024, 1)} GB`;
  return `${num(mb, mb < 100 ? 1 : 0)} MB`;
}

function fmtPerCall(mb: number): string {
  if (mb <= 0) return "0";
  if (mb < 0.01) return "< 0,01 MB";
  return `${num(mb, mb < 10 ? 2 : 1)} MB`;
}

function fmtDuration(sec: number): string {
  if (sec < 60) return `${num(sec, 1)} giây`;
  if (sec < 3600) return `${num(sec / 60, 1)} phút`;
  return `${num(sec / 3600, 1)} giờ`;
}

function fmtAvg(ms: number): string {
  if (ms < 1) return "< 1 ms";
  if (ms < 1000) return `${num(ms)} ms`;
  return `${num(ms / 1000, 1)} giây`;
}

const hourOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ });
/** "11/12" — ghép tay vì toLocaleDateString("vi-VN") chỉ có ngày + tháng thì ra "11-12". */
function dayOf(iso: string): string {
  const parts = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", timeZone: TZ }).formatToParts(new Date(iso));
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("day")}/${pick("month")}`;
}

/** "21:00–22:00 ngày 11/12" cho một giờ; "22:00 10/12 → 22:00 11/12" cho khoảng dài. */
function spanText(r: DbStatementReport): string {
  if (!r.from || !r.to) return "";
  if (r.hours === 1) return `${hourOf(r.from)}–${hourOf(r.to)} ngày ${dayOf(r.from)} · đo ${num(r.windowSec / 60)} phút`;
  return `${hourOf(r.from)} ${dayOf(r.from)} → ${hourOf(r.to)} ${dayOf(r.to)} · ${num(r.hours)} giờ có mẫu`;
}

const oneLine = (sql: string) => sql.replace(/\s+/g, " ").trim();

function StatementRow(props: {
  row: DbStatementRow;
  rank: number;
  sort: DbStatementSort;
  totalHours: number;
  open: boolean;
  onToggle: () => void;
}) {
  const { row, open } = props;
  const label = describeStatement(row.sample);
  const num_ = "px-3 text-right tabular-nums";
  return (
    <Fragment>
      <TableRow className="cursor-pointer" onClick={props.onToggle}>
        <TableCell className="w-8 pr-0 pl-3 text-slate-500 tabular-nums">{props.rank}</TableCell>
        {/* w-full + max-w-0: cột này nhận hết phần bề ngang còn lại và chữ dài tự cắt một dòng; bấm dòng để xem đủ. */}
        <TableCell className="w-full max-w-0 min-w-[15rem] px-3">
          <button
            type="button"
            aria-expanded={open}
            className="flex w-full min-w-0 items-start gap-1.5 text-left"
            onClick={(e) => {
              e.stopPropagation();
              props.onToggle();
            }}
          >
            {open ? (
              <ChevronDown className="mt-0.5 size-4 shrink-0 text-slate-500" />
            ) : (
              <ChevronRight className="mt-0.5 size-4 shrink-0 text-slate-500" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block whitespace-normal">{label.title}</span>
              <span className="block truncate font-mono text-xs text-slate-500">{oneLine(row.sample)}</span>
              {props.totalHours > 1 && (
                <span className="block text-xs text-slate-500">
                  Lọt nhóm đầu {num(row.hours)} / {num(props.totalHours)} giờ
                </span>
              )}
            </span>
          </button>
        </TableCell>
        <TableCell className={cn(num_, props.sort === "read" && "font-semibold")}>{fmtRead(row.readMb)}</TableCell>
        <TableCell className={num_}>{formatCount(row.calls)}</TableCell>
        <TableCell className={cn(num_, "text-slate-700")}>{fmtPerCall(row.mbPerCall)}</TableCell>
        <TableCell className={cn(num_, props.sort === "time" && "font-semibold")}>{fmtDuration(row.execSec)}</TableCell>
        <TableCell className={cn(num_, "text-slate-700")}>{fmtAvg(row.avgMs)}</TableCell>
        <TableCell className={cn(num_, "text-slate-700")}>
          {num(props.sort === "time" ? row.timeShare : row.readShare, 1)} %
        </TableCell>
      </TableRow>
      {open && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={8} className="bg-slate-50/60 px-3 whitespace-normal">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 space-y-1.5">
                {label.origin && (
                  <p className="text-xs text-slate-500">
                    Nơi gọi: <span className="font-mono">{label.origin}</span>
                  </p>
                )}
                {/* overflow-wrap:anywhere — chuỗi dài không dấu cách cũng phải gãy dòng; break-words không hạ bề rộng tối thiểu của ô nên đẩy cả bảng tràn hộp. */}
                <pre className="font-mono text-xs whitespace-pre-wrap text-slate-700 [overflow-wrap:anywhere]">{row.sample}</pre>
                {row.sample.length >= 600 && <p className="text-xs text-slate-500">Chỉ giữ 600 ký tự đầu của câu lệnh.</p>}
              </div>
              <CopyIconButton value={row.sample} what="câu lệnh" className="size-7" iconClassName="size-3.5" />
            </div>
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

export function DbStatementCard() {
  const [range, setRange] = useState<DbStatementRange>("last");
  const [sort, setSort] = useState<DbStatementSort>("read");
  const [openShape, setOpenShape] = useState<string | null>(null);
  const fetcher = useCallback(() => fetchDbStatementReport(range, sort), [range, sort]);
  const { data, loading, denied, error } = useAdminPage<DbStatementReport>(fetcher);

  if (denied) return null;
  // Đang nạp khoảng khác thì vẫn giữ bảng cũ (mờ đi) — không nháy trắng.
  const stale = loading && data != null && (data.range !== range || data.sort !== sort);
  const sortState = { key: sort, dir: "desc" as const };
  const perSec = data && data.windowSec > 0 ? data.totalReadMb / data.windowSec : 0;

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-base">
              Câu lệnh đọc đĩa nhiều nhất
              {loading && <Loader2 className="size-4 animate-spin text-slate-500" />}
            </CardTitle>
            <CardDescription>
              {data?.from
                ? spanText(data)
                : "Máy đo chụp thống kê câu lệnh của database mỗi giờ để biết câu nào đang chiếm đĩa."}
            </CardDescription>
          </div>
          <Segmented<DbStatementRange>
            ariaLabel="Khoảng thời gian"
            value={range}
            onChange={(k) => {
              setRange(k);
              setOpenShape(null);
            }}
            items={[
              { key: "last", label: "Giờ gần nhất" },
              { key: "peak", label: data?.peak ? `Giờ nặng nhất (${hourOf(data.peak.bucketStart)})` : "Giờ nặng nhất" },
              { key: "24h", label: "24 giờ" },
              { key: "7d", label: "7 ngày" },
            ]}
          />
        </div>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="py-4 text-sm text-amber-700">{error}</p>
        ) : !data ? (
          <p className="py-4 text-sm text-muted-foreground">Đang tải…</p>
        ) : data.rows.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            {data.baselineAt
              ? `Chưa có mẫu trong khoảng này. Máy đo đã đặt mốc lúc ${hourOf(data.baselineAt)} ngày ${dayOf(data.baselineAt)}; mẫu của một giờ có sau khi giờ đó kết thúc.`
              : "Chưa có số — máy đo đặt mốc 2 phút sau khi worker khởi động, mẫu đầu tiên có sau đầu giờ kế tiếp."}
          </p>
        ) : (
          <div className={cn("transition-opacity", stale && "opacity-50")}>
            <p className="mb-3 text-sm text-slate-700 tabular-nums">
              Cả database đọc đĩa <b className="font-semibold text-slate-900">{fmtRead(data.totalReadMb)}</b>
              {perSec > 0 && <> (≈ {num(perSec, perSec < 10 ? 1 : 0)} MB mỗi giây)</>} · {formatCount(data.totalCalls)} lượt
              gọi · tổng thời gian chạy {fmtDuration(data.totalExecSec)}
            </p>
            <Table className="min-w-[50rem]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-8 pr-0 pl-3">#</TableHead>
                  <TableHead className="px-3">Câu lệnh</TableHead>
                  <TableHead className="px-3 text-right">
                    <SortHeader label="Đọc đĩa" sortKey="read" sort={sortState} onSort={(s) => setSort(s.key)} align="right" />
                  </TableHead>
                  <TableHead className="px-3 text-right">Số lượt</TableHead>
                  <TableHead className="px-3 text-right">Đọc mỗi lượt</TableHead>
                  <TableHead className="px-3 text-right">
                    <SortHeader
                      label="Thời gian chạy"
                      sortKey="time"
                      sort={sortState}
                      onSort={(s) => setSort(s.key)}
                      align="right"
                    />
                  </TableHead>
                  <TableHead className="px-3 text-right">Chạy mỗi lượt</TableHead>
                  <TableHead className="px-3 text-right">{sort === "time" ? "% thời gian" : "% đọc đĩa"}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((row, i) => (
                  <StatementRow
                    key={row.shape}
                    row={row}
                    rank={i + 1}
                    sort={data.sort}
                    totalHours={data.hours}
                    open={openShape === row.shape}
                    onToggle={() => setOpenShape(openShape === row.shape ? null : row.shape)}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          “Đọc đĩa” = phần dữ liệu Postgres phải lấy từ ngoài bộ nhớ đệm của nó; một phần có thể hệ điều hành đã giữ sẵn
          trong RAM, nên đây là mức trần của lượng đọc đĩa thật. Mỗi giờ chỉ lưu nhóm câu đứng đầu (20 câu đọc đĩa nhiều
          nhất + 10 câu chạy lâu nhất), giữ 14 ngày; ở khoảng 24 giờ / 7 ngày, số của một câu chỉ cộng những giờ nó lọt
          nhóm đầu, còn dòng tổng thì tính đủ. Tên việc là đoán từ chữ của câu lệnh — bấm vào dòng để xem câu đầy đủ.
          {data?.baselineAt && ` Lần chụp gần nhất: ${hourOf(data.baselineAt)} ngày ${dayOf(data.baselineAt)}.`}
        </p>
      </CardContent>
    </Card>
  );
}
