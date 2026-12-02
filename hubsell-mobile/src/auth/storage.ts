/**
 * Kho lưu token: SecureStore (Keychain/Keystore) trên iOS & Android.
 * expo-secure-store KHÔNG có trên web — bản web chỉ là GIẢ LẬP xem giao diện
 * nên rơi về localStorage là chấp nhận được, tuyệt đối không dùng cho production web.
 */
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

/**
 * SecureStore chỉ nhận khóa gồm chữ, số, ".", "-", "_" — khóa khác là NÉM LỖI ở mọi lần
 * đọc / ghi. localStorage của giả lập web thì nhận mọi khóa, nên một khóa sai chạy êm ở
 * giả lập và chỉ hỏng trên máy thật (hộp nhắc giá vốn im lặng không hiện tới 02/12/2026).
 * Giả lập web áp cùng luật để lỗi lộ ra ngay lúc làm.
 */
function assertWebKey(key: string): void {
  if (!/^[\w.-]+$/.test(key)) {
    throw new Error(`Khóa lưu "${key}" không hợp lệ trên máy thật: chỉ dùng chữ, số, ".", "-", "_".`);
  }
}

export async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    assertWebKey(key);
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

export async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    assertWebKey(key);
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {}
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

export async function deleteItem(key: string): Promise<void> {
  if (Platform.OS === "web") {
    assertWebKey(key);
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {}
    return;
  }
  await SecureStore.deleteItemAsync(key);
}
