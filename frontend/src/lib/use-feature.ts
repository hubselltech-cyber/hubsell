"use client";

import { useMemo, useSyncExternalStore } from "react";

import { STORED_USER_EVENT, getStoredUser } from "./api";
import { featureState, packVideoCapsOf, type FeatureKey, type FeatureState, type PackVideoCaps } from "./features";
import { isPackingOnly } from "./packing";

function subscribe(onChange: () => void) {
  window.addEventListener(STORED_USER_EVENT, onChange);
  // Tab khác đăng nhập / đăng xuất cũng ghi localStorage → sự kiện "storage".
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(STORED_USER_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Trạng thái một cổng tính năng của người đang đăng nhập, cho các TRANG (sidebar đọc
 * thẳng `user` của AppShell). Đọc hồ sơ lưu trong trình duyệt và tự cập nhật khi
 * AppShell nạp lại /api/auth/me (setStoredUser phát STORED_USER_EVENT) — phiên cũ
 * chưa có `features` sẽ chuyển sang "open" ngay sau lượt /me đầu tiên, không cần F5.
 *
 * Trên máy chủ và ở lượt vẽ đầu luôn là "locked" (hỏng thì đóng) nên HTML hai phía khớp nhau.
 */
export function useFeature(key: FeatureKey): FeatureState {
  return useSyncExternalStore<FeatureState>(
    subscribe,
    () => featureState(getStoredUser(), key),
    () => "locked"
  );
}

/** Ba cờ gói thành một chuỗi để useSyncExternalStore so được bằng === (đối tượng mới mỗi lần sẽ vẽ lại mãi). */
function capsKey(): string {
  const c = packVideoCapsOf(getStoredUser());
  return `${c.pack ? 1 : 0}${c.unbox ? 1 : 0}${c.manage ? 1 : 0}`;
}

/**
 * Quyền Video đóng hàng của người đang đăng nhập (lib/features.ts `packVideoCapsOf`) — cùng nguồn, cùng cách tự cập
 * nhật như useFeature. Lượt vẽ đầu / phía máy chủ: cả ba false.
 */
export function usePackVideoCaps(): PackVideoCaps {
  const key = useSyncExternalStore<string>(subscribe, capsKey, () => "000");
  return useMemo(() => ({ pack: key[0] === "1", unbox: key[1] === "1", manage: key[2] === "1" }), [key]);
}

/**
 * Người đang đăng nhập có thuộc tài khoản HUBSELL PACKING không (lib/packing.ts) — cho các TRANG ẩn phần gắn với đơn hàng /
 * gian hàng. Cùng nguồn, cùng cách tự cập nhật như useFeature; lượt vẽ đầu / phía máy chủ: false.
 */
export function usePackingOnly(): boolean {
  return useSyncExternalStore<boolean>(
    subscribe,
    () => isPackingOnly(getStoredUser()),
    () => false
  );
}

/**
 * Tài khoản vừa mở Hubsell từ Hubsell Packing (lát 2): máy chủ đang gắn video cũ vào đơn → trang Video đóng hàng hiện dòng
 * tiến độ. Cùng nguồn, cùng cách tự cập nhật như useFeature; lượt vẽ đầu / phía máy chủ: false.
 */
export function useVideoRematch(): boolean {
  return useSyncExternalStore<boolean>(
    subscribe,
    () => getStoredUser()?.features?.videoRematch === true,
    () => false
  );
}

