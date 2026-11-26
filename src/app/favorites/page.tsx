import { ItemList } from "@/components/item-list";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadFavoritesPage } from "@/http/page-data";

/** Private to the person: only their own favorites they can still view (D17). */
export default async function FavoritesPage() {
  const { actor } = await requirePageAccount();
  const items = await loadFavoritesPage(actor);
  return (
    <Page title="Favorites">
      <ItemList label="Favorites" items={items} empty="No favorites yet. Add pages and spaces with their Add to favorites button." />
    </Page>
  );
}
