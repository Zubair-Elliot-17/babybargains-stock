import { redirect } from "next/navigation";
import type { Session } from "@/auth/session";
import { currentSession } from "./command";

// The clerk twin of requireManagerPage: a client-side navigation skips the layout's check, so pages call this too.
export async function requireClerkPage(): Promise<Session & { branchId: string }> {
  const session = await currentSession();
  if (session?.role !== "clerk" || !session.branchId) redirect("/login");
  return session as Session & { branchId: string };
}
