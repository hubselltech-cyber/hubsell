import React, { useMemo } from "react";
import { ClipPath, Defs, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import type { PrintTemplatePreview, TemplatePlatform } from "@/lib/label-template";

/**
 * HÌNH TEM CỦA SÀN trên tờ xem trước của màn Thiết lập phiếu in (10/12/2026).
 *
 * Bản react-native-svg của frontend/src/components/orders/print-template/label-art.tsx — CÙNG tọa độ, cùng chữ;
 * sửa bố cục một bên thì sửa bên kia (và backend services/fulfillment/fake-label-pdf.ts, tệp "In thử"):
 *   · Shopee: theo số đo tem SPX Express thật;
 *   · TikTok: tem J&T Express kèm phiếu đóng gói (hai mã QR);
 *   · Lazada: tem thật là ảnh → bố cục minh họa chung.
 * Tọa độ: pt, gốc TRÊN-TRÁI của trang A6 (297,64 × 419,53). Người mua, địa chỉ, mã đều là dữ liệu giả.
 * Chữ dùng hai tệp phông Roboto (LabelPreview.LABEL_FONTS) — KHÔNG đặt fontWeight kẻo máy tô đậm thêm lần nữa.
 */

const K = "#111111";
const SHOPEE = "#ee4d2d";
const LAZADA_NAVY = "#0f146d";
const LAZADA_PINK = "#f02d7d";
const JT_RED = "#e60012";
const W = 297.64;

/** SVG trên web gộp khoảng trắng liền nhau → đổi sang khoảng trắng không ngắt (cùng bề rộng trong Roboto). */
const keepSpaces = (text: string) => text.replace(/ /g, " ");

function T({
  x,
  y,
  size,
  bold,
  fill = K,
  anchor,
  children,
}: {
  x: number;
  y: number;
  size: number;
  bold?: boolean;
  fill?: string;
  anchor?: "start" | "middle" | "end";
  children: string;
}) {
  return (
    <SvgText
      x={x}
      y={y}
      fontSize={size}
      fontFamily={bold ? "Roboto_700Bold" : "Roboto_400Regular"}
      fill={fill}
      textAnchor={anchor}
    >
      {keepSpaces(children)}
    </SvgText>
  );
}

/** Vạch mã vạch minh họa — dãy bề rộng cố định, không mang dữ liệu. */
const BARS = [2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 3, 1, 2, 1, 1, 3, 2, 1, 2, 1, 3, 1, 1, 2, 1, 3, 2, 2, 1, 1, 3, 1, 2, 1, 3, 1, 1, 2];
const BAR_STARTS = BARS.map((_, i) => BARS.slice(0, i).reduce((a, b) => a + b + 1, 0));
const BAR_TOTAL = BARS.reduce((a, b) => a + b + 1, 0);

/** Một <Path> cho cả dãy vạch — 48 <Rect> riêng làm tờ xem trước nặng gấp mấy lần khi vẽ lại theo từng công tắc. */
function Barcode({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const unit = width / BAR_TOTAL;
  const d = BARS.map((w, i) => `M${x + BAR_STARTS[i] * unit} ${y}h${w * unit}v${height}h${-w * unit}z`).join("");
  return <Path d={d} fill={K} />;
}

/** Ô vuông đen-trắng trông như mã QR (không mang dữ liệu) — suy từ mã vận đơn. */
function qrPath(seed: string): string {
  const n = 25;
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const finder = (r: number, c: number): boolean | null => {
    for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]] as const) {
      if (r >= r0 && r < r0 + 7 && c >= c0 && c < c0 + 7) {
        const dr = r - r0;
        const dc = c - c0;
        return dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
      }
    }
    return null;
  };
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      h = Math.imul(h ^ (r * 31 + c), 16777619);
      if (finder(r, c) ?? ((h >>> 13) & 1) === 1) d += `M${c} ${r}h1v1h-1z`;
    }
  }
  return d;
}

function FakeQr({ seed, x, y, size }: { seed: string; x: number; y: number; size: number }) {
  const d = useMemo(() => qrPath(seed), [seed]);
  return (
    <G transform={`translate(${x} ${y}) scale(${size / 25})`}>
      <Path d={d} fill={K} />
    </G>
  );
}

type GoodsLine = NonNullable<PrintTemplatePreview["lines"]>[number];
const goodsLine = (l: GoodsLine, i: number) => `${i + 1}. ${l.name}${l.variant ? `, ${l.variant}` : ""}, SL: ${l.quantity}`;
const totalQty = (lines: GoodsLine[]) => lines.reduce((s, l) => s + l.quantity, 0);

function SampleTag({ x, y, w, h, size }: { x: number; y: number; w: number; h: number; size: number }) {
  return (
    <G>
      <Rect x={x} y={y} width={w} height={h} fill={K} />
      <T x={x + w / 2} y={y + h - (h - size * 0.72) / 2} size={size} bold fill="#ffffff" anchor="middle">
        MẪU THỬ
      </T>
    </G>
  );
}

interface ArtProps {
  lines: GoodsLine[];
  trackingCode: string;
  orderCode: string;
  id: string;
}

/** Shopee · SPX Express — tọa độ = số đo tem thật, đổi sang gốc trên-trái (y = 419,53 − y của PDF). */
function ShopeeSpx({ lines, trackingCode, orderCode, id }: ArtProps) {
  const rule = (y: number, x2 = 288.8) => <Line x1={9.7} x2={x2} y1={y} y2={y} stroke={K} strokeWidth={0.8} />;
  const notes = [
    "Người gửi cam kết hàng hóa có đủ hóa đơn, chứng từ theo quy định và",
    "chịu trách nhiệm về nội dung hàng hóa. Kiểm tra tên sản phẩm và đối",
    "chiếu Mã vận đơn / Mã đơn hàng trên ứng dụng trước khi nhận hàng",
    "(dòng lưu ý của sàn trên tem mẫu).",
  ];
  return (
    <G>
      <Rect x={9.2} y={3.83} width={279.4} height={410.7} fill="none" stroke={K} strokeWidth={1} />

      {/* Dải đầu: logo sàn, logo hãng, mã vạch, mã vận đơn */}
      <Path d="M30 13.5h16l-1.2 11.6a2 2 0 0 1-2 1.8h-9.6a2 2 0 0 1-2-1.8z" fill={SHOPEE} />
      <Path d="M34.2 13.5a3.8 4.2 0 0 1 7.6 0" fill="none" stroke={SHOPEE} strokeWidth={1.3} />
      <T x={35.4} y={24.3} size={8} bold fill="#ffffff">
        S
      </T>
      <T x={49.5} y={27.5} size={19} bold fill={SHOPEE}>
        Shopee
      </T>
      <T x={37} y={62.03} size={30} bold fill={SHOPEE}>
        SPX
      </T>
      <T x={94} y={62.03} size={4.6} bold fill={SHOPEE}>
        EXPRESS
      </T>
      <Barcode x={138.5} y={6.43} width={143} height={27.7} />
      <T x={141.4} y={47.63} size={7.5} bold>
        {`Mã vận đơn: ${trackingCode}`}
      </T>
      <T x={140.4} y={60.33} size={7.5}>
        {`Mã đơn hàng: ${orderCode}`}
      </T>
      <SampleTag x={256} y={55.03} w={30} h={9} size={5.5} />
      {rule(67.43)}

      {/* Từ / Đến */}
      <Line x1={148.5} x2={148.5} y1={67.43} y2={140.03} stroke={K} strokeWidth={0.8} />
      <T x={11.3} y={75.33} size={7.5} bold>
        Từ:
      </T>
      <T x={11.3} y={85.73} size={7.5} bold>
        Gian hàng mẫu
      </T>
      <T x={11.3} y={93.23} size={7}>
        Hẻm 9*, đường T*** N***, Xã N** B*,
      </T>
      <T x={11.3} y={100.73} size={7}>
        Thành phố H* C** M***
      </T>
      <T x={151.3} y={75.33} size={7.5} bold>
        Đến:
      </T>
      <T x={151.3} y={85.73} size={7.5} bold>
        n****m
      </T>
      <T x={151.3} y={93.23} size={7}>
        Số 6* ngõ 1*, P******* D** T**,
      </T>
      <T x={151.3} y={100.73} size={7}>
        Phường T** M*, Quận H*** M**,
      </T>
      <T x={151.3} y={108.23} size={7}>
        Thành phố H* N**
      </T>
      {rule(140.03)}

      {/* Mã phân tuyến */}
      <Line x1={205} x2={205} y1={140.03} y2={167.73} stroke={K} strokeWidth={0.8} />
      <T x={107.35} y={159.13} size={17.2} bold anchor="middle">
        HN-21-08-HN03-N
      </T>
      <T x={246.9} y={158.53} size={14} bold anchor="middle">
        HN - 01
      </T>
      {rule(167.73, 287.3)}

      {/* Ô "Nội dung hàng": danh sách + dòng lưu ý của sàn ở cột trái; QR, mã phụ, ngày đặt ở cột phải */}
      <Defs>
        <ClipPath id={`${id}-goods`}>
          <Rect x={10.5} y={168.5} width={198.5} height={120.5} />
        </ClipPath>
      </Defs>
      <G clipPath={`url(#${id}-goods)`}>
        <T x={11.3} y={177.03} size={7} bold>
          {`Nội dung hàng (Tổng SL sản phẩm: ${totalQty(lines)})`}
        </T>
        {lines.slice(0, 13).map((l, i) => (
          <T key={i} x={11.3} y={189.03 + i * 7.5} size={6.8}>
            {goodsLine(l, i)}
          </T>
        ))}
      </G>
      <FakeQr seed={trackingCode} x={216.2} y={168.83} size={68.1} />
      <T x={250.25} y={254.13} size={12} bold anchor="middle">
        HCA-51-13-
      </T>
      <T x={250.25} y={266.03} size={12} bold anchor="middle">
        8PX-N
      </T>
      <T x={214.7} y={281.73} size={7.5}>
        Ngày đặt hàng:
      </T>
      <T x={250.25} y={296.73} size={11} bold anchor="middle">
        08-12-2026
      </T>
      <T x={250.25} y={308.73} size={11} bold anchor="middle">
        23:34
      </T>
      {notes.map((line, i) => (
        <T key={i} x={11.3} y={296.73 + i * 6} size={5.6}>
          {line}
        </T>
      ))}
      {rule(317.33, 287.3)}

      {/* Đuôi phiếu: tiền thu, khối lượng, ô chữ ký, chỉ dẫn giao hàng, chân tem của hãng */}
      <T x={12.7} y={325.93} size={7.5}>
        Tiền thu Người nhận:
      </T>
      <T x={151} y={325.93} size={7.5}>
        Khối lượng tối đa: 1.300 g
      </T>
      <T x={77.75} y={361.03} size={17.2} bold anchor="middle">
        0 VND
      </T>
      <Rect x={148.5} y={330.03} width={133.9} height={38.9} fill="none" stroke={K} strokeWidth={0.8} />
      <T x={215.45} y={337.13} size={7.5} bold anchor="middle">
        Chữ ký người nhận
      </T>
      <T x={215.45} y={346.13} size={6.5} anchor="middle">
        Xác nhận hàng nguyên vẹn, không
      </T>
      <T x={215.45} y={353.63} size={6.5} anchor="middle">
        móp/méo, bể/vỡ
      </T>
      <T x={11.3} y={378.33} size={6.3} bold>
        Chỉ dẫn giao hàng: Không đồng kiểm; Chuyển hoàn sau 3 lần phát; Lưu kho tối đa 5 ngày
      </T>
      {rule(388.43, 287.3)}
      <T x={148.5} y={403.73} size={7} anchor="middle">
        (Chân tem của hãng: tuyển dụng, tổng đài — tem mẫu)
      </T>
    </G>
  );
}

const ROUTE_CODES = ["420", "C226A02", "006"];

/**
 * TikTok Shop — nửa trên vẽ theo SỐ ĐO tem thật của J&T Express (giao tiêu chuẩn): mã vạch, cột mã phân tuyến,
 * HAI mã QR (lớn ở cột phải, nhỏ ở góc dưới-trái). Bên dưới nét kẻ đáy tem là phiếu đóng gói — bảng sản phẩm của sàn.
 */
function TikTok({ lines, trackingCode, orderCode, id }: ArtProps) {
  const rows = lines.slice(0, 4);
  const top = 287.53;
  const hl = (y: number, x1 = 14.5, x2 = 280.5) => <Line key={`h${y}`} x1={x1} x2={x2} y1={y} y2={y} stroke={K} strokeWidth={0.8} />;
  const vl = (x: number, y1: number, y2: number) => <Line x1={x} x2={x} y1={y1} y2={y2} stroke={K} strokeWidth={0.8} />;
  return (
    <G>
      <T x={22.8} y={19} size={11} bold>
        TikTok Shop
      </T>
      <T x={123.3} y={18.5} size={9} bold fill={JT_RED}>
        J&T EXPRESS
      </T>
      <SampleTag x={193.6} y={4.5} w={86.4} h={18.7} size={9} />
      <Rect x={14.5} y={23.23} width={266} height={260.6} fill="none" stroke={K} strokeWidth={0.8} />
      <Rect x={14.7} y={23.43} width={12.2} height={33.4} fill={K} />
      <T x={29.5} y={30.6} size={6} bold>
        COD
      </T>
      <Barcode x={46.6} y={26.93} width={206.7} height={30.1} />
      <T x={147.5} y={76.8} size={17} bold anchor="middle">
        {trackingCode}
      </T>
      {hl(80.53)}
      <T x={17.9} y={91} size={6.5}>
        Người gửi: Gian hàng mẫu
      </T>
      {hl(96.63)}
      {vl(188.3, 96.63, 231.33)}
      {[117.63, 140.93, 161.73].map((y) => hl(y, 188.3))}
      {ROUTE_CODES.map((code, i) => (
        <T key={code} x={234.4} y={[113.5, 133.7, 157][i]} size={14} bold anchor="middle">
          {code}
        </T>
      ))}
      <T x={17.9} y={107.7} size={5.7}>
        Người nhận
      </T>
      <T x={50.6} y={112.3} size={12.8} bold>
        n****m
      </T>
      <T x={50.6} y={125} size={7.5}>
        (+84)36*****94
      </T>
      <T x={17.9} y={154.3} size={9.5} bold>
        Số 6* ngõ 1*, P******* D** T**,
      </T>
      <T x={17.9} y={167} size={9.5} bold>
        N*** B***
      </T>
      <FakeQr seed={trackingCode} x={203.7} y={164.43} size={62.6} />
      {hl(231.33)}
      {vl(61.9, 231.33, 283.83)}
      {vl(142.5, 231.33, 283.83)}
      <FakeQr seed={`${trackingCode}#2`} x={17.4} y={234.23} size={41.9} />
      <T x={63.6} y={254.4} size={5.5}>
        (Thông tin giao hàng
      </T>
      <T x={63.6} y={263.2} size={5.5}>
        của hãng — tem mẫu)
      </T>
      <T x={147.3} y={239.2} size={6.5}>
        Khối lượng: 1.300 g
      </T>
      <T x={147.7} y={249.3} size={6.5}>
        {`Order ID: ${orderCode}`}
      </T>
      {hl(262.13, 142.5)}
      <Defs>
        <ClipPath id={`${id}-rows`}>
          <Rect x={8} y={top} width={279} height={124} />
        </ClipPath>
      </Defs>
      <Rect x={8} y={top} width={281.64} height={14} fill="none" stroke={K} strokeWidth={0.8} />
      <Line x1={28} x2={28} y1={top} y2={top + 14} stroke={K} strokeWidth={0.8} />
      <T x={14} y={top + 10} size={7}>
        {String(totalQty(lines))}
      </T>
      <T x={158.82} y={top + 10} size={7} anchor="middle">
        {`Tổng ${lines.length} mặt hàng`}
      </T>
      <G clipPath={`url(#${id}-rows)`}>
        {rows.map((l, i) => {
          const y = top + 14 + i * 26;
          return (
            <G key={i}>
              <Rect x={8} y={y} width={281.64} height={26} fill="none" stroke={K} strokeWidth={0.8} />
              <Line x1={28} x2={28} y1={y} y2={y + 26} stroke={K} strokeWidth={0.8} />
              <T x={14} y={y + 15} size={9} bold>
                {String(l.quantity)}
              </T>
              <T x={32} y={y + 10} size={6.5} bold>
                {l.variant ?? "Default"}
              </T>
              <T x={32} y={y + 20} size={6.5}>
                {l.name}
              </T>
            </G>
          );
        })}
      </G>
    </G>
  );
}

/** Lazada — bố cục minh họa chung (tem thật là ảnh, chưa đo được). */
function Lazada({ lines, trackingCode, orderCode, id }: ArtProps) {
  return (
    <G>
      <Path d="M10 12l6-3.5 6 3.5v7l-6 3.5-6-3.5z" fill={LAZADA_PINK} />
      <T x={26} y={20} size={11} bold fill={LAZADA_NAVY}>
        Lazada
      </T>
      <SampleTag x={211.64} y={9} w={78} h={15} size={9} />
      <Barcode x={42} y={28} width={213.64} height={40} />
      <T x={W / 2} y={85} size={15} bold anchor="middle">
        {trackingCode}
      </T>
      <Rect x={8} y={92} width={281.64} height={118} fill="none" stroke={K} strokeWidth={0.8} />
      <Line x1={182.6} x2={182.6} y1={92} y2={210} stroke={K} strokeWidth={0.8} />
      <T x={12} y={103} size={7}>
        Người gửi: Gian hàng mẫu
      </T>
      <T x={12} y={118} size={6}>
        Người nhận
      </T>
      <T x={52} y={120} size={11} bold>
        n****m
      </T>
      <T x={52} y={133} size={7.5}>
        (+84)36*****94
      </T>
      <T x={12} y={150} size={8.5} bold>
        Số 6* ngõ 1*, P******* D** T**,
      </T>
      <T x={12} y={162} size={8.5} bold>
        N*** B***
      </T>
      <T x={12} y={200} size={6}>
        {`Order ID: ${orderCode}`}
      </T>
      {ROUTE_CODES.map((code, i) => (
        <T key={code} x={190.6} y={112 + i * 22} size={15} bold>
          {code}
        </T>
      ))}
      <Rect x={8} y={210} width={281.64} height={96} fill="none" stroke={K} strokeWidth={0.8} />
      <Defs>
        <ClipPath id={`${id}-goods`}>
          <Rect x={9} y={211} width={279} height={94} />
        </ClipPath>
      </Defs>
      <G clipPath={`url(#${id}-goods)`}>
        <T x={12} y={220} size={7} bold>
          {`Nội dung hàng (Tổng SL sản phẩm: ${totalQty(lines)})`}
        </T>
        {lines.slice(0, 7).map((l, i) => (
          <T key={i} x={12} y={231 + i * 10} size={6.5}>
            {goodsLine(l, i)}
          </T>
        ))}
      </G>
      <Rect x={8} y={306} width={281.64} height={105.53} fill="none" stroke={K} strokeWidth={0.8} />
      <T x={12} y={320} size={7.5}>
        Tiền thu Người nhận:
      </T>
      <T x={12} y={338} size={15} bold>
        0 VND
      </T>
      <T x={182.6} y={320} size={7}>
        Chữ ký người nhận
      </T>
    </G>
  );
}

/**
 * `id` phải KHÁC nhau giữa các lần vẽ trên cùng một màn (tờ rút gọn vẽ tem nhiều lần, mỗi mảnh một lần) — trên bản
 * web của app các `ClipPath` chung một trang nên trùng id là cắt nhầm.
 */
export function LabelArt({ platform, preview, id }: { platform: TemplatePlatform; preview: PrintTemplatePreview; id: string }) {
  // Máy chủ bản cũ không trả ba mục này → vẫn vẽ được tem, chỉ thiếu danh sách hàng.
  const props: ArtProps = {
    lines: preview.lines ?? [],
    trackingCode: preview.trackingCode ?? "",
    orderCode: preview.orderCode ?? "",
    id,
  };
  if (platform === "SHOPEE") return <ShopeeSpx {...props} />;
  if (platform === "TIKTOK") return <TikTok {...props} />;
  return <Lazada {...props} />;
}
