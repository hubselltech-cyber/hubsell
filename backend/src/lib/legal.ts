/**
 * PHIÊN BẢN TÀI LIỆU PHÁP LÝ — nguồn duy nhất backend dùng khi ghi log đồng ý.
 *
 * Giá trị = ngày "Cập nhật lần cuối" in trên trang landing
 * (hubsell-landing/src/app/terms/page.tsx và privacy/page.tsx). Sửa nội dung
 * điều khoản thì đổi CẢ HAI nơi: ngày trên landing + hằng số ở đây, để log
 * TermsAcceptance nói đúng khách đã đồng ý bản nào.
 *
 * Căn cứ: Luật Giao dịch điện tử 2023 Đ.34-35 (hợp đồng giao kết qua hệ thống
 * tự động có giá trị) — muốn viện dẫn được thì phải chứng minh ĐÃ đồng ý bản
 * nào, lúc nào, từ đâu. Đó là lý do có bảng log thay vì một cờ boolean.
 */
// 12/12/2026: mục 7 "Hết hạn gói" — ân hạn 7 → 2 ngày cho kỳ hạn kết thúc từ 01/01/2027; quá ân hạn thì đồng bộ tạm ngừng.
// 27/12/2026: Hubsell Packing — định nghĩa tài khoản chỉ quay video, mô tả Quay video đóng hàng, giờ quay, mở Hubsell /
// chuyển về chỉ quay video, hết hạn gói thì quay video vẫn dùng được.
export const TERMS_VERSION = "2026-12-27";
// 22/11/2026: thêm video đóng hàng (dữ liệu, quyền Camera, kho lưu video ngoài VN, thời hạn lưu).
// 26/11/2026: video đóng hàng — ghi rõ lưu tối đa 60 ngày từ ngày quay + chủ tài khoản tự xóa được từng video.
// 27/12/2026: Hubsell Packing — tài khoản chỉ quay video không có dữ liệu sàn; video không gắn đơn tự xóa sau 40 ngày;
// video quay lúc còn là tài khoản chỉ quay video không xóa sớm hơn 40 ngày.
export const PRIVACY_VERSION = "2026-12-27";

/** Nguồn đồng ý — phân biệt tick tay với đồng ý ngầm qua nút Google. */
export type TermsAcceptanceSource =
  | "register_form" // tick ô đồng ý trên form Tạo tài khoản
  | "google_register" // tick ô rồi bấm "Tiếp tục với Google" ở form đăng ký
  | "google_login" // bấm Google ở form ĐĂNG NHẬP, tài khoản chưa tồn tại → dòng "Bằng việc tiếp tục..." dưới nút
  | "google_app" // app mobile 1.3.0: nút "Tiếp tục với Google", đồng ý ngầm qua dòng chữ dưới nút
  | "apple_app" // app mobile 1.3.0: nút "Đăng nhập bằng Apple"
  | "register_app" // app mobile 1.3.1: màn Đăng ký trong app, tick ô đồng ý (body client="app")
  // 26/12/2026 — Hubsell Packing (services/packing/account.ts): khách tới từ trang Hubsell Packing. Nguồn này cũng là
  // DẤU GỐC "tài khoản sinh ra từ Packing" — còn lại kể cả khi khách sau đó mở Hubsell và đổi gói.
  | "register_packing" // form Tạo tài khoản ở chế độ Packing, tick ô đồng ý (gồm câu về video)
  | "google_packing"; // nút Google trên form đó
