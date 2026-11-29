import { javascript } from '@codemirror/lang-javascript';
import { rust } from '@codemirror/lang-rust';
import { json } from '@codemirror/lang-json';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';

const languages = {
  js: [javascript()],
  jsx: [javascript({ jsx: true })],
  ts: [javascript({ typescript: true })],
  tsx: [javascript({ typescript: true, jsx: true })],
  rs: [rust()],
  json: [json()],
  css: [css()],
  html: [html()],
  md: [markdown()],
  py: [python()],
};

export function extensionsFor(path: string) {
  const extension = /\.([^.\\/]+)$/.exec(path)?.[1].toLowerCase();

  if (extension && Object.prototype.hasOwnProperty.call(languages, extension)) {
    return languages[extension as keyof typeof languages];
  }

  return undefined; // Fichier inconnu : éditable en texte brut.
}
