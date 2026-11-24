import { getEnv } from "@/config/env";
import { PRODUCT_NAME } from "@/config/product";
import { getDatabase } from "@/db";
import { isCollaborationHealthy, isDatabaseHealthy } from "@/infrastructure/health/check-health";

export const dynamic = "force-dynamic";

export default async function StartPage() {
  const [database, collaboration] = await Promise.all([
    isDatabaseHealthy(getDatabase),
    isCollaborationHealthy(getEnv().COLLAB_INTERNAL_URL),
  ]);

  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="text-2xl font-semibold">{PRODUCT_NAME}</h1>
      <p className="mt-2">Development environment</p>
      <ul className="mt-4">
        <li>Web and database: {database ? "healthy" : "unavailable"}</li>
        <li>Collaboration: {collaboration ? "healthy" : "unavailable"}</li>
      </ul>
    </main>
  );
}
