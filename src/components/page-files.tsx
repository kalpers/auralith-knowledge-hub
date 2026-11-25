import { renameFileAction, trashFileAction } from "@/app/spaces/[spaceId]/pages/actions";
import type { ListedFile } from "@/modules/files/files";
import { fileUrl, sizeText } from "@/modules/files/file-views";

import { ActionForm } from "./action-form";
import { Field, Section } from "./fields";
import { FilePreview } from "./file-preview";
import { FileUpload } from "./file-upload";

type Version = ListedFile["versions"][number];

function VersionLine({ version, children }: { version: Version; children: React.ReactNode }) {
  const { view, uploadedAt, uploadedBy, draftOnly } = version;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a href={`${fileUrl(view)}?download`} className="break-all underline">
        {children}
      </a>
      <span>
        {sizeText(view.size)}, {uploadedAt.toISOString().slice(0, 10)} by {uploadedBy}
        {draftOnly && ", only for people who can edit until published"}
      </span>
      <FilePreview file={view} />
    </div>
  );
}

/** A page's files, as far as the reader may see them. */
export function PageFiles(props: {
  pageId: string;
  files: ListedFile[];
  maxFileMegabytes: number;
  mayEdit: boolean;
  mayDelete: boolean;
}) {
  const { files, mayEdit, mayDelete } = props;
  if (files.length === 0 && !mayEdit) return null;
  return (
    <Section title="Files">
      <ul>
        {files.map((file) => {
          const [newest, ...older] = file.versions;
          const ids = (
            <>
              <input type="hidden" name="fileId" value={file.id} />
              <input type="hidden" name="version" value={file.version} />
            </>
          );
          return (
            <li key={file.id} aria-label={file.name} className="my-3 border p-2">
              <VersionLine version={newest}>{file.name}</VersionLine>
              {older.length > 0 && (
                <details>
                  <summary>Older versions</summary>
                  {older.map((version) => (
                    <VersionLine key={version.view.number} version={version}>
                      Version {version.view.number}
                    </VersionLine>
                  ))}
                </details>
              )}
              {mayEdit && (
                <details>
                  <summary>Rename or delete</summary>
                  <ActionForm action={renameFileAction} submit="Rename file">
                    {ids}
                    <Field label="File name" name="name" defaultValue={file.name} maxLength={200} />
                  </ActionForm>
                  {mayDelete && (
                    <ActionForm action={trashFileAction} submit="Delete file">
                      {ids}
                    </ActionForm>
                  )}
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {mayEdit && <FileUpload pageId={props.pageId} maxMegabytes={props.maxFileMegabytes} />}
    </Section>
  );
}
