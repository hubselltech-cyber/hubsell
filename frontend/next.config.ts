import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Font tự lưu (public/fonts): tên thư mục đổi theo bản (v1, v2…) nên cho trình duyệt giữ 1 năm.
  async headers() {
    return [
      {
        source: "/fonts/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
