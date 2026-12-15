import test from "node:test";
import assert from "node:assert/strict";
import { updateToApplyNow, type FirstLaunchUpdateState } from "../first-launch-update-rule";

const fresh: FirstLaunchUpdateState = {
  isEmbeddedLaunch: true,
  isEmergencyLaunch: false,
  isUpdatePending: true,
  pendingId: "ban-moi",
  triedId: null,
};

test("khách vừa cài từ kho, bản mới tải xong → nạp ngay", () => {
  assert.equal(updateToApplyNow(fresh), "ban-moi");
  assert.equal(updateToApplyNow({ ...fresh, triedId: "ban-cu-hon" }), "ban-moi");
});

test("chưa tải xong / không có bản mới → để yên", () => {
  assert.equal(updateToApplyNow({ ...fresh, isUpdatePending: false }), null);
  assert.equal(updateToApplyNow({ ...fresh, pendingId: undefined }), null);
});

test("máy đã chạy bản cập nhật từ xa → không tự nạp lại giữa chừng", () => {
  assert.equal(updateToApplyNow({ ...fresh, isEmbeddedLaunch: false }), null);
});

test("bản hỏng: đã nạp một lần hoặc app đang chạy kiểu khẩn cấp → không lặp", () => {
  assert.equal(updateToApplyNow({ ...fresh, triedId: "ban-moi" }), null);
  assert.equal(updateToApplyNow({ ...fresh, isEmergencyLaunch: true }), null);
});
