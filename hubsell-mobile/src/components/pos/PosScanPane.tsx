import React, { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, Text, TextInput, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { CameraPermissionPrompt, SCANNABLE } from "@/components/ScanChrome";
import { FLASH_STYLE, ScanFlashOverlay, vibrateScan } from "@/components/ScanFlash";
import { ScanTopBar } from "@/components/ScanTopBar";
import { groupVN } from "@/lib/format";
import { PackScanGate } from "@/lib/pack-scan-gate";
import type { PackFlash } from "@/lib/pack-scan-feedback";
import { playScanSound } from "@/lib/scan-sounds";
import { useKeyboardLift } from "@/lib/useKeyboardLift";
import { TABULAR } from "@/theme/tokens";

/**
 * Kết quả của một lượt tra mã (màn cha tra máy chủ + thêm vào giỏ rồi trả về):
 *   flash  — đã có câu trả lời (thêm được / không thấy / đang tắt bán…): hiện màn báo;
 *   choose — mã khớp nhiều món, màn cha đang mở hộp chọn: màn quét im và ngừng đọc tới khi hộp đóng.
 * `network` = lượt gọi chưa tới được máy chủ → cửa chống bắn lặp cho thử lại dù mã vẫn nằm trong khung.
 */
export type PosScanResult =
  | { kind: "flash"; flash: PackFlash; productId: string | null; network?: boolean }
  | { kind: "choose" };

/**
 * QUÉT MÃ VẠCH BẰNG CAMERA để thêm hàng vào giỏ (lát B1, 03/12/2026) — phủ kín màn Bán tại quầy. Quét LIÊN TỤC:
 * mỗi lần đưa một món vào khung là +1, không phải bấm gì giữa các món. Dùng lại bộ máy của Quét đóng gói / Quét
 * nhiều: cửa chống bắn lặp (lib/pack-scan-gate.ts — một lần đưa mã vào khung chỉ tính MỘT lần; muốn +1 nữa thì
 * nhấc món ra khỏi khung rồi đưa lại, hoặc sửa số lượng ở giỏ), màn báo + rung (components/ScanFlash), âm
 * (lib/scan-sounds).
 *
 * Trên giả lập web không có camera: hiện khung giữ chỗ + ô gõ tay để thử luồng.
 */
export function PosScanPane({
  count,
  total,
  paused,
  onCode,
  onClose,
  onDone,
}: {
  /** Tổng số món đang trong giỏ. */
  count: number;
  /** Tổng tiền giỏ (đ). */
  total: number;
  /** Màn cha đang mở hộp chọn món → ngừng đọc mã. */
  paused: boolean;
  onCode: (code: string) => Promise<PosScanResult>;
  /** Nút X: về danh sách chọn hàng. */
  onClose: () => void;
  /** Nút "Xong" (giỏ đã có hàng): sang giỏ để thu tiền. */
  onDone: () => void;
}) {
  const isWeb = Platform.OS === "web";
  // Bán một hóa đơn dài không để màn hình tự tắt giữa chừng. Tự bật / tắt thay vì `useKeepAwake`: màn quét này
  // đóng mở liên tục, và trên giả lập web hook đó ném lỗi khi màn đóng trước lúc trình duyệt kịp cấp khóa.
  useEffect(() => {
    if (Platform.OS === "web") return;
    const tag = "pos-scan";
    void activateKeepAwakeAsync(tag).catch(() => {});
    return () => {
      void deactivateKeepAwake(tag).catch(() => {});
    };
  }, []);
  // ĐÓNG BÀN PHÍM ĐANG MỞ SẴN (anh Trung, máy thật 03/12/2026): màn quét phủ LÊN danh sách chọn hàng chứ không
  // thay nó, nên ô tìm bên dưới vẫn giữ con trỏ và bàn phím ở lại — che kín dải đáy (dòng kết quả, nút Xong, ô gõ
  // tay). `useKeyboardLift` không cứu được ca này: nó chỉ nghe bàn phím HIỆN LÊN sau khi màn quét đã mở.
  useEffect(() => {
    Keyboard.dismiss();
  }, []);
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  /** Màn báo đang hiện; `id` đổi mỗi lượt để hai kết quả giống nhau liên tiếp vẫn hẹn giờ lại. */
  const [flash, setFlash] = useState<(PackFlash & { id: number }) | null>(null);
  /** Kết quả gần nhất — nằm lại ở dải đáy sau khi màn báo tắt. */
  const [last, setLast] = useState<PackFlash | null>(null);

  const rootRef = useRef<View>(null);
  const { kbLift, kbOpen } = useKeyboardLift(rootRef);

  const [gate] = useState(() => new PackScanGate());
  const flashSeq = useRef(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, []);

  const announce = useCallback((f: PackFlash) => {
    if (!alive.current) return;
    playScanSound(f.sound);
    vibrateScan(f.haptic);
    setLast(f);
    const id = ++flashSeq.current;
    setFlash({ ...f, id });
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => {
      if (alive.current) setFlash((cur) => (cur?.id === id ? null : cur));
    }, f.holdMs);
  }, []);

  const submit = useCallback(
    async (code: string) => {
      setBusy(true);
      try {
        const res = await onCode(code);
        const now = Date.now();
        if (res.kind === "choose") {
          // Hộp chọn lo phần còn lại; coi mã này là "không ra một món" để lần đưa vào khung sau được hỏi lại.
          gate.unknown(code);
          return;
        }
        if (res.network) gate.networkFailed(code, now);
        else if (res.productId) gate.resolved(code, undefined, now);
        else gate.unknown(code);
        announce(res.flash);
      } catch {
        // Màn cha không ném lỗi; phòng khi có, trả cửa về trạng thái "cho thử lại" thay vì kẹt ở "đang tra".
        gate.networkFailed(code, Date.now());
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [announce, gate, onCode]
  );

  const onBarcodeScanned = useCallback(
    ({ data }: { data: string }) => {
      const code = data.trim();
      if (!code) return;
      if (gate.admit(code, Date.now()) !== "fire") return;
      void submit(code);
    },
    [gate, submit]
  );

  const submitManual = () => {
    const code = manual.trim();
    if (!code) return;
    Keyboard.dismiss();
    if (!gate.admitManual(code)) return; // đang có lượt gọi — giữ nguyên chữ để bấm lại
    setManual("");
    void submit(code);
  };

  if (!isWeb) {
    if (!permission) return <View className="absolute inset-0 bg-slate-950" />;
    if (!permission.granted) {
      return (
        <View className="absolute inset-0 bg-slate-950">
          <CameraPermissionPrompt
            permission={permission}
            onRequest={() => void requestPermission()}
            title="Quét mã vạch sản phẩm bằng camera"
            reason="Màn hình này dùng camera để đọc mã vạch trên sản phẩm và thêm vào hóa đơn. Ở bước tiếp theo, hệ thống sẽ hỏi bạn có cho phép hay không."
            fallback="Không dùng camera? Quay lại và tìm sản phẩm theo tên hoặc mã."
          />
          <Pressable
            className="absolute left-4 h-10 w-10 items-center justify-center rounded-full bg-white/10 active:opacity-70"
            style={{ top: insets.top + 12 }}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Đóng màn quét"
          >
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
        </View>
      );
    }
  }

  return (
    <View ref={rootRef} collapsable={false} className="absolute inset-0 bg-slate-950">
      {!isWeb ? (
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: [...SCANNABLE] }}
          onBarcodeScanned={paused ? undefined : onBarcodeScanned}
        />
      ) : (
        <View className="flex-1 items-center justify-center" style={{ paddingBottom: 200 }}>
          <Ionicons name="barcode-outline" size={64} color="#334155" />
          <Text className="mt-3 px-10 text-center text-sm text-slate-500">
            Camera quét chạy trên điện thoại.{"\n"}Bản web: gõ mã ở ô bên dưới để thử luồng.
          </Text>
        </View>
      )}

      {!isWeb && kbOpen ? (
        <Pressable className="absolute inset-0" onPress={() => Keyboard.dismiss()} accessibilityLabel="Đóng bàn phím" />
      ) : null}

      <ScanFlashOverlay flash={flash} />

      <ScanTopBar
        title="Quét mã sản phẩm"
        subtitle="Mỗi lần đưa mã vào khung là thêm một"
        embedded
        onClose={onClose}
        torch={torch}
        onToggleTorch={() => setTorch((t) => !t)}
        showViewfinder={!flash}
        viewfinderBottom={190}
      />

      <View className="absolute inset-x-0 px-3" style={{ bottom: kbLift, paddingBottom: 10 + (kbOpen ? 0 : insets.bottom) }}>
        <View className="rounded-2xl bg-slate-900/90 p-3">
          <View className="flex-row items-center gap-2">
            <View
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: last ? FLASH_STYLE[last.kind].dot : "#475569" }}
            />
            <Text className="min-w-0 flex-1 text-[13px] text-slate-200" numberOfLines={1}>
              {last ? last.short : "Đưa mã vạch của sản phẩm vào khung"}
            </Text>
            {busy ? <Text className="text-[11px] text-slate-400">đang tra…</Text> : null}
          </View>

          <Pressable
            className={`mt-2.5 flex-row items-center justify-center gap-2 rounded-xl py-3 ${
              count === 0 ? "bg-slate-800" : "bg-emerald-500 active:opacity-80"
            }`}
            onPress={() => {
              Keyboard.dismiss();
              if (count === 0) onClose();
              else onDone();
            }}
            accessibilityRole="button"
            accessibilityLabel={count === 0 ? "Đóng màn quét" : "Xong, xem giỏ"}
          >
            <Ionicons name={count === 0 ? "close" : "cart"} size={17} color={count === 0 ? "#94a3b8" : "#ffffff"} />
            <Text
              className={`min-w-0 shrink text-sm font-bold ${count === 0 ? "text-slate-400" : "text-white"}`}
              style={TABULAR}
              numberOfLines={1}
            >
              {count === 0 ? "Giỏ trống — đóng" : `Xong · ${groupVN(count)} món · ${groupVN(total)} ₫`}
            </Text>
          </Pressable>

          {/* Gõ tay — tem mờ / rách, hoặc món chỉ có mã SKU in chữ */}
          <View className="mt-2.5 flex-row items-center gap-2">
            <TextInput
              className="flex-1 rounded-xl bg-slate-800 px-3 py-2.5 text-sm text-white"
              style={{ minWidth: 0 }}
              placeholder="Mã mờ? Gõ mã vạch / mã SKU…"
              placeholderTextColor="#94a3b8"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              value={manual}
              onChangeText={setManual}
              onSubmitEditing={submitManual}
            />
            <Pressable
              className={`rounded-xl px-4 py-2.5 ${manual.trim() ? "bg-emerald-500 active:opacity-80" : "bg-slate-700"}`}
              onPress={submitManual}
              disabled={!manual.trim()}
              accessibilityRole="button"
              accessibilityLabel="Thêm mã vừa gõ vào giỏ"
            >
              <Text className="text-sm font-bold text-white">Thêm</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}
