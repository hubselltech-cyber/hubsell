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
import Svg, { Line as SvgLine, Rect as SvgRect } from "react-native-svg";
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
  ITEM_SKU_NOTE,
  LAYOUT_OPTIONS,
  NOTES_SAMPLE,
  TABLE_COLUMNS,
  availableLayouts,
  featuredSamples,
  knownLayouts,
  layoutScopeNotes,
  notesScope,
  notesSwitchOn,
  platformNotes,
  platformSupport,
  previewPlatforms,
  printCarriersFor,
  printsNothing,
  sameTemplate,
  setNotesSwitch,
  tableOnlyTemplate,
  tailOnlyOn,
  tailOnlyScope,
  targetOptions,
  templateOf,
  type PrintLayout,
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
// MÀN "THIẾT LẬP PHIẾU IN" — chú thích trên vận đơn (viết lại 09/12/2026, theo kịp trang web
// /orders/print-template 10/12/2026; hiện trạng ở docs/CHU-THICH-VAN-DON.md).
//
// Một việc: chọn thông tin đóng hàng in thêm lên vận đơn của sàn — vẫn MỘT tờ. Mẫu lưu theo
// shop, áp ở máy chủ lúc dựng tệp in → web và app in ra cùng một tờ.
//
// Bố cục: HAI công tắc tách nhau ("In ghi chú của đơn" — mẫu cố định, bật sẵn; "In thêm thông tin
// đóng hàng" — mở ra phần tùy chỉnh) → tờ xem trước (vẽ từ lệnh vẽ của máy chủ) → "Mẫu phiếu" →
// "In những gì" → dòng nhắn → Lưu. Không có "in ở đâu", không có ô nhập mm: chỗ in do Hubsell đo
// sẵn theo từng sàn. Mẫu riêng cho từng gian tạo / gán trên web; ở đây chỉ chỉnh nội dung của nó.
// Cùng câu chữ với web — sửa một bên thì sửa bên kia.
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
        <Text className="flex-1 text-lg font-bold text-slate-900 dark:text-slate-100">Thiết lập phiếu in</Text>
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
  /** Đơn mẫu khách tự chọn; null = để màn tự chọn theo tờ đang xem (đơn có ghi chú khi tờ chỉ in ở đuôi). */
  const [pickedSample, setPickedSample] = useState<string | null>(null);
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
  const sup = platformSupport(state, platform);
  const platformLabel = CHANNEL_LABEL[platform];
  // Tùy chỉnh tắt nhưng còn in ghi chú của đơn, và sàn này có mẫu chỉ-in-ghi-chú → tờ xem trước là mẫu đó.
  const notes = platformNotes(state, platform);
  const notesOn = notesSwitchOn(draft);
  const notesMode = !draft.enabled && notesOn && notes !== null && sup !== "none";
  // Mẫu Chuẩn của sàn giữ nguyên ô hàng hóa (Shopee): Hubsell chỉ in ở đuôi vận đơn.
  const tailMode = draft.enabled && sup === "full" && tailOnlyOn(state, platform, draft);
  // Chưa chọn đơn mẫu: tờ chỉ in ở đuôi thì mở sẵn đơn CÓ ghi chú, để thấy ngay ghi chú nằm ở đâu.
  const wantedSample = pickedSample ?? (notesMode || tailMode ? NOTES_SAMPLE : DEFAULT_SAMPLE);
  const sample = samples.some((s) => s.key === wantedSample) ? wantedSample : (samples[0]?.key ?? DEFAULT_SAMPLE);
  // Theo kiểu mẫu đang chọn: mẫu có bảng sản phẩm in được với nhiều hãng hơn mẫu Chuẩn (Shopee).
  const carriers = printCarriersFor(state, platform, draft.layout);
  const layouts = useMemo(() => availableLayouts(state, override?.channelIds), [state, override]);
  const layoutCards = useMemo(() => {
    const known = knownLayouts(state);
    return LAYOUT_OPTIONS.filter((o) => known.includes(o.key) || draft.layout === o.key);
  }, [state, draft.layout]);
  const layoutNotes = useMemo(() => layoutScopeNotes(state, layouts, override?.channelIds), [state, layouts, override]);
  const notesWhere = notesScope(state, override?.channelIds);
  const tailWhere = tailOnlyScope(state, override?.channelIds);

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
          : notesSwitchOn(clean)
            ? "Đã lưu. Vận đơn chỉ in thêm ghi chú của đơn, ở nơi tem có chỗ."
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
  const extraSheets = sup !== "none" && draft.enabled && preview ? preview.sheets : [];
  /** Phần tùy chỉnh (mẫu phiếu, in những gì, dòng nhắn) chỉ chỉnh được khi công tắc "In thêm" đang bật. */
  const locked = !canEdit || !draft.enabled;
  const messageLines = draft.shopMessage.split("\n").length;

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
          <View className="flex-row items-start gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-bold text-slate-900 dark:text-slate-100">In ghi chú của đơn lên vận đơn</Text>
              <Text className="mt-0.5 text-xs leading-[17px] text-slate-500 dark:text-slate-400">
                Lời nhắn của người mua và ghi chú của shop in ở đuôi vận đơn, chỉ khi đơn có ghi chú. Tem của sàn giữ
                nguyên. Mẫu cố định, không cần chỉnh gì thêm.
              </Text>
              <Text className="mt-1 text-xs leading-[17px] text-slate-500 dark:text-slate-400">
                {notesWhere
                  ? `Áp dụng cho đơn ${notesWhere}. Đơn khác in ghi chú khi bật phần in thêm thông tin đóng hàng bên dưới.`
                  : "Vận đơn của các gian này in ghi chú khi bật phần in thêm thông tin đóng hàng bên dưới."}
              </Text>
            </View>
            <Switch
              value={notesOn}
              disabled={!canEdit}
              onValueChange={(on) => patch(setNotesSwitch(draft, on))}
              trackColor={{ true: "#10b981" }}
              accessibilityLabel="In ghi chú của đơn lên vận đơn"
            />
          </View>
        </Card>

        <Card className="mt-3 p-4">
          <View className="flex-row items-start gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {override
                  ? `In thêm thông tin đóng hàng cho các gian dùng mẫu “${override.name}”`
                  : "In thêm thông tin đóng hàng lên vận đơn"}
              </Text>
              <Text className="mt-0.5 text-xs leading-[17px] text-slate-500 dark:text-slate-400">
                Sản phẩm cần nhặt, dấu số món, dấu hỏa tốc, dòng nhắn của shop… in vào đúng ô hàng hóa trên vận đơn
                của sàn — vẫn một tờ, không che mã vạch. Chọn nội dung ở bên dưới.
              </Text>
              {tailWhere ? (
                <Text className="mt-1 text-xs leading-[17px] text-slate-500 dark:text-slate-400">
                  Riêng vận đơn {tailWhere}, mẫu Chuẩn giữ nguyên ô hàng hóa của sàn: chỉ in ghi chú của đơn và dòng
                  nhắn của shop ở đuôi vận đơn.
                </Text>
              ) : null}
            </View>
            <Switch
              value={draft.enabled}
              disabled={!canEdit}
              onValueChange={(on) => patch({ ...draft, enabled: on })}
              trackColor={{ true: "#10b981" }}
              accessibilityLabel="In thêm thông tin đóng hàng lên vận đơn"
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
                <LabelSheet
                  platform={platform}
                  preview={preview}
                  width={sheetWidth}
                  showOps={sup !== "none"}
                  off={!draft.enabled && !notesMode}
                />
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
              <Note>
                Hubsell chưa in được chú thích lên vận đơn {platformLabel}. Đơn {platformLabel} vẫn in nguyên phiếu
                của sàn.
              </Note>
            ) : notesMode ? (
              <>
                <Note>
                  {preview?.footer
                    ? "Đang in ghi chú của đơn ở đuôi vận đơn (khung nét đứt). Phần còn lại là nguyên phiếu của sàn."
                    : "Đơn mẫu này không có ghi chú nên in nguyên phiếu của sàn. Chọn đơn mẫu “Ghi chú ngắn” để xem ghi chú nằm ở đâu."}
                </Note>
                {notes?.carriers && notes.carriers.length > 0 ? (
                  <Note>
                    Áp dụng cho đơn {platformLabel} giao qua {notes.carriers.join(", ")}. Đơn của hãng vận chuyển khác
                    in nguyên phiếu của sàn.
                  </Note>
                ) : null}
                {preview?.footer?.label.truncatedNotes ? (
                  <Note>Ghi chú dài quá khung nên được cắt bớt ở cuối bằng dấu “…”.</Note>
                ) : null}
              </>
            ) : !draft.enabled ? (
              <Note>
                Đang tắt — vận đơn {platformLabel} in nguyên phiếu của sàn như hình.
                {preview?.tailOnly
                  ? ""
                  : notesOn
                    ? " Bật “In thêm thông tin đóng hàng” để in ghi chú và nội dung khác vào khung nét đứt."
                    : " Bật một trong hai công tắc để in thêm lên vận đơn."}
              </Note>
            ) : (
              <>
                {printsNothing(draft) ? (
                  <Text className="text-xs leading-[17px] text-amber-700 dark:text-amber-300">
                    Chưa chọn in gì — vận đơn vẫn in như phiếu của sàn.
                  </Text>
                ) : null}
                {preview?.tailOnly ? (
                  <Note>
                    Mẫu Chuẩn giữ nguyên ô hàng hóa trên vận đơn {platformLabel}: tên, phân loại, số lượng in như tem
                    của sàn. Hubsell chỉ in ghi chú của đơn và dòng nhắn của shop ở đuôi vận đơn
                    {preview.footer
                      ? " (khung nét đứt)."
                      : ". Đơn mẫu này không có ghi chú và shop chưa đặt dòng nhắn nên in nguyên phiếu của sàn."}{" "}
                    Bảng sản phẩm, các dấu và giờ in không in trên vận đơn {platformLabel} ở mẫu này.
                  </Note>
                ) : null}
                {sup === "table-only" ? (
                  <Note>Trên vận đơn {platformLabel} hiện mới in được bảng sản phẩm và dòng nhắn.</Note>
                ) : null}
                {preview?.layout && preview.layout !== draft.layout ? (
                  <Note>
                    Vận đơn {platformLabel} chưa in được mẫu {LAYOUT_OPTIONS.find((o) => o.key === draft.layout)?.title}{" "}
                    — đơn {platformLabel} in theo mẫu Chuẩn như hình.
                  </Note>
                ) : null}
                {sup === "full" && carriers && carriers.length > 0 ? (
                  <Note>
                    Vận đơn {platformLabel} hiện in được chú thích với đơn giao qua {carriers.join(", ")}. Đơn của hãng
                    vận chuyển khác vẫn in nguyên phiếu của sàn.
                  </Note>
                ) : null}
                {extraSheets.length > 0 ? (
                  <Text className="text-xs leading-[17px] text-slate-700 dark:text-slate-200" style={TABULAR}>
                    Đơn này nhiều sản phẩm, bảng hàng không vừa vận đơn nên in thêm {extraSheets.length} tờ kèm. Không
                    dòng hàng nào bị cắt.
                  </Text>
                ) : null}
                {preview?.label.truncatedNotes || preview?.footer?.label.truncatedNotes ? (
                  <Note>Ghi chú dài quá khung nên được cắt bớt ở cuối bằng dấu “…”.</Note>
                ) : null}
              </>
            )}
            <Text className="text-[11px] leading-4 text-slate-400 dark:text-slate-500">
              Khung nét đứt là phần Hubsell in thêm. Đơn và tem ở đây là mẫu minh họa
              {platform === "SHOPEE"
                ? " (tem SPX Express)"
                : platform === "TIKTOK"
                  ? " (tem J&T Express, giao tiêu chuẩn — tem của hãng khác có nửa trên khác)"
                  : ""}
              ; người mua, địa chỉ, mã đều là dữ liệu giả.
            </Text>
          </View>
        </Card>

        {layouts.length > 1 ? (
          <>
            <SectionTitle text="Mẫu phiếu" />
            <View style={{ gap: 8, opacity: draft.enabled ? 1 : 0.6 }} accessibilityRole="radiogroup">
              {layoutCards.map((o) => (
                <LayoutCard
                  key={o.key}
                  layout={o.key}
                  title={o.title}
                  hint={layouts.includes(o.key) ? o.hint : "Chưa in được với vận đơn của sàn shop đang dùng."}
                  picked={draft.layout === o.key}
                  disabled={locked || !layouts.includes(o.key)}
                  unavailable={!layouts.includes(o.key)}
                  onPress={() => patch({ ...draft, layout: o.key })}
                />
              ))}
              {layoutNotes.map((text) => (
                <Text key={text} className="px-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                  {text}
                </Text>
              ))}
            </View>
          </>
        ) : null}

        <SectionTitle text="In những gì" />
        <Card className="px-4" style={{ opacity: draft.enabled ? 1 : 0.6 }}>
          <ToggleRow
            title="Bảng sản phẩm cần nhặt"
            hint="In tên sản phẩm, phân loại rồi tới SKU; dài thì tự xuống dòng, SKU luôn in đủ. Đơn nhiều sản phẩm tự co chữ; vẫn không vừa thì in thêm tờ kèm"
            value={table.on}
            disabled={locked}
            onToggle={() => patch({ ...draft, pickTable: { ...table, on: !table.on } })}
          />
          {table.on ? (
            <View className="pb-3">
              <View className="flex-row flex-wrap gap-2">
                {TABLE_COLUMNS.map((col) => (
                  <CheckChip
                    key={col.key}
                    label={col.title}
                    checked={Boolean(table[col.key])}
                    disabled={locked}
                    onPress={() => patch({ ...draft, pickTable: { ...table, [col.key]: !table[col.key] } })}
                  />
                ))}
              </View>
              {table.itemSku ? (
                <Text className="mt-2 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{ITEM_SKU_NOTE}</Text>
              ) : null}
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
              disabled={locked}
              onToggle={() => patch({ ...draft, [opt.key]: !draft[opt.key] })}
              border
            />
          ))}
        </Card>

        <SectionTitle text="Dòng nhắn in trên mọi đơn" />
        <Card className="p-3" style={{ opacity: draft.enabled ? 1 : 0.6 }}>
          <TextInput
            className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            placeholder="Ví dụ: Quay video khi mở hàng để được hỗ trợ đổi trả"
            placeholderTextColor="#94a3b8"
            value={draft.shopMessage}
            editable={!locked}
            multiline
            // Đủ chỗ cho 120 ký tự ở màn 320 px (4 dòng) — ô trên web không tự cao lên như máy thật.
            style={{ minHeight: 92, textAlignVertical: "top" }}
            maxLength={messageMax}
            onFocus={onInputFocus}
            // Enter để tự ngắt dòng; quá 3 dòng thì máy chủ dồn phần thừa vào dòng cuối khi lưu.
            onChangeText={(text) => patch({ ...draft, shopMessage: text })}
            accessibilityLabel="Dòng nhắn in trên mọi đơn"
          />
          <View className="mt-1.5 flex-row justify-between gap-2">
            <Text className="min-w-0 flex-1 text-[11px] leading-4 text-slate-400 dark:text-slate-500">
              In ở đuôi tờ phiếu, dài thì tự xuống dòng; bấm Enter để tự ngắt dòng (tối đa 3 dòng). Để trống thì
              không in. Đường liên kết sẽ bị bỏ khi lưu.
              {messageLines > 3 ? " Đang quá 3 dòng — phần thừa sẽ dồn vào dòng thứ ba." : ""}
            </Text>
            <Text className="text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
              {[...draft.shopMessage].length}/{messageMax}
            </Text>
          </View>
        </Card>

        <Text className="mt-4 px-1 text-[11px] leading-4 text-slate-400 dark:text-slate-500">
          {targets.length > 0
            ? "Tạo, đổi tên hoặc gán gian cho mẫu riêng: làm trên web, ở Đơn hàng › Thiết lập phiếu in."
            : state.channels.length > 1
              ? "Mẫu này dùng cho mọi gian, in trên app lẫn trên web. Cần gian in khác nhau thì tạo mẫu riêng trên web, ở Đơn hàng › Thiết lập phiếu in."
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

/** Một câu giải thích dưới tờ xem trước. */
function Note({ children }: { children: React.ReactNode }) {
  return <Text className="text-xs leading-[17px] text-slate-700 dark:text-slate-200">{children}</Text>;
}

const THUMB_INK = "#64748b";
const THUMB_MARK = "#10b981";
const THUMB_BARS = [0, 3, 5, 9, 11, 14, 18, 20, 23, 27, 29, 32];

/** Hình nhỏ cho thấy chú thích nằm đâu trên tờ vận đơn (ô xanh = phần Hubsell in) — cùng hình với thẻ trên web. */
function LayoutThumb({ layout }: { layout: PrintLayout }) {
  const box = (x: number, y: number, w: number, h: number) => (
    <SvgRect x={x} y={y} width={w} height={h} fill="none" stroke={THUMB_INK} strokeWidth={0.8} />
  );
  const mark = (x: number, y: number, w: number, h: number) => (
    <SvgRect x={x} y={y} width={w} height={h} rx={1} fill={THUMB_MARK} fillOpacity={0.3} stroke={THUMB_MARK} strokeWidth={1} />
  );
  const big = layout === "trim2";
  return (
    <View style={{ width: 44, height: 62, borderRadius: 3, borderWidth: 1, borderColor: "#cbd5e1", overflow: "hidden" }}>
      <Svg width={42} height={60} viewBox="0 0 44 62">
        <SvgRect width={44} height={62} fill="#ffffff" />
        {THUMB_BARS.map((x, i) => (
          <SvgRect key={i} x={5 + x} y={4} width={i % 3 === 0 ? 2 : 1} height={7} fill={THUMB_INK} />
        ))}
        {layout === "compact" ? (
          <>
            {box(4, 14, 36, 13)}
            <SvgLine x1={22} x2={22} y1={14} y2={27} stroke={THUMB_INK} strokeWidth={0.8} />
            <SvgRect x={30.5} y={15.5} width={8} height={8} fill={THUMB_INK} />
            <SvgRect x={6} y={16.5} width={12} height={1.4} fill={THUMB_INK} />
            <SvgRect x={6} y={19.5} width={9} height={1.4} fill={THUMB_INK} />
            {box(4, 27, 36, 5)}
            {mark(4, 32, 36, 26)}
          </>
        ) : (
          <>
            {box(4, 14, 36, 10)}
            {box(4, 24, 36, 5)}
            {box(4, 29, 36, 16)}
            <SvgRect x={30} y={30.5} width={8.5} height={8.5} fill={THUMB_INK} />
            {box(4, 45, 36, 13)}
            {layout === "inside" ? (
              mark(5.5, 30.5, 22, 11)
            ) : layout === "tail" ? (
              mark(4, 52, 36, 6)
            ) : (
              // Mẫu khuyết: ô hàng hóa như Chuẩn + ô ghi chú riêng ở cuối tem (trim2 cao hơn).
              <>
                {mark(5.5, 30.5, 22, big ? 7.5 : 11)}
                <SvgRect x={4} y={big ? 41 : 48} width={36} height={big ? 17 : 10} rx={1} fill="#ffffff" />
                {mark(4, big ? 41 : 48, 36, big ? 17 : 10)}
                {(big ? [0, 1, 2] : [0, 1]).map((i) => (
                  <SvgRect key={i} x={7} y={(big ? 44.5 : 50.5) + i * 3.6} width={i === 1 ? 24 : 29} height={1.3} fill={THUMB_MARK} />
                ))}
              </>
            )}
          </>
        )}
      </Svg>
    </View>
  );
}

/** Thẻ chọn một kiểu mẫu (chỉ một thẻ sáng). Kiểu chưa in được với sàn của shop thì khóa. */
function LayoutCard({
  layout,
  title,
  hint,
  picked,
  disabled,
  unavailable,
  onPress,
}: {
  layout: PrintLayout;
  title: string;
  hint: string;
  picked: boolean;
  disabled: boolean;
  /** Sàn của shop chưa in được kiểu này → thẻ mờ (khác với cả mục đang khóa vì công tắc tắt: mục tự mờ một lần). */
  unavailable: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      className={`flex-row items-start gap-3 rounded-2xl border p-3 active:opacity-80 ${
        picked
          ? "border-emerald-500 bg-emerald-50 dark:border-emerald-400/60 dark:bg-emerald-500/15"
          : "border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
      } ${unavailable && !picked ? "opacity-60" : ""}`}
      disabled={disabled}
      onPress={() => {
        hapticSelect();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ checked: picked, disabled }}
      accessibilityLabel={title}
    >
      <LayoutThumb layout={layout} />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</Text>
        <Text className="mt-0.5 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{hint}</Text>
      </View>
      <Ionicons
        name={picked ? "radio-button-on" : "radio-button-off"}
        size={18}
        color={picked ? "#10b981" : "#94a3b8"}
      />
    </Pressable>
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
