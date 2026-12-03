import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/session";

  export const instant = false;

  export default async function HomePage() {
    const session = await getServerSession();
    if (!session) {
      redirect("/login");
    }
    if (session.user.mustChangePassword) {
      redirect("/change-password");
    }
    redirect("/cases");
  }
