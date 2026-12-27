"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Download, FolderOpen, Loader2, Play } from "lucide-react";

import { PNL_STICKY_HEAD, PNL_TABLE_SCROLLER } from "@/components/finance/realized-pnl/cells";
import { SortHeader, type SortState } from "@/components/shared/sort-header";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PackVideoRow } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import {
  HOLD_REASON_LABEL,
  PACK_VIDEO_EXPIRING_DAYS,
  PACK_VIDEO_ORDER_STATUS_META,
  PACK_VIDEO_STATUS_META,
  daysUntil,
  formatClipDuration,
  formatDateKey,
  isPackVideoPlayable,
  packVideoOrderPath,
} from "@/lib/pack-video";
import { PRODUCT_NAME_CLAMP, TEXT_SUB } from "@/lib/typography";
import { usePackingOnly, usePackVideoCaps, useVideoRematch } from "@/lib/use-feature";
import { cn } from "@/lib/utils";

import {
  ChannelBadge,
  CodeWithCopy,
  MetaBadge,
  VideoProductsCell,
  shopNameOf,
} from "./video-bits";
import { downloadPackVideo } from "./video-download";

export type VideoSortKey = "recordedAt" | "duration";

/**
 * BẢNG VIDEO — một dòng = một video (tab Video đóng hàng; tab Thống kê dùng lại cho danh
 * sách video dài nhất với `compact`).
 *
 * Bảng nằm trong hộp cuộn, tiêu đề cột bám đỉnh (khẩu vị bảng số liệu 17/09). Sắp xếp ngay
 * tại tiêu đề cột "Quay lúc" / "Thời lượng" — xếp trong các video ĐANG HIỆN trên trang này
 * (máy chủ trả theo trang, mới nhất trước); danh sách video dài nhất cả kỳ nằm ở tab Thống kê.
 *
 * CỘT THEO DỮ LIỆU ĐANG HIỆN (27/12/2026, anh Trung soi bảng của tài khoản Hubsell Packing và của tài khoản vừa mở
 * Hubsell): cột nào cả trang không có gì để ghi thì KHÔNG vẽ — cùng luật với cột "Giữ tới" từ 18/11/2026.
 *   · "Sản phẩm" và "Đơn" chỉ hiện khi trang có ít nhất một video ĐÃ gắn đơn. Tài khoản chỉ quay video (không có đơn)
 *     và tài khoản vừa mở Hubsell chưa nối gian vì thế thấy bảng gọn; đơn về tới đâu cột hiện tới đó.
 *   · Không có cột "Đơn" thì nhãn tệp ("Chờ tải lên"…) nằm ngay dưới mã vận đơn.
 * MÃ VẬN ĐƠN dài (tới 35 ký tự, hãng ngoài sàn) luôn XUỐNG DÒNG, không cắt "…" và không đẩy cột cuối ra ngoài bảng.
 *
 * BA CỠ MÀN (đo bằng dữ liệu rộng nhất, 27/12/2026 — thanh bên chiếm ~337 px nên màn 1280 chỉ còn 928 px cho bảng):
 *   · từ 1700 px: đủ chín cột như bản anh Trung chốt (chín cột với dữ liệu rộng nhất cần 1.362 px, tức màn ≥ 1700).
 *   · 1280 → 1699 px: bảng có Sản phẩm thì GẤP hai cột — "Người quay" xuống dưới giờ quay, nhãn "Đơn" xuống dưới mã đơn —
 *     để "Giữ tới" và nút Tải về luôn nằm trong màn, không phải cuộn ngang. Bảng không có Sản phẩm thì đủ chỗ, không gấp.
 *   · dưới 1280 px: DANH SÁCH THẺ (VideoCard) — đủ mọi thông tin và nút, xếp dọc.
 */
export function VideoTable({
  rows,
  onPlay,
  compact = false,
  showKind = false,
  initialSort = { key: "recordedAt", dir: "desc" },
}: {
  rows: PackVideoRow[];
  /** Mở hộp xem nhanh một video. */
  onPlay: (video: PackVideoRow) => void;
  /** true = bỏ cột Sản phẩm và không giới hạn chiều cao (bảng ngắn trong tab Thống kê). */
  compact?: boolean;
  /** Danh sách đang trộn video đóng và video khui (tài khoản Hubsell Packing tìm theo mã) → gắn nhãn loại cho từng dòng. */
  showKind?: boolean;
  /** Chiều xếp lúc mở bảng; mặc định mới quay trước. */
  initialSort?: SortState<VideoSortKey>;
}) {
  const [sort, setSort] = React.useState<SortState<VideoSortKey>>(initialSort);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  // Nhân viên xem được, không tải về (anh Trung 24/11/2026) — máy chủ cũng chặn download=1.
  const { manage } = usePackVideoCaps();
  // Tài khoản Hubsell Packing (lib/packing.ts): video lưu theo mã vận đơn, không có đơn → không nói gì về "khớp đơn".
  const packingOnly = usePackingOnly();
  // Tài khoản vừa mở Hubsell từ Packing (lát 2): video cũ ĐANG được gắn dần vào đơn → "chưa khớp" lúc này là chuyện
  // bình thường, không phải cảnh báo.
  const rematching = useVideoRematch();

  const anyOrder = React.useMemo(() => rows.some((r) => r.orderId !== null), [rows]);
  const showProducts = !compact && anyOrder;
  const showOrder = anyOrder;
  const showRetention = React.useMemo(() => rows.some((r) => r.deleteAfter !== null || r.holdReason !== null), [rows]);

  const sorted = React.useMemo(() => {
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) =>
      sort.key === "duration"
        ? (a.durationSec - b.durationSec) * sign
        : (new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()) * sign
    );
  }, [rows, sort]);

  async function handleDownload(video: PackVideoRow) {
    setDownloadingId(video.id);
    await downloadPackVideo(video.id);
    setDownloadingId(null);
  }

  // Bảng đủ cột (có Sản phẩm) thì gấp "Người quay" + "Đơn" ở màn dưới 1700 px; lớp ẩn / hiện đi theo cặp.
  const fold = showProducts;
  const FOLD_COL = fold ? "hidden min-[1700px]:table-cell" : undefined;
  const ctx: RowCtx = { packingOnly, rematching, showKind, showOrder, fold, manage, downloadingId, onPlay, onDownload: handleDownload };

  return (
    <>
      {/* ===== DƯỚI 1280 px: danh sách thẻ ===== */}
      <ul className="divide-y xl:hidden">
        {sorted.map((v) => (
          <VideoCard key={v.id} video={v} ctx={ctx} />
        ))}
      </ul>

      {/* ===== TỪ 1280 px: bảng ===== */}
      <Table
        containerClassName={cn("hidden xl:block", !compact && PNL_TABLE_SCROLLER)}
        className={showOrder ? "min-w-[52rem]" : "min-w-[42rem]"}
      >
        <TableHeader className={cn(PNL_STICKY_HEAD, "bg-card")}>
          <TableRow>
            <TableHead className="w-12 pr-0" aria-label="Xem nhanh" />
            <TableHead>Mã vận đơn</TableHead>
            {showProducts && <TableHead>Sản phẩm</TableHead>}
            <TableHead aria-sort={sort.key === "recordedAt" ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
              <SortHeader
                label="Quay lúc"
                sortKey="recordedAt"
                sort={sort}
                onSort={setSort}
                title="Xếp các video đang hiện trên trang này theo giờ quay"
              />
            </TableHead>
            <TableHead className={FOLD_COL}>Người quay</TableHead>
            <TableHead aria-sort={sort.key === "duration" ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
              <SortHeader
                label="Thời lượng"
                sortKey="duration"
                sort={sort}
                onSort={setSort}
                title="Xếp các video đang hiện trên trang này theo thời lượng — video dài nhất cả kỳ xem ở tab Thống kê"
              />
            </TableHead>
            {showOrder && <TableHead className={FOLD_COL}>Đơn</TableHead>}
            {showRetention && <TableHead>Giữ tới</TableHead>}
            <TableHead className="text-right">Thao tác</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((v, index) => (
            <TableRow key={v.id} className={cn(index % 2 === 1 && "bg-muted/40")}>
              <TableCell className="w-12 pr-0">
                <PlayButton video={v} onPlay={onPlay} />
              </TableCell>

              {/* Ô có bề ngang tối đa + mã tự xuống dòng: mã dài không đẩy "Giữ tới" / "Thao tác" ra ngoài bảng. */}
              <TableCell className="min-w-44 max-w-64 whitespace-normal 2xl:max-w-80">
                <CodeBlock video={v} ctx={ctx} />
              </TableCell>

              {showProducts && (
                <TableCell className="w-44 max-w-44 whitespace-normal 2xl:w-56 2xl:max-w-56">
                  <VideoProductsCell items={v.order?.items ?? []} />
                </TableCell>
              )}

              <TableCell>
                <span className="tabular-nums">{formatDateTime(v.recordedAt)}</span>
                {fold && (
                  <p className={cn(TEXT_SUB, "mt-0.5 max-w-32 truncate min-[1700px]:hidden")} title={[v.recordedByName, v.deviceName].filter(Boolean).join(" · ")}>
                    {v.recordedByName ?? "—"}
                  </p>
                )}
              </TableCell>

              {/* Cột riêng (anh Trung 16/11: "thêm cột người quay để seller dễ thống kê"). Bảng không có cột Sản phẩm thì
                  còn chỗ → cho tên dài hơn trước khi cắt. */}
              <TableCell className={FOLD_COL}>
                <RecorderBlock video={v} className={showProducts ? "max-w-28 2xl:max-w-40" : "max-w-40 min-[1440px]:max-w-56 2xl:max-w-72"} />
              </TableCell>

              <TableCell>
                <DurationValue video={v} />
              </TableCell>

              {showOrder && (
                <TableCell className={FOLD_COL}>
                  {v.order ? (
                    <OrderBadges video={v} className="flex-col items-start" />
                  ) : (
                    !PACK_VIDEO_STATUS_META[v.status] && <span className={TEXT_SUB}>—</span>
                  )}
                  <MetaBadgeLine video={v} />
                </TableCell>
              )}

              {showRetention && (
                <TableCell>
                  <RetentionCell video={v} />
                </TableCell>
              )}

              <TableCell className="text-right">
                <RowActions video={v} ctx={ctx} className="justify-end" labelClassName="hidden 2xl:inline" />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

/** Thứ mọi dòng (bảng lẫn thẻ) cần biết về trang đang vẽ. */
interface RowCtx {
  packingOnly: boolean;
  rematching: boolean;
  showKind: boolean;
  /** Bảng đang có cột "Đơn" — không có thì nhãn tệp nằm dưới mã vận đơn. */
  showOrder: boolean;
  /** Cột "Đơn" bị gấp ở màn dưới 1700 px → nhãn đơn + nhãn tệp hiện thêm dưới mã vận đơn ở cỡ màn đó. */
  fold: boolean;
  manage: boolean;
  downloadingId: string | null;
  onPlay: (video: PackVideoRow) => void;
  onDownload: (video: PackVideoRow) => void;
}

/** Nút phát kiểu YouTube (anh Trung 18/11): khối bo góc xanh thương hiệu, tam giác trắng. Chưa xem được → xám. */
function PlayButton({ video, onPlay }: { video: PackVideoRow; onPlay: (video: PackVideoRow) => void }) {
  const playable = isPackVideoPlayable(video.status);
  return (
    <button
      type="button"
      disabled={!playable}
      onClick={() => onPlay(video)}
      aria-label={`Xem nhanh video ${video.trackingCode}`}
      title={playable ? "Xem nhanh" : (PACK_VIDEO_STATUS_META[video.status]?.label ?? "Chưa xem được")}
      // Không theo --primary (đổi theo theme, mặc định đen).
      className="flex h-7 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-white shadow-sm transition-colors hover:bg-emerald-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
    >
      <Play className="size-3.5 translate-x-px fill-current" />
    </button>
  );
}

const KIND_BADGE: Record<PackVideoRow["kind"], { label: string; className: string }> = {
  PACK: { label: "Đóng hàng", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  UNBOX: { label: "Khui hàng hoàn", className: "border-violet-200 bg-violet-50 text-violet-700" },
};

/** Mã vận đơn + những gì đi kèm nó: sàn / mã đơn / gian khi đã gắn đơn, lời nhắn khi chưa, nhãn loại, nhãn tệp. */
function CodeBlock({ video: v, ctx }: { video: PackVideoRow; ctx: RowCtx }) {
  const shop = shopNameOf(v.channelPlatform, v.shopName);
  const fileBadge = !ctx.showOrder && PACK_VIDEO_STATUS_META[v.status];
  return (
    <>
      <CodeWithCopy value={v.trackingCode} what="mã vận đơn" strong wrap />
      {v.orderId ? (
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          <ChannelBadge platform={v.channelPlatform} />
          <span className={cn(TEXT_SUB, "break-all font-mono")}>{v.orderCode}</span>
          {shop && (
            <span className={cn(TEXT_SUB, "max-w-28 truncate 2xl:max-w-40")} title={shop}>
              · {shop}
            </span>
          )}
        </div>
      ) : ctx.packingOnly ? null : ctx.rematching ? (
        <p className={cn(TEXT_SUB, "mt-1")} title="Video quay trước khi mở Hubsell tự được gắn vào đơn khi đơn về từ gian đã nối">
          Đang chờ đơn về
        </p>
      ) : (
        <p className={cn(TEXT_SUB, "mt-1 text-amber-700")}>Chưa khớp đơn</p>
      )}
      {(ctx.showKind || fileBadge) && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {ctx.showKind && <MetaBadge meta={KIND_BADGE[v.kind]} />}
          {fileBadge && <MetaBadge meta={fileBadge} />}
        </div>
      )}
      {ctx.showOrder && ctx.fold && (v.order || PACK_VIDEO_STATUS_META[v.status]) && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 min-[1700px]:hidden">
          <OrderBadges video={v} className="contents" />
          <MetaBadge meta={PACK_VIDEO_STATUS_META[v.status]} />
        </div>
      )}
    </>
  );
}

function RecorderBlock({ video: v, className }: { video: PackVideoRow; className?: string }) {
  return (
    <>
      <p className={cn("truncate", className)} title={v.recordedByName ?? undefined}>
        {v.recordedByName ?? "—"}
      </p>
      {v.deviceName && (
        <p className={cn(TEXT_SUB, "truncate", className)} title={v.deviceName}>
          {v.deviceName}
        </p>
      )}
    </>
  );
}

function DurationValue({ video: v }: { video: PackVideoRow }) {
  return (
    <span className="inline-flex items-center gap-1 font-semibold tabular-nums">
      {formatClipDuration(v.durationSec)}
      {v.durationFlag && (
        <span
          className="text-amber-600"
          title={"Thời lượng app báo lệch so với cỡ tệp thật.\n• Hệ thống mới chỉ gắn cờ, chưa trừ giờ.\n• Mở video xem thử để kiểm tra."}
        >
          <AlertTriangle className="size-3.5" aria-label="Thời lượng cần kiểm tra" />
        </span>
      )}
    </span>
  );
}

/** Nhãn trạng thái đơn + "Có hoàn". Chỉ gọi khi video đã gắn đơn. */
function OrderBadges({ video: v, className }: { video: PackVideoRow; className?: string }) {
  if (!v.order) return null;
  return (
    <div className={cn("flex gap-1", className)}>
      <MetaBadge meta={PACK_VIDEO_ORDER_STATUS_META[v.order.shippingStatus]} />
      {v.order.hasReturn && (
        <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
          Có hoàn
        </span>
      )}
    </div>
  );
}

function RowActions({
  video: v,
  ctx,
  className,
  labelClassName,
}: {
  video: PackVideoRow;
  ctx: RowCtx;
  className?: string;
  /** Lớp của chữ trên nút: bảng giấu chữ ở màn hẹp, thẻ luôn hiện. */
  labelClassName?: string;
}) {
  const playable = isPackVideoPlayable(v.status);
  const busy = ctx.downloadingId === v.id;
  if (!v.orderId && !ctx.manage) return null;
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      {v.orderId && (
        <Link
          href={packVideoOrderPath(v.orderId)}
          className={buttonVariants({ variant: "outline", size: "sm" })}
          title="Mở hồ sơ video của đơn này"
          aria-label={`Mở hồ sơ video của đơn ${v.orderCode ?? v.trackingCode}`}
        >
          <FolderOpen className="size-3.5" />
          <span className={labelClassName}>Hồ sơ</span>
        </Link>
      )}
      {ctx.manage && (
        <Button
          variant="outline"
          size="sm"
          disabled={!playable || busy}
          onClick={() => void ctx.onDownload(v)}
          title="Tải video về máy"
          aria-label={`Tải video ${v.trackingCode} về máy`}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Download className="size-3.5" />}
          <span className={labelClassName}>Tải về</span>
        </Button>
      )}
    </div>
  );
}

/**
 * MỘT VIDEO TRÊN ĐIỆN THOẠI (dưới 768 px). Cùng dữ liệu, cùng nút với một dòng bảng; xếp dọc để không phải vuốt ngang:
 * nút phát + mã vận đơn + thời lượng → đơn / sản phẩm (nếu có) → giờ quay, người quay → nhãn và hạn giữ → nút.
 */
function VideoCard({ video: v, ctx }: { video: PackVideoRow; ctx: RowCtx }) {
  const first = v.order?.items[0];
  const more = (v.order?.items.length ?? 0) - 1;
  return (
    <li className="flex gap-3 px-4 py-3.5">
      <PlayButton video={v} onPlay={ctx.onPlay} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CodeBlock video={v} ctx={{ ...ctx, showOrder: false, fold: false }} />
          </div>
          <div className="shrink-0 pt-0.5">
            <DurationValue video={v} />
          </div>
        </div>

        {first && (
          <p className="text-sm">
            <span className={cn("block", PRODUCT_NAME_CLAMP)} title={first.name}>
              {first.name}
            </span>
            <span className={cn("block", TEXT_SUB)}>
              {first.variantName ? `${first.variantName} · ` : ""}×{first.quantity}
              {more > 0 ? ` · +${more} sản phẩm khác` : ""}
            </span>
          </p>
        )}

        <p className={cn(TEXT_SUB, "break-words")}>
          <span className="tabular-nums">{formatDateTime(v.recordedAt)}</span>
          {v.recordedByName ? ` · ${v.recordedByName}` : ""}
          {v.deviceName ? ` · ${v.deviceName}` : ""}
        </p>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <OrderBadges video={v} className="flex-wrap items-center" />
          {v.status === "STORED" && (v.deleteAfter !== null || v.holdReason !== null) && (
            <div className="flex items-center gap-1.5 text-sm">
              <span className={TEXT_SUB}>Giữ tới</span>
              <RetentionCell video={v} inline />
            </div>
          )}
        </div>

        <RowActions video={v} ctx={ctx} className="pt-0.5" />
      </div>
    </li>
  );
}

/**
 * Ô "Giữ tới": ngày hệ thống sẽ tự xóa + số ngày còn lại; trong 3 ngày tới thì vàng "Sắp tự xóa".
 * Đang giữ (đơn có hoàn, kiện hỏng…) thì ghi "Đang giữ" + lý do ở ô nhỏ khi trỏ chuột.
 * Chưa có hạn (đơn chưa giao xong) → "—".
 */
function RetentionCell({ video, inline = false }: { video: PackVideoRow; inline?: boolean }) {
  if (video.status !== "STORED") return <span className={TEXT_SUB}>—</span>;
  if (video.holdReason) {
    return (
      <span
        className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700"
        title={HOLD_REASON_LABEL[video.holdReason]}
      >
        Đang giữ
      </span>
    );
  }
  if (!video.deleteAfter) return <span className={TEXT_SUB} title="Chờ đơn giao xong mới tính hạn giữ">—</span>;
  const days = daysUntil(video.deleteAfter);
  const soon = days <= PACK_VIDEO_EXPIRING_DAYS;
  const left = days < 0 ? "Đã tới hạn" : days === 0 ? "Hôm nay" : soon ? `Sắp tự xóa · ${days} ngày` : `Còn ${days} ngày`;
  if (inline) {
    return (
      <span className={cn("tabular-nums", soon && "font-medium text-amber-700")}>
        {formatDateKey(video.deleteAfter)} <span className={cn(TEXT_SUB, soon && "text-amber-700")}>· {left}</span>
      </span>
    );
  }
  return (
    <div>
      <p className={cn("tabular-nums", soon && "font-medium text-amber-700")}>{formatDateKey(video.deleteAfter)}</p>
      <p className={cn(TEXT_SUB, soon && "text-amber-700")}>{left}</p>
    </div>
  );
}

/** Dòng nhãn dưới thời lượng khi tệp chưa ở trạng thái bình thường (chưa tải lên / đã xóa / mất). */
function MetaBadgeLine({ video }: { video: PackVideoRow }) {
  const meta = PACK_VIDEO_STATUS_META[video.status];
  if (!meta) return null;
  return (
    <div className="mt-1">
      <MetaBadge meta={meta} />
    </div>
  );
}
