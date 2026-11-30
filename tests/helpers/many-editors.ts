import { loadLocalEnv, switchToTestDatabase } from "../../src/config/tooling-env";
import { closeDatabase } from "../../src/db";
import { actorFor, createUser } from "./accounts";
import { makePage } from "./pages";
import { createSbuRow, createSpaceRow, grant } from "./spaces";

/**
 * Makes people with the test password, all members of one SBU whose space has a published page,
 * for the browser test of many editors (Phase 18 D15). Prints the page's address and the people
 * as JSON. Test database only.
 */
const NAMES = [
  "Ada Arden", "Ben Brook", "Cleo Cole", "Dev Dunn", "Eva Ely", "Finn Ford",
  "Gia Gray", "Hal Hart", "Ines Ivy", "Joel Jay", "Kira Knox", "Leo Lane",
];

async function main() {
  loadLocalEnv();
  switchToTestDatabase();
  const count = Number(process.argv[2] ?? NAMES.length);
  const people = [];
  for (const name of NAMES.slice(0, count)) people.push(await createUser({ name }));
  const sbu = await createSbuRow(people);
  const space = await createSpaceRow(sbu.id);
  await grant(space.id, { type: "sbu", id: sbu.id }, "space.view", "space.comment", "space.edit");
  const page = await makePage(await actorFor(people[0]), space.id, { title: "Shared plan" });
  console.log(
    JSON.stringify({
      url: `/spaces/${space.id}/pages/${page.slug}`,
      people: people.map((person) => ({ email: person.email, name: person.name })),
    }),
  );
  await closeDatabase();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
