import type { Metadata } from "next";
import { SuperAdminConsole } from "@/components/admin/ops/super-admin";

export const metadata: Metadata = { title: "Institutes (Platform)" };

export default function Page() {
  return <SuperAdminConsole />;
}
