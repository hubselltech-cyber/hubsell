// Phần THUẦN của "nạp bản mới ngay lần mở đầu" (lib/first-launch-update.ts) — tách riêng để thử được bằng node.

export interface FirstLaunchUpdateState {
  /** Đang chạy mã nằm sẵn trong bản tải từ kho, chưa phải bản cập nhật từ xa. */
  isEmbeddedLaunch: boolean;
  /** expo-updates phải lùi về mã trong bản kho vì bản cập nhật hỏng lúc khởi động. */
  isEmergencyLaunch: boolean;
  /** Bản cập nhật đã tải XONG, chờ áp. */
  isUpdatePending: boolean;
  /** Mã của bản đã tải. Không có mã = lệnh lùi về bản kho → không có gì để nạp. */
  pendingId: string | null | undefined;
  /** Bản đã từng tự nạp trên máy này. */
  triedId: string | null | undefined;
}

/**
 * Trả về mã bản cần nạp ngay, null = để yên (bản mới vẫn tự áp ở lần mở app sau như cũ).
 * Mỗi bản chỉ tự nạp MỘT lần trên một máy: bản hỏng làm app lùi về mã trong kho thì không nạp lại mãi.
 */
export function updateToApplyNow(s: FirstLaunchUpdateState): string | null {
  if (!s.isEmbeddedLaunch || s.isEmergencyLaunch || !s.isUpdatePending) return null;
  if (!s.pendingId || s.pendingId === s.triedId) return null;
  return s.pendingId;
}
