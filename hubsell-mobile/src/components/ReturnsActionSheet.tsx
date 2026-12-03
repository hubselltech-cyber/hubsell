import React, { useState } from "react";
import { ActivityIndicator, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError } from "@/api/client";
import { bulkDamagedReturns, bulkInboundReturns, bulkWriteOffReturns } from "@/api/warehouse";
import { Notice } from "@/components/ArrangeSheet";
import { PickChip } from "@/components/FilterChips";
import { Sheet } from "@/components/Sheet";
import { groupVN } from "@/lib/format";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import {
  DAMAGE_REASONS,
  returnBulkReport,
  type ReturnBulkAction,
  type ReturnBulkOutcome,
  type ReturnBulkReport,
} from "@/lib/return-bulk";
import { TABULAR } from "@/theme/tokens";

/** Một lượt xử lý đã chốt lúc người dùng bấm nút trên thanh: việc + đúng các đơn đang tích lúc đó. */
export interface ReturnsBulkJob {
  /** Tăng mỗi lần mở — hộp dựng lại từ đầu, không mang lý do / kết quả của lượt trước. */
  seq: number;
  action: ReturnBulkAction;
  ids: string[];
  /** Tổng số sản phẩm của các đơn đang tích (ước theo dòng đơn; số thực cộng do máy chủ trả). */
  units: number;
}

/**
 * HỘP XÁC NHẬN + KẾT QUẢ của một lượt xử lý đơn hoàn hàng loạt (03/12/2026).
 * Ba chặng trong cùng một hộp: xác nhận (nói rõ hệ quả lên tồn kho / Thất thu, hỏi lý do khi báo hỏng) →
 * đang chạy (khóa hộp) → kết quả đúng số máy chủ trả. Lỗi thì đứng lại ở chặng xác nhận, các đơn đang tích
 * giữ nguyên để bấm lại. Không có ô gõ chữ — hộp trượt đáy + bàn phím là chỗ hay che nút trên iOS.
 */
export function ReturnsActionSheet({
  job,
  onClose,
  onDone,
}: {
  job: ReturnsBulkJob | null;
  onClose: () => void;
  /** Máy chủ vừa xử lý xong (kể cả xử lý được 0 đơn) — màn ngoài tải lại danh sách + bỏ chọn. */
  onDone: () => void;
}) {
  // Giữ lượt vừa rồi để hộp còn nội dung trong lúc trượt xuống (job về null là hộp bắt đầu đóng).
  const [shown, setShown] = useState<ReturnsBulkJob | null>(job);
  if (job && job !== shown) setShown(job);
  const [running, setRunning] = useState(false);
  return (
    <Sheet
      visible={job !== null}
      title={shown ? shown.action.title(shown.ids.length) : ""}
      onClose={onClose}
      locked={running}
    >
      {shown ? (
        <Body key={shown.seq} job={shown} onClose={onClose} onDone={onDone} onRunning={setRunning} />
      ) : null}
    </Sheet>
  );
}

function runJob(job: ReturnsBulkJob, reason: string): Promise<ReturnBulkOutcome> {
  switch (job.action.key) {
    case "inbound":
      return bulkInboundReturns(job.ids);
    case "reinbound":
      return bulkInboundReturns(job.ids, { fromDamaged: true });
    case "damaged":
      return bulkDamagedReturns(job.ids, reason || undefined);
    case "writeOff":
      return bulkWriteOffReturns(job.ids);
  }
}

function Body({
  job,
  onClose,
  onDone,
  onRunning,
}: {
  job: ReturnsBulkJob;
  onClose: () => void;
  onDone: () => void;
  onRunning: (running: boolean) => void;
}) {
  const { action, ids, units } = job;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<ReturnBulkReport | null>(null);
  const danger = action.tone === "danger";
  // Màn dưới 360 px: bỏ biểu tượng trong nút chính để "Chốt hỏng / mất 100 đơn" không bị cắt.
  const roomy = useWindowDimensions().width >= 360;

  const run = async () => {
    if (busy) return;
    hapticTap();
    setBusy(true);
    onRunning(true);
    setError("");
    try {
      const outcome = await runJob(job, reason);
      setReport(returnBulkReport(action.key, outcome, units));
      onDone();
    } catch (err) {
      // Lỗi thì GIỮ các đơn đang tích để bấm lại được.
      setError(err instanceof ApiError ? err.message : "Chưa xử lý được — kiểm tra mạng rồi thử lại");
    } finally {
      setBusy(false);
      onRunning(false);
    }
  };

  if (report) {
    const look =
      report.tone === "ok"
        ? { icon: "checkmark-circle" as const, color: "#10b981" }
        : report.tone === "warn"
          ? { icon: "alert-circle" as const, color: "#d97706" }
          : { icon: "information-circle" as const, color: "#64748b" };
    return (
      <View>
        <View className="mb-3 mt-1 flex-row items-start gap-2.5">
          <Ionicons name={look.icon} size={22} color={look.color} style={{ marginTop: 1 }} />
          <Text className="min-w-0 flex-1 text-sm font-semibold leading-5 text-slate-900 dark:text-slate-100">
            {report.headline}
          </Text>
        </View>
        {report.details.map((d) => (
          <Notice key={d} tone={report.tone === "warn" ? "warn" : "info"} text={d} />
        ))}
        <Pressable
          className="mt-1 items-center rounded-xl bg-slate-900 py-3 active:opacity-80 dark:bg-slate-700"
          onPress={onClose}
          accessibilityRole="button"
        >
          <Text className="text-sm font-semibold text-white">Xong</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View>
      <Text className="mb-2 text-[13px] font-semibold text-slate-700 dark:text-slate-200" style={TABULAR}>
        {groupVN(ids.length)} đơn · {groupVN(units)} sản phẩm
      </Text>
      <Notice tone={danger ? "warn" : "info"} text={action.effect} />
      {action.askReason ? (
        <>
          <Text className="mb-1.5 mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
            Lý do (không bắt buộc)
          </Text>
          <View className="mb-3 flex-row flex-wrap gap-1.5">
            {DAMAGE_REASONS.map((r) => (
              <PickChip
                key={r}
                label={r}
                active={reason === r}
                onPress={() => {
                  if (busy) return;
                  hapticSelect();
                  setReason(reason === r ? "" : r);
                }}
              />
            ))}
          </View>
        </>
      ) : null}
      {error ? <Notice tone="danger" text={error} /> : null}
      <View className="mt-1 flex-row gap-2">
        <Pressable
          className={`items-center justify-center rounded-xl bg-slate-100 px-5 py-3 active:opacity-80 dark:bg-slate-800 ${
            busy ? "opacity-50" : ""
          }`}
          onPress={onClose}
          disabled={busy}
          accessibilityRole="button"
        >
          <Text className="text-sm font-semibold text-slate-700 dark:text-slate-200">Hủy</Text>
        </Pressable>
        <Pressable
          className={`min-w-0 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl px-2 py-3 active:opacity-80 ${
            danger ? "bg-rose-600" : "bg-emerald-500"
          }`}
          onPress={() => void run()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={action.title(ids.length)}
        >
          {busy ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : roomy ? (
            <Ionicons name={action.icon} size={15} color="#fff" />
          ) : null}
          {/* Nút "Hủy" chỉ rộng vừa chữ, nút chính lấy hết phần còn lại; cỡ chữ máy lớn thì chữ tự co nhẹ. */}
          <Text
            className="shrink text-sm font-bold text-white"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {busy ? "Đang xử lý…" : action.title(ids.length)}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
