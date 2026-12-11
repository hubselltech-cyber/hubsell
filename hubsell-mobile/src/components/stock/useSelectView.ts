import { useCallback, useEffect, useState } from "react";
import * as storage from "@/auth/storage";

/** Kiểu xem của chế độ Chọn nhiều: danh sách một cột (đủ Tồn · Bán · Vốn) hoặc lưới ô chọn 2–3 cột. */
export type SelectView = "list" | "grid";

const STORE_KEY = "hubsell.stockSelectView";

/**
 * Kiểu xem khách chọn lần trước — nhớ theo máy, lần sau mở Chọn nhiều là đúng kiểu đó (shop nhiều phân loại khỏi
 * bấm lại mỗi lần). Chưa chọn bao giờ thì là danh sách. Đọc / ghi hỏng chỉ mất ghi nhớ, không chặn gì.
 */
export function useSelectView(): [SelectView, (view: SelectView) => void] {
  const [view, setView] = useState<SelectView>("list");
  useEffect(() => {
    let alive = true;
    storage
      .getItem(STORE_KEY)
      .then((saved) => {
        if (alive && saved === "grid") setView("grid");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const change = useCallback((next: SelectView) => {
    setView(next);
    storage.setItem(STORE_KEY, next).catch(() => {});
  }, []);
  return [view, change];
}
