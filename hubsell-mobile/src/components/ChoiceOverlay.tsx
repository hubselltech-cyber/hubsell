import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

type Tone = "primary" | "plain" | "danger";

export interface ChoiceOption<K extends string> {
  key: K;
  label: string;
  tone?: Tone;
}

interface ChoiceQuestion<K extends string> {
  title: string;
  message?: string;
  /** Phần thân thêm (bảng số cũ → mới…) — cuộn được khi dài. */
  body?: React.ReactNode;
  /** Xếp dọc, theo thứ tự đưa vào — nhãn dài vẫn đủ chỗ trên màn 320 px. */
  options: ChoiceOption<K>[];
}

const TONE: Record<Tone, { box: string; text: string }> = {
  primary: { box: "bg-emerald-600 dark:bg-emerald-500", text: "text-white" },
  plain: { box: "bg-slate-100 dark:bg-slate-800", text: "text-slate-700 dark:text-slate-200" },
  danger: { box: "border border-red-300 bg-red-50 dark:border-red-500/40 dark:bg-red-500/10", text: "text-red-600 dark:text-red-300" },
};

/**
 * HỘP HỎI LẠI nằm NGAY TRONG màn / hộp trượt đang mở (11/12/2026) — một lớp phủ trong cùng cây giao diện, không
 * phải `Modal` thứ hai: hộp trượt của app đã là `Modal`, chồng thêm một `Modal` nữa lên trên thì iOS và Android xử
 * lý khác nhau (thứ tự đóng, nút Back). Dùng cho các câu hỏi phải trả lời trước khi lưu: bỏ thay đổi chưa lưu,
 * mã đang là quà tặng, SKU sàn có giá vốn riêng.
 *
 * `ask` trả khóa của nút được bấm, hoặc null khi bấm ra ngoài / gọi `dismiss` (= quay lại, chưa làm gì).
 * Đặt `overlay` làm con CUỐI của khung phủ kín màn (để nó nằm trên mọi thứ); nút Back của máy nối vào `dismiss`.
 */
export function useChoice() {
  const [pending, setPending] = useState<
    (ChoiceQuestion<string> & { resolve: (key: string | null) => void }) | null
  >(null);

  const ask = useCallback(
    <K extends string>(question: ChoiceQuestion<K>): Promise<K | null> =>
      new Promise((resolve) => setPending({ ...question, resolve: resolve as (key: string | null) => void })),
    []
  );

  const close = (key: string | null) => {
    pending?.resolve(key);
    setPending(null);
  };

  const overlay = pending ? (
    <View className="absolute inset-0 justify-center bg-black/50 px-5" accessibilityViewIsModal>
      <Pressable className="absolute inset-0" onPress={() => close(null)} accessibilityLabel="Quay lại" />
      <View className="max-h-[82%] rounded-3xl bg-white p-4 dark:bg-slate-900">
        <Text className="text-base font-bold leading-[22px] text-slate-900 dark:text-slate-100">{pending.title}</Text>
        {pending.message ? (
          <Text className="mt-1.5 text-[13px] leading-5 text-slate-600 dark:text-slate-300">{pending.message}</Text>
        ) : null}
        {pending.body ? (
          <ScrollView className="mt-3" style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            {pending.body}
          </ScrollView>
        ) : null}
        <View className="mt-4 gap-2">
          {pending.options.map((o) => {
            const tone = TONE[o.tone ?? "plain"];
            return (
              <Pressable
                key={o.key}
                className={`min-h-[48px] items-center justify-center rounded-2xl px-3 py-2.5 active:opacity-80 ${tone.box}`}
                onPress={() => close(o.key)}
                accessibilityRole="button"
              >
                <Text className={`text-center text-sm font-bold ${tone.text}`}>{o.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  ) : null;

  return { ask, overlay, asking: pending !== null, dismiss: () => close(null) };
}
