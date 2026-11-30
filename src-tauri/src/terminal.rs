use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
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
pub struct TerminalState(Mutex<Option<Session>>);

impl TerminalState {
    pub fn close(&self) {
        if let Ok(mut slot) = self.0.lock() {
            slot.take();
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

#[tauri::command]
pub fn start_terminal(
    state: State<'_, TerminalState>,
    cols: u16,
    rows: u16,
    output: Channel<Vec<u8>>,
) -> Result<(), String> {
    let mut slot = state.0.lock().map_err(|e| e.to_string())?;
    // Le webview peut redémarrer (rechargement, double montage StrictMode en dev) :
    // l'ancienne session est fermée et remplacée au lieu de bloquer le terminal.
    slot.take();

    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| e.to_string())?;
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let input = pair.master.take_writer().map_err(|e| e.to_string())?;
    let mut cmd = CommandBuilder::new("powershell.exe");

    const MATRIX_INIT: &str = r#"
      $global:MatrixPromptId = 0
      function global:prompt {
          $location = Get-Location
          $path = if ($location.Provider.Name -eq 'FileSystem') {
              $location.ProviderPath
          } else {
              ''
          }

          $global:MatrixPromptId += 1
          $Host.UI.RawUI.WindowTitle = 'Matrix:CWD:' + $global:MatrixPromptId + ':' + $path
          'PS ' + $location + '> '
      }
      "#;

    cmd.args(["-NoLogo", "-NoProfile", "-NoExit", "-Command", MATRIX_INIT]);
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    *slot = Some(Session {
        child,
        input,
        master: pair.master,
    });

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
    Ok(())
}

#[tauri::command]
pub fn write_terminal(state: State<'_, TerminalState>, data: String) -> Result<(), String> {
    let mut slot = state.0.lock().map_err(|e| e.to_string())?;
    let s = slot.as_mut().ok_or("Aucune session ouverte")?;
    s.input
        .write_all(data.as_bytes())
        .and_then(|_| s.input.flush())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resize_terminal(
    state: State<'_, TerminalState>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let slot = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(s) = slot.as_ref() {
        s.master
            .resize(size(cols, rows))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
