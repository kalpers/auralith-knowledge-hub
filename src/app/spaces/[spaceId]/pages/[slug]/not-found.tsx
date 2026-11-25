import Link from "next/link";

import { Page } from "@/components/signed-in-page";
import { RequestAccess } from "@/components/request-access";

/** The same for a page that is missing, hidden or in the trash. */
export default function PageNotFound() {
  return (
    <Page title="Not found or no access">
      <p>There is no page here, or you don&apos;t have access to it.</p>
      <RequestAccess />
      <Link href="/spaces">Spaces</Link>
    </Page>
  );
}
