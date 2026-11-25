export function pagePath(page: { spaceId: string; slug: string }): string {
  return `/spaces/${page.spaceId}/pages/${encodeURIComponent(page.slug)}`;
}
