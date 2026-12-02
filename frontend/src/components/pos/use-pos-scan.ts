"use client";

import * as React from "react";

import { setInputValue } from "@/lib/date-input";
import { SCAN_EMPTY, SCAN_IDLE_MS, SCAN_MIN_LENGTH, scanIdle, scanStep, type ScanState } from "@/lib/pos-scan";

type TextField = HTMLInputElement | HTMLTextAreaElement;

function isTextField(el: EventTarget | null): el is TextField {
  if (el instanceof HTMLTextAreaElement) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  return !["checkbox", "radio", "button", "submit", "file", "range", "color"].includes(el.type);
}

function isEditable(el: EventTarget | null): boolean {
  return isTextField(el) || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);
}

/** Có hộp thoại / lớp phủ đang mở (hộp chọn phân loại, hộp QR, ngăn kéo menu, Ctrl+K…). */
export function posOverlayOpen(): boolean {
  return document.querySelector('[role="dialog"], [data-slot="dialog-content"]') !== null;
}

/**
 * BẮT MÁY QUÉT TOÀN MÀN BÁN (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 15 điểm 5–6).
 *
 * Nghe mọi phím của trang (trước cả React) và nhờ lib/pos-scan nhận ra "chuỗi vừa rồi là máy quét":
 *  · con trỏ ở ĐÂU cũng được — ô số lượng, ô tiền, một nút — mã vẫn về `onScan`; ô đang đứng được trả lại đúng
 *    giá trị trước lượt quét (không còn cảnh mã vạch chui vào ô Khách đưa thành 8,9 tỷ);
 *  · phím Enter cuối lượt quét bị nuốt, không bấm nhầm nút đang được chọn;
 *  · gõ chữ / số khi con trỏ không ở ô nhập nào → tự đưa con trỏ về ô tìm (`searchRef`).
 * Khi có hộp thoại mở thì đứng ngoài (hộp tự xử lý phím của nó).
 */
export function usePosScan(opts: {
  enabled: boolean;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onScan: (code: string) => void;
}) {
  const { enabled, searchRef } = opts;
  const onScanRef = React.useRef(opts.onScan);
  React.useEffect(() => {
    onScanRef.current = opts.onScan;
  });

  React.useEffect(() => {
    if (!enabled) return;
    let state: ScanState = SCAN_EMPTY;
    /** Ô nhận các ký tự của lượt đang gom + giá trị của nó TRƯỚC lượt. */
    let origin: { el: TextField; value: string } | null = null;
    let idleTimer: number | undefined;

    const reset = () => {
      state = SCAN_EMPTY;
      origin = null;
      window.clearTimeout(idleTimer);
    };

    const finish = (code: string) => {
      const from = origin;
      reset();
      if (from && from.el.isConnected && from.el.value !== from.value) {
        if (from.el instanceof HTMLInputElement) setInputValue(from.el, from.value);
        else from.el.value = from.value;
      }
      onScanRef.current(code.trim());
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || posOverlayOpen()) {
        reset();
        return;
      }
      window.clearTimeout(idleTimer);
      const step = scanStep(state, { key: e.key, modified: e.ctrlKey || e.altKey || e.metaKey, at: e.timeStamp });
      state = step.state;

      if (step.started) {
        let target = e.target;
        // Gõ chữ / số khi đang đứng ở nút hay nền trang → về ô tìm. Không kéo dấu cách (đang bấm nút) và
        // + − ? (phím tắt của giỏ).
        if (!isEditable(target) && /^[A-Za-z0-9]$/.test(e.key)) {
          const search = searchRef.current;
          if (search && !search.disabled) {
            search.focus();
            target = search;
          }
        }
        origin = isTextField(target) ? { el: target, value: target.value } : null;
      }

      if (step.scanned !== null) {
        // Enter / Tab cuối lượt quét: không cho tới ô, nút hay React.
        e.preventDefault();
        e.stopPropagation();
        finish(step.scanned);
        return;
      }
      if (state.chars === "") {
        origin = null;
        return;
      }
      // Máy quét không gửi Enter: chờ im lặng rồi xét.
      if (state.chars.length >= SCAN_MIN_LENGTH) {
        idleTimer = window.setTimeout(() => {
          const idle = scanIdle(state);
          if (idle.scanned !== null) finish(idle.scanned);
        }, SCAN_IDLE_MS + 10);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.clearTimeout(idleTimer);
    };
  }, [enabled, searchRef]);
}
