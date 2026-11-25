import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadSbusPage } from "@/http/page-data";

import { createSbuAction } from "./actions";

export default async function SbusPage() {
  const { actor, account } = await requirePageAccount();
  const sbus = await loadSbusPage(actor);

  return (
    <Page title="SBUs">
      <Link href="/">Home</Link>
      <ul className="my-4 underline">
        {sbus.map((sbu) => (
          <li key={sbu.id}>
            <Link href={`/sbus/${sbu.id}`}>{sbu.name}</Link>
          </li>
        ))}
      </ul>
      {account.permissions.includes("sbus.manage") && (
        <Section title="New SBU">
          <ActionForm action={createSbuAction} submit="Create SBU">
            <Field label="Name" name="name" maxLength={100} />
          </ActionForm>
        </Section>
      )}
    </Page>
  );
}
