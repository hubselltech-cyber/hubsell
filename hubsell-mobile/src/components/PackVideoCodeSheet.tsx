import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError } from "@/api/client";
import { CHANNEL_LABEL } from "@/lib/labels";
import {
  TYPED_CODE_MAX,
  buildManualClip,
  normalizeTypedCode,
  typedCodeProblem,
  type ManualClip,
  priorVideoAt,
  type TemOrder,
  type TemRecorded,
} from "@/lib/pack-video-manual";
import { formatDateTime } from "@/lib/format";

/**
 * HỘP NHẬP MÃ của màn quay video (22/12/2026, docs/VIDEO-DONG-HANG-THIET-KE.md mục 45 lát D1).
 *
 * Kiện tem rách / bị dán đè / mất tem → camera không đọc được mã → người quay gõ mã vận đơn hoặc mã đơn hàng (khui
 * hàng hoàn: cả mã yêu cầu trả hàng), hộp hỏi máy chủ đó là đơn nào, hiện đơn cho người quay đối chiếu rồi mới quay.
 * Không ra đơn / chưa hỏi được máy chủ thì VẪN cho quay với mã đã gõ — video nằm ở "chưa khớp đơn", không chặn việc.
 *
 * Hộp neo ở ĐỈNH màn hình: bàn phím mọc từ đáy nên không bao giờ che ô nhập và nút — khỏi phụ thuộc cách từng máy
 * Android đẩy màn hình khi có bàn phím.
 *
 * Tệp này KHÔNG nhập thư viện camera (soi được trên bản web của app). `lookup` truyền từ ngoài vào cho dễ thử.
 */

type Phase = "idle" | "loading" | "found" | "missing" | "error";

interface SheetProps {
  visible: boolean;
  kind: "PACK" | "UNBOX";
  /** Mã điền sẵn (mở từ một đơn ở Kho › Đơn hoàn) — có thì hộp tự tìm luôn. */
  initialCode?: string;
  /** Có chữ = không được mở video mới (hết giờ quay): vẫn tìm đơn được, nút quay bị thay bằng câu này. */
  blockedReason?: string | null;
  lookup: (code: string, kind: "PACK" | "UNBOX") => Promise<{ order: TemOrder | null; recorded?: TemRecorded }>;
  onClose: () => void;
  onStart: (clip: ManualClip) => void;
}

export function PackVideoCodeSheet(props: SheetProps) {
  return (
    <Modal
      visible={props.visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={props.onClose}
    >
      {/* Phần ruột chỉ dựng khi hộp mở → mỗi lần mở là một hộp mới tinh (ô trống / mã điền sẵn), không sót kết quả cũ. */}
      {props.visible ? <SheetBody {...props} /> : null}
    </Modal>
  );
}

function SheetBody({ kind, initialCode, blockedReason, lookup, onClose, onStart }: SheetProps) {
  const insets = useSafeAreaInsets();
  const unbox = kind === "UNBOX";
  const [preset] = useState(() => {
    const code = initialCode ? normalizeTypedCode(initialCode) : "";
    return typedCodeProblem(code) ? "" : code;
  });
  const [text, setText] = useState(preset);
  // Có mã điền sẵn thì hộp mở ra đã ở trạng thái "đang tìm" (effect bên dưới gọi máy chủ).
  const [phase, setPhase] = useState<Phase>(preset ? "loading" : "idle");
  const [order, setOrder] = useState<TemOrder | null>(null);
  /** Mã KHÔNG khớp đơn nhưng đã có video cùng loại trên kho (lượt quay trước) → lúc quay của video đó. */
  const [priorAt, setPriorAt] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Lượt hỏi mới nhất — câu trả lời về trễ của lượt cũ thì bỏ. */
  const asked = useRef(0);

  /** Hỏi máy chủ; trạng thái chỉ đổi khi có câu trả lời của ĐÚNG lượt hỏi mới nhất. */
  const runLookup = useCallback(
    (code: string) => {
      const turn = ++asked.current;
      lookup(code, kind).then(
        (res) => {
          if (asked.current !== turn) return;
          setOrder(res.order);
          setPriorAt(priorVideoAt(res.recorded, kind));
          setPhase(res.order ? "found" : "missing");
        },
        (e: unknown) => {
          if (asked.current !== turn) return;
          setOrder(null);
          // Máy chủ từ chối có lý do (thiếu quyền quay kiểu này…) thì nói đúng lý do đó; còn lại coi như mất mạng.
          setProblem(e instanceof ApiError && e.status >= 400 && e.status < 500 ? e.message : null);
          setPhase("error");
        }
      );
    },
    [kind, lookup]
  );

  const search = useCallback(
    (raw: string) => {
      const code = normalizeTypedCode(raw);
      const bad = typedCodeProblem(code);
      if (bad) {
        setProblem(bad);
        return;
      }
      Keyboard.dismiss(); // nhường chỗ cho thẻ đơn + nút quay
      setProblem(null);
      setPhase("loading");
      runLookup(code);
    },
    [runLookup]
  );

  /** Sửa / xóa mã thì kết quả cũ hết đúng. */
  const edit = (raw: string) => {
    // Hiện đúng thứ sẽ đem đi tra: chữ hoa, không khoảng trắng.
    const value = normalizeTypedCode(raw);
    setText(value);
    asked.current += 1;
    setOrder(null);
    setProblem(null);
    setPhase("idle");
  };

  // Mã điền sẵn: tìm luôn, một lần lúc hộp mở.
  useEffect(() => {
    if (preset) runLookup(preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy lúc hộp mở
  }, []);

  const code = normalizeTypedCode(text);
  const start = (found: TemOrder | null) => onStart(buildManualClip(code, found));
  const startLabel = unbox ? "Bắt đầu quay khui" : "Bắt đầu quay";

  return (
      <View style={s.backdrop}>
        <View style={[s.card, unbox && s.cardUnbox, { marginTop: insets.top + 8 }]}>
          <View style={s.head}>
            <Text style={s.title}>{unbox ? "Nhập mã kiện hoàn" : "Nhập mã đơn"}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Đóng">
              <Ionicons name="close" size={22} color="#cbd5e1" />
            </Pressable>
          </View>
          <Text style={s.sub}>
            {unbox
              ? "Mã vận đơn, mã đơn hàng hoặc mã yêu cầu trả hàng"
              : "Mã vận đơn hoặc mã đơn hàng"}
          </Text>

          {/* Ô nhập + nút luôn nằm ngoài vùng cuộn: màn nhỏ / đơn nhiều món thì chỉ phần thông tin đơn cuộn, nút
              "Bắt đầu quay" không bao giờ trôi khỏi màn hình. */}
          <View style={s.inputRow}>
            <TextInput
              style={s.input}
              value={text}
              onChangeText={edit}
              placeholder="SPXVN0612345678A"
              placeholderTextColor="#64748b"
              autoFocus={!preset}
              autoCapitalize="characters"
              // Bàn phím KHÔNG bộ gõ: Telex / VNI tự đổi "AS" → "Á" làm hỏng mã. Android: kiểu ô mật khẩu-hiện-chữ tắt
              // gợi ý + bộ gõ; iPhone: ép bàn phím chữ La-tinh thuần. Lọt thì `typedCodeProblem` vẫn chặn mã có dấu.
              keyboardType={Platform.OS === "android" ? "visible-password" : "ascii-capable"}
              autoCorrect={false}
              spellCheck={false}
              maxLength={TYPED_CODE_MAX}
              returnKeyType="search"
              onSubmitEditing={() => search(text)}
              accessibilityLabel="Mã vận đơn hoặc mã đơn hàng"
            />
            {text ? (
              <Pressable
                onPress={() => edit("")}
                hitSlop={8}
                style={s.clear}
                accessibilityRole="button"
                accessibilityLabel="Xóa mã"
              >
                <Ionicons name="close-circle" size={20} color="#94a3b8" />
              </Pressable>
            ) : null}
          </View>
          {phase === "idle" && problem ? <Text style={s.warn}>{problem}</Text> : null}

          {phase === "loading" ? (
            <View style={s.loading}>
              <ActivityIndicator color="#cbd5e1" />
              <Text style={s.dim}>Đang tìm đơn…</Text>
            </View>
          ) : null}

          {phase === "found" && order ? (
            <ScrollView
              style={s.scroll}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={s.found}>
                <View style={s.foundHead}>
                  <Ionicons name="checkmark-circle" size={18} color="#34d399" />
                  <Text style={s.foundTitle}>
                    {CHANNEL_LABEL[order.channelPlatform as keyof typeof CHANNEL_LABEL] ?? order.channelPlatform}
                    {order.shopName ? ` · ${order.shopName}` : ""}
                  </Text>
                </View>
                <Field label="Mã đơn hàng" value={order.orderCode} />
                {order.trackingCode ? <Field label="Mã vận đơn" value={order.trackingCode} /> : null}
                {order.items.map((it, i) => (
                  <Text key={`${i}-${it.name}`} style={s.item}>
                    {it.quantity} × {it.name}
                    {it.variantName ? ` · ${it.variantName}` : ""}
                  </Text>
                ))}
                {unbox && !order.hasReturn ? (
                  <Text style={s.note}>Đơn này chưa ghi nhận hoàn — kiểm tra lại có đúng kiện không.</Text>
                ) : null}
                {(unbox ? order.hasUnboxVideo : order.hasPackVideo) ? (
                  <Text style={s.note}>
                    Đơn này đã có video {unbox ? "khui" : "đóng hàng"} — quay thêm thì đơn có hai video.
                  </Text>
                ) : null}
              </View>
            </ScrollView>
          ) : null}

          {phase === "missing" || phase === "error" ? (
            <View style={s.missing}>
              <Text style={s.missingTitle}>
                {phase === "missing" ? "Không tìm thấy đơn nào mang mã này" : (problem ?? "Chưa kiểm tra được mã")}
              </Text>
              <Text style={s.missingBody}>
                {phase === "missing"
                  ? priorAt
                    ? `Mã này đã có video ${unbox ? "khui" : "đóng hàng"} quay lúc ${formatDateTime(priorAt)}. Quay thêm thì mã có hai video.`
                    : "Kiểm tra lại mã. Vẫn quay được — video sẽ nằm ở mục chưa khớp đơn."
                  : problem
                    ? "Vẫn quay được — video sẽ nằm ở mục chưa khớp đơn nếu máy chủ không tìm ra đơn."
                    : "Kiểm tra mạng rồi thử lại. Vẫn quay được — máy chủ sẽ tìm đơn khi video tải lên."}
              </Text>
            </View>
          ) : null}

          {phase === "idle" ? (
            <Primary label="Tìm đơn" icon="search" unbox={unbox} onPress={() => search(text)} />
          ) : null}
          {phase === "error" ? (
            <Primary label="Thử lại" icon="refresh" unbox={unbox} onPress={() => search(text)} />
          ) : null}
          {phase === "found" || phase === "missing" || phase === "error" ? (
            blockedReason ? (
              <Text style={s.blocked}>{blockedReason}</Text>
            ) : phase === "found" ? (
              <Primary label={startLabel} icon="videocam" unbox={unbox} onPress={() => start(order)} />
            ) : (
              <Pressable style={s.secondary} onPress={() => start(null)} accessibilityRole="button">
                <Text style={s.secondaryText}>Vẫn quay với mã này</Text>
              </Pressable>
            )
          ) : null}
        </View>
        {/* Chạm vùng trống bên dưới = đóng hộp. */}
        <Pressable style={s.rest} onPress={onClose} accessibilityLabel="Đóng" />
      </View>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.field}>
      <Text style={s.fieldLabel}>{label}</Text>
      {/* Mã hiện ĐẦY ĐỦ, chật thì xuống dòng — không cắt "…" (anh Trung 21/11). */}
      <Text style={s.fieldValue} selectable>
        {value}
      </Text>
    </View>
  );
}

function Primary({
  label,
  icon,
  unbox,
  onPress,
}: {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  unbox: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable style={[s.primary, unbox && s.primaryUnbox]} onPress={onPress} accessibilityRole="button">
      <Ionicons name={icon} size={18} color="#fff" />
      <Text style={s.primaryText}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  rest: { flex: 1 },
  card: {
    marginHorizontal: 10,
    maxHeight: "78%",
    backgroundColor: "#0f172a",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#334155",
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 14,
  },
  cardUnbox: { backgroundColor: "#2e1065", borderColor: "#8b5cf6" },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { color: "#fff", fontSize: 17, fontWeight: "800", flexShrink: 1 },
  sub: { color: "#cbd5e1", fontSize: 13, marginTop: 2, marginBottom: 10 },
  inputRow: { justifyContent: "center" },
  scroll: { flexGrow: 0, flexShrink: 1 },
  input: {
    backgroundColor: "#020617",
    borderWidth: 1,
    borderColor: "#475569",
    borderRadius: 12,
    color: "#fff",
    fontSize: 17,
    fontWeight: "700",
    paddingLeft: 12,
    paddingRight: 40,
    paddingVertical: 12,
    minHeight: 50,
  },
  clear: { position: "absolute", right: 10 },
  warn: { color: "#fbbf24", fontSize: 13, marginTop: 6 },
  primary: {
    marginTop: 10,
    minHeight: 50,
    borderRadius: 12,
    backgroundColor: "#10b981",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  primaryUnbox: { backgroundColor: "#8b5cf6" },
  primaryText: { color: "#fff", fontSize: 16, fontWeight: "800" },
  secondary: {
    marginTop: 10,
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#64748b",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  secondaryText: { color: "#e2e8f0", fontSize: 15, fontWeight: "700" },
  loading: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 18 },
  dim: { color: "#cbd5e1", fontSize: 14 },
  found: { marginTop: 10, backgroundColor: "rgba(2,6,23,0.6)", borderRadius: 12, padding: 12, gap: 6 },
  foundHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  foundTitle: { color: "#fff", fontSize: 15, fontWeight: "800", flex: 1 },
  field: { flexDirection: "row", gap: 8 },
  fieldLabel: { color: "#94a3b8", fontSize: 13, width: 92 },
  fieldValue: { color: "#f1f5f9", fontSize: 14, fontWeight: "700", flex: 1, fontVariant: ["tabular-nums"] },
  item: { color: "#e2e8f0", fontSize: 13, lineHeight: 18 },
  note: { color: "#fbbf24", fontSize: 13, lineHeight: 18 },
  missing: { marginTop: 10, backgroundColor: "rgba(180,83,9,0.25)", borderRadius: 12, padding: 12, gap: 4 },
  missingTitle: { color: "#fde68a", fontSize: 15, fontWeight: "800" },
  missingBody: { color: "#fef3c7", fontSize: 13, lineHeight: 18 },
  blocked: { color: "#fca5a5", fontSize: 14, fontWeight: "700", marginTop: 10, lineHeight: 20 },
});
