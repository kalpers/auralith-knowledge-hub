// The entry of the import and export worker threads (D25). Plain JavaScript, so Node can start it
// as it is. The tasks are TypeScript, loaded through tsx as the collaboration process is.
import { tsImport } from "tsx/esm/api";

const { runTask } = await tsImport("./worker-tasks.ts", import.meta.url);

export default runTask;
