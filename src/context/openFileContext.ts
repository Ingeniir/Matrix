import { createContext } from "react";

export const OpenFileContext = createContext<((path: string) => void) | null>(null);