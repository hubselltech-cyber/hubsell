import React from "react";
import { View } from "react-native";
import Svg, { G, Line, Rect, Text as SvgText } from "react-native-svg";
import type { PrintComposed, PrintDrawOp, PrintInk, PrintTemplatePreview } from "@/lib/label-template";

/**
 * TỜ IN XEM TRƯỚC của màn Tùy chỉnh phiếu in (viết lại 09/12/2026).
 *
 * Phần chú thích vẽ từ ĐÚNG danh sách lệnh vẽ mà máy chủ dùng để in (cùng bộ dàn trang, cùng
 * khuôn tem) → thấy gì in ra nấy; app không tự dàn chữ (bản 19/11 chép tay luật ghép chữ nên
 * lệch dần với máy chủ). Phần của sàn (mã vạch, địa chỉ) chỉ là khung xám minh họa. Giấy in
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
const SKELETON = "#e2e8f0";
const SKELETON_TEXT = "#94a3b8";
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

/** Vạch mã vạch minh họa — dãy bề rộng cố định, không mang dữ liệu. */
const BARS = [2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 3, 1, 2, 1, 1, 3, 2, 1, 2, 1, 3, 1, 1, 2, 1, 3];
/** Vị trí bắt đầu của từng vạch (đơn vị mô-đun, mỗi vạch cách nhau một mô-đun trắng). */
const BAR_STARTS = BARS.map((_, i) => BARS.slice(0, i).reduce((a, b) => a + b + 1, 0));
const BAR_TOTAL = BARS.reduce((a, b) => a + b + 1, 0);

function Barcode({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const unit = width / BAR_TOTAL;
  return (
    <G>
      {BARS.map((w, i) => (
        <Rect key={i} x={x + BAR_STARTS[i] * unit} y={y} width={w * unit} height={height} fill={SKELETON_TEXT} />
      ))}
    </G>
  );
}

/** Khung xám cho phần tem của sàn ở trên và dưới vùng chú thích. */
function CarrierSkeleton({ preview }: { preview: PrintTemplatePreview }) {
  const { page, zone } = preview;
  const left = zone.left;
  const width = zone.width;
  const above = zone.top;
  const belowTop = zone.top + zone.height;
  const below = page.height - belowTop;
  const boxTop = 96;
  return (
    <G>
      {above > 150 ? (
        <>
          <Rect x={left} y={12} width={width * 0.28} height={9} rx={2} fill={SKELETON} />
          <Rect x={left + width * 0.72} y={12} width={width * 0.28} height={9} rx={2} fill={SKELETON} />
          <Barcode x={left + width * 0.16} y={30} width={width * 0.68} height={36} />
          <Rect x={left + width * 0.3} y={73} width={width * 0.4} height={9} rx={2} fill={SKELETON} />
          <Rect x={left} y={boxTop} width={width} height={above - boxTop} fill="none" stroke={SKELETON} strokeWidth={1} />
          {[0, 1, 2, 3].map((i) => (
            <Rect
              key={i}
              x={left + 8}
              y={boxTop + 12 + i * 15}
              width={width * (i === 0 ? 0.34 : i === 3 ? 0.42 : 0.52)}
              height={6}
              rx={2}
              fill={SKELETON}
            />
          ))}
          <Rect x={left + width * 0.66} y={boxTop + 12} width={width * 0.24} height={14} rx={2} fill={SKELETON} />
          <Rect x={left + width * 0.66} y={boxTop + 32} width={width * 0.3} height={14} rx={2} fill={SKELETON} />
          <SvgText x={left + width / 2} y={above - 12} textAnchor="middle" fontSize={7} fill={SKELETON_TEXT}>
            Phần của sàn: mã vạch, địa chỉ — giữ nguyên
          </SvgText>
        </>
      ) : null}
      {below > 40 ? (
        <>
          <Rect x={left} y={belowTop} width={width} height={below - 8} fill="none" stroke={SKELETON} strokeWidth={1} />
          <Rect x={left + 8} y={belowTop + 12} width={width * 0.3} height={6} rx={2} fill={SKELETON} />
          <Rect x={left + 8} y={belowTop + 26} width={width * 0.2} height={12} rx={2} fill={SKELETON} />
          <Rect x={left + width * 0.6} y={belowTop + 12} width={width * 0.3} height={6} rx={2} fill={SKELETON} />
        </>
      ) : null}
    </G>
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

/**
 * Tờ vận đơn: khung xám của sàn + phần Hubsell in thêm trong khung nét đứt.
 * `showOps` = false khi sàn chưa in được chú thích; `dimmed` khi mẫu đang tắt (vẽ mờ để thấy
 * bật lên thì ra gì).
 */
export function LabelSheet({
  preview,
  width,
  showOps,
  dimmed,
}: {
  preview: PrintTemplatePreview;
  width: number;
  showOps: boolean;
  dimmed: boolean;
}) {
  const { page, zone, label } = preview;
  const height = Math.round((width * page.height) / page.width);
  return (
    <Paper width={width} height={height}>
      <Svg
        width={width - 2}
        height={height - 2}
        viewBox={`0 0 ${page.width} ${page.height}`}
        accessibilityLabel="Tờ vận đơn xem trước"
      >
        <CarrierSkeleton preview={preview} />
        {showOps ? (
          <G x={zone.left} y={zone.top} opacity={dimmed ? 0.3 : 1}>
            {label.ops.map((op, i) => (
              <Op key={i} op={op} />
            ))}
          </G>
        ) : null}
        <Rect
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
        <G x={margin} y={margin}>
          {sheet.ops.map((op, i) => (
            <Op key={i} op={op} />
          ))}
        </G>
      </Svg>
    </Paper>
  );
}
