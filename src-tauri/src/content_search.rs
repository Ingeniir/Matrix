//! Recherche de texte dans le contenu des fichiers du projet.

use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use regex::{Regex, RegexBuilder};

const MAX_MATCHES: usize = 2_000;
/// Caractères affichés avant le résultat, puis au total, pour une ligne trop longue.
const PREVIEW_BEFORE: usize = 60;
const PREVIEW_LENGTH: usize = 240;

#[derive(Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Options {
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub regex: bool,
}

/// Position et longueurs en unités UTF-16, comme dans l'éditeur.
#[derive(Debug, PartialEq, serde::Serialize)]
pub(crate) struct TextMatch {
    /// À partir de 0.
    pub line: usize,
    pub character: usize,
    /// Extrait de la ligne, et place du résultat dans cet extrait.
    pub text: String,
    pub from: usize,
    pub to: usize,
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct FileMatches {
    pub path: String,
    pub matches: Vec<TextMatch>,
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct Outcome {
    pub files: Vec<FileMatches>,
    /// Vrai si la recherche s'est arrêtée sur une limite avant la fin.
    pub truncated: bool,
}

pub(crate) fn pattern(query: &str, options: &Options) -> Result<Regex, String> {
    let source = if options.regex {
        query.to_string()
    } else {
        regex::escape(query)
    };
    let source = if options.whole_word {
        format!(r"\b{{start-half}}(?:{source})\b{{end-half}}")
    } else {
        source
    };
    RegexBuilder::new(&source)
        .case_insensitive(!options.case_sensitive)
        .build()
        .map_err(|err| match err {
            regex::Error::CompiledTooBig(_) => "Expression régulière trop complexe.".to_string(),
            // La bibliothèque dessine l'erreur sur plusieurs lignes ; la dernière la nomme.
            err => {
                let text = err.to_string();
                let reason = text.lines().last().unwrap_or_default();
                format!(
                    "Expression régulière invalide ({}).",
                    reason.trim_start_matches("error: ")
                )
            }
        })
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// Résultats d'un texte, ligne par ligne ; `limit` au plus.
fn matches_in(text: &str, pattern: &Regex, limit: usize) -> Vec<TextMatch> {
    let mut found = Vec::new();
    for (line, content) in text.split('\n').enumerate() {
        let content = content.strip_suffix('\r').unwrap_or(content);
        for hit in pattern.find_iter(content).filter(|hit| !hit.is_empty()) {
            if found.len() == limit {
                return found;
            }
            // Extrait sans l'indentation, et proche du résultat si la ligne est longue.
            let indent = content.len() - content.trim_start().len();
            let near = content[..hit.start()]
                .char_indices()
                .rev()
                .nth(PREVIEW_BEFORE - 1)
                .map_or(0, |(at, _)| at);
            let start = near.max(indent).min(hit.start());
            let end = content[start..]
                .char_indices()
                .nth(PREVIEW_LENGTH)
                .map_or(content.len(), |(at, _)| start + at);
            found.push(TextMatch {
                line,
                character: utf16_len(&content[..hit.start()]),
                text: content[start..end].to_string(),
                from: utf16_len(&content[start..hit.start()]),
                to: utf16_len(&content[start..hit.end().min(end)]),
            });
        }
    }
    found
}

/// Cherche dans `files` (relatifs à `root`), dans l'ordre donné. Liens, fichiers binaires,
/// illisibles ou de plus de 2 Mio ignorés. `cancelled` : une autre recherche a pris la place.
pub(crate) fn search(
    root: &Path,
    files: &[String],
    pattern: &Regex,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Outcome {
    let next = AtomicUsize::new(0);
    let total = AtomicUsize::new(0);
    let found = Mutex::new(Vec::new());
    let workers = std::thread::available_parallelism().map_or(4, |count| count.get().min(8));

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                while !cancelled() && total.load(Ordering::Relaxed) < MAX_MATCHES {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    let Some(relative) = files.get(index) else {
                        return;
                    };
                    let path = root.join(relative);
                    if !path.symlink_metadata().is_ok_and(|meta| meta.is_file()) {
                        continue;
                    }
                    let Ok(text) = crate::editor::read_text_file(&path) else {
                        continue;
                    };
                    let matches = matches_in(&text, pattern, MAX_MATCHES);
                    if matches.is_empty() {
                        continue;
                    }
                    total.fetch_add(matches.len(), Ordering::Relaxed);
                    let path = path.to_string_lossy().into_owned();
                    if let Ok(mut found) = found.lock() {
                        found.push((index, FileMatches { path, matches }));
                    }
                }
            });
        }
    });

    let mut found = found.into_inner().unwrap_or_default();
    found.sort_by_key(|(index, _)| *index);
    let mut left = MAX_MATCHES;
    let files = found
        .into_iter()
        .map(|(_, mut file)| {
            file.matches.truncate(left);
            left -= file.matches.len();
            file
        })
        .filter(|file| !file.matches.is_empty())
        .collect();
    Outcome {
        files,
        truncated: total.into_inner() >= MAX_MATCHES,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find(text: &str, query: &str, options: Options) -> Vec<TextMatch> {
        matches_in(text, &pattern(query, &options).unwrap(), MAX_MATCHES)
    }

    #[test]
    fn positions_match_the_editor_even_after_accents_and_emoji() {
        // « 😀 » compte pour deux unités UTF-16.
        let found = find("un\r\n\té😀 Total\r\n", "total", Options::default());
        assert_eq!(
            found,
            [TextMatch {
                line: 1,
                character: 5,
                text: "é😀 Total".into(),
                from: 4,
                to: 9,
            }]
        );
    }

    #[test]
    fn options_restrict_the_search() {
        let text = "add addition Add a.d";
        let count = |query, case_sensitive, whole_word, regex| {
            let options = Options {
                case_sensitive,
                whole_word,
                regex,
            };
            find(text, query, options).len()
        };
        assert_eq!(count("add", false, false, false), 3);
        assert_eq!(count("add", true, false, false), 2);
        assert_eq!(count("add", false, true, false), 2);
        // Hors mode regex, le point est un point.
        assert_eq!(count("a.d", false, false, false), 1);
        assert_eq!(count("a.d", false, false, true), 4);
        // Une expression qui ne consomme rien ne donne pas un résultat par caractère.
        assert_eq!(count("x*", false, false, true), 0);
        let regex = Options {
            regex: true,
            ..Options::default()
        };
        assert!(pattern("(", &regex).unwrap_err().contains("invalide"));
    }

    #[test]
    fn long_lines_are_cut_around_the_match() {
        let text = format!("{} cible {}", "é".repeat(5_000), "x".repeat(5_000));
        let found = find(&text, "cible", Options::default());
        assert_eq!(found[0].character, 5_001);
        assert_eq!(found[0].text.chars().count(), PREVIEW_LENGTH);
        let shown: String = found[0].text.chars().skip(found[0].from).take(5).collect();
        assert_eq!(shown, "cible");
    }

    #[test]
    fn searches_files_in_order_and_skips_binaries() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "cible").unwrap();
        std::fs::write(dir.path().join("b.bin"), b"cible\0").unwrap();
        std::fs::write(dir.path().join("c.txt"), "rien\ncible cible").unwrap();
        let files = ["a.txt", "b.bin", "c.txt", "absent.txt"].map(String::from);
        let pattern = pattern("cible", &Options::default()).unwrap();

        let outcome = search(dir.path(), &files, &pattern, &|| false);
        let counts: Vec<_> = outcome
            .files
            .iter()
            .map(|file| (file.path.ends_with("a.txt"), file.matches.len()))
            .collect();
        assert_eq!(counts, [(true, 1), (false, 2)]);
        assert!(!outcome.truncated);

        let stopped = search(dir.path(), &files, &pattern, &|| true);
        assert!(stopped.files.is_empty());
    }

    #[test]
    fn stops_at_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "x\n".repeat(MAX_MATCHES + 10)).unwrap();
        let pattern = pattern("x", &Options::default()).unwrap();
        let outcome = search(dir.path(), &["a.txt".to_string()], &pattern, &|| false);
        assert_eq!(outcome.files[0].matches.len(), MAX_MATCHES);
        assert!(outcome.truncated);
    }
}
