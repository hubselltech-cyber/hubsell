"use client";

import * as React from "react";
import { Roboto } from "next/font/google";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import {
  ApiError,
  fetchPrintTemplatePreview,
  fetchPrintTemplatePreviewPdf,
  type ChannelName,
  type PrintComposed,
  type PrintDrawOp,
  type PrintInk,
  type PrintTemplate,
  type PrintTemplatePreview,
  type PrintTemplateState,
} from "@/lib/api";
import { CHANNEL_META } from "@/lib/channel-meta";
import { printPdfBlob } from "@/lib/print-labels";
import { DEFAULT_SAMPLE, featuredSamples, platformSupport, previewPlatforms } from "@/lib/print-template";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * TỜ IN XEM TRƯỚC (09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.14)
 *
 * Phần chú thích vẽ từ ĐÚNG danh sách lệnh vẽ mà máy chủ dùng để in (cùng bộ dàn trang, cùng
 * khuôn tem) → thấy gì in ra nấy; trình duyệt không tự dàn chữ. Phần của sàn (mã vạch, địa chỉ)
 * chỉ là khung xám minh họa. Giấy in nhiệt luôn trắng nên tờ giấy giữ màu trắng cả ở nền tối.
 * Phông Roboto = phông máy chủ nhúng vào tệp in, để bề rộng chữ trên màn khớp tờ giấy.
 */

const roboto = Roboto({ subsets: ["latin", "vietnamese"], weight: ["400", "700"], display: "swap" });

const INK: Record<PrintInk, string> = { black: "#000000", white: "#ffffff", gray: "#8c8c8c" };
const SKELETON = "#e2e8f0";
const SKELETON_TEXT = "#94a3b8";
const ZONE_MARK = "#10b981";

function Op({ op }: { op: PrintDrawOp }) {
  if (op.op === "rect") {
    return (
      <rect
        x={op.x}
        y={op.y}
        width={op.w}
        height={op.h}
        fill={op.fill ? INK[op.fill] : "none"}
        stroke={op.stroke ? INK.black : "none"}
        strokeWidth={op.stroke ?? 0}
      />
    );
  }
  if (op.op === "line") {
    return <line x1={op.x1} y1={op.y1} x2={op.x2} y2={op.y2} stroke={INK[op.ink]} strokeWidth={op.width} />;
  }
  return (
    <text x={op.x} y={op.y} fontSize={op.size} fontWeight={op.bold ? 700 : 400} fill={INK[op.ink]} xmlSpace="preserve">
      {op.text}
    </text>
  );
}

/** Vạch mã vạch minh họa — dãy bề rộng cố định, không mang dữ liệu. */
const BARS = [2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 3, 1, 2, 1, 1, 3, 2, 1, 2, 1, 3, 1, 1, 2, 1, 3];
/** Vị trí bắt đầu của từng vạch (đơn vị mô-đun, mỗi vạch cách nhau một mô-đun trắng). */
const BAR_STARTS = BARS.map((_, i) => BARS.slice(0, i).reduce((a, b) => a + b + 1, 0));
const BAR_TOTAL = BARS.reduce((a, b) => a + b + 1, 0);

function Barcode({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const unit = width / BAR_TOTAL;
  return (
    <g>
      {BARS.map((w, i) => (
        <rect key={i} x={x + BAR_STARTS[i] * unit} y={y} width={w * unit} height={height} fill={SKELETON_TEXT} />
      ))}
    </g>
  );
}

/** Khung xám cho phần tem của sàn ở trên và dưới khung chú thích. */
function CarrierSkeleton({ preview }: { preview: PrintTemplatePreview }) {
  const { page, zone } = preview;
  const left = zone.left;
  const width = zone.width;
  const above = zone.top;
  const belowTop = zone.top + zone.height;
  const below = page.height - belowTop;
  const boxTop = 96;
  return (
    <g>
      {above > 150 && (
        <>
          <rect x={left} y={12} width={width * 0.28} height={9} rx={2} fill={SKELETON} />
          <rect x={left + width * 0.72} y={12} width={width * 0.28} height={9} rx={2} fill={SKELETON} />
          <Barcode x={left + width * 0.16} y={30} width={width * 0.68} height={36} />
          <rect x={left + width * 0.3} y={73} width={width * 0.4} height={9} rx={2} fill={SKELETON} />
          <rect x={left} y={boxTop} width={width} height={above - boxTop} fill="none" stroke={SKELETON} strokeWidth={1} />
          {[0, 1, 2, 3].map((i) => (
            <rect key={i} x={left + 8} y={boxTop + 12 + i * 15} width={width * (i === 0 ? 0.34 : i === 3 ? 0.42 : 0.52)} height={6} rx={2} fill={SKELETON} />
          ))}
          <rect x={left + width * 0.66} y={boxTop + 12} width={width * 0.24} height={14} rx={2} fill={SKELETON} />
          <rect x={left + width * 0.66} y={boxTop + 32} width={width * 0.3} height={14} rx={2} fill={SKELETON} />
          <text x={left + width / 2} y={above - 12} textAnchor="middle" fontSize={7} fill={SKELETON_TEXT}>
            Phần của sàn: mã vạch, địa chỉ — giữ nguyên
          </text>
        </>
      )}
      {below > 40 && (
        <>
          <rect x={left} y={belowTop} width={width} height={below - 8} fill="none" stroke={SKELETON} strokeWidth={1} />
          <rect x={left + 8} y={belowTop + 12} width={width * 0.3} height={6} rx={2} fill={SKELETON} />
          <rect x={left + 8} y={belowTop + 26} width={width * 0.2} height={12} rx={2} fill={SKELETON} />
          <rect x={left + width * 0.6} y={belowTop + 12} width={width * 0.3} height={6} rx={2} fill={SKELETON} />
        </>
      )}
    </g>
  );
}

function LabelSheet({ preview, showOps, dimmed }: { preview: PrintTemplatePreview; showOps: boolean; dimmed: boolean }) {
  const { page, zone, label } = preview;
  return (
    <svg
      viewBox={`0 0 ${page.width} ${page.height}`}
      role="img"
      aria-label="Tờ vận đơn xem trước"
      className="block h-auto w-full rounded-sm shadow-md ring-1 ring-black/10"
      style={{ fontFamily: roboto.style.fontFamily, background: "#ffffff" }}
    >
      <rect width={page.width} height={page.height} fill="#ffffff" />
      <CarrierSkeleton preview={preview} />
      {showOps && (
        <g transform={`translate(${zone.left} ${zone.top})`} opacity={dimmed ? 0.3 : 1}>
          {label.ops.map((op, i) => (
            <Op key={i} op={op} />
          ))}
        </g>
      )}
      <rect
        x={zone.left - 1.5}
        y={zone.top - 1.5}
        width={zone.width + 3}
        height={zone.height + 3}
        rx={2}
        fill="none"
        stroke={ZONE_MARK}
        strokeWidth={1}
        strokeDasharray="4 3"
      />
    </svg>
  );
}

function ExtraSheet({ sheet }: { sheet: PrintComposed }) {
  const margin = 12;
  return (
    <svg
      viewBox={`0 0 ${sheet.frame.width + margin * 2} ${sheet.frame.height + margin * 2}`}
      role="img"
      aria-label="Tờ kèm xem trước"
      className="block h-auto w-full rounded-sm shadow-md ring-1 ring-black/10"
      style={{ fontFamily: roboto.style.fontFamily, background: "#ffffff" }}
    >
      <rect width="100%" height="100%" fill="#ffffff" />
      <g transform={`translate(${margin} ${margin})`}>
        {sheet.ops.map((op, i) => (
          <Op key={i} op={op} />
        ))}
      </g>
    </svg>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function PreviewPane({
  state,
  template,
  channelIds,
}: {
  state: PrintTemplateState;
  /** Bản NHÁP đang chỉnh — khung xem trước đổi theo từng ô tích. */
  template: PrintTemplate;
  /** Đang chỉnh mẫu riêng: các gian được gán (để chỉ hiện sàn của các gian đó). */
  channelIds?: string[];
}) {
  const platforms = React.useMemo(() => previewPlatforms(state, channelIds), [state, channelIds]);
  const samples = React.useMemo(() => featuredSamples(state.samples), [state.samples]);
  const [pickedPlatform, setPickedPlatform] = React.useState<ChannelName | null>(null);
  const [pickedSample, setPickedSample] = React.useState(DEFAULT_SAMPLE);
  const [printing, setPrinting] = React.useState(false);

  const platform = pickedPlatform && platforms.includes(pickedPlatform) ? pickedPlatform : platforms[0];
  const sample = samples.some((s) => s.key === pickedSample) ? pickedSample : (samples[0]?.key ?? DEFAULT_SAMPLE);
  const support = platformSupport(state, platform);
  const platformLabel = CHANNEL_META[platform].label;
  const carriers = state.platforms.find((p) => p.platform === platform)?.carriers ?? null;

  // Sàn mới in được bảng + dòng nhắn → xem trước đúng phần đó, không vẽ thứ chưa in được.
  const shown = React.useMemo<PrintTemplate>(
    () =>
      support === "table-only"
        ? { ...template, itemCount: false, express: false, reprint: false, buyerNote: false, sellerNote: false, printedAt: false, pickTable: { ...template.pickTable, location: false } }
        : template,
    [template, support]
  );
  const debounced = useDebounced(shown, 250);
  const query = useQuery({
    queryKey: ["print-template-preview", platform, sample, debounced] as const,
    queryFn: ({ signal }) => fetchPrintTemplatePreview({ platform, template: debounced, sample }, signal),
    placeholderData: (prev) => prev,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const preview = query.data;

  async function printSample() {
    setPrinting(true);
    try {
      const blob = await fetchPrintTemplatePreviewPdf({ platform, template: shown, sample });
      if (!printPdfBlob(blob)) toast.error("Trình duyệt đã chặn cửa sổ in. Hãy cho phép pop-up cho trang này rồi bấm lại.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Chưa tạo được tờ in thử");
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="space-y-3">
      {platforms.length > 1 && (
        <Segmented
          ariaLabel="Xem trước theo sàn"
          value={platform}
          onChange={setPickedPlatform}
          items={platforms.map((p) => ({ key: p, label: CHANNEL_META[p].label }))}
        />
      )}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Đơn mẫu">
        {samples.map((s) => (
          <button
            key={s.key}
            type="button"
            aria-pressed={s.key === sample}
            onClick={() => setPickedSample(s.key)}
            className={cn(
              "h-7 rounded-full border px-2.5 text-xs transition-colors",
              s.key === sample
                ? "border-primary bg-primary font-medium text-primary-foreground"
                : "border-border bg-card text-slate-700 hover:bg-muted"
            )}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="relative rounded-xl bg-muted p-4">
        {preview ? (
          <div className={cn("mx-auto max-w-[340px] space-y-3 transition-opacity", query.isFetching && "opacity-70")}>
            <LabelSheet preview={preview} showOps={support !== "none"} dimmed={!template.enabled} />
            {support !== "none" &&
              preview.sheets.map((sheet, i) => (
                <div key={i} className="space-y-1.5">
                  <p className={cn(TEXT_SUB, "text-center")}>
                    Tờ kèm {i + 1}/{preview.sheets.length} — in ngay sau vận đơn của đơn này
                  </p>
                  <ExtraSheet sheet={sheet} />
                </div>
              ))}
          </div>
        ) : (
          <div className="mx-auto flex aspect-[297/419] max-w-[340px] items-center justify-center rounded-sm bg-card text-sm text-muted-foreground">
            {query.isError ? "Chưa tải được tờ xem trước" : <Loader2 className="size-5 animate-spin" />}
          </div>
        )}
        {preview && query.isFetching && (
          <Loader2 className="absolute right-3 top-3 size-4 animate-spin text-muted-foreground" />
        )}
      </div>

      <div className="space-y-1.5">
        {support === "none" ? (
          <p className="text-sm text-slate-700">
            Hubsell chưa in được chú thích lên vận đơn {platformLabel}. Đơn {platformLabel} vẫn in nguyên phiếu của sàn.
          </p>
        ) : !template.enabled ? (
          <p className="text-sm text-slate-700">Đang tắt — vận đơn in nguyên phiếu của sàn. Bật công tắc để in phần mờ ở trên.</p>
        ) : (
          <>
            {support === "table-only" && (
              <p className="text-sm text-slate-700">
                Trên vận đơn {platformLabel} hiện mới in được bảng sản phẩm và dòng nhắn.
              </p>
            )}
            {support === "full" && carriers && carriers.length > 0 && (
              <p className="text-sm text-slate-700">
                Vận đơn {platformLabel} hiện in được chú thích với đơn giao qua {carriers.join(", ")}. Đơn của hãng vận
                chuyển khác vẫn in nguyên phiếu của sàn. Ô hàng hóa trên vận đơn thật hẹp hơn hình minh họa, nên đơn
                nhiều sản phẩm có thể cần tờ kèm sớm hơn.
              </p>
            )}
            {preview && preview.sheets.length > 0 && (
              <p className="text-sm text-slate-700">
                Đơn này nhiều sản phẩm, bảng hàng không vừa vận đơn nên in thêm {preview.sheets.length} tờ kèm. Không dòng
                hàng nào bị cắt.
              </p>
            )}
            {preview?.label.truncatedNotes && (
              <p className="text-sm text-slate-700">Ghi chú dài quá khung nên được cắt bớt ở cuối bằng dấu “…”.</p>
            )}
          </>
        )}
        <p className={TEXT_SUB}>
          Khung nét đứt là phần Hubsell in thêm. Đơn và tem ở đây là mẫu minh họa; phần của sàn giữ nguyên như sàn cấp.
        </p>
      </div>

      {support !== "none" && (
        <Button variant="outline" size="sm" onClick={printSample} disabled={printing}>
          {printing ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
          In thử tờ mẫu này
        </Button>
      )}
    </div>
  );
}
