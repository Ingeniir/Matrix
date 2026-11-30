use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::Mutex;
use tauri::{State, ipc::Channel};

struct Session {
    child: Box<dyn Child + Send + Sync>,
    input: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
struct Sessions {
    next_id: u32,
    open: HashMap<u32, Session>,
}

/// Un terminal par onglet, identifié par un numéro attribué au démarrage.
#[derive(Default)]
pub struct TerminalState(Mutex<Sessions>);

impl TerminalState {
    pub fn close(&self) {
        if let Ok(mut sessions) = self.0.lock() {
            sessions.open.clear();
        }
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.max(1),
        rows: rows.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

// S'exécute après le profil de l'utilisateur : le prompt existant (oh-my-posh,
// starship…) est appelé en premier, pour qu'il lise encore $? et $LASTEXITCODE,
// puis le titre signale le dossier courant à Matrix.
const MATRIX_INIT: &str = r#"
  $global:MatrixPromptId = 0
  $global:MatrixUserPrompt = $function:prompt
  function global:prompt {
      $text = & $global:MatrixUserPrompt
      $location = Get-Location
      $path = if ($location.Provider.Name -eq 'FileSystem') {
          $location.ProviderPath
      } else {
          ''
      }

      $global:MatrixPromptId += 1
      $Host.UI.RawUI.WindowTitle = 'Matrix:CWD:' + $global:MatrixPromptId + ':' + $path
      $text
  }
  "#;

fn shell_command(program: &str) -> CommandBuilder {
    let mut cmd = CommandBuilder::new(program);
    cmd.args(["-NoLogo", "-NoExit", "-Command", MATRIX_INIT]);
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "Matrix");
    cmd
}

#[tauri::command]
pub fn start_terminal(
    state: State<'_, TerminalState>,
    cols: u16,
    rows: u16,
    output: Channel<Vec<u8>>,
) -> Result<u32, String> {
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| e.to_string())?;
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let input = pair.master.take_writer().map_err(|e| e.to_string())?;

    // PowerShell 7 comme Windows Terminal, sinon Windows PowerShell 5.1.
    let child = pair
        .slave
        .spawn_command(shell_command("pwsh.exe"))
        .or_else(|_| pair.slave.spawn_command(shell_command("powershell.exe")))
        .map_err(|e| e.to_string())?;
    drop(pair.slave);

    // ponytail: un rechargement du webview laisse ses sessions ouvertes jusqu'à la
    // fermeture de la fenêtre ; les rattacher demanderait de garder les Channel.
    let id = {
        let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
        sessions.next_id += 1;
        let id = sessions.next_id;
        sessions.open.insert(
            id,
            Session {
                child,
                input,
                master: pair.master,
            },
        );
        id
    };

    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if output.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        // Une lecture utile n’est jamais vide : [] signale la fin du flux.
        let _ = output.send(Vec::new());
    });
    Ok(id)
}

#[tauri::command]
pub fn write_terminal(
    state: State<'_, TerminalState>,
    id: u32,
    data: String,
) -> Result<(), String> {
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    let s = sessions.open.get_mut(&id).ok_or("Ce terminal est fermé.")?;
    s.input
        .write_all(data.as_bytes())
        .and_then(|_| s.input.flush())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resize_terminal(
    state: State<'_, TerminalState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(s) = sessions.open.get(&id) {
        s.master
            .resize(size(cols, rows))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn close_terminal(state: State<'_, TerminalState>, id: u32) -> Result<(), String> {
    let session = state.0.lock().map_err(|e| e.to_string())?.open.remove(&id);
    // Arrêt de PowerShell (Drop) hors du verrou : les autres onglets restent fluides.
    drop(session);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Dépend du profil PowerShell local : `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn the_cwd_signal_survives_the_user_profile_prompt() {
        let pair = native_pty_system().openpty(size(120, 30)).unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut writer = pair.master.take_writer().unwrap();
        let mut child = pair.slave.spawn_command(shell_command("pwsh.exe")).unwrap();

        let (found, seen) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut all = Vec::new();
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                all.extend_from_slice(&buf[..n]);
                // PSReadLine demande la position du curseur ; sans réponse il attend.
                if buf[..n].windows(4).any(|w| w == b"\x1b[6n") {
                    let _ = writer.write_all(b"\x1b[1;1R");
                }
                if all.windows(13).any(|w| w == b"Matrix:CWD:1:") {
                    let _ = found.send(());
                    break;
                }
            }
        });

        let result = seen.recv_timeout(std::time::Duration::from_secs(30));
        let _ = child.kill();
        result.expect("Le titre Matrix:CWD n'est jamais arrivé");
    }
}
