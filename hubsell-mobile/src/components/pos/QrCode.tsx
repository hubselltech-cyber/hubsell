import React, { useMemo } from "react";
import { View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { qrPath } from "@/lib/qr-matrix";

/**
 * MÃ QR vẽ ngay trên máy bằng react-native-svg (lát B1, 03/12/2026; ma trận: lib/qr-matrix.ts) — không gọi dịch
 * vụ ngoài: chuỗi VietQR chứa số tài khoản của shop. Nền LUÔN trắng, ô LUÔN đen kể cả ở giao diện tối: máy ảnh
 * của app ngân hàng cần vậy. `fallback` hiện khi chuỗi không dựng được mã.
 */
export function QrCode({ value, size, fallback = null }: { value: string; size: number; fallback?: React.ReactNode }) {
  const m = useMemo(() => qrPath(value), [value]);
  if (!m) return <>{fallback}</>;
  const side = m.side;
  return (
    <View
      className="self-center overflow-hidden rounded-xl"
      style={{ width: size, height: size, backgroundColor: "#ffffff" }}
      accessible
      accessibilityRole="image"
      accessibilityLabel="Mã QR chuyển khoản"
    >
      <Svg width={size} height={size} viewBox={`0 0 ${side} ${side}`}>
        <Rect x={0} y={0} width={side} height={side} fill="#ffffff" />
        <Path d={m.path} fill="#000000" />
      </Svg>
    </View>
  );
}
