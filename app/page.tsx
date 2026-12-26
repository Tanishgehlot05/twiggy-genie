import { Genie } from "@/components/genie";
import { Welcome } from "@/components/welcome";
import { currentUser } from "@/lib/http";

export const dynamic = "force-dynamic";
export default async function Home() {
  const user = await currentUser();
  return user ? <Genie user={user} /> : <Welcome />;
}
