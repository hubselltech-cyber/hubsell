"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";

/** "52000" → "52.000" (dấu chấm phân tách hàng nghìn kiểu Việt Nam) */
export function formatThousands(digits: string): string {
  if (!digits) return "";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** Giữ lại đúng chữ số, bỏ mọi dấu chấm/phẩy/khoảng trắng người dùng gõ vào */
export function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * Lõi của mọi ô nhập số tự chấm hàng nghìn: trả về bộ thuộc tính gắn thẳng vào <input>.
 * Ô nào cần giao diện riêng (không dùng <Input>) thì gọi hook này, ĐỪNG tự viết
 * value={formatNumber(...)} — viết tay là dính lại lỗi bộ gõ bên dưới.
 *
 * BỘ GÕ ĐANG SOẠN (01/12/2026, khách gõ 85000 ra 885.000 ở Giá vốn):
 * bộ gõ tiếng Việt của macOS / iOS (và bộ gõ Trung, Nhật, Hàn) giữ cả cụm đang gõ ở
 * trạng thái "đang soạn" (chữ có gạch chân), kể cả chữ số. Mỗi phím, bộ gõ ghi đè N ký
 * tự đứng trước con trỏ bằng cả cụm mới. Nếu giữa chừng ta chèn dấu chấm vào ô
 * ("8500" → "8.500") thì N ký tự đó lệch đi một: bộ gõ chừa lại số 8 đầu rồi ghi
 * "85000" vào sau, ra "885.000". Lỗi chỉ lộ từ chữ số thứ tư, đúng lúc dấu chấm đầu tiên
 * xuất hiện.
 *
 * Luật: TRONG LÚC BỘ GÕ ĐANG SOẠN KHÔNG ĐƯỢC ĐỤNG VÀO CHỮ TRONG Ô. Ô hiện nguyên văn
 * khách gõ; giá trị vẫn báo ra ngoài từng phím (nút Áp dụng, tự lưu khi rời ô chạy như
 * cũ). Soạn xong (rời ô, Enter, Tab, bấm chỗ khác) mới chấm hàng nghìn. Bàn phím thường
 * không qua bước soạn nên vẫn chấm ngay khi gõ.
 */
export function useThousandsInput(
  value: string,
  onValueChange: (digits: string) => void,
  handlers: Pick<
    React.ComponentProps<"input">,
    "onBlur" | "onCompositionStart" | "onCompositionEnd"
  > = {}
) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  // Vị trí con trỏ cần khôi phục sau khi chuỗi được định dạng lại
  const caretRef = React.useRef<number | null>(null);
  const composingRef = React.useRef(false);
  // Nguyên văn trong ô khi bộ gõ đang soạn; null = không soạn, hiện bản đã chấm nghìn.
  const [composingText, setComposingText] = React.useState<string | null>(null);

  const display = composingText ?? formatThousands(onlyDigits(value ?? ""));

  React.useLayoutEffect(() => {
    if (caretRef.current !== null && inputRef.current) {
      inputRef.current.setSelectionRange(caretRef.current, caretRef.current);
      caretRef.current = null;
    }
  });

  /** Chấm hàng nghìn theo chữ đang có trong ô và giữ con trỏ đúng chỗ. */
  function commit(el: HTMLInputElement) {
    // Đếm số CHỮ SỐ đứng trước con trỏ, không đếm ký tự — vì việc chèn thêm
    // dấu chấm sẽ làm lệch vị trí nếu tính theo ký tự. Nhờ vậy sửa giữa chuỗi
    // (ví dụ thêm số 0 vào giữa) con trỏ vẫn nằm đúng chỗ.
    const digitsBeforeCaret = onlyDigits(
      el.value.slice(0, el.selectionStart ?? el.value.length)
    ).length;

    const digits = onlyDigits(el.value);
    const formatted = formatThousands(digits);

    let pos = 0;
    let seen = 0;
    while (pos < formatted.length && seen < digitsBeforeCaret) {
      if (/\d/.test(formatted[pos])) seen++;
      pos++;
    }
    caretRef.current = pos;

    onValueChange(digits);
  }

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const el = e.target;
    if (composingRef.current || (e.nativeEvent as InputEvent).isComposing) {
      // Giữ nguyên văn: state trùng chữ trong ô nên React không ghi lại vào ô.
      setComposingText(el.value);
      onValueChange(onlyDigits(el.value));
      return;
    }
    commit(el);
  }

  function onCompositionStart(e: React.CompositionEvent<HTMLInputElement>) {
    composingRef.current = true;
    setComposingText(e.currentTarget.value);
    handlers.onCompositionStart?.(e);
  }

  function onCompositionEnd(e: React.CompositionEvent<HTMLInputElement>) {
    composingRef.current = false;
    setComposingText(null);
    commit(e.currentTarget);
    handlers.onCompositionEnd?.(e);
  }

  function onBlur(e: React.FocusEvent<HTMLInputElement>) {
    // Phòng trình duyệt không bắn compositionend khi ô mất tiêu điểm: không để ô kẹt ở bản chưa chấm.
    if (composingRef.current) {
      composingRef.current = false;
      setComposingText(null);
      onValueChange(onlyDigits(e.currentTarget.value));
    }
    handlers.onBlur?.(e);
  }

  return {
    ref: inputRef,
    type: "text" as const,
    inputMode: "numeric" as const,
    autoComplete: "off",
    value: display,
    onChange,
    onCompositionStart,
    onCompositionEnd,
    onBlur,
  };
}

/**
 * Ô nhập tiền tự chèn dấu phân tách hàng nghìn ngay khi gõ.
 *
 * Vì sao không dùng <input type="number">?
 *  1. type="number" KHÔNG hiển thị được dấu phân tách — gõ 52000 vẫn ra 52000,
 *     rất dễ nhìn nhầm thành 5.200 hay 520.000 khi nhập giá vốn.
 *  2. type="number" có mũi tên tăng/giảm và phản ứng với LĂN CHUỘT: ô đang
 *     focus mà cuộn trang là số tự đổi rồi bị lưu tự động — từng làm hỏng dữ
 *     liệu giá vốn thật. Dùng type="text" + inputMode="numeric" thì bàn phím
 *     số trên điện thoại vẫn hiện, mà không còn cái bẫy lăn chuột nào.
 *
 * `value` và `onValueChange` làm việc với CHUỖI CHỮ SỐ THÔ ("52000"), phần
 * hiển thị có dấu chấm chỉ là lớp áo — nơi gọi không phải tự bóc dấu.
 */
export function CurrencyInput({
  value,
  onValueChange,
  onBlur,
  onCompositionStart,
  onCompositionEnd,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (digits: string) => void;
}) {
  const field = useThousandsInput(value, onValueChange, {
    onBlur,
    onCompositionStart,
    onCompositionEnd,
  });
  return <Input {...props} {...field} />;
}
