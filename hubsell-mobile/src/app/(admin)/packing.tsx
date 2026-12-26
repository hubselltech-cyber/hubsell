import React from "react";
import { RequireAccess } from "@/components/RequireAccess";
import { PackingHomeScreen } from "@/screens/PackingHomeScreen";

/** Tab "Quay video" — tab mở đầu của tài khoản Hubsell Packing (lib/packing.ts). Tài khoản Hubsell thường không có. */
export default function PackingTab() {
  return (
    <RequireAccess allow={(a) => a.packing}>
      <PackingHomeScreen />
    </RequireAccess>
  );
}
