-- ============================================================
-- 27/12/2026 — HUBSELL PACKING, LÁT 2: ĐỔI SẢN PHẨM CỦA MỘT TÀI KHOẢN
-- (thiết kế: kho hubsell-packing, docs/LAT-2-THIET-KE.md)
--
-- Vì sao: tài khoản chỉ quay video (gói PACKING) được "Mở Hubsell" ngay trên chính tài khoản đó, và tài khoản Hubsell chưa
-- nối gian được tự chuyển sang chỉ quay video. Loại tài khoản vẫn suy ra từ GÓI; bảng này chỉ giữ ba thứ gói không giữ:
--   · hubsellOpenedAt — lúc mở Hubsell: mốc của luật "video quay trước đó không bao giờ bị xóa sớm hơn ngày quay + 40"
--                        và mở cửa sổ gắn video cũ vào đơn;
--   · prev*           — gói Hubsell trước khi tự chuyển sang Packing: mở Hubsell lại thì trả về đúng gói + hạn cũ, không cấp
--                        kỳ dùng thử mới (không có vòng đổi qua đổi lại để dùng thử mãi);
--   · rematch*        — tiến độ gắn video cũ vào đơn (worker ghi, web / app đọc).
--
-- packing_conversions — mỗi chủ shop tối đa MỘT dòng, chỉ có khi tài khoản từng đổi sản phẩm. Không khóa ngoại (cùng nguyên
-- tắc pack_hour_grants): xóa tài khoản do mã lo. Cột giờ là timestamptz để không phụ thuộc múi giờ của phiên.
-- Bảng mới, rỗng → tạo không khóa gì. Chạy lại được.
-- Lùi: DROP TABLE "packing_conversions";
-- ============================================================

CREATE TABLE IF NOT EXISTS "packing_conversions" (
  "ownerId"          TEXT NOT NULL,
  "hubsellOpenedAt"  TIMESTAMPTZ(3),
  "toPackingAt"      TIMESTAMPTZ(3),
  "prevPlanId"       TEXT,
  "prevIsTrial"      BOOLEAN,
  "prevPeriodEnd"    TIMESTAMPTZ(3),
  "rematchUntil"     TIMESTAMPTZ(3),
  "rematchLastRunAt" TIMESTAMPTZ(3),
  "rematchScanned"   INTEGER NOT NULL DEFAULT 0,
  "rematchMatched"   INTEGER NOT NULL DEFAULT 0,
  "rematchLeft"      INTEGER,
  "createdAt"        TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "packing_conversions_pkey" PRIMARY KEY ("ownerId")
);

-- Đồng hồ ở worker hỏi "ai còn trong cửa sổ gắn video cũ": chỉ mục một phần, bảng vốn chỉ vài dòng.
CREATE INDEX IF NOT EXISTS "packing_conversions_rematch_idx"
  ON "packing_conversions" ("rematchUntil") WHERE "rematchUntil" IS NOT NULL;

-- Bảng mới phải bật RLS (không chính sách nào = chỉ vai của ứng dụng đọc / ghi được).
ALTER TABLE "packing_conversions" ENABLE ROW LEVEL SECURITY;
