"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, BookOpenText, FileSpreadsheet, Loader2, Printer } from "lucide-react";

import { HintIcon } from "@/components/finance/hint-icon";
import { PNL_STICKY_HEAD, PNL_TABLE_SCROLLER } from "@/components/finance/realized-pnl/cells";
import { AccountingPeriodPicker } from "@/components/shared/accounting-period-picker";
import { useChannelFilterLabel } from "@/components/shared/channel-filter";
import { SortHeader, type SortState } from "@/components/shared/sort-header";
import { TablePager, useStoredPageSize } from "@/components/shared/table-pager";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Money } from "@/components/ui/money";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  ApiError,
  fetchRevenueBook,
  type ChannelFilterQuery,
  type RevenueBookResponse,
  type RevenueBookRowDTO,
} from "@/lib/api";
import { currentMonthPeriod, formatPeriodLabel } from "@/lib/accounting-period";
import { CHANNEL_META } from "@/lib/channel-meta";
import type { DateRange } from "@/lib/date-range";
import { formatNumber } from "@/lib/format";
import { sliceForPage } from "@/lib/paging";
import {
  dayLabel,
  EMPTY_BOOK_HEADER,
  exportRevenueBookToExcel,
  printRevenueBook,
  type RevenueBookHeader,
} from "@/lib/revenue-book-export";
import { TABLE_HEAD_EMPHASIS, TEXT_CARD_TITLE, TEXT_HERO_NUMBER, TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * SỔ DOANH THU (14/12/2026) — tab thứ hai của trang Lịch sử & Báo cáo thuế.
 *
 * Khách là hộ / cá nhân kinh doanh muốn bỏ sổ doanh thu viết tay (mẫu S1a-HKD,
 * Thông tư 152/2025/TT-BTC). Màn này bày doanh thu ghi sổ theo NGÀY × GIAN trong
 * kỳ và bộ lọc sàn / gian đang chọn, rồi xuất đúng các dòng đó ra Excel hoặc tờ
 * in / PDF theo mẫu (lib/revenue-book-export.ts). Số cùng nguồn với tab Kê khai
 * thuế: tổng sổ của một quý = số kê khai của quý đó.
 */

/** Ô của bảng sổ: đệm ngang hẹp hơn mặc định để 8 cột vừa màn 1280 không phải cuộn ngang. */
const TD = "px-2 py-3 first:pl-4 last:pr-4";
const TH = cn(TD, "bg-slate-50");
const NUM = cn(TD, "text-right tabular-nums");

/** Tên gian chỉ là tên sàn viết lại ("Tiktok", "Shopee") thì không in lặp sau tên sàn. */
function hasOwnShopName(r: Pick<RevenueBookRowDTO, "channelName" | "shopName">): boolean {
  const shop = r.shopName.trim().toLowerCase();
  return !!shop && shop !== r.channelName.toLowerCase() && shop !== (CHANNEL_META[r.channelName]?.label ?? "").toLowerCase();
}

const HEADER_STORAGE_KEY = "hubsell.revenueBook.header";
const PAGE_SIZE_KEY = "hubsell.revenueBook.pageSize";

type SortKey = "day" | "taxableRevenue";

function readStoredHeader(): Partial<RevenueBookHeader> {
  try {
    const raw = localStorage.getItem(HEADER_STORAGE_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" ? (v as Partial<RevenueBookHeader>) : {};
  } catch {
    return {};
  }
}

export function RevenueBookCard({ channel }: { channel?: ChannelFilterQuery }) {
  const [range, setRange] = useState<DateRange>(() => currentMonthPeriod());
  const [data, setData] = useState<RevenueBookResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<SortState<SortKey>>({ key: "day", dir: "asc" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useStoredPageSize(PAGE_SIZE_KEY);

  const channelName = channel?.channelName ?? "";
  const channelId = channel?.channelId ?? "";

  const load = useCallback(
    async (r: DateRange) => {
      setLoading(true);
      try {
        setData(await fetchRevenueBook(r, { channelName, channelId }));
        setPage(1);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) {
          toast.error(err instanceof ApiError && err.message ? err.message : "Không tải được sổ doanh thu");
        }
      } finally {
        setLoading(false);
      }
    },
    [channelName, channelId]
  );

  useEffect(() => {
    void load(range);
  }, [load, range]);

  // Tên phạm vi đang lọc — in vào tên tệp và ghi chú của sổ (tờ giấy không có thanh lọc).
  const filterLabel = useChannelFilterLabel({ channelName, channelId });

  const periodLabel = formatPeriodLabel(range);
  const rows = data?.rows;
  const sorted = useMemo(() => {
    const list = [...(rows ?? [])];
    const dir = sort.dir === "asc" ? 1 : -1;
    list.sort((a, b) =>
      sort.key === "day"
        ? dir * a.day.localeCompare(b.day) || a.channelId.localeCompare(b.channelId)
        : dir * (a.taxableRevenue - b.taxableRevenue) || a.day.localeCompare(b.day)
    );
    return list;
  }, [rows, sort]);
  const paged = sliceForPage(sorted, page, pageSize);
  const total = data?.total;
  const dayCount = useMemo(() => new Set((rows ?? []).map((r) => r.day)).size, [rows]);
  const overThreshold = !!data && data.annual.taxableRevenueToDate > data.annual.threshold;

  // ---- Hộp xuất sổ: điền đầu sổ một lần, trình duyệt nhớ cho lần sau ----
  const [exportOpen, setExportOpen] = useState(false);
  const [header, setHeader] = useState<RevenueBookHeader>(EMPTY_BOOK_HEADER);
  const openExport = () => {
    const stored = readStoredHeader();
    setHeader({
      businessName: stored.businessName ?? data?.seller.name ?? "",
      address: stored.address ?? data?.seller.address ?? "",
      taxCode: stored.taxCode ?? data?.seller.taxCode ?? "",
      location: stored.location ?? "",
      representative: stored.representative ?? "",
    });
    setExportOpen(true);
  };
  const rememberHeader = () => {
    try {
      localStorage.setItem(HEADER_STORAGE_KEY, JSON.stringify(header));
    } catch {
      // Trình duyệt chặn lưu → lần sau điền lại, không ảnh hưởng tệp đang xuất.
    }
  };
  const handleExcel = () => {
    if (!data) return;
    rememberHeader();
    exportRevenueBookToExcel(data, header, periodLabel, filterLabel);
    toast.success(`Đã tải sổ doanh thu ${periodLabel} (${formatNumber(data.rows.length)} dòng).`);
    setExportOpen(false);
  };
  const handlePrint = () => {
    if (!data) return;
    rememberHeader();
    printRevenueBook(data, header, periodLabel);
    setExportOpen(false);
  };
  const field = (key: keyof RevenueBookHeader, label: string, placeholder: string) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`rb-${key}`}>{label}</Label>
      <Input
        id={`rb-${key}`}
        value={header[key]}
        placeholder={placeholder}
        onChange={(e) => setHeader((h) => ({ ...h, [key]: e.target.value }))}
      />
    </div>
  );

  const hasRows = (rows?.length ?? 0) > 0;

  return (
    <Card className="overflow-visible border-t-4 border-t-emerald-600 shadow-sm">
      <CardContent className="pt-4 pb-4">
        {/* ===== Tiêu đề + chọn kỳ + xuất sổ ===== */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <BookOpenText className="size-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">Sổ doanh thu bán hàng</h3>
            <HintIcon
              hint={
                <>
                  Thay cho sổ doanh thu viết tay của hộ, cá nhân kinh doanh: <b>mẫu số S1a-HKD</b> theo Thông tư
                  152/2025/TT-BTC. Mỗi ngày một dòng cho từng gian hàng. Số tiền ghi sổ = tiền hàng − giảm giá
                  của người bán − hàng trả lại; không trừ phí sàn, phí vận chuyển.
                </>
              }
            />
            <span className={TEXT_SUB}>{filterLabel}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AccountingPeriodPicker value={range} onChange={setRange} />
            <Button
              size="sm"
              disabled={!data || loading || !hasRows}
              onClick={openExport}
              title="Xuất sổ theo mẫu S1a-HKD: tệp Excel, hoặc in giấy / lưu PDF"
            >
              <FileSpreadsheet className="size-3.5" />
              Xuất sổ
            </Button>
          </div>
        </div>

        {loading && !data ? (
          <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Đang lập sổ…
          </div>
        ) : data && total ? (
          <>
            {/* ===== 3 số chính ===== */}
            <div className={cn("mt-4 grid gap-4 sm:grid-cols-3", loading && "opacity-60")}>
              <div>
                <p className={TEXT_CARD_TITLE}>Doanh thu ghi sổ {periodLabel.toLowerCase()}</p>
                <p className={cn(TEXT_HERO_NUMBER, "mt-1")}>
                  <Money value={total.taxableRevenue} />
                </p>
                <p className={TEXT_SUB}>
                  tiền hàng <Money value={total.grossRevenue} /> − giảm giá <Money value={total.sellerVoucher} /> −
                  hoàn <Money value={total.refundedAmount} />
                </p>
              </div>
              <div>
                <p className={TEXT_CARD_TITLE}>Số đơn đã ghi sổ</p>
                <p className={cn(TEXT_HERO_NUMBER, "mt-1")}>{formatNumber(total.orderCount)}</p>
                <p className={TEXT_SUB}>
                  {formatNumber(dayCount)} ngày có doanh thu · {formatNumber(data.rows.length)} dòng sổ
                </p>
              </div>
              <div>
                <p className={TEXT_CARD_TITLE}>Sàn đã khấu trừ thuế nộp thay</p>
                <p className={cn(TEXT_HERO_NUMBER, "mt-1")}>
                  <Money value={total.taxWithheldActual} />
                </p>
                <p className={cn(TEXT_SUB, total.unsettledCount > 0 && "text-amber-700")}>
                  {total.unsettledCount > 0
                    ? `${formatNumber(total.unsettledCount)} đơn sàn chưa đối soát, số khấu trừ chưa chốt`
                    : "số thật của các đơn đã đối soát"}
                </p>
              </div>
            </div>

            {/* Mẫu S1a chỉ dành cho hộ từ ngưỡng trở xuống — vượt thì nhắc, không khóa. */}
            {overThreshold ? (
              <div className="mt-4 flex gap-2 rounded-lg border border-amber-300 bg-amber-50/70 px-4 py-3 text-sm text-slate-900">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <div>
                  <p>
                    Doanh thu năm {data.annual.year} qua Hubsell đã là{" "}
                    <b className="tabular-nums">
                      <Money value={data.annual.taxableRevenueToDate} />
                    </b>
                    , vượt ngưỡng <Money value={data.annual.threshold} />.
                  </p>
                  <p className={cn(TEXT_SUB, "mt-1")}>
                    Mẫu S1a-HKD dành cho hộ không chịu thuế GTGT, không phải nộp thuế TNCN. Hộ nộp thuế theo tỷ lệ %
                    trên doanh thu dùng mẫu S2a-HKD, Hubsell chưa xuất mẫu này. Anh/chị vẫn xuất được sổ bên dưới để
                    đối chiếu.
                  </p>
                </div>
              </div>
            ) : null}

            {/* ===== Bảng theo ngày × gian ===== */}
            {!hasRows ? (
              <p className={cn(TEXT_SUB, "mt-4")}>
                {periodLabel} chưa có đơn nào được ghi sổ trong phạm vi đang lọc
                {data.basis === "delivered" ? " (sổ chỉ ghi đơn đã giao thành công)" : " (đã loại đơn hủy)"}.
              </p>
            ) : (
              <>
                <div className={cn("mt-4 rounded-lg border", PNL_TABLE_SCROLLER, loading && "opacity-60")}>
                  {/* Chỉ hộp ngoài được cuộn (cả hai chiều) — khung cuộn riêng của <Table> mà còn thì tiêu đề không bám. */}
                  <Table containerClassName="overflow-visible">
                    <TableHeader className={cn(TABLE_HEAD_EMPHASIS, PNL_STICKY_HEAD)}>
                      <TableRow>
                        <TableHead className={TH}>
                          <SortHeader label="Ngày" sortKey="day" sort={sort} onSort={setSort} firstDir="asc" />
                        </TableHead>
                        <TableHead className={TH}>Sàn · Gian hàng</TableHead>
                        <TableHead className={cn(TH, "text-right")}>Đơn</TableHead>
                        <TableHead className={cn(TH, "text-right")}>Tiền hàng</TableHead>
                        <TableHead className={cn(TH, "text-right")}>Giảm giá NB</TableHead>
                        <TableHead className={cn(TH, "text-right")}>Hoàn trả</TableHead>
                        <TableHead className={cn(TH, "text-right")}>
                          <SortHeader
                            label="Doanh thu ghi sổ"
                            sortKey="taxableRevenue"
                            sort={sort}
                            onSort={setSort}
                            align="right"
                          />
                        </TableHead>
                        <TableHead className={cn(TH, "text-right")}>
                          Sàn đã khấu trừ
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paged.rows.map((r: RevenueBookRowDTO) => (
                        <TableRow key={`${r.day}|${r.channelId}`}>
                          <TableCell className={cn(TD, "tabular-nums")}>{dayLabel(r.day)}</TableCell>
                          {/* Tên gian dài được xuống dòng, không cắt "…" — đây là sổ, phải đọc đủ tên. */}
                          <TableCell className={cn(TD, "min-w-36 whitespace-normal")}>
                            <span className="font-medium">{CHANNEL_META[r.channelName]?.label ?? r.channelName}</span>
                            {hasOwnShopName(r) ? <span className="text-slate-500"> · {r.shopName}</span> : null}
                          </TableCell>
                          <TableCell className={NUM}>{formatNumber(r.orderCount)}</TableCell>
                          <TableCell className={NUM}>
                            <Money value={r.grossRevenue} />
                          </TableCell>
                          <TableCell className={NUM}>
                            <Money value={r.sellerVoucher} />
                          </TableCell>
                          <TableCell className={NUM}>
                            <Money value={r.refundedAmount} />
                          </TableCell>
                          <TableCell className={cn(NUM, "font-semibold")}>
                            <Money value={r.taxableRevenue} />
                          </TableCell>
                          <TableCell className={NUM}>
                            <Money value={r.taxWithheldActual} />
                            {r.unsettledCount > 0 ? (
                              <span
                                className="ml-1 text-xs text-amber-700"
                                title={`${formatNumber(r.unsettledCount)} đơn chưa đối soát, số khấu trừ chưa chốt`}
                              >
                                *
                              </span>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ))}
                      {/* Dòng tổng của CẢ KỲ (không phải của trang đang xem). */}
                      <TableRow className="bg-slate-50/70 font-semibold">
                        <TableCell colSpan={2} className={TD}>
                          Tổng cộng {periodLabel.toLowerCase()}
                        </TableCell>
                        <TableCell className={NUM}>{formatNumber(total.orderCount)}</TableCell>
                        <TableCell className={NUM}>
                          <Money value={total.grossRevenue} />
                        </TableCell>
                        <TableCell className={NUM}>
                          <Money value={total.sellerVoucher} />
                        </TableCell>
                        <TableCell className={NUM}>
                          <Money value={total.refundedAmount} />
                        </TableCell>
                        <TableCell className={NUM}>
                          <Money value={total.taxableRevenue} />
                        </TableCell>
                        <TableCell className={NUM}>
                          <Money value={total.taxWithheldActual} />
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
                <div className="mt-3">
                  <TablePager
                    page={paged.page}
                    pageCount={paged.pageCount}
                    pageSize={pageSize}
                    total={sorted.length}
                    unit="dòng"
                    onPage={setPage}
                    onPageSize={(n) => {
                      setPageSize(n);
                      setPage(1);
                    }}
                  />
                </div>
              </>
            )}

            {data.ledgerPending ? (
              <p className={cn(TEXT_SUB, "mt-2 flex items-center gap-1 text-amber-700")}>
                <AlertTriangle className="size-3.5" />
                {formatNumber(data.ledgerPending)} đơn vừa thay đổi đang được cập nhật vào số liệu. Anh/chị tải lại sau
                ít phút trước khi xuất sổ.
              </p>
            ) : null}
            <p className={cn(TEXT_SUB, "mt-3")}>
              {data.basis === "delivered" ? (
                <>
                  Ngày ghi sổ là <b>ngày sàn báo giao hàng thành công</b> (giờ Việt Nam); đơn chưa giao xong chưa vào
                  sổ.
                </>
              ) : (
                <>
                  Ngày ghi sổ là <b>ngày tạo đơn</b> (giờ Việt Nam), đã loại đơn hủy.
                </>
              )}{" "}
              Khách trả hàng sau khi sổ đã in thì số của ngày đó giảm theo, anh/chị xuất lại sổ của kỳ. Tổng của một
              quý ở đây bằng số ở tab Kê khai thuế của quý đó.
            </p>
            {data.missingDeliveredAt ? (
              <p className={cn(TEXT_SUB, "mt-1 flex items-center gap-1 text-amber-700")}>
                <AlertTriangle className="size-3.5" />
                {formatNumber(data.missingDeliveredAt)} đơn chưa có ngày giao từ sàn nên tạm ghi theo ngày tạo đơn.
              </p>
            ) : null}
          </>
        ) : null}
      </CardContent>

      {/* ===== Hộp xuất sổ theo mẫu S1a-HKD ===== */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 pr-6">
              <BookOpenText className="size-5 shrink-0 text-emerald-600" />
              Xuất sổ doanh thu (mẫu S1a-HKD)
            </DialogTitle>
            <DialogDescription>
              Kỳ <b>{periodLabel}</b> · {filterLabel} · {formatNumber(data?.rows.length ?? 0)} dòng. Thông tin dưới
              đây in ở đầu sổ; ô nào bỏ trống thì sổ để chỗ chấm cho anh/chị ghi tay.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3">
            {field("businessName", "Hộ, cá nhân kinh doanh", "Tên trên giấy đăng ký kinh doanh")}
            {field("address", "Địa chỉ", "Địa chỉ trụ sở hộ kinh doanh")}
            {field("taxCode", "Mã số thuế", "Mã số thuế của hộ, cá nhân kinh doanh")}
            {field("location", "Địa điểm kinh doanh", "Ví dụ: địa chỉ kho, hoặc tên gian hàng trên sàn")}
            {field("representative", "Họ tên người đại diện", "In dưới chỗ ký")}
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" className="h-10 sm:h-8" onClick={handlePrint}>
              <Printer className="size-4" />
              In / Lưu PDF
            </Button>
            <Button className="h-10 sm:h-8" onClick={handleExcel}>
              <FileSpreadsheet className="size-4" />
              Tải Excel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
