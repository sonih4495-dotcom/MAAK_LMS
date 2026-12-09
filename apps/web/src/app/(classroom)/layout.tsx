import type { Metadata } from "next";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/** The classroom: full height, no site header or footer (its own slim top bar lives in ClassroomShell). */
export default function ClassroomGroupLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
