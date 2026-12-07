import { invoke } from "@tauri-apps/api/core";

export interface ScopedContext { root: string; startDir: string }
export interface ScopedOutput { runId: string; stream: "stdout" | "stderr"; line: string }
export interface ScopedExit { runId: string; code: number | null; cwd: string; cancelled: boolean }

export const getScopedContext = (filePath: string) =>
    invoke<ScopedContext>("scoped_context", { filePath });

export const runScoped = (args: { runId: string; filePath: string; cwd: string | null; command: string }) =>
    invoke<void>("scoped_run", args);

export const cancelScoped = (runId: string) =>
    invoke<void>("scoped_cancel", { runId });
