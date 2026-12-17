"use client";

// ============================================================
// TRANG SOI VIDEO CỦA MỘT CHIẾN DỊCH GMV MAX — /ads/tiktok/campaign?id=…&from=…&to=…
// (from/to chỉ là khoảng KHỞI ĐẦU mang từ trang Tổng quan sang; trong trang dùng bộ
// lọc thời gian CHUẨN của app — DateRangePicker: phím nhanh + lịch chọn tay.)
//
// Màn làm việc chính của Quảng cáo TikTok: tìm video tiêu tiền mà không hiệu
// quả rồi loại khỏi chiến dịch. Trang riêng (không phải hộp thoại) vì cần chỗ
// cho ảnh bìa, lọc nhanh, sắp xếp theo cột, phân trang, và một địa chỉ gửi
// được cho người chạy quảng cáo.
//
// Dữ liệu: số đọc SỐNG từ báo cáo GMV Max (nhóm video sàn còn phân phối); ảnh
// bìa + kênh + caption lấy từ oEmbed công khai của TikTok, CHỈ cho ~20 video
// của trang đang xem — ảnh là phần phụ, thiếu thì dòng vẫn hiện mã + link.
// Lọc/sắp xếp/phân trang chạy phía trình duyệt trên tập đã tải (vài chục dòng).
//
// LOẠI VIDEO (thủ công, chỉ chủ shop): tick chọn → Loại khỏi chiến dịch → xác
// nhận. TikTok áp dụng sau ~20 phút và không trả kết quả từng video, nên dòng
// vừa thao tác mang nhãn "Đang chờ TikTok áp dụng" (đọc từ sổ hành động) và
// không tick lại được. Video đã loại nằm ở chip "Đã loại", khôi phục bằng đúng
// cách đó. Chiến dịch đang tắt thì sàn không cho thao tác → ẩn ô tick.
//
// BẢNG TRONG HỘP (anh Trung 17/09, cùng khuôn trang Lãi/Lỗ thực hiện): bảng
// cuộn dọc + ngang NGAY TRONG hộp cao gần bằng màn hình, tiêu đề cột bám đỉnh
// hộp; chọn 20/50/100 dòng mỗi trang. Dùng chung 2 hằng PNL_* để hai trang
// luôn cư xử giống nhau (kể cả việc KHÔNG overscroll-contain — bẫy lăn chuột).
// Ảnh bìa hỏi theo lô 20 video để trang 100 dòng không dồn một lượt gọi lớn.
// ============================================================

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useInfiniteQuery, useQueries, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, Check, Copy, ExternalLink, Play, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { formatPct, formatRoi, tiktokVideoUrl } from "@/components/ads/tiktok-ads-format";
import { TiktokAutoRuleDialog } from "@/components/ads/tiktok-auto-rule-dialog";
import { TiktokAdviceBadge } from "@/components/ads/tiktok-advice-body";
import { TiktokAssistantFirstNotice } from "@/components/ads/tiktok-assistant-first-notice";
import { TiktokBreakevenValue } from "@/components/ads/tiktok-breakeven";
import { TiktokDryRunBacktest } from "@/components/ads/tiktok-dry-run-backtest";
import { AccessDenied } from "@/components/shared/access-denied";
import { DateRangePicker } from "@/components/shared/date-range-picker";
import { PNL_STICKY_HEAD, PNL_TABLE_SCROLLER } from "@/components/finance/realized-pnl/cells";
import { AppShell } from "@/components/shell/app-shell";
import { TiktokCampaignStatusBadge, tiktokCampaignStatusKey } from "@/components/ads/tiktok-campaign-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeaderBand, PageTabs } from "@/components/ui/page-tabs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  ApiError,
  TIKTOK_AUTO_MODE_LABEL,
  fetchTiktokAdsCampaignVideos,
  fetchTiktokAdsOutsideVideos,
  fetchTiktokAdsVideoHistory,
  fetchTiktokVideoMeta,
  getStoredUser,
  sendTiktokAdsVideoAction,
  type TiktokAdsAutoMode,
  type TiktokAdsVideoRow,
} from "@/lib/api";
import { RANGE_PRESETS, formatRangeLabel, toDateKey, type DateRange } from "@/lib/date-range";
import { formatNumber, formatVND } from "@/lib/format";
import { can, isAdmin } from "@/lib/permissions";
import { qk } from "@/lib/query-keys";
import { TEXT_NUMBER_STRONG, TEXT_SUB, TEXT_TABLE_HEAD } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";


const STATUS_LABEL: Record<string, { label: string; className: string }> = {
  DELIVERING: { label: "Đang phân phối", className: "bg-emerald-50 text-emerald-700" },
  LEARNING: { label: "Đang học", className: "bg-sky-50 text-sky-700" },
  IN_QUEUE: { label: "Chờ thử", className: "bg-slate-100 text-slate-500" },
};

/** Trạng thái sàn của nhóm video Hubsell không đưa vào bảng soi → chữ cho dòng "Ngoài bảng". */
const OUTSIDE_STATUS_LABEL: Record<string, string> = {
  NOT_DELIVERYING: "TikTok tự ngưng phân phối",
  AUTHORIZATION_NEEDED: "chờ creator cấp quyền quảng cáo",
  NOT_ACTIVE: "không hoạt động",
  UNAVAILABLE: "không khả dụng",
  REJECTED: "bị TikTok từ chối",
};

type QuickFilter = "all" | "noOrder" | "belowTarget" | "willExclude" | "needsReview" | "learning" | "excluded";

/** Chip chế độ tự động — dùng ở đầu trang chiến dịch và bảng Tổng quan. */
export const AUTO_MODE_BADGE: Record<TiktokAdsAutoMode, string> = {
  off: "bg-slate-100 text-slate-500",
  dry_run: "bg-violet-50 text-violet-700",
  live: "bg-emerald-50 text-emerald-700",
};
/** Kết luận máy → nhãn trong CỘT "Tự động" (anh Trung 18/09: tách cột riêng, trỏ chuột / bấm vào hiện lý do). */
const AUTO_VERDICT_BADGE: Record<string, { label: string; className: string }> = {
  exclude: { label: "Sẽ loại", className: "bg-rose-50 text-red-500" },
  grace: { label: "Ân hạn", className: "bg-amber-50 text-amber-700" },
  flag: { label: "Cần xem", className: "bg-amber-50 text-amber-700" },
  protected: { label: "Đã khôi phục tay", className: "bg-slate-100 text-slate-500" },
  healthy: { label: "Ổn", className: "bg-emerald-50 text-emerald-700" },
  insufficient: { label: "Chưa đủ dữ liệu", className: "bg-slate-100 text-slate-500" },
  learning: { label: "Chờ học xong", className: "bg-sky-50 text-sky-700" },
};
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * Nút Khôi phục ở tab Lịch sử. Bản outline mặc định (viền slate-200 trên nền trắng) bị khách nhìn lướt tưởng là chữ (anh
 * Trung 24/10) → viền đậm một bậc + bóng mỏng để nó "nổi" như một nút thật, vẫn trắng – không tô màu cho khỏi chói giữa
 * danh sách nhiều lệnh. Không dùng nút đặc: mỗi lệnh có thể 10 video = 10 khối đen.
 */
const RESTORE_BUTTON = "border-slate-300 font-medium text-slate-900 shadow-xs hover:border-slate-400 hover:bg-slate-50";

/**
 * Câu căn cứ của backend nối các ý bằng " — " (vi phạm gì — vì sao ân hạn — còn mấy ngày). Seller đọc
 * một câu dài rất mệt (anh Trung 18/09) → tách mỗi ý một gạch đầu dòng, viết hoa chữ đầu, bỏ dấu chấm cuối.
 */
function reasonPoints(reason: string): string[] {
  return reason
    .split(" — ")
    .map((x) => x.trim().replace(/\.$/, ""))
    .filter(Boolean)
    .map((x) => x.charAt(0).toUpperCase() + x.slice(1));
}

/**
 * Câu CĂN CỨ của một lệnh tự động (auto-run.ts): "Trợ lý tự động (7 ngày 2026-10-16→2026-10-22, ROI mục tiêu 18, mức loại hòa
 * vốn 5,32 (214 đơn đã đối soát)): loại 1 video đang ngốn … · gắn cờ 1 video cần xem · mức loại theo hòa vốn …". Dàn một hàng
 * ngang rất khó đọc (anh Trung 24/10) → tách: phần đầu (ai chấm + cửa sổ + thông số) giữ sau chữ "Căn cứ:", mỗi ý sau dấu "·"
 * xuống một dòng thụt đầu dòng. Ngày ISO đổi sang dd/mm cho dễ đọc. Câu không theo khuôn (lệnh thủ công, bản cũ) → giữ nguyên.
 */
function groundParts(g: string): { head: string; points: string[] } {
  const pretty = g.replace(/\b\d{4}-(\d{2})-(\d{2})\b/g, "$2/$1");
  // Phần đầu đóng bằng "): " — ngoặc trong như "(214 đơn đã đối soát)" theo sau là ")" chứ không phải ": " nên không bị cắt nhầm.
  const cut = pretty.indexOf("): ");
  if (cut < 0) return { head: pretty, points: [] };
  const head = pretty.slice(0, cut + 1);
  const points = pretty
    .slice(cut + 3)
    .split(" · ")
    .map((x) => x.trim().replace(/\.$/, ""))
    .filter(Boolean)
    .map((x) => x.charAt(0).toUpperCase() + x.slice(1));
  return points.length > 1 ? { head, points } : { head: pretty, points: [] };
}

/** Ô cột "Tự động": nhãn kết luận của lượt chấm gần nhất; trỏ chuột hoặc bấm → lý do + ngày chấm. */
function AutoVerdictCell({ v, live }: { v: TiktokAdsVideoRow; live: boolean }) {
  if (v.excluded || v.pending) return <span className="text-slate-400">—</span>;
  const b = v.auto ? AUTO_VERDICT_BADGE[v.auto.verdict] : undefined;
  if (!v.auto || !b) {
    return (
      <span className="text-xs text-slate-400" title="Video chưa qua lượt chấm nào (lượt chấm chạy mỗi ngày sau 12h trưa).">
        Chưa chấm
      </span>
    );
  }
  const a = v.auto;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={80}
        render={<button type="button" className="cursor-pointer rounded-full" aria-label={`Lý do: ${b.label}`} />}
      >
        <Badge className={cn(b.className, "underline decoration-dotted underline-offset-2")}>{b.label}</Badge>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-1.5 p-3 text-sm">
        <p className="font-semibold text-slate-900">
          {a.verdict === "exclude" ? (live ? "Máy sẽ loại video này ở lượt chấm kế tiếp (12h–14h), nếu lúc đó video còn vi phạm" : "Diễn tập: máy sẽ loại video này") : b.label}
        </p>
        <ul className="list-disc space-y-1 pl-4 text-slate-700 marker:text-slate-400">
          {(a.reason ? reasonPoints(a.reason) : ["Video đang đạt các mốc anh/chị đã cài"]).map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
        <ul className="list-disc space-y-0.5 border-t border-slate-200/80 pt-1.5 pl-4 text-xs text-slate-500 marker:text-slate-300">
          <li>Lượt chấm ngày {ddmm(a.on)}</li>
          {a.graduatedOn && <li>TikTok học xong video ngày {ddmm(a.graduatedOn)}, số tính từ ngày đó</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
const needsReview = (v: TiktokAdsVideoRow) => v.auto != null && ["flag", "grace", "protected"].includes(v.auto.verdict);

const rowKey = (v: TiktokAdsVideoRow) => `${v.spuId}-${v.videoId}`;
// SẮP XẾP NGAY TẠI TIÊU ĐỀ CỘT (anh Trung 17/09, thay ô chọn ở lề phải): bấm một
// cột = cao → thấp, bấm lần nữa = thấp → cao. Bằng nhau thì video tốn tiền hơn lên trước.
type SortKey = "cost" | "orders" | "cpa" | "gmv" | "roi" | "ctr" | "cvr";
type SortDir = "desc" | "asc";

// Thứ tự cột (anh Trung 17/09): tiền và đơn trước — Chi phí · Đơn · Chi phí/đơn (CPA, đứng sát
// hai con số sinh ra nó) · Doanh thu · ROI; hai cột TỶ LỆ % dồn về cuối bên phải.
const SORT_COLUMNS: { key: SortKey; label: string; hint?: string }[] = [
  { key: "cost", label: "Chi phí" },
  { key: "orders", label: "Đơn" },
  { key: "cpa", label: "Chi phí / đơn", hint: "CPA = chi phí quảng cáo ÷ số đơn. Video chưa ra đơn thì chưa tính được." },
  { key: "gmv", label: "Doanh thu" },
  { key: "roi", label: "ROI" },
  { key: "ctr", label: "Tỷ lệ bấm" },
  { key: "cvr", label: "Chuyển đổi" },
];

/** Chi phí mỗi đơn; null = chưa ra đơn nên chưa tính được. */
const videoCpa = (v: TiktokAdsVideoRow): number | null => (v.orders > 0 ? v.cost / v.orders : null);

/** null = không có giá trị (CPA của video chưa ra đơn) → LUÔN xếp cuối, dù đang cao→thấp hay thấp→cao. */
const SORT_VALUE: Record<SortKey, (v: TiktokAdsVideoRow) => number | null> = {
  cost: (v) => v.cost,
  orders: (v) => v.orders,
  cpa: videoCpa,
  gmv: (v) => v.gmv,
  ctr: (v) => v.ctr,
  cvr: (v) => v.cvr,
  roi: (v) => v.roi ?? 0,
};

const PAGE_SIZES = [20, 50, 100];
/** Backend nhận tối đa 24 id mỗi lượt hỏi ảnh bìa. */
const META_CHUNK = 20;
const TH = "whitespace-nowrap bg-slate-50 px-3 py-2 font-medium";


export function TiktokCampaignPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const campaignRowId = searchParams.get("id") ?? "";
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [range, setRange] = useState<DateRange>(() => {
    // Khoảng đang xem ở Tổng quan mang sang; link thiếu/sai thì về 7 ngày qua.
    const parse = (raw: string | null) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw ?? "");
      return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    };
    const from = parse(searchParams.get("from"));
    const to = parse(searchParams.get("to"));
    if (from && to && from <= to) return { from, to };
    return RANGE_PRESETS.find((p) => p.key === "last7")!.resolve();
  });
  const fromKey = toDateKey(range.from);
  const toKey = toDateKey(range.to);
  const [quick, setQuick] = useState<QuickFilter>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "cost", dir: "desc" });
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const queryClient = useQueryClient();
  const [owner, setOwner] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  // A4 — KHÔI PHỤC từ tab Lịch sử: lệnh đang chờ xác nhận + video nào của lệnh (null = cả lệnh). Anh Trung 24/10: khách
  // muốn khôi phục TỪNG video chứ không phải cả lệnh → nút trên từng dòng video; nút cả lệnh chỉ còn khi lệnh ≥ 2 video.
  const [undo, setUndo] = useState<{ logId: string; videoIds: string[] | null } | null>(null);
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);
  // Mở popup thẳng vào bước "Loại ngay" (chiến dịch đã bật Tự loại thật nhưng chưa có lượt loại thật nào).
  const [autoRunNow, setAutoRunNow] = useState(false);
  // Trang chỉ bày thứ xem HẰNG NGÀY (bảng video); đối chiếu diễn tập + lịch sử là việc thỉnh thoảng
  // mới xem → tab riêng (anh Trung 18/09: "để hết ra đây rối lắm").
  const [tab, setTab] = useState<"videos" | "backtest" | "history">("videos");

  async function copyVideoId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      toast.error("Trình duyệt không cho sao chép. Hãy bôi đen mã video rồi Ctrl+C.");
    }
  }

  useEffect(() => {
    const u = getStoredUser();
    setAllowed(can(u, "ads.tiktok"));
    setOwner(isAdmin(u));
  }, []);

  const q = useApiQuery({
    queryKey: qk.tiktokAdsVideos(campaignRowId, fromKey, toKey),
    queryFn: () => fetchTiktokAdsCampaignVideos(campaignRowId, { from: fromKey, to: toKey }),
    enabled: allowed === true && campaignRowId !== "",
    staleTime: 5 * 60_000,
  });
  const data = q.data;
  const c = data?.campaign;
  const target = c?.roasTarget ?? null;

  // VIDEO NGOÀI BẢNG (đếm theo trạng thái sàn): gọi SAU khi bảng đã lên, hỏng thì chỉ thiếu dòng chữ nhỏ dưới bảng.
  const outsideQ = useApiQuery({
    queryKey: qk.tiktokAdsOutsideVideos(campaignRowId, fromKey, toKey),
    queryFn: () => fetchTiktokAdsOutsideVideos(campaignRowId, { from: fromKey, to: toKey }),
    enabled: allowed === true && campaignRowId !== "" && data != null,
    staleTime: 10 * 60_000,
  });

  // LỊCH SỬ CHIA TRANG (anh Trung 24/10): payload trên chỉ mang 10 lệnh mới nhất; tab Lịch sử đọc đủ sổ từ DB theo
  // trang 20 (keyset), nút "Tải thêm" ở đáy. Chỉ gọi khi mở tab — không gọi TikTok. Lỗi 401/403 đã được query chính
  // xử lý (cùng chiến dịch, cùng quyền) nên ở đây chỉ cần câu báo ngắn.
  const historyQ = useInfiniteQuery({
    queryKey: qk.tiktokAdsVideoHistory(campaignRowId),
    queryFn: ({ pageParam }) => fetchTiktokAdsVideoHistory(campaignRowId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: allowed === true && campaignRowId !== "" && tab === "history",
    staleTime: 60_000,
  });
  const historyItems = useMemo(() => historyQ.data?.pages.flatMap((p) => p.items) ?? [], [historyQ.data]);
  const historyTotal = historyQ.data?.pages[0]?.total ?? null;

  // Chỉ video CÓ tiêu tiền mới đáng soi; phần còn lại sàn chưa phân phối đồng nào.
  const spending = useMemo(() => (data?.videos ?? []).filter((v) => v.cost > 0 && !v.excluded), [data?.videos]);
  // Video đã loại: hiện TẤT CẢ (kể cả không còn chi phí trong khoảng ngày) để còn khôi phục được.
  const excludedRows = useMemo(() => (data?.videos ?? []).filter((v) => v.excluded), [data?.videos]);
  const isBelowTarget = (v: TiktokAdsVideoRow) => target != null && v.orders > 0 && v.roi != null && v.roi < target;
  const counts = {
    all: spending.length,
    noOrder: spending.filter((v) => v.noOrder).length,
    belowTarget: spending.filter(isBelowTarget).length,
    willExclude: spending.filter((v) => v.auto?.verdict === "exclude").length,
    needsReview: spending.filter(needsReview).length,
    learning: spending.filter((v) => v.deliveryStatus === "LEARNING").length,
    excluded: excludedRows.length,
  };

  const rows = useMemo(() => {
    const list = (quick === "excluded" ? excludedRows : spending).filter((v) => {
      if (quick === "excluded") return true;
      if (quick === "noOrder") return v.noOrder;
      if (quick === "belowTarget") return target != null && v.orders > 0 && v.roi != null && v.roi < target;
      if (quick === "willExclude") return v.auto?.verdict === "exclude";
      if (quick === "needsReview") return needsReview(v);
      if (quick === "learning") return v.deliveryStatus === "LEARNING";
      return true;
    });
    const val = SORT_VALUE[sort.key];
    const sign = sort.dir === "desc" ? -1 : 1;
    return [...list].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x == null || y == null) return x == null && y == null ? b.cost - a.cost : x == null ? 1 : -1;
      return sign * (x - y) || b.cost - a.cost;
    });
  }, [spending, excludedRows, quick, sort, target]);

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(safePage * pageSize, (safePage + 1) * pageSize);

  // Ảnh bìa + kênh theo LÔ 20 video: ảnh hiện dần từ trên xuống, lô nào hỏng thì chỉ lô đó thiếu ảnh.
  const metaChunks = useMemo(() => {
    const ids = pageRows.map((v) => v.videoId);
    const out: string[][] = [];
    for (let i = 0; i < ids.length; i += META_CHUNK) out.push(ids.slice(i, i + META_CHUNK));
    return out;
  }, [pageRows]);
  const metaQs = useQueries({
    queries: metaChunks.map((ids) => ({
      queryKey: qk.tiktokVideoMeta(ids),
      queryFn: () => fetchTiktokVideoMeta(ids),
      staleTime: 60 * 60_000,
    })),
  });
  const meta = Object.assign({}, ...metaQs.map((x) => x.data?.items ?? {})) as Record<
    string,
    { author: string; caption: string; thumbnailUrl: string }
  >;
  const metaLoading = metaQs.some((x) => x.isPending);

  // Sàn chỉ cho loại/khôi phục khi chiến dịch đang bật; nhân viên chỉ xem.
  const canAct = owner && c?.status === "ongoing";
  const restoreDisabledTitle = canAct ? undefined : owner ? "TikTok chỉ cho khôi phục khi chiến dịch đang bật" : "Chỉ chủ shop khôi phục được";
  const restoring = quick === "excluded";
  const pickable = (v: TiktokAdsVideoRow) => canAct && v.pending == null;
  const pickedRows = rows.filter((v) => picked.has(rowKey(v)) && pickable(v));
  const pagePickable = pageRows.filter(pickable);
  const allPagePicked = pagePickable.length > 0 && pagePickable.every((v) => picked.has(rowKey(v)));

  function togglePick(v: TiktokAdsVideoRow) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey(v))) next.delete(rowKey(v));
      else next.add(rowKey(v));
      return next;
    });
  }
  function togglePage() {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const v of pagePickable) {
        if (allPagePicked) next.delete(rowKey(v));
        else next.add(rowKey(v));
      }
      return next;
    });
  }
  function changeQuick(k: QuickFilter) {
    setQuick(k);
    setPage(0);
    setPicked(new Set()); // Loại và Khôi phục là hai lệnh khác nhau — không mang lựa chọn qua chip khác.
  }

  async function runAction() {
    if (pickedRows.length === 0) return;
    setSending(true);
    try {
      const r = await sendTiktokAdsVideoAction(
        campaignRowId,
        restoring ? "ADD" : "REMOVE",
        pickedRows.map((v) => ({ videoId: v.videoId, spuId: v.spuId, cost: v.cost, orders: v.orders }))
      );
      toast.success(r.message);
      setPicked(new Set());
      setConfirmOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tiktok-ads-videos", campaignRowId] }),
        queryClient.invalidateQueries({ queryKey: qk.tiktokAdsVideoHistory(campaignRowId) }),
      ]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không gửi được lệnh lên TikTok");
    } finally {
      setSending(false);
    }
  }

  // A4: video của một lệnh loại mà HIỆN VẪN đang bị loại (đã khôi phục rồi / đang chờ sàn thì bỏ qua). Danh sách "Đã loại"
  // của trang luôn đủ mọi video bị loại kèm mã sản phẩm → không cần backend riêng; lệnh đi qua đúng đường khôi phục thủ
  // công (ghi sổ trước – A3, và máy không tự loại lại các video này trong 30 ngày).
  const undoRowsOf = (ids: string[]) => {
    const want = new Set(ids);
    return excludedRows.filter((v) => want.has(v.videoId) && v.pending == null);
  };
  const undoLog = undo ? (historyItems.find((a) => a.id === undo.logId) ?? (data?.actions ?? []).find((a) => a.id === undo.logId) ?? null) : null;
  const undoRows = undoLog ? undoRowsOf(undo?.videoIds ?? undoLog.videos.map((x) => x.videoId)) : [];
  const undoVideoIds = [...new Set(undoRows.map((v) => v.videoId))];
  // Trạng thái HIỆN TẠI của từng video (tab Lịch sử đọc để biết dòng nào còn khôi phục được). Một video có thể đứng ở
  // nhiều dòng (nhiều sản phẩm) — ưu tiên dòng đang bị loại / đang chờ sàn để không bỏ sót nút Khôi phục.
  const videoById = useMemo(() => {
    const m = new Map<string, TiktokAdsVideoRow>();
    for (const v of data?.videos ?? []) {
      const cur = m.get(v.videoId);
      if (!cur || (!cur.excluded && !cur.pending && (v.excluded || v.pending))) m.set(v.videoId, v);
    }
    return m;
  }, [data?.videos]);

  async function runUndo() {
    if (undoRows.length === 0) return;
    setSending(true);
    try {
      const r = await sendTiktokAdsVideoAction(
        campaignRowId,
        "ADD",
        undoRows.map((v) => ({ videoId: v.videoId, spuId: v.spuId, cost: v.cost, orders: v.orders }))
      );
      toast.success(r.message);
      setUndo(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tiktok-ads-videos", campaignRowId] }),
        queryClient.invalidateQueries({ queryKey: qk.tiktokAdsVideoHistory(campaignRowId) }),
      ]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không gửi được lệnh lên TikTok");
    } finally {
      setSending(false);
    }
  }

  if (allowed === false || q.denied) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  const t = data?.totals;
  const wastePct = t && t.videoSpend > 0 ? Math.round((t.noOrderSpend / t.videoSpend) * 100) : 0;
  const campaignRoi = c && c.spend > 0 ? c.gmv / c.spend : null;
  // Backend cũ (frontend lên trước backend trong lúc deploy) chưa trả `advice` → coi như chưa có kết luận, trang vẫn lên.
  const advice = c?.advice ?? null;
  const backHref = c ? `/ads/tiktok?channelId=${c.channelId}` : "/ads/tiktok";

  // "Ngoài bảng": video đang phân phối / chờ thử mà CHƯA tiêu đồng nào (số từ chính bảng) + các nhóm Hubsell không soi.
  const idleCount = t ? Math.max(0, t.videoCount - t.spendingCount) : 0;
  const outsideParts = [
    ...(idleCount > 0 ? [`${formatNumber(idleCount)} video đã vào chiến dịch nhưng chưa tiêu tiền`] : []),
    ...(outsideQ.data?.groups ?? []).map(
      (g) => `${formatNumber(g.videos)} video ${OUTSIDE_STATUS_LABEL[g.status] ?? g.status.toLowerCase()}${g.cost > 0 ? ` (${formatVND(g.cost)})` : ""}`
    ),
  ];
  const outsideLine = outsideParts.length > 0 ? `Ngoài bảng: ${outsideParts.join(" · ")}.` : "";

  const autoOn = c?.auto != null && c.auto.mode !== "off";
  const tabs: { key: "videos" | "backtest" | "history"; label: string; count?: number }[] = [
    { key: "videos", label: "Video" },
    ...(c?.auto?.mode === "dry_run" ? [{ key: "backtest" as const, label: "Đối chiếu diễn tập" }] : []),
    ...((data?.actions.length ?? 0) > 0
      ? [{ key: "history" as const, label: "Lịch sử loại / khôi phục", count: historyTotal ?? data?.actions.length }]
      : []),
  ];
  // Tab đang chọn biến mất (vd đổi chế độ khỏi Diễn tập) → về bảng video.
  const activeTab = tabs.some((x) => x.key === tab) ? tab : "videos";

  const chips: { key: QuickFilter; label: string; count: number; hidden?: boolean }[] = [
    { key: "all", label: "Tất cả", count: counts.all },
    { key: "noOrder", label: "Chưa ra đơn", count: counts.noOrder },
    { key: "belowTarget", label: "Có đơn, ROI dưới mục tiêu", count: counts.belowTarget, hidden: target == null },
    { key: "willExclude", label: "Máy sẽ loại", count: counts.willExclude, hidden: counts.willExclude === 0 },
    { key: "needsReview", label: "Cần xem", count: counts.needsReview, hidden: counts.needsReview === 0 },
    { key: "learning", label: "Đang học", count: counts.learning },
    { key: "excluded", label: "Đã loại", count: counts.excluded, hidden: counts.excluded === 0 },
  ];

  return (
    <AppShell>
      <div className="space-y-5 pb-10">
        {/* ===== ĐẦU TRANG — dải trắng dính header. Hàng tab KHÔNG nằm trong dải: nó
            thuộc khối bảng bên dưới ba con số kết luận, không phải tab cấp trang. ===== */}
        <PageHeaderBand className="pb-4">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0">
              <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900">
                <ArrowLeft className="size-4" />
                Quảng cáo TikTok{c ? ` · ${c.shopName}` : ""}
              </Link>
              <h1 className="mt-1 flex flex-wrap items-center gap-2 text-lg font-semibold text-slate-900">
                <span className="min-w-0 truncate">{c?.name || (q.loading ? "Đang tải…" : "Chiến dịch")}</span>
                {c && <TiktokCampaignStatusBadge status={c.status} />}
              </h1>
              {c && (
                <p className="text-sm text-muted-foreground">
                  {target != null
                    ? `ROI mục tiêu ${formatRoi(target)}`
                    : `Phân phối tối đa${c.maxDeliverySince ? ` từ ${new Date(c.maxDeliverySince).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}` : ""}`}{" "}
                  · Hòa vốn{" "}
                  <TiktokBreakevenValue breakeven={c.breakeven} className="font-semibold" /> · ROI thực{" "}
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      target != null && campaignRoi != null && campaignRoi < target && !c.perOrderBilling ? "text-red-500" : "text-slate-900"
                    )}
                  >
                    {formatRoi(campaignRoi)}
                  </span>{" "}
                  · chi {formatVND(c.spend)} · {formatNumber(c.orders)} đơn
                  {c.perOrderBilling && (
                    <span title="Chiến dịch Doanh số thuần: TikTok trừ phí thẳng vào đơn giao được, không trừ số dư quảng cáo. Số chi ở đây tính trên mọi đơn đặt, gồm cả đơn hủy, và chưa gồm thuế.">
                      {" "}
                      · phí trừ trong đơn
                    </span>
                  )}
                  {advice?.budgetUsedPct != null && (
                    <span title="Chi tiêu trung bình của những ngày trọn có tiêu tiền trong khoảng xem ÷ ngân sách ngày">
                      {" "}
                      · dùng ~{formatNumber(advice.budgetUsedPct)}% ngân sách ngày ({formatVND(c.budget)})
                    </span>
                  )}
                </p>
              )}
              {/* KẾT LUẬN CỦA CHIẾN DỊCH: một nhãn, trỏ chuột / bấm hiện lý do + việc nên làm (không chèn khối lên trên bảng). Chiến dịch
                  tạo từ Seller Center không sửa được qua API (probe 19/09/2026) → kết luận nào kéo theo việc sửa thì đưa đường tới đó. */}
              {c && advice && advice.kind !== "paused" && advice.kind !== "no_spend" && (
                <div className="mt-1.5">
                  <TiktokAdviceBadge advice={advice} campaignName={c.name} align="start" />
                </div>
              )}
            </div>
            <div className="ml-auto">
              <DateRangePicker
                value={range}
                onChange={(r) => {
                  setRange(r);
                  setPage(0);
                  setPicked(new Set());
                }}
              />
            </div>
          </div>
        </PageHeaderBand>

        {!campaignRowId && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
            Thiếu mã chiến dịch.{" "}
            <button className="underline" onClick={() => router.push("/ads/tiktok")}>
              Về trang Quảng cáo TikTok
            </button>
          </div>
        )}
        {q.error && <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">{q.error}</div>}
        {/* Chiến dịch tự chọn video (27/11/2026): TikTok không cho loại / khôi phục qua API. Chỉ NHẮC, không khóa nút — khách đổi
            chế độ trên TikTok rồi bấm lại thành công thì backend tự thôi trả cờ. */}
        {c?.videoSelectionCustom && c.videoSelectionHelp && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-800">
            {c.videoSelectionHelp}.
          </div>
        )}

        {/* ===== BA CON SỐ KẾT LUẬN ===== */}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="py-4">
              <p className={TEXT_SUB}>Video đang tiêu tiền</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                {t ? formatNumber(t.spendingCount) : "—"}
                {t && <span className="ml-1.5 text-sm font-normal text-slate-500">/ {formatNumber(t.videoCount)} video đang phân phối</span>}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="py-4">
              <p className={TEXT_SUB}>Tiêu tiền, chưa ra đơn</p>
              <p className={cn("mt-1 text-2xl font-bold tabular-nums", t && t.noOrderCount > 0 ? "text-red-500" : "text-slate-900")}>
                {t ? `${formatNumber(t.noOrderCount)} video` : "—"}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="py-4">
              <p className={TEXT_SUB}>Tiền vào các video đó</p>
              <p className={cn("mt-1 text-2xl font-bold tabular-nums", t && t.noOrderSpend > 0 ? "text-red-500" : "text-slate-900")}>
                {t ? formatVND(t.noOrderSpend) : "—"}
                {wastePct > 0 && <span className="ml-1.5 text-sm font-normal text-slate-500">· {wastePct}% chi cho video</span>}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* ===== TAB: Video (hằng ngày) · Đối chiếu diễn tập (chỉ khi đang Diễn tập) · Lịch sử ===== */}
        {tabs.length > 1 && (
          <PageTabs
            ariaLabel="Khu vực chiến dịch"
            tabs={tabs.map((x) => ({ key: x.key, label: x.label, count: x.count ?? undefined }))}
            value={activeTab}
            onChange={setTab}
          />
        )}

        {/* Chỉ gọi TikTok lấy số đối chiếu khi mở đúng tab này. */}
        {activeTab === "backtest" && <TiktokDryRunBacktest campaignRowId={campaignRowId} enabled={allowed === true} />}

        {/* ===== BẢNG VIDEO ===== */}
        {activeTab === "videos" && (
        <Card>
          <CardContent className="space-y-4 py-4">
            <div className="flex flex-wrap items-center gap-2">
              {/* NÚT LOẠI VIDEO TỰ ĐỘNG — góc phải hàng chip, nổi rõ (anh Trung 18/09: chip nhỏ cạnh tên mờ quá không ai thấy).
                  Màu theo chế độ: Tắt = viền xám, Diễn tập = tím, Tự loại thật = xanh. Nhân viên chỉ xem. */}
              {c && (
                <div className="order-last ml-auto flex flex-col items-end gap-1">
                  <Button
                    size="sm"
                    variant={(c.auto?.mode ?? "off") === "off" ? "outline" : "default"}
                    disabled={!owner}
                    onClick={() => setAutoOpen(true)}
                    title={owner ? "Cấu hình tự động loại video kém hiệu quả" : "Chỉ chủ shop cấu hình được"}
                    className={cn(
                      c.auto?.mode === "dry_run" && "bg-violet-600 text-white hover:bg-violet-700",
                      c.auto?.mode === "live" && "bg-emerald-600 text-white hover:bg-emerald-700"
                    )}
                  >
                    <Sparkles className="size-4" />
                    Tự động loại video
                    <span className={cn("rounded-full px-1.5 text-xs", (c.auto?.mode ?? "off") === "off" ? "bg-slate-100 text-slate-600" : "bg-white/20")}>
                      {TIKTOK_AUTO_MODE_LABEL[c.auto?.mode ?? "off"]}
                    </span>
                  </Button>
                  {c.auto && c.auto.mode !== "off" && (
                    <p className="max-w-md text-right text-xs text-slate-500">
                      {/* Gọi tên lượt theo chế độ của CHÍNH lượt đó, không theo chế độ đang đặt: anh Trung 18/09 tối chuyển TC054 sang Tự
                          loại thật sau lượt diễn tập 14:18, trang ghi "Lượt LOẠI gần nhất: loại 2 video" trong khi video vẫn chạy → tưởng
                          máy treo. Lệnh loại thật chỉ gửi ở lượt chấm kế tiếp — phải nói rõ điều đó. */}
                      {c.auto.lastRunOn
                        ? `Lượt ${(c.auto.lastRunMode ?? c.auto.mode) === "live" ? "loại" : "diễn tập"} gần nhất ${c.auto.lastRunOn.slice(8, 10)}/${c.auto.lastRunOn.slice(5, 7)}: ${
                            c.auto.lastRunError ?? c.auto.lastRunSkipped ?? c.auto.lastRunSummary ?? "—"
                          }`
                        : "Lượt chấm chạy mỗi ngày trong khoảng 12h–14h trưa (bật sau giờ đó thì từ trưa mai)."}
                    </p>
                  )}
                  {c.auto && c.auto.mode === "live" && c.auto.lastRunMode !== "live" && (
                    <p className="max-w-md text-right text-xs font-medium text-amber-700">
                      Vừa bật Tự loại thật — chưa có lệnh loại nào được gửi. Lượt loại thật đầu tiên chạy ở lượt chấm kế tiếp (12h–14h trưa), hoặc{" "}
                      <button
                        type="button"
                        disabled={!owner}
                        onClick={() => {
                          setAutoRunNow(true);
                          setAutoOpen(true);
                        }}
                        className="font-semibold underline underline-offset-2 hover:text-amber-900 disabled:opacity-50"
                      >
                        xem danh sách và loại ngay
                      </button>
                      .
                    </p>
                  )}
                </div>
              )}
              {chips
                .filter((x) => !x.hidden)
                .map((x) => (
                  <button
                    key={x.key}
                    onClick={() => changeQuick(x.key)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                      quick === x.key
                        ? "border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900"
                        : "border-slate-200 bg-card text-slate-600 hover:bg-muted"
                    )}
                  >
                    {x.label}
                    <span className={cn("ml-1.5 tabular-nums", quick === x.key ? "opacity-80" : "text-slate-400")}>
                      {formatNumber(x.count)}
                    </span>
                  </button>
                ))}
            </div>

            {pickedRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="text-sm text-slate-900">
                  Đã chọn <span className="font-semibold tabular-nums">{formatNumber(pickedRows.length)}</span> video
                  {!restoring && (
                    <span className="text-slate-500">
                      {" "}
                      · đã tiêu {formatVND(pickedRows.reduce((s, v) => s + v.cost, 0))} trong {formatRangeLabel(range).toLowerCase()}
                    </span>
                  )}
                </span>
                <div className="ml-auto flex items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                    Bỏ chọn
                  </Button>
                  {restoring ? (
                    <Button size="sm" onClick={() => setConfirmOpen(true)}>
                      <RotateCcw className="size-4" />
                      Khôi phục vào chiến dịch
                    </Button>
                  ) : (
                    <Button size="sm" className="bg-red-600 text-white hover:bg-red-700" onClick={() => setConfirmOpen(true)}>
                      <Trash2 className="size-4" />
                      Loại khỏi chiến dịch
                    </Button>
                  )}
                </div>
              </div>
            )}

            {!data && !q.error && campaignRowId && (
              <p className="py-12 text-center text-sm text-muted-foreground">Đang đọc số từ TikTok…</p>
            )}
            {data && rows.length === 0 && (
              <p className="py-12 text-center text-sm text-muted-foreground">
                {spending.length === 0 ? "Chưa có video nào tiêu tiền trong khoảng ngày này." : "Không có video nào khớp bộ lọc."}
              </p>
            )}

            {pageRows.length > 0 && (
              <div className={cn("min-w-0 rounded-lg border", PNL_TABLE_SCROLLER)}>
                <table className={cn("w-full border-separate border-spacing-0 text-sm", autoOn ? "min-w-[1100px]" : "min-w-[980px]")}>
                  <thead className={PNL_STICKY_HEAD}>
                    <tr className={cn(TEXT_TABLE_HEAD, "text-left")}>
                      {canAct && (
                        <th className="w-10 border-b border-slate-200 bg-slate-50 px-3 py-2">
                          <input
                            type="checkbox"
                            className="size-4 cursor-pointer accent-slate-900"
                            checked={allPagePicked}
                            onChange={togglePage}
                            aria-label="Chọn tất cả video của trang này"
                          />
                        </th>
                      )}
                      <th className={cn(TH, "border-b border-slate-200")}>Video</th>
                      <th className={cn(TH, "border-b border-slate-200")}>Trạng thái</th>
                      {autoOn && (
                        <th className={cn(TH, "border-b border-slate-200")} title="Kết luận của lượt chấm tự động gần nhất. Trỏ chuột hoặc bấm vào nhãn để xem lý do.">
                          Tự động
                        </th>
                      )}
                      {SORT_COLUMNS.map((col) => {
                        const active = sort.key === col.key;
                        const Icon = !active ? ArrowUpDown : sort.dir === "desc" ? ArrowDown : ArrowUp;
                        return (
                          <th
                            key={col.key}
                            className={cn(TH, "border-b border-slate-200 text-right")}
                            aria-sort={active ? (sort.dir === "desc" ? "descending" : "ascending") : "none"}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSort(active ? { key: col.key, dir: sort.dir === "desc" ? "asc" : "desc" } : { key: col.key, dir: "desc" });
                                setPage(0);
                              }}
                              title={
                                col.hint && !active
                                  ? col.hint
                                  : active
                                  ? sort.dir === "desc"
                                    ? "Đang xếp cao → thấp. Bấm để xếp thấp → cao"
                                    : "Đang xếp thấp → cao. Bấm để xếp cao → thấp"
                                  : `Xếp theo ${col.label.toLowerCase()}, cao → thấp`
                              }
                              className={cn(
                                "inline-flex items-center gap-1 font-medium hover:text-slate-900",
                                active && "text-slate-900"
                              )}
                            >
                              {col.label}
                              <Icon className={cn("size-3.5", active ? "text-slate-900" : "text-slate-400")} />
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((v) => {
                      const st = STATUS_LABEL[v.deliveryStatus];
                      const m = meta[v.videoId];
                      const bad = v.noOrder || isBelowTarget(v);
                      const href = tiktokVideoUrl(v.videoId, m?.author);
                      return (
                        <tr key={rowKey(v)} className={cn("[&>td]:border-b [&>td]:border-slate-200/80", v.noOrder && !v.excluded && "bg-rose-50/60")}>
                          {canAct && (
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                className="size-4 cursor-pointer accent-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
                                checked={picked.has(rowKey(v))}
                                disabled={!pickable(v)}
                                onChange={() => togglePick(v)}
                                aria-label={`Chọn video ${v.videoId}`}
                              />
                            </td>
                          )}
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-3">
                              <a
                                href={href}
                                target="_blank"
                                rel="noreferrer"
                                title="Mở video trên TikTok"
                                className="flex h-16 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-slate-100 text-slate-400"
                              >
                                {m?.thumbnailUrl ? (
                                  // eslint-disable-next-line @next/next/no-img-element -- ảnh CDN TikTok có hạn, không qua tối ưu ảnh của Next
                                  <img src={m.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
                                ) : (
                                  // Không có ảnh bìa (oEmbed bị chặn) thì ô vẫn phải ĐỌC RA là video bấm được — biểu tượng
                                  // "ảnh hỏng" cũ làm khách nghĩ dòng lỗi (anh Trung 31/10).
                                  <Play className="size-4 fill-current" />
                                )}
                              </a>
                              <div className="min-w-0">
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Mở video trên TikTok"
                                  className="flex items-center gap-1 text-sm text-slate-900 hover:underline"
                                >
                                  <span className="truncate">{m?.author ? `@${m.author}` : "Video TikTok"}</span>
                                  <ExternalLink className="size-3.5 shrink-0 text-slate-400" />
                                </a>
                                <p className="max-w-72 truncate text-xs text-slate-500">
                                  {m?.caption || (metaLoading ? "Đang lấy thông tin video…" : "Không lấy được tên video")}
                                </p>
                                {/* Mã video LUÔN hiện + sao chép một chạm (anh Trung 17/09): cần để tra trên
                                    Seller Center / gửi người chạy quảng cáo; bôi đen 19 chữ số trong bảng rất khó. */}
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                  <button
                                    type="button"
                                    onClick={() => void copyVideoId(v.videoId)}
                                    title="Sao chép mã video"
                                    className="group inline-flex items-center gap-1 rounded text-xs tabular-nums text-slate-500 hover:text-slate-900"
                                  >
                                    {v.videoId}
                                    {copiedId === v.videoId ? (
                                      <Check className="size-3.5 text-emerald-500" />
                                    ) : (
                                      <Copy className="size-3.5 text-slate-400 group-hover:text-slate-900" />
                                    )}
                                  </button>
                                  {/* Link xem video NÓI RÕ bằng chữ (anh Trung 31/10): ảnh bìa + dòng tên vốn đã là link
                                      nhưng khi oEmbed bị chặn chỉ còn "Video TikTok" + "Không lấy được tên video", khách
                                      đọc như nhãn lỗi, không biết bấm được. text-sky-700 tự lật sáng trong dark (globals.css). */}
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noreferrer"
                                    title="Mở video trên TikTok (tab mới)"
                                    className="inline-flex items-center gap-0.5 text-xs font-medium text-sky-700 underline-offset-2 hover:underline"
                                  >
                                    Xem video
                                    <ExternalLink className="size-3" />
                                  </a>
                                </div>
                                {data && data.products.length > 1 && (
                                  <p className="max-w-72 truncate text-xs text-slate-400">
                                    {data.products.find((p) => p.spuId === v.spuId)?.name}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            {v.pending ? (
                              <Badge
                                className="bg-amber-100 text-amber-700"
                                title="Lệnh đã gửi lên TikTok. Sàn cần khoảng 20 phút để áp dụng."
                              >
                                {v.pending === "REMOVE" ? "Đang chờ TikTok loại" : "Đang chờ TikTok khôi phục"}
                              </Badge>
                            ) : v.excluded ? (
                              <Badge className="bg-slate-100 text-slate-500">Đã loại</Badge>
                            ) : (
                              <Badge className={st?.className ?? "bg-slate-100 text-slate-500"}>{st?.label ?? v.deliveryStatus}</Badge>
                            )}
                          </td>
                          {autoOn && (
                            <td className="px-3 py-2">
                              <AutoVerdictCell v={v} live={c?.auto?.mode === "live"} />
                            </td>
                          )}
                          <td className="px-3 py-2 text-right">
                            <Money value={v.cost} className="text-slate-900" />
                          </td>
                          <td className={cn("px-3 py-2 text-right tabular-nums", v.noOrder ? "text-red-500" : "text-slate-900")}>
                            {formatNumber(v.orders)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {videoCpa(v) == null ? (
                              <span className="text-slate-400">—</span>
                            ) : (
                              <Money value={videoCpa(v) as number} className="text-slate-900" />
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Money value={v.gmv} className="text-slate-900" />
                          </td>
                          <td className={cn("px-3 py-2 text-right", TEXT_NUMBER_STRONG, bad ? "text-red-500" : "text-slate-900")}>
                            {formatRoi(v.roi)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-500">{formatPct(v.ctr)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-500">{formatPct(v.cvr)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">Hiển thị</span>
                  <NativeSelect
                    className="w-20"
                    aria-label="Số dòng mỗi trang"
                    value={String(pageSize)}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(0);
                    }}
                  >
                    {PAGE_SIZES.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </NativeSelect>
                  <span className="text-sm text-muted-foreground">
                    dòng/trang · {formatNumber(rows.length)} video · trang {safePage + 1}/{pageCount}
                  </span>
                </div>
                {pageCount > 1 && (
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                      Trước
                    </Button>
                    <Button size="sm" variant="outline" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
                      Sau
                    </Button>
                  </div>
                )}
              </div>
            )}
            {rows.length > 0 && (
              <p className={TEXT_SUB}>Chi phí từng video TikTok cập nhật trễ tới 11 giờ; ROI gồm cả đơn tự nhiên.</p>
            )}
            {/* Chiến dịch được bồi video liên tục (anh Trung 18/09): bảng chỉ liệt kê video ĐÃ tiêu tiền; phần còn lại nói
                gọn ở đây để thấy đủ bức tranh mà không làm rối bảng. */}
            {outsideLine && <p className={TEXT_SUB}>{outsideLine}</p>}
            {owner && c && c.status !== "ongoing" && (
              <p className={TEXT_SUB}>
                {tiktokCampaignStatusKey(c.status) === "ended"
                  ? "Chiến dịch đã dừng — TikTok không còn liệt kê nó; số bên dưới chỉ để đối chiếu."
                  : "Chiến dịch đang tạm dừng — TikTok chỉ cho loại hoặc khôi phục video khi chiến dịch đang bật."}
              </p>
            )}
          </CardContent>
        </Card>
        )}

        {/* ===== LỊCH SỬ THAO TÁC VIDEO — từng lệnh: giờ, lý do (thủ công / tự động + căn cứ),
            kết quả sàn, và MÃ từng video kèm số liệu lúc thao tác (anh Trung 17/09). ===== */}
        {activeTab === "history" && (data?.actions.length ?? 0) > 0 && (
          <Card>
            <CardContent className="space-y-2 py-4">
              <p className="text-sm font-semibold text-slate-900">
                Lịch sử loại / khôi phục video
                {historyTotal != null && <span className="ml-1.5 font-normal text-slate-500">· {formatNumber(historyTotal)} lệnh</span>}
              </p>
              {historyQ.isPending && <p className={TEXT_SUB}>Đang đọc sổ…</p>}
              {historyQ.isError && <p className="text-sm text-red-500">Chưa đọc được lịch sử. Hãy thử lại sau ít phút.</p>}
              <ul className="divide-y divide-slate-200/80 text-sm">
                {historyItems.map((a) => {
                  const removing = a.action === "exclude_video";
                  // Lệnh loại THẬT đã tới sàn → video của nó khôi phục được (dry_run / FAILED / lệnh khôi phục thì không).
                  const restorableLog = removing && a.mode === "live" && (a.status === "SUCCESS" || a.status === "SENDING");
                  // Không phải lệnh video — NHẬT KÝ ĐỔI THÔNG SỐ: giờ + từng ô số cũ → số mới (anh Trung 18/09 khuya), chữ trung tính.
                  if (a.action === "config_change") {
                    return (
                      <li key={a.id} className="space-y-1.5 py-3">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="w-28 shrink-0 tabular-nums text-slate-500">
                            {new Date(a.createdAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}
                          </span>
                          <span className="font-medium text-slate-900">Đổi thông số tự động loại</span>
                        </div>
                        <ul className="space-y-0.5 text-xs text-slate-500 sm:pl-[7.75rem]">
                          {a.grounds.map((g, i) => (
                            <li key={i}>{g}</li>
                          ))}
                        </ul>
                      </li>
                    );
                  }
                  return (
                    <li key={a.id} className="space-y-1.5 py-3">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="w-28 shrink-0 tabular-nums text-slate-500">
                          {new Date(a.createdAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}
                        </span>
                        <span className="font-medium text-slate-900">
                          {a.status === "PLANNED" ? "Sẽ loại" : removing ? "Loại" : "Khôi phục"} {formatNumber(a.videos.length)} video
                        </span>
                        <Badge className={a.source === "manual" ? "bg-slate-100 text-slate-500" : "bg-violet-50 text-violet-700"}>
                          {a.source === "manual"
                            ? removing
                              ? "Loại thủ công"
                              : "Khôi phục thủ công"
                            : removing
                              ? "Trợ lý tự động loại"
                              : "Trợ lý tự động khôi phục"}
                        </Badge>
                        {a.status === "PLANNED" ? (
                          <Badge className="bg-amber-50 text-amber-700" title="Chế độ Diễn tập: Trợ lý chỉ ghi sổ video sẽ loại, chưa gửi lệnh lên TikTok.">
                            Diễn tập — chưa loại
                          </Badge>
                        ) : a.status === "SUCCESS" ? (
                          <Badge className="bg-emerald-50 text-emerald-700">Đã gửi lên TikTok</Badge>
                        ) : a.status === "SENDING" ? (
                          <Badge
                            className="bg-amber-50 text-amber-700"
                            title="Hubsell đã ghi sổ và gửi lệnh nhưng chưa xác nhận được kết quả từ TikTok. Lượt chấm kế tiếp sẽ đối chiếu với trạng thái thật của từng video rồi chốt dòng này."
                          >
                            Đang gửi — chưa xác nhận
                          </Badge>
                        ) : (
                          <Badge className="bg-rose-50 text-red-500">TikTok từ chối</Badge>
                        )}
                      </div>
                      {/* A4 — KHÔI PHỤC từ dòng lệnh: máy (hay người) loại nhầm thì hoàn tác ngay tại đây, khỏi lọc "Đã loại" rồi tick
                          từng video. Chỉ với lệnh loại ĐÃ gửi lên sàn. Từng video có nút riêng ở dòng mã video bên dưới (anh Trung
                          24/10: khách chỉ muốn lấy lại MỘT video); nút "cả lệnh" chỉ bày khi còn ≥ 2 video bị loại — 1 video thì hai nút
                          làm cùng một việc chỉ gây rối. */}
                      {restorableLog &&
                        (() => {
                          const left = new Set(undoRowsOf(a.videos.map((x) => x.videoId)).map((v) => v.videoId)).size;
                          if (left === 0) {
                            // Lệnh vừa gửi: TikTok cần ~20 phút mới đổi trạng thái video → lúc này video CHƯA nằm trong danh sách Đã loại.
                            // Nói "không còn bị loại" là sai (anh Trung 18/09 vừa loại 3 video đã thấy ngay câu đó) — phải nói đang chờ sàn.
                            const waiting = Date.now() - new Date(a.createdAt).getTime() < 30 * 60_000;
                            // Đã bấm khôi phục (từng video hoặc cả lệnh) mà sàn chưa áp dụng → nói đúng là đang khôi phục.
                            const restoringNow = a.videos.some((x) => videoById.get(x.videoId)?.pending === "ADD");
                            return (
                              <p className={cn("text-xs sm:pl-[7.75rem]", waiting || restoringNow ? "text-amber-700" : "text-slate-400")}>
                                {waiting
                                  ? "TikTok đang áp dụng lệnh (khoảng 20 phút). Xong thì nút Khôi phục hiện ở từng video bên dưới."
                                  : restoringNow
                                    ? "TikTok đang khôi phục video của lệnh này (khoảng 20 phút)."
                                    : "Các video của lệnh này không còn bị loại."}
                              </p>
                            );
                          }
                          if (left < 2) return null;
                          return (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:pl-[7.75rem]">
                              <Button
                                size="sm"
                                variant="outline"
                                className={RESTORE_BUTTON}
                                disabled={!canAct}
                                title={restoreDisabledTitle}
                                onClick={() => setUndo({ logId: a.id, videoIds: null })}
                              >
                                <RotateCcw className="size-4" />
                                Khôi phục cả {formatNumber(left)} video
                              </Button>
                              {left < a.videos.length && (
                                <span className="text-xs text-slate-500">
                                  còn {formatNumber(left)}/{formatNumber(a.videos.length)} video của lệnh đang bị loại
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      {a.grounds.length > 0 && (
                        <div className="space-y-1 text-xs text-slate-500 sm:pl-[7.75rem]">
                          {a.grounds.map((g, i) => {
                            const { head, points } = groundParts(g);
                            return (
                              <div key={i}>
                                <p>Căn cứ: {head}</p>
                                {points.length > 0 && (
                                  <ul className="mt-0.5 list-disc space-y-0.5 pl-9 marker:text-slate-400">
                                    {points.map((p, j) => (
                                      <li key={j}>{p}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {/* Từng video của lệnh: MÃ là link mở thẳng video trên TikTok (anh Trung 24/10: khách muốn bấm mã là xem được
                          video) + nút sao chép riêng + số liệu lúc thao tác + nút Khôi phục RIÊNG video đó (hoặc trạng thái hiện tại). */}
                      <ul className="space-y-1 sm:pl-[7.75rem]">
                        {a.videos.map((x) => {
                          const row = restorableLog ? videoById.get(x.videoId) : undefined;
                          const state = !row
                            ? null
                            : row.pending === "ADD"
                              ? "waiting"
                              : row.pending === "REMOVE"
                                ? null // lệnh loại vừa gửi — dòng chữ hổ phách của lệnh đã nói đang chờ sàn
                                : row.excluded
                                  ? "restorable"
                                  : "back";
                          return (
                            <li key={x.videoId} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                              <a
                                href={tiktokVideoUrl(x.videoId)}
                                target="_blank"
                                rel="noreferrer"
                                title="Mở video trên TikTok"
                                className="inline-flex items-center gap-1 tabular-nums text-slate-900 underline-offset-2 hover:underline"
                              >
                                {x.videoId}
                                <ExternalLink className="size-3.5 text-slate-400" />
                              </a>
                              <button
                                type="button"
                                onClick={() => void copyVideoId(x.videoId)}
                                title="Sao chép mã video"
                                aria-label="Sao chép mã video"
                                className="rounded p-0.5 text-slate-400 hover:text-slate-900"
                              >
                                {copiedId === x.videoId ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                              </button>
                              {x.note && <span className="text-slate-500">{x.note}</span>}
                              {state === "restorable" && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  className={cn(RESTORE_BUTTON, "ml-0.5")}
                                  disabled={!canAct}
                                  title={restoreDisabledTitle}
                                  onClick={() => setUndo({ logId: a.id, videoIds: [x.videoId] })}
                                >
                                  <RotateCcw />
                                  Khôi phục
                                </Button>
                              )}
                              {state === "waiting" && <span className="text-amber-700">đang chờ TikTok khôi phục</span>}
                              {state === "back" && <span className="text-slate-400">không còn bị loại</span>}
                            </li>
                          );
                        })}
                      </ul>
                      {a.status === "FAILED" && a.error && <p className="text-xs text-red-500 sm:pl-[7.75rem]">{a.error}</p>}
                      {/* Dòng từng kẹt "đang gửi" rồi được đối chiếu lại: ghi chú cách chốt nằm ở cột error dù kết quả là thành công. */}
                      {/* Lượt chấm hôm sau soi lại lệnh loại (B7): video VẪN đang phân phối = sàn không áp dụng lệnh → tô vàng cho nổi. */}
                      {a.status === "SUCCESS" && a.error && (
                        <p className={cn("text-xs sm:pl-[7.75rem]", a.error.includes("VẪN đang") ? "text-amber-700" : "text-slate-500")}>{a.error}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
              {/* Chia trang kiểu "Tải thêm": sổ chỉ dài dần theo ngày, khách đọc từ mới tới cũ — không cần số trang. */}
              {historyQ.hasNextPage && historyTotal != null && (
                <div className="pt-1">
                  <Button size="sm" variant="outline" onClick={() => void historyQ.fetchNextPage()} disabled={historyQ.isFetchingNextPage}>
                    {historyQ.isFetchingNextPage
                      ? "Đang tải…"
                      : `Tải thêm ${formatNumber(Math.min(20, historyTotal - historyItems.length))} / còn ${formatNumber(historyTotal - historyItems.length)} lệnh cũ hơn`}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Lần đầu chủ shop mở trang: nói trước "đơn giảm trước, lãi tăng sau" (anh Trung 25/10). Nhường khi popup cấu hình đang mở. */}
      {c && <TiktokAssistantFirstNotice owner={owner} breakeven={c.breakeven} suspended={autoOpen} />}

      {c && (
        <TiktokAutoRuleDialog
          open={autoOpen}
          onOpenChange={(o) => {
            setAutoOpen(o);
            if (!o) setAutoRunNow(false);
          }}
          startRunNow={autoRunNow}
          campaignRowId={campaignRowId}
          campaignName={c.name || `Chiến dịch #${c.campaignId}`}
        />
      )}

      <Dialog open={undoLog != null} onOpenChange={(open) => !sending && !open && setUndo(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {undoVideoIds.length === 1
                ? "Khôi phục video này?"
                : `Khôi phục cả ${formatNumber(undoVideoIds.length)} video của lệnh ${
                    undoLog ? new Date(undoLog.createdAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }) : ""
                  }?`}
            </DialogTitle>
            <DialogDescription>
              TikTok sẽ đưa {undoVideoIds.length === 1 ? "video" : "các video"} này trở lại chiến dịch {c?.name} và có thể phân phối tiếp, có hiệu
              lực sau khoảng 20 phút. Trợ lý tự động sẽ không loại lại trong 30 ngày.
            </DialogDescription>
          </DialogHeader>
          {/* Liệt kê mã để khách chắc mình đang lấy lại đúng video (lệnh 10 video thì chỉ in 5 đầu). */}
          <ul className="space-y-0.5 text-xs tabular-nums text-slate-500">
            {undoVideoIds.slice(0, 5).map((id) => (
              <li key={id}>{id}</li>
            ))}
            {undoVideoIds.length > 5 && <li>… và {formatNumber(undoVideoIds.length - 5)} video nữa</li>}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUndo(null)} disabled={sending}>
              Hủy
            </Button>
            <Button onClick={() => void runUndo()} disabled={sending || undoRows.length === 0}>
              {sending ? "Đang gửi…" : undoVideoIds.length === 1 ? "Khôi phục" : `Khôi phục cả ${formatNumber(undoVideoIds.length)} video`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmOpen} onOpenChange={(open) => !sending && setConfirmOpen(open)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {restoring ? "Khôi phục" : "Loại"} {formatNumber(pickedRows.length)} video {restoring ? "vào" : "khỏi"} chiến dịch{" "}
              {c?.name}?
            </DialogTitle>
            <DialogDescription>
              {restoring
                ? "TikTok sẽ đưa các video này trở lại chiến dịch và có thể phân phối tiếp."
                : "TikTok sẽ ngừng dùng các video này để quảng cáo trong chiến dịch. Video trên kênh không bị ảnh hưởng."}{" "}
              Lệnh có hiệu lực sau khoảng 20 phút{restoring ? "." : " và khôi phục được bất cứ lúc nào ở mục Đã loại."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={sending}>
              Hủy
            </Button>
            <Button
              onClick={() => void runAction()}
              disabled={sending}
              className={restoring ? undefined : "bg-red-600 text-white hover:bg-red-700"}
            >
              {sending ? "Đang gửi…" : restoring ? "Khôi phục" : "Loại video"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
