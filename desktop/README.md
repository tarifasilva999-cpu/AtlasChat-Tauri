# AtlasChat desktop

## AtlasChat command line

Install the Windows x64 CLI once from PowerShell:

```powershell
irm https://raw.githubusercontent.com/tarifasilva999-cpu/AtlasChat-Tauri/main/scripts/install-cli.ps1 | iex
```

The installer downloads the latest release's CLI package, adds its user-level `bin` folder to `PATH`, and needs no administrator access. Open a terminal in any folder and run:

```powershell
atlas
atlas --model chord
atlas --help
```

The CLI opens as a compact interactive local chat. It shows the current terminal folder for orientation; it does not read or edit files there. The default model is Echo 3. The first use asks before downloading model files and the local runner. `--yes` skips that prompt. Replies stream as they are generated. `/model` lists choices, `/model chord` or `/model echo` switches models, `/clear` resets the current conversation, and `/exit` closes Atlas. Conversation history stays in memory for the session.

The CLI uses the Tauri profile's `native-ai` cache and data directory. Set `ATLAS_USER_DATA_DIR` to choose a different data directory explicitly.

For development from this source folder:

```sh
npm run chat
npm run chat -- --model echo
npm run chat -- --model chord --yes
```

The release workflow attaches a self-contained `atlas-cli-win-x64.zip` with Node.js, the local inference modules, and required runtime dependency. The installer stores versioned files under `%LOCALAPPDATA%\AtlasChatCLI`.

## Generated files and older chats

Open a generated file from its card to read the source, copy it, or download it. HTML files can also open in the sandboxed preview. Downloaded files are snapshots of the response.

AtlasChat 3 keeps conversations from earlier versions in the normal chat list. Older workspace files already on disk remain in the AtlasChat data folder under the coding-projects directory. AtlasBundle v1–v3 imports still recover saved chats and images. Workspace contents in those archives remain in the original backup file.
