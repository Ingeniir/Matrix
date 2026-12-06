export type ExplorerEntry = {
  name: string;
  isDir: boolean;
  /** Attribut Windows « caché » ou nom commençant par un point. */
  hidden: boolean;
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
