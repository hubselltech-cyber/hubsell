/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import { feeSplitAllowedOnRuntime, splitAppStorePrice } from "../app-store-fee";

// Bảng giá chốt 10/10/2026 (docs APPLE-IAP mục 2): [web, App Store] theo 1/3/6/12 tháng.
const TABLE: Record<string, [number, number][]> = {
  Starter: [[99_000, 119_000], [297_000, 359_000], [594_000, 699_000], [1_089_000, 1_289_000]],
  Growth: [[199_000, 239_000], [597_000, 709_000], [1_194_000, 1_409_000], [2_189_000, 2_590_000]],
  Pro: [[399_000, 470_000], [1_129_000, 1_329_000], [2_129_000, 2_549_000], [3_990_000, 4_695_000]],
  Business: [[699_000, 829_000], [1_979_000, 2_349_000], [3_729_000, 4_390_000], [6_990_000, 8_290_000]],
  Scale: [[1_199_000, 1_419_000], [3_399_000, 3_999_000], [6_399_000, 7_590_000], [11_990_000, 14_199_000]],
};

test("cả 20 mức giá thật đều tách được, giá gói + phí = tổng", () => {
  let n = 0;
  for (const rows of Object.values(TABLE)) {
    for (const [web, store] of rows) {
      const s = splitAppStorePrice({ webPrice: web, storePrice: store, currency: "VND" });
      assert.ok(s, `${web} / ${store} phải tách được`);
      assert.equal(s.planPrice, web);
      assert.equal(s.total, store);
      assert.equal(s.planPrice + s.fee, s.total);
      assert.ok(s.fee > 0);
      n++;
    }
  }
  assert.equal(n, 20);
});

test("Growth 1 tháng: 199.000 + 40.000 = 239.000; Scale 12 tháng: phí 2.209.000", () => {
  assert.deepEqual(splitAppStorePrice({ webPrice: 199_000, storePrice: 239_000, currency: "VND" }), {
    planPrice: 199_000,
    fee: 40_000,
    total: 239_000,
  });
  assert.equal(
    splitAppStorePrice({ webPrice: 11_990_000, storePrice: 14_199_000, currency: "vnd" })?.fee,
    2_209_000
  );
});

test("backend cũ / lỗi: thiếu giá web, giá web 0, âm, lẻ, chuỗi → không tách", () => {
  for (const webPrice of [undefined, null, 0, -1, 199_000.5, "199000", NaN]) {
    assert.equal(splitAppStorePrice({ webPrice, storePrice: 239_000, currency: "VND" }), null);
  }
});

test("StoreKit không trả giá dạng số / số lẻ → không tách", () => {
  for (const storePrice of [undefined, null, 0, "239000", NaN, Infinity, 239_000.4]) {
    assert.equal(splitAppStorePrice({ webPrice: 199_000, storePrice, currency: "VND" }), null);
  }
});

test("tiền khác VND hoặc thiếu mã tiền → không tách", () => {
  for (const currency of ["USD", "", undefined, null, 704]) {
    assert.equal(splitAppStorePrice({ webPrice: 199_000, storePrice: 239_000, currency }), null);
  }
  // Storefront Mỹ: 9,99 USD — không được trừ với giá web VND.
  assert.equal(splitAppStorePrice({ webPrice: 199_000, storePrice: 9.99, currency: "USD" }), null);
});

test("phí ≤ 0 (giá App Store bằng / thấp hơn giá web) → không tách", () => {
  assert.equal(splitAppStorePrice({ webPrice: 239_000, storePrice: 239_000, currency: "VND" }), null);
  assert.equal(splitAppStorePrice({ webPrice: 259_000, storePrice: 239_000, currency: "VND" }), null);
});

test("phí vượt trần hoa hồng 30 % (giá web vừa hạ trên HQ) → không tách", () => {
  // Trần: tổng ≤ web ÷ 0,7. Web 99.000 → trần 141.428.
  assert.ok(splitAppStorePrice({ webPrice: 99_000, storePrice: 141_000, currency: "VND" }));
  assert.equal(splitAppStorePrice({ webPrice: 99_000, storePrice: 142_000, currency: "VND" }), null);
  // Growth hạ giá web còn 99.000 mà App Store vẫn 239.000.
  assert.equal(splitAppStorePrice({ webPrice: 99_000, storePrice: 239_000, currency: "VND" }), null);
});

test("rào bản dựng: OTA cho các bản kho đã ra (tới 1.6.2) không tách, từ 1.6.3 mới tách", () => {
  // 1.6.1 và 1.6.2 là bản kho đã ra KHÔNG có dòng phí — OTA tới hai bản này không được hiện.
  for (const v of ["1.4.3", "1.5.0", "1.6.0", "1.6", "0.9.9", "1.6.1", "1.6.2"]) {
    assert.equal(feeSplitAllowedOnRuntime(v), false, v);
  }
  for (const v of ["1.6.3", "1.6.4", "1.7.0", "1.10.0", "2.0.0", " 1.6.3 "]) {
    assert.equal(feeSplitAllowedOnRuntime(v), true, v);
  }
  // Không đọc được phiên bản (web, dev, chuỗi lạ) → không tách.
  for (const v of [null, undefined, "", "exposdk:57.0.0", "1.6.3-beta", "abc"]) {
    assert.equal(feeSplitAllowedOnRuntime(v), false, String(v));
  }
});
