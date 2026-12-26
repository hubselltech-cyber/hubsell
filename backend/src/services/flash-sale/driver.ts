// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — LỚP NÓI CHUYỆN VỚI SÀN
//
// Bộ chạy (run.ts) chỉ biết giao diện FlashSaleDriver; mỗi sàn một bản ở tệp riêng:
//   shopee-driver.ts   khung giờ do sàn định, sàn giữ tồn từ lúc tạo đợt
//   tiktok-driver.ts   shop tự đặt giờ, sàn không giữ tồn cho đợt shop tự tạo
// Hai sàn khác nhau ở đâu thì ghi ở rules.ts › PLATFORM_TRAITS; bộ chạy đọc bảng đó để biết có gọi các
// hàm tùy chọn (slots, readStock) hay không. Mọi tham số đi bằng ID sàn của sản phẩm / lá.
// Test thay bằng bản giả để chạy trọn lượt mà không gọi sàn.
// ============================================================

import { ChannelName, type Channel } from "@prisma/client";
import type { SlotLike } from "./rules";
import { shopeeFlashSaleDriver } from "./shopee-driver";
import { tiktokFlashSaleDriver } from "./tiktok-driver";

export interface SessionLeafInput {
  externalId: string;
  price: number;
  /** Số lượng đưa vào đợt; null = không giới hạn (chỉ sàn cho bỏ trống). */
  stock: number | null;
}

export interface SessionProductInput {
  itemId: string;
  /** Giới hạn mua mỗi khách của sản phẩm trong đợt; 0 = không giới hạn. */
  purchaseLimit: number;
  leaves: SessionLeafInput[];
}

/** Đợt sắp tạo: khung giờ + tên chiến dịch trong Hubsell (sàn có trường tên cho đợt thì dùng). */
export interface SessionSpec {
  timeslotId: string;
  startAt: Date;
  endAt: Date;
  name: string;
}

export interface LeafStock {
  /** Tổng tồn người bán trên sàn (gồm phần giữ); null = sàn không trả số. */
  sellerStock: number | null;
  /** Phần sàn đang giữ cho khuyến mãi. */
  reserved: number;
}

/**
 * Loại lỗi của lệnh TẠO đợt:
 *   slot_taken  khung đã có đợt khách tự tạo trên sàn → bỏ khung, không phải lỗi;
 *   business    do nội dung lệnh / tình trạng gian, thử lại cũng vậy → ghi đợt lỗi kèm lý do;
 *   transient   lỗi tạm (mạng, sàn bận, token) → không ghi gì, lượt sau thử lại nếu còn kịp giờ.
 */
export type DriverErrorKind = "slot_taken" | "business" | "transient";

export interface FlashSaleDriver {
  /** Khung giờ sàn mở trong khoảng (giây). CHỈ sàn tự định khung (PlatformTraits.slotMode = "platform"). */
  slots?(channel: Channel, fromSec: number, toSec: number): Promise<SlotLike[]>;
  /**
   * Tạo đợt + thêm sản phẩm. Trả mã đợt phía sàn và những gì sàn từ chối kèm lý do: `externalId` là id
   * LÁ, hoặc id SẢN PHẨM khi sàn từ chối cả sản phẩm (mọi lá của nó coi như bị từ chối).
   */
  create(channel: Channel, session: SessionSpec, products: SessionProductInput[]): Promise<{ platformId: string; failed: { externalId: string; reason: string }[] }>;
  /** Gỡ một đợt chưa chạy. Đợt không còn trên sàn thì coi như xong. */
  cancel(channel: Channel, platformId: string): Promise<void>;
  /** Dừng một đợt ĐANG chạy. Đợt không còn trên sàn thì coi như xong. */
  stop(channel: Channel, platformId: string): Promise<void>;
  /** Gỡ vài sản phẩm khỏi một đợt chưa chạy. */
  removeProducts(channel: Channel, platformId: string, itemIds: string[]): Promise<void>;
  /**
   * Đọc tồn + phần sàn đang giữ của các lá (theo ID sàn). Lá sàn không trả thì vắng trong kết quả.
   * CHỈ sàn có giữ tồn cho đợt (PlatformTraits.holdsStock).
   */
  readStock?(channel: Channel, externalIds: string[]): Promise<Map<string, LeafStock>>;
  errorKind(err: unknown): DriverErrorKind;
}

export function driverFor(platform: ChannelName): FlashSaleDriver | null {
  if (platform === ChannelName.SHOPEE) return shopeeFlashSaleDriver;
  if (platform === ChannelName.TIKTOK) return tiktokFlashSaleDriver;
  return null;
}
