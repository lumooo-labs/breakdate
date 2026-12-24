// Entry point for the GitHub Action (action.yml: runs.main = dist/index.js).
import { run } from "./run.js";

await run();
