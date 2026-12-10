import React, { useId } from "react";
import { View } from "react-native";
import Svg, { ClipPath, Defs, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import type {
  PrintBox,
  PrintComposed,
  PrintDrawOp,
  PrintInk,
  PrintTemplatePreview,
  TemplatePlatform,
} from "@/lib/label-template";
import { LabelArt } from "@/components/LabelArt";

/**
 * TỜ IN XEM TRƯỚC của màn Thiết lập phiếu in (viết lại 09/12/2026, theo kịp web 10/12/2026).
 *
 * Phần chú thích vẽ từ ĐÚNG danh sách lệnh vẽ mà máy chủ dùng để in (cùng bộ dàn trang, cùng
 * khuôn tem) → thấy gì in ra nấy; app không tự dàn chữ. Phần của sàn là HÌNH TEM MẪU vẽ giống tem
 * thật của từng sàn (LabelArt.tsx); kiểu "Rút gọn" cắt hình tem theo đúng các mảnh máy chủ giữ lại;
 * mẫu khuyết phủ trắng các ô bị bỏ. Cùng cách vẽ với sheet-preview.tsx của web. Giấy in
 * nhiệt luôn trắng nên tờ giấy giữ màu trắng cả ở giao diện tối.
 *
 * Chữ dùng Roboto — phông máy chủ nhúng vào tệp in — để bề rộng chữ trên màn khớp tờ giấy. Hai
 * nét là hai tệp phông riêng (assets/fonts), màn gọi nạp bằng `useFonts(LABEL_FONTS)`; KHÔNG
 * đặt fontWeight đậm kẻo máy tự tô đậm thêm lần nữa làm chữ rộng ra.
 */
export const LABEL_FONTS = {
  Roboto_400Regular: require("../../assets/fonts/Roboto_400Regular.ttf"),
  Roboto_700Bold: require("../../assets/fonts/Roboto_700Bold.ttf"),
};

const INK: Record<PrintInk, string> = { black: "#000000", white: "#ffffff", gray: "#8c8c8c" };
const ZONE_MARK = "#10b981";

/**
 * Lệnh vẽ chữ của máy chủ có khoảng trắng ở đầu / cuối (dấu " · " giữa các cột) và máy chủ đã
 * tính bề rộng CÓ các khoảng trắng đó. SVG trên web gộp và cắt khoảng trắng → chữ dính nhau;
 * đổi sang khoảng trắng không ngắt (cùng bề rộng trong Roboto) thì nền nào cũng giữ nguyên.
 */
const keepSpaces = (text: string) => text.replace(/ /g, " ");

function Op({ op }: { op: PrintDrawOp }) {
  if (op.op === "rect") {
    return (
      <Rect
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
    return <Line x1={op.x1} y1={op.y1} x2={op.x2} y2={op.y2} stroke={INK[op.ink]} strokeWidth={op.width} />;
  }
  return (
    <SvgText
      x={op.x}
      y={op.y}
      fontSize={op.size}
      fontFamily={op.bold ? "Roboto_700Bold" : "Roboto_400Regular"}
      fill={INK[op.ink]}
    >
      {keepSpaces(op.text)}
    </SvgText>
  );
}

function Paper({ width, height, children }: { width: number; height: number; children: React.ReactNode }) {
  return (
    <View
      style={{
        width,
        height,
        backgroundColor: "#ffffff",
        borderColor: "#cbd5e1",
        borderWidth: 1,
        borderRadius: 4,
        overflow: "hidden",
      }}
    >
      {children}
    </View>
  );
}

/** Viền nét đứt quanh một khung Hubsell in thêm (nới ra 1,5 pt); khung khuyết góc trên-trái thì viền đi hình chữ L. */
function ZoneMark({ zone, notch }: { zone: PrintBox; notch?: { width: number; height: number } }) {
  const g = 1.5;
  if (!notch) {
    return (
      <Rect
        x={zone.left - g}
        y={zone.top - g}
        width={zone.width + g * 2}
        height={zone.height + g * 2}
        rx={2}
        fill="none"
        stroke={ZONE_MARK}
        strokeWidth={1}
        strokeDasharray="4 3"
      />
    );
  }
  const l = zone.left - g;
  const t = zone.top - g;
  const r = zone.left + zone.width + g;
  const b = zone.top + zone.height + g;
  const nx = zone.left + notch.width - g;
  const ny = zone.top + notch.height - g;
  return (
    <Path
      d={`M${nx} ${t} H${r} V${b} H${l} V${ny} H${nx} Z`}
      fill="none"
      stroke={ZONE_MARK}
      strokeWidth={1}
      strokeDasharray="4 3"
      strokeLinejoin="round"
    />
  );
}

/**
 * Tờ vận đơn: hình tem mẫu của sàn + phần Hubsell in thêm trong khung nét đứt.
 * `showOps` = false khi sàn chưa in được chú thích; `off` khi tờ in ra là nguyên tem sàn (mẫu đang tắt và
 * không ở chế độ chỉ-in-ghi-chú) — khi đó chỉ còn khung nét đứt cho thấy bật lên thì in vào đâu.
 */
export function LabelSheet({
  platform,
  preview,
  width,
  showOps,
  off,
}: {
  platform: TemplatePlatform;
  preview: PrintTemplatePreview;
  width: number;
  showOps: boolean;
  off: boolean;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { page, zone, label } = preview;
  const height = Math.round((width * page.height) / page.width);
  const draw = showOps && !off;
  const keep = draw ? (preview.keep ?? null) : null;
  // Mẫu khuyết: tem sàn vẫn vẽ đủ, chỉ phủ trắng các ô bị bỏ rồi đặt lại mảnh cần giữ.
  const cover = draw ? (preview.cover ?? null) : null;
  const footer = draw ? (preview.footer ?? null) : null;
  const zoneMarked = draw ? label.ops.length > 0 : preview.layout !== "compact" && !preview.tailOnly;
  return (
    <Paper width={width} height={height}>
      <Svg
        width={width - 2}
        height={height - 2}
        viewBox={`0 0 ${page.width} ${page.height}`}
        accessibilityLabel="Tờ vận đơn xem trước"
      >
        {cover || !keep ? <LabelArt platform={platform} preview={preview} id={`${id}a`} /> : null}
        {cover?.map((c, i) => <Rect key={i} x={c.left} y={c.top} width={c.width} height={c.height} fill="#ffffff" />)}
        {keep || cover ? (
          <>
            {(keep ?? []).map((k, i) => (
              <G key={i}>
                <Defs>
                  <ClipPath id={`${id}k${i}`}>
                    <Rect x={k.to.left} y={k.to.top} width={k.from.width * k.scale} height={k.from.height * k.scale} />
                  </ClipPath>
                </Defs>
                <G clipPath={`url(#${id}k${i})`}>
                  <G
                    transform={`translate(${k.to.left - k.from.left * k.scale} ${k.to.top - k.from.top * k.scale}) scale(${k.scale})`}
                  >
                    <LabelArt platform={platform} preview={preview} id={`${id}a${i}`} />
                  </G>
                </G>
              </G>
            ))}
            {(preview.rules ?? []).map((l, i) => (
              <Line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="#111111" strokeWidth={0.9} />
            ))}
          </>
        ) : null}
        {draw ? (
          <G transform={`translate(${zone.left} ${zone.top})`}>
            {label.ops.map((op, i) => (
              <Op key={i} op={op} />
            ))}
          </G>
        ) : null}
        {footer ? (
          <>
            <G transform={`translate(${footer.zone.left} ${footer.zone.top})`}>
              {footer.label.ops.map((op, i) => (
                <Op key={i} op={op} />
              ))}
            </G>
            <ZoneMark zone={footer.zone} notch={footer.label.frame.notch} />
          </>
        ) : null}
        {zoneMarked ? <ZoneMark zone={zone} /> : null}
      </Svg>
    </Paper>
  );
}

/** Tờ kèm của đơn bảng hàng không vừa vận đơn. */
export function ExtraSheet({ sheet, width }: { sheet: PrintComposed; width: number }) {
  const margin = 12;
  const boxW = sheet.frame.width + margin * 2;
  const boxH = sheet.frame.height + margin * 2;
  const height = Math.round((width * boxH) / boxW);
  return (
    <Paper width={width} height={height}>
      <Svg width={width - 2} height={height - 2} viewBox={`0 0 ${boxW} ${boxH}`} accessibilityLabel="Tờ kèm xem trước">
        <G transform={`translate(${margin} ${margin})`}>
          {sheet.ops.map((op, i) => (
            <Op key={i} op={op} />
          ))}
        </G>
      </Svg>
    </Paper>
  );
}
