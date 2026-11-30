export type ExplorerEntry = {
  name: string;
  isDir: boolean;
}

export type SearchHit = {
  name: string;
  path: string;
  isDir: boolean;
};

export type SearchOutcome = {
  hits: SearchHit[];
  truncated: boolean;
};
