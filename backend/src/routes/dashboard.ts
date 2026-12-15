import { Router } from "express";
import { prisma } from "../lib/prisma";
import { canSeeFinancials, type AuthRequest } from "../middleware/auth";
import { channelScope } from "../lib/channel-filter";

const router = Router();

// GET /api/dashboard/summary
// Số liệu tổng quan. SALES chỉ thấy phần thuộc gian hàng mình phụ trách.
// KHÔNG trả "đơn gần nhất" ở đây (bỏ 15/12/2026, không màn nào dùng): lọc theo chủ shop mà
// `orderBy createdAt` + `take` khiến Postgres lật ngược Order_createdAt_idx của MỌI shop — shop ít / chưa
// có đơn thì hết cả bảng, 120 giây rồi lỗi 500 (docs/HQ-SUC-KHOE.md mục 15/12).
router.get("/summary", async (req: AuthRequest, res, next) => {
  try {
    const userId = req.ownerId!;
    const scope = channelScope(req);

    const [productCount, orderCount, channelCount, revenueAgg] =
      await Promise.all([
        prisma.product.count({ where: { userId } }),
        prisma.order.count({ where: { channel: scope } }),
        // Đếm đúng số gian trong tầm nhìn của người đang xem: SALES phụ trách 1
        // gian mà thẻ báo "5 kênh bán" thì con số đó chẳng nói lên điều gì về
        // công việc của họ. channelScope() vốn đã là điều kiện lọc của bảng
        // Channel nên dùng lại được nguyên vẹn.
        prisma.channel.count({ where: scope }),
        prisma.order.aggregate({
          _sum: { totalAmount: true },
          where: { paymentStatus: "PAID", channel: scope },
        }),
      ]);

    res.json({
      productCount,
      orderCount,
      channelCount,
      totalRevenue: revenueAgg._sum.totalAmount ?? 0,
      financialsHidden: !canSeeFinancials(req),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
