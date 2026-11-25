import { isEmbedUrl } from "@/modules/pages/content-options";

export type EmbedSite = { host: string; subdomains: boolean };
/** What a reader's browser may open, and the site to name before it does. */
export type Player = { src: string; site: string };

/** A site name such as example.com, in lower case, or undefined. */
export function readSiteName(text: string): string | undefined {
  const name = text.trim().toLowerCase();
  if (name.length > 253 || /[\s/:@?#\\%]/.test(name)) return undefined;
  if (!URL.canParse(`https://${name}/`)) return undefined;
  const { hostname } = new URL(`https://${name}/`);
  // At least two parts, and not an IP address.
  return /^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]+$/.test(hostname)
    ? hostname
    : undefined;
}

const ID = /^[\w-]{6,20}$/;

/** Sites whose ordinary links don't work in a frame, so their player is used. */
function playerOf(url: URL): { host: string; src: string } | undefined {
  const host = url.hostname.replace(/^(www|m)\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const id =
      host === "youtu.be"
        ? parts[0]
        : parts[0] === "watch"
          ? url.searchParams.get("v")
          : ["embed", "shorts", "live"].includes(parts[0])
            ? parts[1]
            : undefined;
    return id && ID.test(id)
      ? { host: "youtube.com", src: `https://www.youtube-nocookie.com/embed/${id}` }
      : undefined;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = parts.find((part) => /^\d{5,12}$/.test(part));
    return id ? { host: "vimeo.com", src: `https://player.vimeo.com/video/${id}` } : undefined;
  }
  return undefined;
}

const allows = ({ host, subdomains }: EmbedSite, name: string) =>
  name === host || (subdomains && name.endsWith(`.${host}`));

/**
 * Where an embed leads, if its site is allowed. This site itself never is, because a page of ours in
 * a frame could act as the reader.
 */
export function playerFor(url: string, sites: EmbedSite[], ownHost: string): Player | undefined {
  if (!isEmbedUrl(url)) return undefined;
  const address = new URL(url);
  const name = address.hostname.toLowerCase();
  if (name === ownHost.toLowerCase()) return undefined;
  const player = playerOf(address);
  // A player is allowed through its site's main name.
  const allowed = sites.some((site) => allows(site, name) || (player && allows(site, player.host)));
  if (!allowed) return undefined;
  const src = player?.src ?? address.href;
  return { src, site: new URL(src).hostname };
}
