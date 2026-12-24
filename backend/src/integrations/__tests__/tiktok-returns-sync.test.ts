// ============================================================
// ĐƠN HOÀN TIKTOK — TEST PLANNER THUẦN (không API, không DB), 16/09/2026
//
// planTiktokReturnUpdate nhận nhóm yêu cầu hoàn của MỘT đơn + trạng thái hoàn
// hiện tại → quyết định cờ/số cần ghi. Kiểm 5 kịch bản theo quy ước Lazada:
//   1. Trả hàng còn sống → AWAITING + giải pháp RETURN_REFUND + tiền hoàn + SKU trả.
//   2. Chỉ hoàn tiền → KHÔNG cắm AWAITING (kho không đón kiện), refund đúng số.
//   3. Yêu cầu bị từ chối/hủy → hạ cờ, xóa mã hoàn, refund về 0.
//   4. Đổi hàng (REPLACEMENT) → hàng về (RETURN_REFUND), refund 0.
//   5. Idempotent: chạy lại với cùng trạng thái → không ghi gì.
// ============================================================
import { describe, expect, it } from "vitest";
import { ReturnSolution, ReturnStatus } from "@prisma/client";
import {
  classifyTiktokReturnClosure,
  isDeadTiktokReturn,
  isTiktokPartialRefundAccepted,
  isTiktokBuyerKeepsItem,
  planTiktokReturnUpdate,
  tiktokReturnClosureMode,
  tiktokReturnClosureToAsk,
  type TiktokReturnClosure,
  tiktokReturnParcelArrivedAt,
  tiktokReturnSellerDue,
  tiktokReturnSolutionOf,
} from "../tiktok/returns-sync";
import type { TikTokReturnOrder, TikTokReturnRecord } from "../tiktok/client";

const NOW = 1_760_000_000_000;

function ro(over: Partial<TikTokReturnOrder>): TikTokReturnOrder {
  return {
    return_id: "R1",
    order_id: "O1",
    return_type: "RETURN_AND_REFUND",
    return_status: "AWAITING_BUYER_SHIP",
    create_time: 1_759_990_000,
    update_time: 1_759_995_000,
    refund_amount: { currency: "VND", refund_total: "150000" },
    return_line_items: [
      { return_line_item_id: "L1", seller_sku: "SKU-A" },
      { return_line_item_id: "L2", seller_sku: "SKU-A" },
    ],
    return_tracking_number: "RT123",
    ...over,
  };
}

const NONE = {
  returnStatus: ReturnStatus.NONE,
  returnRequestedAt: null,
  returnTrackingCode: null,
  returnSolution: null,
  platformRefundAmount: 0,
  platformReturnStatus: null,
};

describe("planTiktokReturnUpdate", () => {
  it("phân loại giải pháp + nhận diện yêu cầu chết", () => {
    expect(tiktokReturnSolutionOf({ return_type: "REFUND" })).toBe(ReturnSolution.REFUND_ONLY);
    expect(tiktokReturnSolutionOf({ return_type: "RETURN_AND_REFUND" })).toBe(ReturnSolution.RETURN_REFUND);
    expect(tiktokReturnSolutionOf({ return_type: "REPLACEMENT" })).toBe(ReturnSolution.RETURN_REFUND);
    expect(tiktokReturnSolutionOf({ return_type: undefined })).toBeNull();
    expect(isDeadTiktokReturn({ return_status: "REFUND_OR_RETURN_REQUEST_REJECT" })).toBe(true);
    expect(isDeadTiktokReturn({ return_status: "RETURN_OR_REFUND_REQUEST_CANCEL" })).toBe(true);
    expect(isDeadTiktokReturn({ return_status: "BUYER_SHIPPED_ITEM" })).toBe(false);
  });

  it("trả hàng còn sống → cắm AWAITING, ghi giải pháp/tiền hoàn/tracking, đếm SKU trả", () => {
    const plan = planTiktokReturnUpdate([ro({})], NONE, NOW);
    expect(plan.flagged).toBe(true);
    expect(plan.data.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(plan.data.returnRequestedAt?.getTime()).toBe(1_759_990_000 * 1000);
    expect(plan.data.returnSolution).toBe(ReturnSolution.RETURN_REFUND);
    expect(plan.data.platformRefundAmount).toBe(150000);
    expect(plan.data.platformReturnStatus).toBe("AWAITING_BUYER_SHIP");
    expect(plan.data.returnTrackingCode).toBe("RT123");
    expect(plan.trackingSaved).toBe(true);
    expect(plan.itemReturns?.get("SKU-A")).toBe(2);
  });

  it("hãng chiều hoàn (24/12/2026): tên hãng sàn ghi trên yêu cầu thắng dạng mã; đơn cũ có mã chưa có hãng thì điền nốt", () => {
    const viaViettel = ro({ return_tracking_number: "VTPVN1234567890", return_provider_name: "Viettel Post" });
    const first = planTiktokReturnUpdate([viaViettel], NONE, NOW);
    expect(first.data.returnTrackingCode).toBe("VTPVN1234567890");
    expect(first.data.returnCarrier).toBe("VIETTEL_POST");
    // Sàn không ghi tên hãng → nhận theo dạng mã (kiện trả J&T của TikTok: 85 + 10 số).
    expect(planTiktokReturnUpdate([ro({ return_tracking_number: "854158002130" })], NONE, NOW).data.returnCarrier).toBe("JT");
    // Mã không đổi, nơi gọi không đọc cột hãng → không ghi gì thêm.
    const saved = { ...NONE, returnStatus: ReturnStatus.AWAITING, returnRequestedAt: new Date(), returnTrackingCode: "VTPVN1234567890" };
    const again = planTiktokReturnUpdate([viaViettel], saved, NOW);
    expect(again.trackingSaved).toBe(false);
    expect("returnCarrier" in again.data).toBe(false);
    // Đơn cũ: đã có mã, cột hãng còn trống → điền; đã đúng thì thôi.
    expect(planTiktokReturnUpdate([viaViettel], { ...saved, returnCarrier: null }, NOW).data.returnCarrier).toBe("VIETTEL_POST");
    expect("returnCarrier" in planTiktokReturnUpdate([viaViettel], { ...saved, returnCarrier: "VIETTEL_POST" }, NOW).data).toBe(false);
  });

  it("chỉ hoàn tiền → không cắm AWAITING, refund đúng số, map SKU rỗng", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ return_type: "REFUND", return_tracking_number: undefined })],
      NONE,
      NOW
    );
    expect(plan.flagged).toBe(false);
    expect(plan.data.returnStatus).toBeUndefined();
    expect(plan.data.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
    expect(plan.data.platformRefundAmount).toBe(150000);
    expect(plan.itemReturns?.size).toBe(0);
  });

  it("yêu cầu bị từ chối → hạ cờ, xóa mã hoàn, refund về 0", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ return_status: "REFUND_OR_RETURN_REQUEST_REJECT" })],
      {
        ...NONE,
        returnStatus: ReturnStatus.AWAITING,
        returnTrackingCode: "RT123",
        returnSolution: ReturnSolution.RETURN_REFUND,
        platformRefundAmount: 150000,
        platformReturnStatus: "AWAITING_BUYER_SHIP",
      },
      NOW
    );
    expect(plan.unflagged).toBe(true);
    expect(plan.data.returnStatus).toBe(ReturnStatus.NONE);
    expect(plan.data.returnTrackingCode).toBeNull();
    expect(plan.data.returnSolution).toBeNull();
    expect(plan.data.platformRefundAmount).toBe(0);
    expect(plan.data.platformReturnStatus).toBe("REFUND_OR_RETURN_REQUEST_REJECT");
  });

  it("đổi hàng → hàng về (RETURN_REFUND), refund 0", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ return_type: "REPLACEMENT", refund_amount: { refund_total: "0" }, return_line_items: [{ seller_sku: "SKU-B" }] })],
      NONE,
      NOW
    );
    expect(plan.data.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(plan.data.returnSolution).toBe(ReturnSolution.RETURN_REFUND);
    expect(plan.data.platformRefundAmount).toBeUndefined(); // 0 = không đổi so với hiện tại
    expect(plan.itemReturns?.get("SKU-B")).toBe(1);
  });

  it("trả hàng đã COMPLETE → ghi mốc kiện về tay (returnDeliveredAt) một lần", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE", update_time: 1_759_999_000 })],
      NONE,
      NOW
    );
    expect(plan.delivered).toBe(true);
    expect(plan.data.returnDeliveredAt?.getTime()).toBe(1_759_999_000 * 1000);
    // Đã có mốc → không ghi lại
    const again = planTiktokReturnUpdate(
      [ro({ return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE" })],
      { ...NONE, returnDeliveredAt: new Date(1) },
      NOW
    );
    expect(again.delivered).toBe(false);
    expect(again.data.returnDeliveredAt).toBeUndefined();
    // Chỉ hoàn tiền → không có kiện về, không ghi mốc
    const refundOnly = planTiktokReturnUpdate(
      [ro({ return_type: "REFUND", return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE" })],
      NONE,
      NOW
    );
    expect(refundOnly.delivered).toBe(false);
  });

  // ---- 02/10/2026: sàn cho khách GIỮ HÀNG (can_buyer_keep_item) ----
  it("trả hàng nhưng sàn cho khách giữ hàng → coi như chỉ hoàn tiền: không AWAITING, không mốc kiện về", () => {
    expect(tiktokReturnSolutionOf({ return_type: "RETURN_AND_REFUND", can_buyer_keep_item: true })).toBe(
      ReturnSolution.REFUND_ONLY
    );
    expect(tiktokReturnSolutionOf({ return_type: "REPLACEMENT", can_buyer_keep_item: true })).toBe(
      ReturnSolution.REFUND_ONLY
    );
    // Cờ tắt / không có → giữ nguyên là hàng về
    expect(tiktokReturnSolutionOf({ return_type: "RETURN_AND_REFUND", can_buyer_keep_item: false })).toBe(
      ReturnSolution.RETURN_REFUND
    );
    expect(isTiktokBuyerKeepsItem({ return_type: "REFUND", can_buyer_keep_item: true })).toBe(false);

    const plan = planTiktokReturnUpdate(
      [ro({ return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE", can_buyer_keep_item: true })],
      NONE,
      NOW
    );
    expect(plan.keptByBuyer).toBe(true);
    expect(plan.flagged).toBe(false);
    expect(plan.delivered).toBe(false);
    expect(plan.data.returnStatus).toBeUndefined();
    expect(plan.data.returnDeliveredAt).toBeUndefined();
    expect(plan.data.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
    expect(plan.data.platformRefundAmount).toBe(150000);
    expect(plan.itemReturns?.size).toBe(0);
  });

  it("khách giữ hàng mà bản cũ đã ghi 'trả hàng, kiện đã về' → gỡ mốc kiện về, hạ cờ chờ hàng", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE", can_buyer_keep_item: true })],
      {
        ...NONE,
        returnStatus: ReturnStatus.AWAITING,
        returnRequestedAt: new Date(1_759_990_000 * 1000),
        returnTrackingCode: "RT123",
        returnSolution: ReturnSolution.RETURN_REFUND,
        platformRefundAmount: 150000,
        platformReturnStatus: "RETURN_OR_REFUND_REQUEST_COMPLETE",
        returnDeliveredAt: new Date(1_759_999_000 * 1000),
      },
      NOW
    );
    expect(plan.data.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
    expect(plan.data.returnDeliveredAt).toBeNull();
    expect(plan.unflagged).toBe(true);
    expect(plan.data.returnStatus).toBe(ReturnStatus.NONE);
  });

  it("một yêu cầu khách giữ hàng + một yêu cầu trả hàng thật → vẫn là hàng về", () => {
    const plan = planTiktokReturnUpdate(
      [
        ro({ return_id: "R1", can_buyer_keep_item: true, return_line_items: [{ seller_sku: "SKU-A" }] }),
        ro({ return_id: "R2", return_line_items: [{ seller_sku: "SKU-B" }] }),
      ],
      NONE,
      NOW
    );
    expect(plan.keptByBuyer).toBe(true);
    expect(plan.data.returnSolution).toBe(ReturnSolution.RETURN_REFUND);
    expect(plan.flagged).toBe(true);
    // Chỉ đếm SKU của yêu cầu có hàng về
    expect(plan.itemReturns?.get("SKU-B")).toBe(1);
    expect(plan.itemReturns?.has("SKU-A")).toBe(false);
  });

  // ---- 02/10/2026: quét bù lịch sử theo mã đơn ----
  it("quét bù: trả hàng ĐÃ XONG từ trước → ghi giải pháp + mốc kiện về + SKU trả, KHÔNG cắm AWAITING", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE", update_time: 1_759_999_000 })],
      NONE,
      NOW,
      { historical: true }
    );
    expect(plan.flagged).toBe(false);
    expect(plan.data.returnStatus).toBeUndefined();
    expect(plan.data.returnRequestedAt).toBeUndefined();
    expect(plan.data.returnSolution).toBe(ReturnSolution.RETURN_REFUND);
    expect(plan.delivered).toBe(true);
    expect(plan.data.returnDeliveredAt?.getTime()).toBe(1_759_999_000 * 1000);
    expect(plan.data.platformRefundAmount).toBe(150000);
    expect(plan.itemReturns?.get("SKU-A")).toBe(2);
  });

  it("quét bù: trả hàng CÒN ĐANG ĐI → vẫn cắm AWAITING để kho đón kiện", () => {
    const plan = planTiktokReturnUpdate([ro({ return_status: "BUYER_SHIPPED_ITEM" })], NONE, NOW, {
      historical: true,
    });
    expect(plan.flagged).toBe(true);
    expect(plan.data.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(plan.delivered).toBe(false);
  });

  it("quét bù: chỉ hoàn tiền → giải pháp REFUND_ONLY, không mốc kiện về (mất giá vốn như cũ)", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ return_type: "REFUND", return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE" })],
      NONE,
      NOW,
      { historical: true }
    );
    expect(plan.data.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
    expect(plan.delivered).toBe(false);
    expect(plan.flagged).toBe(false);
  });

  it("idempotent: trạng thái đã khớp → không ghi gì", () => {
    const plan = planTiktokReturnUpdate(
      [ro({})],
      {
        returnStatus: ReturnStatus.AWAITING,
        returnRequestedAt: new Date(1_759_990_000 * 1000),
        returnTrackingCode: "RT123",
        returnSolution: ReturnSolution.RETURN_REFUND,
        platformRefundAmount: 150000,
        platformReturnStatus: "AWAITING_BUYER_SHIP",
      },
      NOW
    );
    expect(Object.keys(plan.data)).toHaveLength(0);
    expect(plan.flagged).toBe(false);
    expect(plan.trackingSaved).toBe(false);
  });
});

// ---------- Kiện trả đã về shop khi yêu cầu còn BUYER_SHIPPED_ITEM (23/11/2026) ----------
// Số lấy từ payload THẬT (scripts/tiktok-return-leg-probe.ts chạy trên prod 23/11/2026):
//   · đơn 587267766969206097 — kiện đã về: cập nhật 22/11 09:07:27, hạn nhận kiện 24/11 09:07:27 (+48 giờ);
//   · đơn 587272194788983964 — còn trên đường: khách gửi 23/11 09:41:17, hạn 07/12 09:41:17 (+14 ngày).
describe("tiktokReturnParcelArrivedAt — hạn 48 giờ kiểm hàng = kiện trả đã về shop", () => {
  const ARRIVED = {
    return_status: "BUYER_SHIPPED_ITEM",
    update_time: 1_795_313_247,
    seller_next_action_response: [{ action: "SELLER_RESPOND_RECEIVE_PACKAGE", deadline: 1_795_486_047 }],
  };
  const IN_TRANSIT = {
    return_status: "BUYER_SHIPPED_ITEM",
    update_time: 1_795_401_683,
    seller_next_action_response: [{ action: "SELLER_RESPOND_RECEIVE_PACKAGE", deadline: 1_796_611_277 }],
  };
  const AWAITING_ORDER = {
    returnStatus: ReturnStatus.AWAITING,
    returnRequestedAt: new Date(1_795_231_633_000),
    returnTrackingCode: "854172952136",
    returnSolution: ReturnSolution.RETURN_REFUND,
    platformRefundAmount: 291_750,
    platformReturnStatus: "BUYER_SHIPPED_ITEM",
    returnDeliveredAt: null,
  };

  it("kiện đã về (hạn = cập nhật + 48 giờ) → mốc = giờ sàn cập nhật", () => {
    expect(tiktokReturnParcelArrivedAt(ARRIVED)?.toISOString()).toBe("2026-11-22T02:07:27.000Z");
  });

  it("kiện còn trên đường (hạn = lúc khách gửi + 14 ngày) → null", () => {
    expect(tiktokReturnParcelArrivedAt(IN_TRANSIT)).toBeNull();
  });

  it("thiếu căn cứ thì không đoán: không có trường, hạn 72 giờ, việc kế khác, trạng thái khác", () => {
    expect(tiktokReturnParcelArrivedAt({ return_status: "BUYER_SHIPPED_ITEM", update_time: 1_795_313_247 })).toBeNull();
    expect(
      tiktokReturnParcelArrivedAt({
        ...ARRIVED,
        seller_next_action_response: [{ action: "SELLER_RESPOND_RECEIVE_PACKAGE", deadline: 1_795_313_247 + 72 * 3600 }],
      })
    ).toBeNull();
    expect(
      tiktokReturnParcelArrivedAt({
        ...ARRIVED,
        seller_next_action_response: [{ action: "SELLER_RESPOND_RETURN", deadline: 1_795_486_047 }],
      })
    ).toBeNull();
    expect(tiktokReturnParcelArrivedAt({ ...ARRIVED, return_status: "AWAITING_BUYER_SHIP" })).toBeNull();
    expect(tiktokReturnParcelArrivedAt({ ...ARRIVED, update_time: undefined })).toBeNull();
  });

  it("dung sai 1 giờ: lệch 30 phút vẫn nhận, lệch 2 giờ thì không", () => {
    const at = (gapSec: number) =>
      tiktokReturnParcelArrivedAt({
        ...ARRIVED,
        seller_next_action_response: [{ action: "SELLER_RESPOND_RECEIVE_PACKAGE", deadline: 1_795_313_247 + gapSec }],
      });
    expect(at(48 * 3600 - 1800)).not.toBeNull();
    expect(at(48 * 3600 + 2 * 3600)).toBeNull();
  });

  it("planner: đơn Chờ hàng về + kiện đã về → ghi mốc sàn, KHÔNG đổi trục kho", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ ...ARRIVED, return_tracking_number: "854172952136", refund_amount: { refund_total: "291750" } })],
      AWAITING_ORDER,
      NOW
    );
    expect(plan.delivered).toBe(true);
    expect(plan.data.returnDeliveredAt?.toISOString()).toBe("2026-11-22T02:07:27.000Z");
    expect(plan.data.returnStatus).toBeUndefined();
    expect(plan.data.platformReturnStatus).toBeUndefined();
  });

  it("planner: kiện còn trên đường → không ghi mốc", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ ...IN_TRANSIT, return_tracking_number: "854172952136", refund_amount: { refund_total: "291750" } })],
      AWAITING_ORDER,
      NOW
    );
    expect(plan.delivered).toBe(false);
    expect(plan.data.returnDeliveredAt).toBeUndefined();
  });

  it("planner: đã có mốc thì không ghi lại (kể cả khi yêu cầu sang COMPLETE sau đó)", () => {
    const had = { ...AWAITING_ORDER, returnDeliveredAt: new Date("2026-11-22T02:07:27.000Z") };
    const again = planTiktokReturnUpdate(
      [ro({ ...ARRIVED, return_tracking_number: "854172952136", refund_amount: { refund_total: "291750" } })],
      had,
      NOW
    );
    expect(again.delivered).toBe(false);
    expect(again.data.returnDeliveredAt).toBeUndefined();
    const done = planTiktokReturnUpdate(
      [
        ro({
          return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE",
          update_time: 1_795_486_100,
          return_tracking_number: "854172952136",
          refund_amount: { refund_total: "291750" },
        }),
      ],
      had,
      NOW
    );
    expect(done.data.returnDeliveredAt).toBeUndefined();
    expect(done.data.platformReturnStatus).toBe("RETURN_OR_REFUND_REQUEST_COMPLETE");
  });

  it("planner: sàn cho khách giữ hàng → không ghi mốc dù có hạn 48 giờ", () => {
    const plan = planTiktokReturnUpdate([ro({ ...ARRIVED, can_buyer_keep_item: true })], NONE, NOW);
    expect(plan.delivered).toBe(false);
    expect(plan.data.returnDeliveredAt).toBeUndefined();
  });
});

// ---------- Hạn khiếu nại sàn trả cho kiện trả đã về shop (23/11/2026) ----------
// Cùng payload thật với khối trên: kiện về 22/11 09:07:27 → hạn nhận kiện 24/11 09:07:27 (giờ VN).
describe("tiktokReturnSellerDue — hạn 48 giờ kiểm hàng là hạn khiếu nại", () => {
  const ARRIVED = {
    return_status: "BUYER_SHIPPED_ITEM",
    update_time: 1_795_313_247,
    seller_next_action_response: [{ action: "SELLER_RESPOND_RECEIVE_PACKAGE", deadline: 1_795_486_047 }],
  };
  const IN_TRANSIT = {
    return_status: "BUYER_SHIPPED_ITEM",
    update_time: 1_795_401_683,
    seller_next_action_response: [{ action: "SELLER_RESPOND_RECEIVE_PACKAGE", deadline: 1_796_611_277 }],
  };
  const AWAITING_ORDER = {
    returnStatus: ReturnStatus.AWAITING,
    returnRequestedAt: new Date(1_795_231_633_000),
    returnTrackingCode: "854172952136",
    returnSolution: ReturnSolution.RETURN_REFUND,
    platformRefundAmount: 291_750,
    platformReturnStatus: "BUYER_SHIPPED_ITEM",
    returnDeliveredAt: null,
  };
  const DUE_ISO = "2026-11-24T02:07:27.000Z";
  const line = { return_tracking_number: "854172952136", refund_amount: { refund_total: "291750" } };

  it("kiện đã về → hạn = hạn sàn trả; kiện trên đường (khách gửi + 14 ngày) → null", () => {
    expect(tiktokReturnSellerDue(ARRIVED, null)?.toISOString()).toBe(DUE_ISO);
    expect(tiktokReturnSellerDue(IN_TRANSIT, null)).toBeNull();
  });

  it("yêu cầu bị cập nhật thêm sau khi kiện về (update_time trôi) → vẫn nhận nhờ mốc kiện về đã lưu", () => {
    const drifted = { ...ARRIVED, update_time: ARRIVED.update_time + 5 * 3600 };
    expect(tiktokReturnSellerDue(drifted, null)).toBeNull();
    expect(tiktokReturnSellerDue(drifted, new Date("2026-11-22T02:07:27.000Z"))?.toISOString()).toBe(DUE_ISO);
  });

  it("trạng thái khác / thiếu trường → null", () => {
    expect(tiktokReturnSellerDue({ ...ARRIVED, return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE" }, null)).toBeNull();
    expect(tiktokReturnSellerDue({ return_status: "BUYER_SHIPPED_ITEM", update_time: 1_795_313_247 }, null)).toBeNull();
  });

  it("planner: kiện vừa về → ghi cả mốc kiện về lẫn hạn khiếu nại", () => {
    const plan = planTiktokReturnUpdate([ro({ ...ARRIVED, ...line })], AWAITING_ORDER, NOW);
    expect(plan.data.returnDeliveredAt?.toISOString()).toBe("2026-11-22T02:07:27.000Z");
    expect(plan.data.returnComplaintDueAt?.toISOString()).toBe(DUE_ISO);
    expect(plan.data.returnComplaintDueProvisional).toBeUndefined();
  });

  it("planner: kiện trên đường → không ghi hạn", () => {
    const plan = planTiktokReturnUpdate([ro({ ...IN_TRANSIT, ...line })], AWAITING_ORDER, NOW);
    expect(plan.data.returnComplaintDueAt).toBeUndefined();
  });

  it("planner: yêu cầu đã đóng (sàn thôi trả hạn) → GIỮ hạn đã lưu", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ ...line, return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE", update_time: 1_795_480_000 })],
      {
        ...AWAITING_ORDER,
        returnDeliveredAt: new Date("2026-11-22T02:07:27.000Z"),
        returnComplaintDueAt: new Date(DUE_ISO),
      },
      NOW
    );
    expect(plan.data.returnComplaintDueAt).toBeUndefined();
  });

  it("planner: đã lưu đúng hạn → không ghi lại", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ ...ARRIVED, ...line })],
      {
        ...AWAITING_ORDER,
        returnDeliveredAt: new Date("2026-11-22T02:07:27.000Z"),
        returnComplaintDueAt: new Date(DUE_ISO),
        returnComplaintDueProvisional: false,
      },
      NOW
    );
    expect(plan.data).toEqual({});
  });

  it("planner: yêu cầu bị hủy → xóa hạn đã lưu", () => {
    const plan = planTiktokReturnUpdate(
      [ro({ ...line, return_status: "RETURN_OR_REFUND_REQUEST_CANCEL" })],
      { ...AWAITING_ORDER, returnComplaintDueAt: new Date(DUE_ISO) },
      NOW
    );
    expect(plan.data.returnComplaintDueAt).toBeNull();
  });
});

// ---------- Yêu cầu trả hàng ĐÓNG ≠ kiện đã về (13/12/2026) ----------
// Nhật ký records THẬT (scripts/tiktok-return-leg-probe.ts chạy trên prod đêm 12/12/2026,
// docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 20–21), giờ Việt Nam:
//   · 587293641962128754 — khách tự gửi, sàn tự đóng khi hết hạn 14 ngày;
//   · 587412482890892513 — người bán hoàn tiền thẳng, không yêu cầu trả hàng;
//   · 587545567833588832 — sàn gom kiện, mốc 48 giờ đã lưu 07/12 15:08:19, hết hạn kiểm 09/12 15:08:19;
//   · 587541539433711080 — người bán bấm đã nhận 07/12 18:09:12.
const vnSec = (s: string) => Date.parse(`${s}+07:00`) / 1000;
const rec = (at: string, event: string, role = "SYSTEM"): TikTokReturnRecord => ({ create_time: vnSec(at), event, role });

const REC_TIMEOUT = [
  rec("2026-11-25T11:36:32", "ORDER_RETURN", "BUYER"),
  rec("2026-11-26T11:36:34", "SELLER_REJECT_APPLICATION_TIMEOUT_RETURN"),
  rec("2026-11-26T13:32:03", "BUYER_SHIPPED", "BUYER"),
  rec("2026-12-10T13:32:04", "SELLER_REJECT_RECEIVE_TIMEOUT"),
  rec("2026-12-10T13:32:07", "REFUND_SUCCESS"),
];
const REC_DIRECT = [
  rec("2026-12-10T15:19:34", "ORDER_RETURN", "BUYER"),
  rec("2026-12-10T15:19:39", "SELLER_AGGREE_RETURN", "SELLER"),
  rec("2026-12-10T15:32:36", "DIRECT_REFUND", "SELLER"),
  rec("2026-12-10T15:32:39", "REFUND_SUCCESS"),
];
const REC_DELIVERED = [
  rec("2026-12-04T21:47:45", "ORDER_RETURN", "BUYER"),
  rec("2026-12-04T21:47:46", "SELLER_AGGREE_RETURN", "SELLER"),
  rec("2026-12-05T13:14:38", "BUYER_SHIPPED", "BUYER"),
  rec("2026-12-05T13:14:42", "REFUND_SUCCESS"),
  rec("2026-12-09T15:08:19", "SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT"),
];
const REC_CONFIRMED = [
  rec("2026-12-05T18:43:18", "BUYER_SHIPPED", "BUYER"),
  rec("2026-12-05T18:43:23", "REFUND_SUCCESS"),
  rec("2026-12-07T18:09:12", "SELLER_CONFIRM_RECEIVE", "SELLER"),
];

describe("classifyTiktokReturnClosure — sàn đóng yêu cầu trả hàng theo cách nào", () => {
  it("hết hạn 48 giờ kiểm hàng sau khi hãng giao kiện về → kiện về lúc sự kiện − 48 giờ (khớp mốc đã lưu)", () => {
    const c = classifyTiktokReturnClosure(REC_DELIVERED);
    expect(c).toEqual({ kind: "ARRIVED", at: new Date("2026-12-07T15:08:19+07:00"), by: "carrier" });
  });

  it("người bán bấm đã nhận → mốc = giờ bấm", () => {
    expect(classifyTiktokReturnClosure(REC_CONFIRMED)).toEqual({
      kind: "ARRIVED",
      at: new Date("2026-12-07T18:09:12+07:00"),
      by: "seller",
    });
  });

  it("người bán hoàn tiền thẳng khi khách chưa gửi → khách giữ hàng", () => {
    expect(classifyTiktokReturnClosure(REC_DIRECT)).toEqual({ kind: "KEPT_BY_BUYER" });
  });

  it("hoàn tiền thẳng SAU khi khách đã gửi kiện → chưa có căn cứ kiện về, KHÔNG coi là khách giữ hàng", () => {
    const records = [rec("2026-12-01T09:00:00", "BUYER_SHIPPED", "BUYER"), rec("2026-12-02T09:00:00", "DIRECT_REFUND", "SELLER")];
    expect(classifyTiktokReturnClosure(records)).toEqual({ kind: "NO_ARRIVAL" });
  });

  it("khách tự gửi, sàn tự đóng khi hết hạn 14 ngày → không có căn cứ kiện về", () => {
    expect(classifyTiktokReturnClosure(REC_TIMEOUT)).toEqual({ kind: "NO_ARRIVAL" });
  });

  it("trọng tài / sự kiện lạ / nhật ký rỗng / sự kiện kiện về không có giờ → UNKNOWN (giữ cách ghi cũ)", () => {
    const arbitration = [
      rec("2026-11-07T14:49:49", "BUYER_SHIPPED", "BUYER"),
      rec("2026-11-07T15:57:54", "SELLER_REJECT_RECEIVE", "SELLER"),
      rec("2026-11-08T17:18:58", "ARBITRATION_SUPPORT_BUYER_CONFIRM_RECEIVE"),
      rec("2026-11-08T17:19:02", "REFUND_SUCCESS"),
    ];
    expect(classifyTiktokReturnClosure(arbitration)).toEqual({ kind: "UNKNOWN" });
    expect(classifyTiktokReturnClosure([])).toEqual({ kind: "UNKNOWN" });
    expect(classifyTiktokReturnClosure([{ event: "SELLER_CONFIRM_RECEIVE" }])).toEqual({ kind: "UNKNOWN" });
  });

  it("hoàn tiền MỘT PHẦN (người bán đề nghị, khách đồng ý, không gửi kiện) → khách giữ hàng; thiếu một dấu hiệu → UNKNOWN", () => {
    // Payload + nhật ký thật đơn 587297146462897221 (chạy chỉ xem 13/12/2026): hai bước đề nghị /
    // đồng ý KHÔNG có tên sự kiện.
    const records: TikTokReturnRecord[] = [
      rec("2026-11-23T14:26:41", "ORDER_RETURN", "BUYER"),
      rec("2026-11-23T14:26:42", "SELLER_AGGREE_RETURN", "SELLER"),
      { create_time: vnSec("2026-11-23T14:28:53"), role: "SELLER" },
      { create_time: vnSec("2026-11-23T14:37:33"), role: "BUYER" },
      rec("2026-11-23T14:37:37", "REFUND_SUCCESS"),
    ];
    const request = ro({
      return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE",
      update_time: vnSec("2026-11-23T14:37:38"),
      return_tracking_number: undefined,
      return_method: "PLATFORM_SHIPPED",
      seller_proposed_return_type: "PARTIAL_REFUND",
      partial_refund: { amount: "52620", currency: "VND" },
      buyer_rejected_partial_refund: false,
    });
    expect(isTiktokPartialRefundAccepted(request)).toBe(true);
    expect(classifyTiktokReturnClosure(records, request)).toEqual({ kind: "KEPT_BY_BUYER" });

    // Không truyền yêu cầu / yêu cầu thường / khách từ chối đề nghị / thiếu số tiền → không đoán.
    expect(classifyTiktokReturnClosure(records)).toEqual({ kind: "UNKNOWN" });
    expect(classifyTiktokReturnClosure(records, ro({}))).toEqual({ kind: "UNKNOWN" });
    expect(isTiktokPartialRefundAccepted({ ...request, buyer_rejected_partial_refund: true })).toBe(false);
    expect(isTiktokPartialRefundAccepted({ ...request, partial_refund: undefined })).toBe(false);
    // Khách ĐÃ gửi kiện rồi mới thỏa thuận hoàn một phần → kiện có thể đang về, không coi là giữ hàng.
    const shipped = [...records.slice(0, 2), rec("2026-11-23T14:27:30", "BUYER_SHIPPED", "BUYER"), ...records.slice(2)];
    expect(classifyTiktokReturnClosure(shipped, request)).toEqual({ kind: "UNKNOWN" });
    // Nhật ký có căn cứ kiện về thì căn cứ đó thắng.
    expect(classifyTiktokReturnClosure([...records, rec("2026-11-24T09:00:00", "SELLER_CONFIRM_RECEIVE", "SELLER")], request).kind).toBe("ARRIVED");
  });

  it("vừa có hãng báo giao vừa có người bán bấm nhận → lấy mốc sớm hơn", () => {
    const c = classifyTiktokReturnClosure([...REC_CONFIRMED, rec("2026-12-09T17:57:19", "SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT")]);
    expect(c).toEqual({ kind: "ARRIVED", at: new Date("2026-12-07T17:57:19+07:00"), by: "carrier" });
  });
});

describe("yêu cầu trả hàng vừa đóng — hỏi records một lần rồi mới ghi mốc", () => {
  const DONE = ro({ return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE", update_time: vnSec("2026-12-10T13:32:14") });
  const WAITING = {
    ...NONE,
    returnStatus: ReturnStatus.AWAITING,
    returnRequestedAt: new Date(1_759_990_000 * 1000),
    returnTrackingCode: "RT123",
    returnSolution: ReturnSolution.RETURN_REFUND,
    platformRefundAmount: 150000,
    platformReturnStatus: "BUYER_SHIPPED_ITEM",
  };
  const withClosure = (c: TiktokReturnClosure) => ({ closures: new Map([["R1", c]]) });

  it("chọn đúng yêu cầu cần hỏi: vừa đóng, chưa có mốc, kho chưa cầm kiện", () => {
    expect(tiktokReturnClosureToAsk([DONE], WAITING)?.return_id).toBe("R1");
    expect(tiktokReturnClosureToAsk([DONE], NONE)?.return_id).toBe("R1"); // lần đầu thấy đã là đóng
    // Không hỏi: chưa đóng · đã có mốc 48 giờ · kho đã quét · lượt trước đã thấy đóng · chỉ hoàn tiền · khách giữ hàng theo cờ sàn · yêu cầu chết
    expect(tiktokReturnClosureToAsk([ro({ return_status: "BUYER_SHIPPED_ITEM" })], WAITING)).toBeNull();
    expect(tiktokReturnClosureToAsk([DONE], { ...WAITING, returnDeliveredAt: new Date(1) })).toBeNull();
    expect(tiktokReturnClosureToAsk([DONE], { ...WAITING, returnStatus: ReturnStatus.RECEIVED })).toBeNull();
    expect(
      tiktokReturnClosureToAsk([DONE], { ...WAITING, platformReturnStatus: "RETURN_OR_REFUND_REQUEST_COMPLETE" })
    ).toBeNull();
    expect(tiktokReturnClosureToAsk([{ ...DONE, return_type: "REFUND" }], NONE)).toBeNull();
    expect(tiktokReturnClosureToAsk([{ ...DONE, can_buyer_keep_item: true }], NONE)).toBeNull();
    expect(tiktokReturnClosureToAsk([ro({ return_status: "RETURN_OR_REFUND_REQUEST_CANCEL" })], WAITING)).toBeNull();
  });

  it("sàn tự đóng vì hết hạn → KHÔNG ghi mốc kiện về, đơn vẫn Chờ hàng về; lượt sau không ghi bù bằng update_time", () => {
    const plan = planTiktokReturnUpdate([DONE], WAITING, NOW, withClosure({ kind: "NO_ARRIVAL" }));
    expect(plan.delivered).toBe(false);
    expect(plan.data.returnDeliveredAt).toBeUndefined();
    expect(plan.data.returnStatus).toBeUndefined();
    expect(plan.unflagged).toBe(false);
    expect(plan.data.platformReturnStatus).toBe("RETURN_OR_REFUND_REQUEST_COMPLETE");

    // Lượt quét sau: trạng thái đã lưu là "đã đóng", không hỏi lại, không có closures.
    const stored = { ...WAITING, platformReturnStatus: "RETURN_OR_REFUND_REQUEST_COMPLETE" };
    const next = planTiktokReturnUpdate([DONE], stored, NOW);
    expect(Object.keys(next.data)).toHaveLength(0);
    expect(next.delivered).toBe(false);
  });

  it("đơn lần đầu thấy đã đóng vì hết hạn (lượt thường) → cắm Chờ hàng về, không mốc; quét bù lịch sử → không cắm, không mốc", () => {
    const live = planTiktokReturnUpdate([DONE], NONE, NOW, withClosure({ kind: "NO_ARRIVAL" }));
    expect(live.flagged).toBe(true);
    expect(live.data.returnDeliveredAt).toBeUndefined();
    const old = planTiktokReturnUpdate([DONE], NONE, NOW, { ...withClosure({ kind: "NO_ARRIVAL" }), historical: true });
    expect(old.flagged).toBe(false);
    expect(old.data.returnSolution).toBe(ReturnSolution.RETURN_REFUND);
    expect(old.data.returnDeliveredAt).toBeUndefined();
  });

  it("người bán hoàn tiền thẳng → khách giữ hàng: hạ cờ Chờ hàng về, giải pháp REFUND_ONLY, không mốc, SKU trả về 0", () => {
    const plan = planTiktokReturnUpdate([DONE], WAITING, NOW, withClosure({ kind: "KEPT_BY_BUYER" }));
    expect(plan.keptByBuyer).toBe(true);
    expect(plan.unflagged).toBe(true);
    expect(plan.data.returnStatus).toBe(ReturnStatus.NONE);
    expect(plan.data.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
    expect(plan.data.returnDeliveredAt).toBeUndefined();
    expect(plan.delivered).toBe(false);
    expect(plan.itemReturns?.size).toBe(0);
  });

  it("đã chốt khách giữ hàng lúc đóng → lượt sau KHÔNG lật về 'hàng về' dù return_type vẫn là trả hàng", () => {
    const stored = {
      ...NONE,
      returnSolution: ReturnSolution.REFUND_ONLY,
      platformRefundAmount: 150000,
      platformReturnStatus: "RETURN_OR_REFUND_REQUEST_COMPLETE",
    };
    expect(tiktokReturnClosureToAsk([DONE], stored)).toBeNull();
    const next = planTiktokReturnUpdate([DONE], stored, NOW);
    expect(Object.keys(next.data)).toHaveLength(0);
    expect(next.flagged).toBe(false);
    expect(next.delivered).toBe(false);
  });

  it("kiện về thật mà Hubsell chưa từng thấy mốc 48 giờ → ghi đúng giờ kiện về, không phải giờ sàn đóng", () => {
    const at = new Date("2026-12-07T15:08:19+07:00");
    const plan = planTiktokReturnUpdate([DONE], WAITING, Date.parse("2026-12-12T00:00:00+07:00"), withClosure({ kind: "ARRIVED", at, by: "carrier" }));
    expect(plan.delivered).toBe(true);
    expect(plan.data.returnDeliveredAt?.toISOString()).toBe(at.toISOString());
  });

  it("nhật ký không phân loại được / không hỏi (kho đã cầm kiện, công tắc tắt) → ghi update_time như trước", () => {
    const unknown = planTiktokReturnUpdate([DONE], WAITING, NOW, withClosure({ kind: "UNKNOWN" }));
    expect(unknown.data.returnDeliveredAt?.getTime()).toBe(vnSec("2026-12-10T13:32:14") * 1000);
    const inHand = planTiktokReturnUpdate([DONE], { ...WAITING, returnStatus: ReturnStatus.RECEIVED }, NOW);
    expect(inHand.data.returnDeliveredAt?.getTime()).toBe(vnSec("2026-12-10T13:32:14") * 1000);
    // Kho quét SAU khi yêu cầu đã đóng không mốc → vẫn ghi mốc sàn như trước (kho là căn cứ).
    const scannedLater = planTiktokReturnUpdate(
      [DONE],
      { ...WAITING, returnStatus: ReturnStatus.RECEIVED, platformReturnStatus: "RETURN_OR_REFUND_REQUEST_COMPLETE" },
      NOW
    );
    expect(scannedLater.delivered).toBe(true);
  });

  it("xét lại đơn cũ: gỡ mốc ghi oan / sửa mốc về đúng giờ / hạ cờ khách giữ hàng; không có nhật ký thì không đụng", () => {
    const old = {
      ...WAITING,
      platformReturnStatus: "RETURN_OR_REFUND_REQUEST_COMPLETE",
      returnDeliveredAt: new Date("2026-12-10T13:32:14+07:00"),
    };
    expect(tiktokReturnClosureToAsk([DONE], old)).toBeNull(); // lượt thường không hỏi lại
    expect(tiktokReturnClosureToAsk([DONE], old, { recheck: true })?.return_id).toBe("R1");
    // Đơn từng có hạn 48 giờ (hãng đã báo kiện về) hoặc kho đã cầm kiện → không xét lại.
    expect(tiktokReturnClosureToAsk([DONE], { ...old, returnComplaintDueAt: new Date(2) }, { recheck: true })).toBeNull();
    expect(tiktokReturnClosureToAsk([DONE], { ...old, returnStatus: ReturnStatus.RECEIVED }, { recheck: true })).toBeNull();

    const cleared = planTiktokReturnUpdate([DONE], old, NOW, { ...withClosure({ kind: "NO_ARRIVAL" }), recheckClosed: true });
    expect(cleared.data.returnDeliveredAt).toBeNull();
    expect(cleared.data.returnStatus).toBeUndefined();

    const at = new Date("2026-12-07T15:08:19+07:00");
    const moved = planTiktokReturnUpdate([DONE], old, Date.parse("2026-12-12T00:00:00+07:00"), {
      ...withClosure({ kind: "ARRIVED", at, by: "carrier" }),
      recheckClosed: true,
    });
    expect(moved.data.returnDeliveredAt?.toISOString()).toBe(at.toISOString());

    const kept = planTiktokReturnUpdate([DONE], old, NOW, { ...withClosure({ kind: "KEPT_BY_BUYER" }), recheckClosed: true });
    expect(kept.data.returnDeliveredAt).toBeNull();
    expect(kept.data.returnStatus).toBe(ReturnStatus.NONE);
    expect(kept.data.returnSolution).toBe(ReturnSolution.REFUND_ONLY);

    const untouched = planTiktokReturnUpdate([DONE], old, NOW, { ...withClosure({ kind: "UNKNOWN" }), recheckClosed: true });
    expect(Object.keys(untouched.data)).toHaveLength(0);
  });

  it("công tắc env: mặc định CHẠY BÓNG; on / 1 = bật; 0 / off = tắt", () => {
    const prev = process.env.TIKTOK_RETURN_CLOSURE_CHECK;
    try {
      delete process.env.TIKTOK_RETURN_CLOSURE_CHECK;
      expect(tiktokReturnClosureMode()).toBe("shadow");
      for (const v of ["on", "ON", "1"]) {
        process.env.TIKTOK_RETURN_CLOSURE_CHECK = v;
        expect(tiktokReturnClosureMode()).toBe("on");
      }
      for (const v of ["0", "off"]) {
        process.env.TIKTOK_RETURN_CLOSURE_CHECK = v;
        expect(tiktokReturnClosureMode()).toBe("off");
      }
      process.env.TIKTOK_RETURN_CLOSURE_CHECK = "shadow";
      expect(tiktokReturnClosureMode()).toBe("shadow");
      process.env.TIKTOK_RETURN_CLOSURE_CHECK = "gi-do-la";
      expect(tiktokReturnClosureMode()).toBe("shadow");
    } finally {
      if (prev === undefined) delete process.env.TIKTOK_RETURN_CLOSURE_CHECK;
      else process.env.TIKTOK_RETURN_CLOSURE_CHECK = prev;
    }
  });
});
