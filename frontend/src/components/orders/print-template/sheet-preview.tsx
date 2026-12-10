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
import {
  DEFAULT_SAMPLE,
  LAYOUT_OPTIONS,
  NOTES_SAMPLE,
  featuredSamples,
  notesSwitchOn,
  platformNotes,
  platformSupport,
  previewPlatforms,
  tailOnlyOn,
} from "@/lib/print-template";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

import { LabelArt } from "./label-art";

/**
 * TỜ IN XEM TRƯỚC (09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.14)
 *
 * Phần chú thích vẽ từ ĐÚNG danh sách lệnh vẽ mà máy chủ dùng để in (cùng bộ dàn trang, cùng
 * khuôn tem) → thấy gì in ra nấy; trình duyệt không tự dàn chữ. Phần của sàn là HÌNH TEM MẪU vẽ
 * giống tem thật của từng sàn (label-art.tsx — cùng bố cục với tệp "In thử" của máy chủ); kiểu
 * "Rút gọn" cắt hình tem theo đúng các mảnh máy chủ giữ lại; mẫu khuyết phủ trắng các ô bị bỏ. Mẫu đang TẮT thì vẽ nguyên tem sàn,
 * không vẽ chú thích — trừ khi shop còn bật "In ghi chú của đơn" và sàn có mẫu chỉ-in-ghi-chú: khi đó vẽ đúng
 * tờ sẽ in lúc này (ghi chú của đơn mẫu ở đuôi tem, phần còn lại nguyên tem sàn). Giấy in nhiệt luôn trắng nên tờ giấy giữ màu trắng cả ở nền tối.
 * Phông Roboto = phông máy chủ nhúng vào tệp in, để bề rộng chữ trên màn khớp tờ giấy.
 */

const roboto = Roboto({ subsets: ["latin", "vietnamese"], weight: ["400", "700"], display: "swap" });

const INK: Record<PrintInk, string> = { black: "#000000", white: "#ffffff", gray: "#8c8c8c" };
const ZONE_MARK = "#10b981";

/** Đường viền hình chữ L quanh khung ghi chú khuyết góc trên-trái (nới ra 1,5 pt như viền khung thường). */
function notchOutline(zone: { left: number; top: number; width: number; height: number }, notch: { width: number; height: number }): string {
  const g = 1.5;
  const l = zone.left - g;
  const t = zone.top - g;
  const r = zone.left + zone.width + g;
  const b = zone.top + zone.height + g;
  const nx = zone.left + notch.width - g;
  const ny = zone.top + notch.height - g;
  return `M${nx} ${t} H${r} V${b} H${l} V${ny} H${nx} Z`;
}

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

function LabelSheet({
  platform,
  preview,
  showOps,
  off,
}: {
  platform: ChannelName;
  preview: PrintTemplatePreview;
  /** Sàn in được chú thích. */
  showOps: boolean;
  /** Mẫu đang tắt → tờ in ra là nguyên tem sàn. */
  off: boolean;
}) {
  const id = React.useId().replace(/:/g, "");
  const { page, zone, label } = preview;
  const draw = showOps && !off;
  const keep = draw ? preview.keep : null;
  // Mẫu khuyết: tem sàn vẫn vẽ đủ, chỉ phủ trắng các ô bị bỏ rồi đặt lại mảnh cần giữ.
  const cover = draw ? (preview.cover ?? null) : null;
  return (
    <svg
      viewBox={`0 0 ${page.width} ${page.height}`}
      role="img"
      aria-label="Tờ vận đơn xem trước"
      className="block h-auto w-full rounded-sm shadow-md ring-1 ring-black/10"
      style={{ fontFamily: roboto.style.fontFamily, background: "#ffffff" }}
    >
      <rect width={page.width} height={page.height} fill="#ffffff" />
      {(cover || !keep) && <LabelArt platform={platform} preview={preview} id={`${id}-a`} />}
      {cover?.map((c, i) => <rect key={i} x={c.left} y={c.top} width={c.width} height={c.height} fill="#ffffff" />)}
      {(keep || cover) && (
        <>
          {(keep ?? []).map((k, i) => (
            <g key={i}>
              <clipPath id={`${id}-keep${i}`}>
                <rect x={k.to.left} y={k.to.top} width={k.from.width * k.scale} height={k.from.height * k.scale} />
              </clipPath>
              <g clipPath={`url(#${id}-keep${i})`}>
                <g transform={`translate(${k.to.left - k.from.left * k.scale} ${k.to.top - k.from.top * k.scale}) scale(${k.scale})`}>
                  <LabelArt platform={platform} preview={preview} id={`${id}-a${i}`} />
                </g>
              </g>
            </g>
          ))}
          {preview.rules.map((l, i) => (
            <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="#111111" strokeWidth={0.9} />
          ))}
        </>
      )}
      {draw && (
        <g transform={`translate(${zone.left} ${zone.top})`}>
          {label.ops.map((op, i) => (
            <Op key={i} op={op} />
          ))}
        </g>
      )}
      {draw && preview.footer && (
        <>
          <g transform={`translate(${preview.footer.zone.left} ${preview.footer.zone.top})`}>
            {preview.footer.label.ops.map((op, i) => (
              <Op key={i} op={op} />
            ))}
          </g>
          {preview.footer.label.frame.notch ? (
            // Khung ghi chú khuyết góc (ôm ô mã QR của tem): nét đứt đi theo hình chữ L, không trùm lên ô của tem.
            <path
              d={notchOutline(preview.footer.zone, preview.footer.label.frame.notch)}
              fill="none"
              stroke={ZONE_MARK}
              strokeWidth={1}
              strokeDasharray="4 3"
              strokeLinejoin="round"
            />
          ) : (
            <rect
              x={preview.footer.zone.left - 1.5}
              y={preview.footer.zone.top - 1.5}
              width={preview.footer.zone.width + 3}
              height={preview.footer.zone.height + 3}
              rx={2}
              fill="none"
              stroke={ZONE_MARK}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
          )}
        </>
      )}
      {(draw ? label.ops.length > 0 : preview.layout !== "compact" && !preview.tailOnly) && (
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
      )}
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
  const [pickedSample, setPickedSample] = React.useState<string | null>(null);
  const [printing, setPrinting] = React.useState(false);

  const platform = pickedPlatform && platforms.includes(pickedPlatform) ? pickedPlatform : platforms[0];
  const support = platformSupport(state, platform);
  // Tùy chỉnh tắt nhưng còn in ghi chú của đơn, và sàn này có mẫu chỉ-in-ghi-chú → tờ xem trước là mẫu đó.
  const notes = platformNotes(state, platform);
  const notesMode = !template.enabled && notesSwitchOn(template) && notes !== null && support !== "none";
  // Chưa chọn đơn mẫu: mẫu chỉ-in-ghi-chú mở sẵn đơn CÓ ghi chú, để thấy ngay ghi chú nằm ở đâu.
  // Mẫu Chuẩn của sàn giữ nguyên ô hàng hóa (Shopee): Hubsell chỉ in ở đuôi vận đơn → cũng mở sẵn đơn có ghi chú.
  const tailMode = template.enabled && support === "full" && tailOnlyOn(state, platform, template);
  const wanted = pickedSample ?? (notesMode || tailMode ? NOTES_SAMPLE : DEFAULT_SAMPLE);
  const sample = samples.some((s) => s.key === wanted) ? wanted : (samples[0]?.key ?? DEFAULT_SAMPLE);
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
            <LabelSheet platform={platform} preview={preview} showOps={support !== "none"} off={!template.enabled && !notesMode} />
            {support !== "none" &&
              template.enabled &&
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
        ) : notesMode ? (
          <>
            <p className="text-sm text-slate-700">
              {preview?.footer
                ? "Đang in ghi chú của đơn ở đuôi vận đơn (khung nét đứt). Phần còn lại là nguyên phiếu của sàn."
                : "Đơn mẫu này không có ghi chú nên in nguyên phiếu của sàn. Chọn đơn mẫu “Ghi chú ngắn” để xem ghi chú nằm ở đâu."}
            </p>
            {notes?.carriers && notes.carriers.length > 0 && (
              <p className="text-sm text-slate-700">
                Áp dụng cho đơn {platformLabel} giao qua {notes.carriers.join(", ")}. Đơn của hãng vận chuyển khác in
                nguyên phiếu của sàn.
              </p>
            )}
            {preview?.footer?.label.truncatedNotes && (
              <p className="text-sm text-slate-700">Ghi chú dài quá khung nên được cắt bớt ở cuối bằng dấu “…”.</p>
            )}
          </>
        ) : !template.enabled ? (
          <p className="text-sm text-slate-700">
            Đang tắt — vận đơn {platformLabel} in nguyên phiếu của sàn như hình.
            {preview?.tailOnly
              ? ""
              : notesSwitchOn(template)
                ? " Bật “In thêm thông tin đóng hàng” để in ghi chú và nội dung khác vào khung nét đứt."
                : " Bật một trong hai công tắc để in thêm lên vận đơn."}
          </p>
        ) : (
          <>
            {preview?.tailOnly && (
              <p className="text-sm text-slate-700">
                Mẫu Chuẩn giữ nguyên ô hàng hóa trên vận đơn {platformLabel}: tên, phân loại, số lượng in như tem của
                sàn. Hubsell chỉ in ghi chú của đơn và dòng nhắn của shop ở đuôi vận đơn
                {preview.footer
                  ? " (khung nét đứt)."
                  : ". Đơn mẫu này không có ghi chú và shop chưa đặt dòng nhắn nên in nguyên phiếu của sàn."}{" "}
                Bảng sản phẩm, các dấu và giờ in không in trên vận đơn {platformLabel} ở mẫu này.
              </p>
            )}
            {support === "table-only" && (
              <p className="text-sm text-slate-700">
                Trên vận đơn {platformLabel} hiện mới in được bảng sản phẩm và dòng nhắn.
              </p>
            )}
            {preview && preview.layout !== template.layout && (
              <p className="text-sm text-slate-700">
                Vận đơn {platformLabel} chưa in được mẫu {LAYOUT_OPTIONS.find((o) => o.key === template.layout)?.title} — đơn{" "}
                {platformLabel} in theo mẫu Chuẩn như hình.
              </p>
            )}
            {support === "full" && carriers && carriers.length > 0 && (
              <p className="text-sm text-slate-700">
                Vận đơn {platformLabel} hiện in được chú thích với đơn giao qua {carriers.join(", ")}. Đơn của hãng vận
                chuyển khác vẫn in nguyên phiếu của sàn.
              </p>
            )}
            {preview && preview.sheets.length > 0 && (
              <p className="text-sm text-slate-700">
                Đơn này nhiều sản phẩm, bảng hàng không vừa vận đơn nên in thêm {preview.sheets.length} tờ kèm. Không dòng
                hàng nào bị cắt.
              </p>
            )}
            {(preview?.label.truncatedNotes || preview?.footer?.label.truncatedNotes) && (
              <p className="text-sm text-slate-700">Ghi chú dài quá khung nên được cắt bớt ở cuối bằng dấu “…”.</p>
            )}
          </>
        )}
        <p className={TEXT_SUB}>
          Khung nét đứt là phần Hubsell in thêm. Đơn và tem ở đây là mẫu minh họa
          {platform === "SHOPEE"
            ? " (tem SPX Express)"
            : platform === "TIKTOK"
              ? " (tem J&T Express, giao tiêu chuẩn — tem của hãng khác có nửa trên khác)"
              : ""}
          ; người mua, địa chỉ, mã đều là dữ liệu giả.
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
