import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useFonts } from "expo-font";
import { useRouter } from "expo-router";
import { ApiError } from "@/api/client";
import {
  fetchPrintTemplatePreview,
  fetchPrintTemplatePreviewPdf,
  fetchPrintTemplateState,
  savePrintTemplateDefault,
  savePrintTemplateOverride,
} from "@/api/label-template";
import {
  BLOCK_OPTIONS,
  DEFAULT_SAMPLE,
  TABLE_COLUMNS,
  featuredSamples,
  platformSupport,
  previewPlatforms,
  printsNothing,
  sameTemplate,
  tableOnlyTemplate,
  targetOptions,
  templateOf,
  type PrintTemplate,
  type PrintTemplatePreview,
  type PrintTemplateState,
  type TemplatePlatform,
  type TemplateTarget,
} from "@/lib/label-template";
import { CHANNEL_LABEL } from "@/lib/labels";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import { printPdf, printSupport, sharePdf } from "@/lib/print-labels";
import { useKeyboardScroll } from "@/lib/useKeyboardScroll";
import { TABULAR } from "@/theme/tokens";
import { Card } from "@/components/Card";
import { ExtraSheet, LABEL_FONTS, LabelSheet } from "@/components/LabelPreview";
import { SegmentedTabs } from "@/components/SegmentedTabs";

// ============================================================
// MÀN "TÙY CHỈNH PHIẾU IN" — chú thích trên vận đơn (viết lại 09/12/2026,
// docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.15; bản đầu 19/11 chỉ thay bảng sản phẩm TikTok).
//
// Một việc: chọn thông tin đóng hàng in thêm lên vận đơn của sàn — vẫn MỘT tờ. Mẫu lưu theo
// shop, áp ở máy chủ lúc dựng tệp in → web và app in ra cùng một tờ.
//
// Bố cục: MỘT công tắc → tờ xem trước (vẽ từ lệnh vẽ của máy chủ, đổi theo từng công tắc) →
// "In những gì" → Lưu. Không có "in ở đâu", không có ô nhập mm: chỗ in do Hubsell đo sẵn theo
// từng sàn. Mẫu riêng cho từng gian tạo / gán trên web; ở đây chỉ chỉnh nội dung của nó.
// ============================================================

/** Chờ ngần này sau lần bấm cuối mới xin tờ xem trước — gõ dòng nhắn không gọi máy chủ từng ký tự. */
const PREVIEW_DELAY_MS = 250;
/** Bề ngang tối đa của tờ xem trước: ~1 điểm in = 1 điểm màn, chữ nhỏ nhất vẫn đọc được. */
const SHEET_MAX_WIDTH = 340;

export function LabelTemplateScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [state, setState] = useState<PrintTemplateState | null>(null);
  const [error, setError] = useState("");

  /** Tăng lên để tải lại (nút Thử lại). */
  const [loadSeq, setLoadSeq] = useState(0);
  useEffect(() => {
    let stale = false;
    fetchPrintTemplateState()
      .then((res) => {
        if (!stale) setState(res);
      })
      .catch((err) => {
        if (!stale) setError(err instanceof ApiError ? err.message : "Không tải được mẫu phiếu in");
      });
    return () => {
      stale = true;
    };
  }, [loadSeq]);
  const retry = () => {
    setError("");
    setLoadSeq((n) => n + 1);
  };

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.navigate("/(admin)/orders");
  };

  return (
    <View className="flex-1 bg-slate-50 dark:bg-slate-950" style={{ paddingTop: insets.top + 6 }}>
      <View className="mb-1 flex-row items-center gap-1 px-2">
        <Pressable
          className="h-10 w-10 items-center justify-center rounded-full active:opacity-60"
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
        >
          <Ionicons name="chevron-back" size={24} color="#64748b" />
        </Pressable>
        <Text className="flex-1 text-lg font-bold text-slate-900 dark:text-slate-100">Tùy chỉnh phiếu in</Text>
      </View>

      {!state ? (
        <View className="items-center px-6 py-16">
          {error ? (
            <>
              <Text className="text-center text-sm text-red-500 dark:text-red-400">{error}</Text>
              <Pressable className="mt-3 rounded-xl bg-slate-900 px-4 py-2.5 dark:bg-slate-700" onPress={retry}>
                <Text className="text-xs font-bold text-white">Thử lại</Text>
              </Pressable>
            </>
          ) : (
            <ActivityIndicator size="large" color="#64748b" />
          )}
        </View>
      ) : (
        <Editor state={state} onState={setState} />
      )}
    </View>
  );
}

function Editor({ state, onState }: { state: PrintTemplateState; onState: (next: PrintTemplateState) => void }) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { scrollRef, onInputFocus } = useKeyboardScroll();
  const support = printSupport();
  // Phông của tờ xem trước. Nạp lỗi thì vẫn vẽ bằng phông máy — lệch bề rộng chữ chút ít, không chặn màn.
  const [fontsLoaded, fontsError] = useFonts(LABEL_FONTS);
  const fontsReady = fontsLoaded || Boolean(fontsError);

  const [target, setTarget] = useState<TemplateTarget>("default");
  /** Bản đang chỉnh (chưa lưu) của mẫu đang chọn; null = chưa đổi gì. */
  const [edits, setEdits] = useState<PrintTemplate | null>(null);
  const [pickedPlatform, setPickedPlatform] = useState<TemplatePlatform | null>(null);
  const [pickedSample, setPickedSample] = useState(DEFAULT_SAMPLE);
  const [busy, setBusy] = useState<"save" | "print" | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const canEdit = state.canEdit;
  const targets = useMemo(() => targetOptions(state, CHANNEL_LABEL), [state]);
  // Mẫu riêng đang chọn vừa bị xóa trên web → tự về mẫu chung.
  const override = target === "default" ? null : (state.overrides.find((o) => o.id === target) ?? null);
  const baseline = templateOf(state, override ? override.id : "default");
  const draft = edits ?? baseline;
  const dirty = !sameTemplate(draft, baseline);

  const platforms = useMemo(() => previewPlatforms(state, override?.channelIds), [state, override]);
  const platform: TemplatePlatform =
    pickedPlatform && platforms.includes(pickedPlatform) ? pickedPlatform : (platforms[0] ?? "TIKTOK");
  const samples = useMemo(() => featuredSamples(state.samples), [state.samples]);
  const sample = samples.some((s) => s.key === pickedSample) ? pickedSample : (samples[0]?.key ?? DEFAULT_SAMPLE);
  const sup = platformSupport(state, platform);
  const platformLabel = CHANNEL_LABEL[platform];

  // Sàn mới in được bảng + dòng nhắn → xem trước đúng phần đó, không vẽ thứ chưa in được.
  const shown = useMemo(() => (sup === "table-only" ? tableOnlyTemplate(draft) : draft), [draft, sup]);

  const [preview, setPreview] = useState<PrintTemplatePreview | null>(null);
  const [previewStatus, setPreviewStatus] = useState<"loading" | "ready" | "error">("loading");
  /** Số thứ tự lượt xin tờ xem trước — kết quả của lượt cũ về muộn thì bỏ. */
  const previewSeq = useRef(0);
  useEffect(() => {
    const mine = ++previewSeq.current;
    const timer = setTimeout(
      () => {
        setPreviewStatus("loading");
        fetchPrintTemplatePreview({ platform, template: shown, sample })
          .then((res) => {
            if (previewSeq.current !== mine) return;
            setPreview(res);
            setPreviewStatus("ready");
          })
          .catch(() => {
            if (previewSeq.current === mine) setPreviewStatus("error");
          });
      },
      mine === 1 ? 0 : PREVIEW_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [platform, sample, shown]);

  const patch = (next: PrintTemplate) => {
    setMessage(null);
    setEdits(next);
  };

  const pickTarget = (key: TemplateTarget) => {
    if (key === (override ? override.id : "default")) return;
    if (dirty) {
      setMessage({ tone: "error", text: "Lưu hoặc bỏ thay đổi trước khi chuyển sang mẫu khác." });
      return;
    }
    hapticSelect();
    setMessage(null);
    setTarget(key);
    setEdits(null);
    setPickedPlatform(null);
  };

  const save = async () => {
    hapticTap();
    setBusy("save");
    setMessage(null);
    const clean = { ...draft, shopMessage: draft.shopMessage.trim() };
    try {
      if (override) {
        await savePrintTemplateOverride(override.id, clean);
        // Máy chủ có thể gọt dòng nhắn (bỏ đường liên kết) → đọc lại thay vì tin bản vừa gửi.
        onState(await fetchPrintTemplateState());
      } else {
        const res = await savePrintTemplateDefault(clean);
        onState({ ...state, template: res.template, saved: true, fromLegacy: false });
      }
      setEdits(null);
      setMessage({
        tone: "ok",
        text: clean.enabled
          ? "Đã lưu. Áp dụng từ lượt in kế tiếp — trên app lẫn web."
          : "Đã lưu. Vận đơn in nguyên phiếu của sàn.",
      });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof ApiError ? err.message : "Chưa lưu được — thử lại" });
    } finally {
      setBusy(null);
    }
  };

  const printSample = async () => {
    hapticTap();
    setBusy("print");
    setMessage(null);
    try {
      const bytes = await fetchPrintTemplatePreviewPdf({ platform, template: shown, sample });
      // Hộp in của máy có sẵn khung xem tệp; máy không in được thì mở bảng chia sẻ để xem.
      if (support.print) await printPdf(bytes, "phieu-mau.pdf");
      else await sharePdf(bytes, "phieu-mau.pdf");
    } catch (err) {
      setMessage({
        tone: "error",
        text: err instanceof Error && err.message ? err.message : "Chưa dựng được tờ in thử",
      });
    } finally {
      setBusy(null);
    }
  };

  // Lề màn 16 × 2 + lề khung giấy 12 × 2.
  const sheetWidth = Math.max(200, Math.min(SHEET_MAX_WIDTH, Math.floor(windowWidth) - 56));
  const table = draft.pickTable;
  const messageMax = state.limits.shopMessageMax;
  const extraSheets = sup !== "none" && preview ? preview.sheets : [];

  return (
    <>
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
        showsVerticalScrollIndicator={false}
      >
        {!canEdit ? (
          <View className="mb-3 flex-row gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
            <Ionicons name="lock-closed-outline" size={14} color="#64748b" style={{ marginTop: 1 }} />
            <Text className="min-w-0 flex-1 text-xs leading-[17px] text-slate-600 dark:text-slate-300">
              Chỉ chủ shop đổi được mẫu phiếu in. Đây là mẫu shop đang dùng.
            </Text>
          </View>
        ) : null}

        {targets.length > 0 ? (
          <>
            <SectionTitle text={canEdit ? "Mẫu đang chỉnh" : "Mẫu đang xem"} first />
            <Card className="mb-3 px-4">
              {targets.map((t, i) => {
                const active = t.key === (override ? override.id : "default");
                return (
                  <Pressable
                    key={t.key}
                    className={`flex-row items-center gap-3 py-3 active:opacity-70 ${
                      i > 0 ? "border-t border-slate-100 dark:border-slate-800" : ""
                    }`}
                    onPress={() => pickTarget(t.key)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                  >
                    <Ionicons
                      name={active ? "radio-button-on" : "radio-button-off"}
                      size={18}
                      color={active ? "#10b981" : "#94a3b8"}
                    />
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100" numberOfLines={1}>
                        {t.title}
                      </Text>
                      <Text className="text-[11px] leading-4 text-slate-500 dark:text-slate-400" numberOfLines={2}>
                        {t.detail}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </Card>
          </>
        ) : null}

        <Card className="p-4">
          <View className="flex-row items-center gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-bold text-slate-900 dark:text-slate-100">In chú thích lên vận đơn</Text>
              <Text className="mt-0.5 text-xs leading-[17px] text-slate-500 dark:text-slate-400">
                Hubsell in thêm thông tin đóng hàng vào đúng ô hàng hóa trên vận đơn của sàn — vẫn một tờ, không che
                mã vạch. Tắt thì in nguyên phiếu của sàn.
              </Text>
            </View>
            <Switch
              value={draft.enabled}
              disabled={!canEdit}
              onValueChange={(on) => patch({ ...draft, enabled: on })}
              trackColor={{ true: "#10b981" }}
              accessibilityLabel="In chú thích lên vận đơn"
            />
          </View>
        </Card>

        <SectionTitle text="Xem trước" />
        <Card className="p-3">
          {platforms.length > 1 ? (
            <SegmentedTabs
              className="mb-2.5"
              options={platforms.map((p) => ({ key: p, label: CHANNEL_LABEL[p] }))}
              value={platform}
              onChange={setPickedPlatform}
            />
          ) : null}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 6, paddingRight: 4 }}
            accessibilityLabel="Đơn mẫu"
          >
            {samples.map((s) => (
              <Pill
                key={s.key}
                label={s.label}
                active={s.key === sample}
                onPress={() => {
                  hapticSelect();
                  setPickedSample(s.key);
                }}
              />
            ))}
          </ScrollView>

          <View className="mt-3 items-center rounded-xl bg-slate-100 p-3 dark:bg-slate-800">
            {preview && fontsReady ? (
              <View style={{ opacity: previewStatus === "loading" ? 0.7 : 1, gap: 10 }}>
                <LabelSheet preview={preview} width={sheetWidth} showOps={sup !== "none"} dimmed={!draft.enabled} />
                {extraSheets.map((sheet, i) => (
                  <View key={i} style={{ gap: 6 }}>
                    <Text className="text-center text-[11px] leading-4 text-slate-500 dark:text-slate-400" style={TABULAR}>
                      Tờ kèm {i + 1}/{extraSheets.length} — in ngay sau vận đơn của đơn này
                    </Text>
                    <ExtraSheet sheet={sheet} width={sheetWidth} />
                  </View>
                ))}
              </View>
            ) : (
              <View
                className="items-center justify-center rounded bg-white"
                style={{ width: sheetWidth, height: Math.round((sheetWidth * 419) / 297) }}
              >
                {previewStatus === "error" ? (
                  <Text className="px-4 text-center text-xs text-slate-500">Chưa tải được tờ xem trước</Text>
                ) : (
                  <ActivityIndicator size="small" color="#64748b" />
                )}
              </View>
            )}
          </View>

          <View className="mt-2.5 gap-1.5 px-1">
            {sup === "none" ? (
              <Text className="text-xs leading-[17px] text-slate-700 dark:text-slate-200">
                Hubsell chưa in được chú thích lên vận đơn {platformLabel}. Đơn {platformLabel} vẫn in nguyên phiếu
                của sàn.
              </Text>
            ) : !draft.enabled ? (
              <Text className="text-xs leading-[17px] text-slate-700 dark:text-slate-200">
                Đang tắt — vận đơn in nguyên phiếu của sàn. Bật công tắc để in phần mờ ở trên.
              </Text>
            ) : (
              <>
                {printsNothing(draft) ? (
                  <Text className="text-xs leading-[17px] text-amber-700 dark:text-amber-300">
                    Chưa chọn in gì — vận đơn vẫn in như phiếu của sàn.
                  </Text>
                ) : null}
                {sup === "table-only" ? (
                  <Text className="text-xs leading-[17px] text-slate-700 dark:text-slate-200">
                    Trên vận đơn {platformLabel} hiện mới in được bảng sản phẩm và dòng nhắn.
                  </Text>
                ) : null}
                {extraSheets.length > 0 ? (
                  <Text className="text-xs leading-[17px] text-slate-700 dark:text-slate-200" style={TABULAR}>
                    Đơn này nhiều sản phẩm, bảng hàng không vừa vận đơn nên in thêm {extraSheets.length} tờ kèm. Không
                    dòng hàng nào bị cắt.
                  </Text>
                ) : null}
                {preview?.label.truncatedNotes ? (
                  <Text className="text-xs leading-[17px] text-slate-700 dark:text-slate-200">
                    Ghi chú dài quá khung nên được cắt bớt ở cuối bằng dấu “…”.
                  </Text>
                ) : null}
              </>
            )}
            <Text className="text-[11px] leading-4 text-slate-400 dark:text-slate-500">
              Khung nét đứt là phần Hubsell in thêm. Đơn và tem ở đây là mẫu minh họa; phần của sàn giữ nguyên như
              sàn cấp.
            </Text>
          </View>
        </Card>

        <SectionTitle text="In những gì" />
        <Card className="px-4">
          <ToggleRow
            title="Bảng sản phẩm cần nhặt"
            hint="Số lượng đứng cuối dòng. Đơn nhiều sản phẩm tự co chữ, chia hai cột; vẫn không vừa thì in thêm tờ kèm"
            value={table.on}
            disabled={!canEdit}
            onToggle={() => patch({ ...draft, pickTable: { ...table, on: !table.on } })}
          />
          {table.on ? (
            <View className="pb-3">
              <View className="flex-row flex-wrap gap-2">
                {TABLE_COLUMNS.map((col) => (
                  <CheckChip
                    key={col.key}
                    label={col.title}
                    checked={table[col.key]}
                    disabled={!canEdit}
                    onPress={() => patch({ ...draft, pickTable: { ...table, [col.key]: !table[col.key] } })}
                  />
                ))}
              </View>
              <Text className="mt-2 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                Vị trí kệ chỉ có chữ khi shop dùng Vị trí chứa hàng ở Tổng kho.
              </Text>
            </View>
          ) : null}
          {BLOCK_OPTIONS.map((opt) => (
            <ToggleRow
              key={opt.key}
              title={opt.title}
              hint={opt.hint}
              value={draft[opt.key]}
              disabled={!canEdit}
              onToggle={() => patch({ ...draft, [opt.key]: !draft[opt.key] })}
              border
            />
          ))}
        </Card>

        <SectionTitle text="Dòng nhắn in trên mọi đơn" />
        <Card className="p-3">
          <TextInput
            className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            placeholder="VD: Hàng dễ vỡ, quay video khi mở hàng"
            placeholderTextColor="#94a3b8"
            value={draft.shopMessage}
            editable={canEdit}
            multiline
            // Đủ chỗ cho 120 ký tự ở màn 320 px (4 dòng) — ô trên web không tự cao lên như máy thật.
            style={{ minHeight: 92, textAlignVertical: "top" }}
            maxLength={messageMax}
            onFocus={onInputFocus}
            onChangeText={(text) => patch({ ...draft, shopMessage: text.replace(/\n/g, " ") })}
            accessibilityLabel="Dòng nhắn in trên mọi đơn"
          />
          <View className="mt-1.5 flex-row justify-between gap-2">
            <Text className="min-w-0 flex-1 text-[11px] leading-4 text-slate-400 dark:text-slate-500">
              In đậm trong khung, trên đầu phần chú thích. Để trống nếu không cần.
            </Text>
            <Text className="text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
              {[...draft.shopMessage].length}/{messageMax}
            </Text>
          </View>
        </Card>

        <Text className="mt-4 px-1 text-[11px] leading-4 text-slate-400 dark:text-slate-500">
          {targets.length > 0
            ? "Tạo, đổi tên hoặc gán gian cho mẫu riêng: làm trên web, ở Đơn hàng › In phiếu › Thiết lập."
            : state.channels.length > 1
              ? "Mẫu này dùng cho mọi gian, in trên app lẫn trên web. Cần gian in khác nhau thì tạo mẫu riêng trên web, ở Đơn hàng › In phiếu › Thiết lập."
              : "Mẫu áp khi in trên app lẫn trên web. Mã vạch, mã phân tuyến và địa chỉ trên vận đơn luôn là của sàn."}
        </Text>
      </ScrollView>

      <View
        className="border-t border-slate-200 bg-white px-4 pt-3 dark:border-slate-800 dark:bg-slate-900"
        style={{ paddingBottom: 12 + insets.bottom }}
      >
        {message ? (
          <Text
            className={`mb-2 text-xs leading-[17px] ${
              message.tone === "ok" ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"
            }`}
          >
            {message.text}
          </Text>
        ) : dirty && canEdit ? (
          <View className="mb-2 flex-row items-center justify-between gap-3">
            <Text className="min-w-0 flex-1 text-xs leading-[17px] text-slate-500 dark:text-slate-400">
              Có thay đổi chưa lưu
            </Text>
            <Pressable
              className="active:opacity-60"
              hitSlop={8}
              disabled={busy !== null}
              onPress={() => setEdits(null)}
              accessibilityRole="button"
            >
              <Text className="text-xs font-semibold text-slate-600 dark:text-slate-300">Bỏ thay đổi</Text>
            </Pressable>
          </View>
        ) : null}
        <View className="flex-row gap-2">
          {support.print || support.share ? (
            <Pressable
              className={`flex-1 flex-row items-center justify-center gap-1.5 rounded-xl bg-slate-100 py-3 active:opacity-80 dark:bg-slate-800 ${
                busy || sup === "none" ? "opacity-50" : ""
              }`}
              disabled={busy !== null || sup === "none"}
              onPress={() => void printSample()}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy !== null || sup === "none" }}
            >
              {busy === "print" ? (
                <ActivityIndicator size="small" color="#64748b" />
              ) : (
                <Ionicons name="print-outline" size={16} color="#64748b" />
              )}
              <Text className="text-sm font-bold text-slate-600 dark:text-slate-300">In thử</Text>
            </Pressable>
          ) : null}
          {canEdit ? (
            <Pressable
              className={`flex-1 flex-row items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-3 active:opacity-80 ${
                busy || !dirty ? "opacity-50" : ""
              }`}
              disabled={busy !== null || !dirty}
              onPress={() => void save()}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy !== null || !dirty }}
            >
              {busy === "save" ? <ActivityIndicator size="small" color="#fff" /> : null}
              <Text className="text-sm font-bold text-white">{dirty ? "Lưu & áp dụng" : "Đã lưu"}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </>
  );
}

function SectionTitle({ text, first = false }: { text: string; first?: boolean }) {
  return (
    <Text className={`mb-1.5 px-1 text-xs font-semibold text-slate-500 dark:text-slate-400 ${first ? "" : "mt-4"}`}>
      {text}
    </Text>
  );
}

function ToggleRow({
  title,
  hint,
  value,
  onToggle,
  disabled,
  border = false,
}: {
  title: string;
  hint: string;
  value: boolean;
  onToggle: () => void;
  disabled: boolean;
  border?: boolean;
}) {
  return (
    <View
      className={`flex-row items-center gap-3 py-3 ${border ? "border-t border-slate-100 dark:border-slate-800" : ""}`}
    >
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</Text>
        <Text className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">{hint}</Text>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onToggle}
        trackColor={{ true: "#10b981" }}
        accessibilityLabel={title}
      />
    </View>
  );
}

/** Viên chọn một đơn mẫu (chỉ một viên sáng). */
function Pill({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      className={`rounded-full px-3 py-1.5 ${active ? "bg-slate-900 dark:bg-slate-100" : "bg-slate-100 dark:bg-slate-800"}`}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text
        className={`text-xs font-semibold ${active ? "text-white dark:text-slate-900" : "text-slate-600 dark:text-slate-300"}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Viên bật / tắt một cột của bảng sản phẩm (nhiều viên cùng sáng được). */
function CheckChip({
  label,
  checked,
  disabled,
  onPress,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      className={`flex-row items-center gap-1 rounded-full border px-3 py-1.5 ${
        checked
          ? "border-emerald-500 bg-emerald-50 dark:border-emerald-400/60 dark:bg-emerald-500/15"
          : "border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
      } ${disabled ? "opacity-60" : ""}`}
      disabled={disabled}
      onPress={() => {
        hapticSelect();
        onPress();
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={label}
    >
      <Ionicons name={checked ? "checkmark" : "add"} size={13} color={checked ? "#059669" : "#94a3b8"} />
      <Text
        className={`text-xs font-semibold ${
          checked ? "text-emerald-700 dark:text-emerald-300" : "text-slate-600 dark:text-slate-300"
        }`}
      >
        {label}
      </Text>
    </Pressable>
  );
}
