// Nhận hãng vận chuyển từ TÊN sàn trả (services/shipping.ts) — các tên dưới đây là tên thật trên production
// (mẫu 24/12/2026, docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 23.1).

import { describe, expect, it } from "vitest";
import { Carrier } from "@prisma/client";
import { CARRIER_LABEL, carrierFromName, carrierToWrite } from "../shipping";

describe("carrierFromName", () => {
  it("tên thật của từng sàn", () => {
    const cases: [string, Carrier][] = [
      ["SPX Express", Carrier.SPX],
      ["SPX Instant", Carrier.SPX],
      ["Giao Hàng Nhanh", Carrier.GHN],
      ["Giao Hàng Tiết Kiệm", Carrier.GHTK],
      ["Standard shipping · J&T Express", Carrier.JT],
      ["Next-day delivery · BEST Express", Carrier.BEST],
      ["Tủ nhận hàng - Viettel Smartbox", Carrier.VIETTEL_POST],
      ["VTP - Hàng Cồng Kềnh", Carrier.VIETTEL_POST],
      ["VNP - Hàng Cồng Kềnh", Carrier.VNPOST],
      // Bốn hãng tách khỏi "Hãng khác" 24/12/2026
      ["VNPost Nhanh", Carrier.VNPOST],
      ["VNPost Tiết Kiệm", Carrier.VNPOST],
      ["Standard shipping · Vietnam Post", Carrier.VNPOST],
      ["AhaMove", Carrier.AHAMOVE],
      ["Ahamove - Trong Ngày  ", Carrier.AHAMOVE],
      ["Hỏa tốc · Instant - Ahamove", Carrier.AHAMOVE],
      ["beDelivery - Hỏa Tốc - Ưu Tiên", Carrier.BE],
      ["Instant · BeDelivery", Carrier.BE],
      ["Green SM", Carrier.XANH_SM],
      ["Green SM - Hỏa Tốc - Ưu Tiên", Carrier.XANH_SM],
      // Vẫn là "Hãng khác": không phải tên một hãng
      ["Điểm nhận hàng", Carrier.KHAC],
      ["Người bán tự vận chuyển (nội tỉnh)", Carrier.KHAC],
    ];
    for (const [name, carrier] of cases) expect(carrierFromName(name), name).toBe(carrier);
  });

  it("chưa có tên / chữ giữ chỗ của Shopee → chưa rõ (null), không phải Hãng khác", () => {
    for (const name of [undefined, null, "", "   ", "Đang Điều Phối ĐVVC"]) expect(carrierFromName(name), String(name)).toBeNull();
  });

  it("hãng nào cũng có nhãn", () => {
    for (const carrier of Object.values(Carrier)) expect(CARRIER_LABEL[carrier], carrier).toBeTruthy();
  });
});

describe("carrierToWrite — hãng ghi xuống đơn ở lượt đồng bộ", () => {
  it("đang trống → điền", () => {
    expect(carrierToWrite(null, Carrier.SPX)).toBe(Carrier.SPX);
    expect(carrierToWrite(null, Carrier.KHAC)).toBe(Carrier.KHAC);
  });

  it("đang kẹt ở Hãng khác mà sàn nay trả tên hãng nhận ra được → sửa lại", () => {
    expect(carrierToWrite(Carrier.KHAC, Carrier.SPX)).toBe(Carrier.SPX);
    expect(carrierToWrite(Carrier.KHAC, Carrier.VNPOST)).toBe(Carrier.VNPOST);
  });

  it("đang là một hãng cụ thể, sàn chưa trả tên, hoặc không đổi → giữ nguyên", () => {
    expect(carrierToWrite(Carrier.SPX, Carrier.GHN)).toBeUndefined();
    expect(carrierToWrite(Carrier.SPX, Carrier.KHAC)).toBeUndefined();
    expect(carrierToWrite(Carrier.KHAC, Carrier.KHAC)).toBeUndefined();
    expect(carrierToWrite(Carrier.KHAC, null)).toBeUndefined();
    expect(carrierToWrite(null, null)).toBeUndefined();
  });
});
