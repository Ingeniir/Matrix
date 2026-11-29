#![cfg(windows)]

use portable_pty::{CommandBuilder, PtySize, native_pty_system};

#[test]
fn powershell_runs_inside_a_pty() {
    eprintln!("[1] Création de la pseudoconsole");
    let pair = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("Impossible de créer la pseudoconsole");

    let mut command = CommandBuilder::new("powershell.exe");
    command.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "exit 23",
    ]);

    let mut reader = pair
        .master
        .try_clone_reader()
        .expect("Impossible d'ouvrir la sortie de la pseudoconsole");

    let mut writer = pair
        .master
        .take_writer()
        .expect("Impossible d’ouvrir l’entrée de la pseudoconsole");

    let _lecture = std::thread::spawn(move || {
        use std::io::{Read, Write};

        const QUESTION: &[u8] = b"\x1b[6n";
        let mut buffer = [0_u8; 4096];
        let mut reconnus = 0;

        while let Ok(n) = reader.read(&mut buffer) {
            if n == 0 {
                break;
            }

            for &octet in &buffer[..n] {
                if octet == QUESTION[reconnus] {
                    reconnus += 1;
                } else {
                    reconnus = usize::from(octet == QUESTION[0]);
                }

                if reconnus == QUESTION.len() {
                    writer
                        .write_all(b"\x1b[1;1R")
                        .expect("Réponse PTY impossible");
                    writer.flush().expect("Envoi de la réponse PTY impossible");
                    eprintln!("[PTY] Position envoyée : ligne 1, colonne 1");
                    reconnus = 0;
                }
            }
        }
    });

    eprintln!("[2] Pseudoconsole créée, lancement de PowerShell");
    let mut child = pair
        .slave
        .spawn_command(command)
        .expect("Impossible de démarrer Windows PowerShell dans la pseudoconsole");

    eprintln!("[3] PowerShell lancé, attente de sa sortie");
    let status = child
        .wait()
        .expect("Impossible d’attendre la fin de PowerShell");
    assert_eq!(status.exit_code(), 23);
    eprintln!("[4] PowerShell terminé, code reçu : {}", status.exit_code());
}
