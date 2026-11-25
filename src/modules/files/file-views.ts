/** What a page shows of a file version. Safe to send to whoever may read it. */
export type ShownFile = {
  state: "ok";
  fileId: string;
  number: number;
  name: string;
  kind: string;
  size: number;
  width: number | null;
  height: number | null;
  /** The newest version the person may see. */
  newest: number;
};
export type FileView = ShownFile | { state: "trashed"; fileId: string; number: number };
export type FileReference = { fileId: string; number: number };

export const fileKey = ({ fileId, number }: FileReference) => `${fileId}:${number}`;

export const fileUrl = ({ fileId, number }: FileReference) => `/api/files/${fileId}/${number}`;

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}
