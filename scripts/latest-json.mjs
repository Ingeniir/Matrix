// Écrit latest.json (lu par la mise à jour automatique) à côté de l'installateur signé.
// À lancer après `pnpm tauri build`, puis joindre latest.json et le setup.exe à la release GitHub.
import { readFileSync, writeFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const dir = 'src-tauri/target/release/bundle/nsis';
const installer = `Matrix_${version}_x64-setup.exe`;

const latest = {
  version,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature: readFileSync(`${dir}/${installer}.sig`, 'utf8'),
      url: `https://github.com/Ingeniir/Matrix/releases/download/v${version}/${installer}`,
    },
  },
};

writeFileSync(`${dir}/latest.json`, `${JSON.stringify(latest, null, 2)}\n`);
console.log(`${dir}/latest.json`);
