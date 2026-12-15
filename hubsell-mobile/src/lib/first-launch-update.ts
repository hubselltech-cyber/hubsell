// ============================================================
// NẠP BẢN MỚI NGAY LẦN MỞ ĐẦU (15/12/2026)
//
// Khách vừa tải app từ kho chạy mã nằm sẵn trong bản kho; bản cập nhật từ xa tải ngầm và chỉ áp từ lần TẮT HẲN rồi
// mở lại → khách mới thiếu mọi tính năng ra sau ngày dựng bản kho (tab "Lãi lỗ đơn hàng" 11/12 là ca đã gặp).
//
// Chỉ nạp ở hai lúc không làm mất việc của khách:
//   1. Đang ở màn Đăng nhập mà chưa chạm vào ô nào (app/login.tsx → useApplyUpdateWhileIdle)
//   2. Vừa đăng nhập / đăng ký xong, phiên ĐÃ lưu xuống máy (AuthContext → applyUpdateAfterSignIn)
// Tải chưa xong thì KHÔNG bắt khách chờ: bản mới áp ở lần mở sau như cũ.
// Chỉ áp cho lần chạy mã bản kho; máy đã nhận cập nhật từ xa giữ nguyên cách cũ, không tự nạp lại giữa chừng.
// ============================================================
import { useEffect } from "react";
import { Platform } from "react-native";
import * as Updates from "expo-updates";
import { getItem, setItem } from "@/auth/storage";
import { updateToApplyNow } from "./first-launch-update-rule";

const TRIED_KEY = "hubsell_update_applied";

type Pending = { isUpdatePending: boolean; pendingId: string | undefined };
let latest: Pending = { isUpdatePending: false, pendingId: undefined };
let applying = false;

/** Theo dõi bản đang tải ngầm — gắn MỘT lần ở gốc app (AuthProvider). */
export function useTrackPendingUpdate(): void {
  const { isUpdatePending, downloadedUpdate } = Updates.useUpdates();
  const pendingId = downloadedUpdate?.updateId;
  useEffect(() => {
    latest = { isUpdatePending, pendingId };
  }, [isUpdatePending, pendingId]);
}

/** Nạp bản mới nếu đủ điều kiện. Không bao giờ ném lỗi: hỏng thì khách dùng tiếp bản đang chạy. */
async function applyPending(stillOk: () => boolean = () => true): Promise<void> {
  if (Platform.OS === "web" || __DEV__ || applying || !latest.isUpdatePending) return;
  applying = true;
  try {
    const id = updateToApplyNow({
      isEmbeddedLaunch: Updates.isEmbeddedLaunch,
      isEmergencyLaunch: Updates.isEmergencyLaunch,
      ...latest,
      triedId: await getItem(TRIED_KEY),
    });
    if (!id || !stillOk()) return;
    // Ghi dấu TRƯỚC khi nạp: bản hỏng làm app văng lúc khởi động thì lần sau không nạp lại.
    await setItem(TRIED_KEY, id);
    if (!stillOk()) return;
    await Updates.reloadAsync();
  } catch {
    // Bản mới vẫn áp ở lần mở app sau.
  } finally {
    applying = false;
  }
}

/** Gọi sau khi phiên đăng nhập đã lưu xong: app mở lại là vào thẳng, không phải đăng nhập lần nữa. */
export function applyUpdateAfterSignIn(): Promise<void> {
  return applyPending();
}

/** Màn Đăng nhập: `idle` = khách chưa chạm ô nào, không có lượt đăng nhập đang chạy, màn đang hiện. */
export function useApplyUpdateWhileIdle(idle: boolean): void {
  const { isUpdatePending } = Updates.useUpdates();
  useEffect(() => {
    if (!idle || !isUpdatePending) return;
    let ok = true;
    // Nhường một nhịp cho useTrackPendingUpdate ở gốc app ghi xong mã bản vừa tải.
    const t = setTimeout(() => void applyPending(() => ok), 0);
    return () => {
      ok = false;
      clearTimeout(t);
    };
  }, [idle, isUpdatePending]);
}
