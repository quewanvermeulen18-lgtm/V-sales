"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { AuthorizationError } from "@/lib/auth/guards";

export async function markAllNotificationsReadAction(): Promise<void> {
  const user = await getSessionUser();
  if (!user) throw new AuthorizationError("Not signed in.");
  // Scoped to the signed-in user: nobody can mark someone else's notifications.
  await db.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/", "layout");
}
