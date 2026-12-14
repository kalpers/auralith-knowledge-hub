"use server";

import { z } from "zod";

import { getDatabase } from "@/db";
import { runAction } from "@/http/run-action";
import {
  findDrawingIcons,
  getDrawingIcons,
  listPalettePacks,
  TREES_AT_ONCE,
} from "@/modules/drawing-icons/drawing-icons";

// For the drawing editor's palette (Phase 22 D10, D13). Every signed-in member may use them; each
// command checks that itself.

export async function palettePacksAction() {
  return runAction(async (actor) => ({ message: "", iconPacks: await listPalettePacks(getDatabase(), actor) }));
}

const findInput = z.object({
  packId: z.uuid().optional(),
  query: z.string().max(100),
  offset: z.int().min(0).max(10_000),
});

export async function findDrawingIconsAction(input: unknown) {
  return runAction(async (actor) => {
    const { icons, more } = await findDrawingIcons(getDatabase(), actor, findInput.parse(input));
    return { message: "", found: icons, more };
  });
}

export async function drawingIconsAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    icons: await getDrawingIcons(getDatabase(), actor, z.array(z.uuid()).max(TREES_AT_ONCE).parse(input)),
  }));
}
