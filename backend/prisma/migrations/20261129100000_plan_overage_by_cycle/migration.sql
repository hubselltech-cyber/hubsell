-- PHÍ VƯỢT ĐẾM THEO CHU KỲ THÁNG CỦA GÓI (anh Trung chốt 29/11/2026) — services/plan-overage.ts.
-- Phiếu không còn theo tháng dương lịch: khóa là (chủ shop, đầu chu kỳ).
-- Phiếu đời trước (nếu có): chu kỳ = hai đầu tháng dương lịch giờ VN của cột "month".

ALTER TABLE "plan_overage_charges" ADD COLUMN IF NOT EXISTS "cycleStart" TIMESTAMP(3);
ALTER TABLE "plan_overage_charges" ADD COLUMN IF NOT EXISTS "cycleEnd" TIMESTAMP(3);

UPDATE "plan_overage_charges"
SET "cycleStart" = to_timestamp("month" || '-01', 'YYYY-MM-DD')::timestamp - interval '7 hours',
    "cycleEnd" = (to_timestamp("month" || '-01', 'YYYY-MM-DD')::timestamp + interval '1 month') - interval '7 hours'
WHERE "cycleStart" IS NULL;

ALTER TABLE "plan_overage_charges" ALTER COLUMN "cycleStart" SET NOT NULL;
ALTER TABLE "plan_overage_charges" ALTER COLUMN "cycleEnd" SET NOT NULL;

DROP INDEX IF EXISTS "plan_overage_charges_ownerId_month_key";
CREATE UNIQUE INDEX IF NOT EXISTS "plan_overage_charges_ownerId_cycleStart_key" ON "plan_overage_charges"("ownerId", "cycleStart");

-- Câu chốt mỗi giờ lọc chứng từ PLAN theo ngày hết kỳ.
CREATE INDEX IF NOT EXISTS "package_payments_kind_periodEnd_idx" ON "package_payments"("kind", "periodEnd");
