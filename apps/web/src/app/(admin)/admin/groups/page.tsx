import type { Metadata } from "next";
import { AdminGroups } from "@/components/admin/ops/groups";

export const metadata: Metadata = { title: "Student groups" };

export default function Page() {
  return <AdminGroups />;
}
