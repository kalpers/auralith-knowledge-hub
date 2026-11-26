import { ItemList } from "@/components/item-list";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadRecentPage } from "@/http/page-data";

/** Private to the person: what they opened or published, while they can still view it (D18). */
export default async function RecentPage() {
  const { actor } = await requirePageAccount();
  const items = await loadRecentPage(actor);
  return (
    <Page title="Recent">
      <ItemList label="Recent items" items={items} empty="Nothing yet. Pages and spaces you open appear here." />
    </Page>
  );
}
