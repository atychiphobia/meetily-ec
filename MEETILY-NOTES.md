# Meetily - EC

## Appearance and updates

Dark mode is the default. Change it in **Settings → General → Appearance**. The app remembers the selected theme.

Use **Settings → General → Software updates** to check manually. A build checks its fork release feed on startup when that feed is configured. Local builds show that there is no update source. When publishing the fork later, configure `plugins.updater.endpoints` with its HTTPS Tauri update manifest, set `plugins.updater.pubkey` to the release verification key, and enable `bundle.createUpdaterArtifacts` for signed releases. Keep the signing private key outside the source and installer.

## Choose a Whisper preset

Open **Settings → Transcription → Whisper presets**. Each preset downloads its models if needed.

| Preset | Model files | When to use it |
| --- | ---: | --- |
| Compact | About 181 MiB | Small Q5 with up to two Whisper decoding threads. Start here on a CPU- and RAM-limited laptop. |
| Compressed Turbo | About 547 MiB | One larger quantized model for live use. Try it if Compact misses too much and this laptop can keep up. |
| Two-pass | About 3.4 GiB total | Compressed Turbo live, then full Large V3 after stopping. Use this on a machine that can comfortably run the full model. |

Two-pass mode requires **Settings → Recordings → Save Audio Recordings**. The live transcript is saved immediately and remains readable while the second pass runs. Meetily opens the full model after recording ends and unloads it before another recording starts. A new recording can interrupt the background pass. If refinement fails or produces no text, the live transcript is retained. The meeting view shows progress and reloads a successful refinement. MCP can read the live transcript while refinement is running, so wait for the updated transcript when you want notes from the final pass.

Switching presets keeps downloaded model files. If disk space matters, delete unused models in the Whisper model list. To compare models on the same saved audio, enable import and retranscription in **Settings → Beta**, open the transcript, and select **Retranscribe**.

## Automatic meeting titles

The app uses a separate local model to title each newly saved recording in the transcript's main language. In two-pass mode it prefers the refined transcript. A title you set yourself takes precedence. Use **Settings → AI & MCP** to download the title model or switch automatic titles off to avoid the extra model workload on a limited laptop.

## Claude Desktop

1. Install the included **Meetily Transcripts.mcpb** in Claude Desktop under **Settings → Desktop app → Extensions**. The extension uses your installed Python 3 and the standard Meetily database location.
2. Upload **meetily-notes.zip** under **Customize → Skills → Create skill → Upload a skill**. Enable the Meetily connector in the Claude session that supports desktop extensions. If the extension is unavailable in your Claude Chat session, use Cowork with the extension enabled.
3. Say **Use Meetily Notes to make clean notes from my latest Meetily meeting.**

For a nonstandard database, configure a local stdio server with this command instead:

    python C:\path\to\meetily\mcp\meetily_mcp.py --db C:\path\to\meeting_minutes.sqlite

## ChatGPT

1. Follow the [OpenAI Secure MCP Tunnel setup](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). You need tunnel access in the OpenAI Platform organization and permission to add a custom MCP server in your ChatGPT workspace.
2. Use the local stdio profile and set the MCP command to Python plus the absolute path to the extracted server. PowerShell example, using a local runtime API key provided through the documented environment variable:

    ```powershell
    tunnel-client init --sample sample_mcp_stdio_local --profile meetily --tunnel-id YOUR_TUNNEL_ID --mcp-command 'python "C:/path/to/meetily/mcp/meetily_mcp.py"'
    tunnel-client doctor --profile meetily --explain
    tunnel-client run --profile meetily
    ```

    Alternatively, run `python .\mcp\meetily_mcp.py --http` and configure the tunnel's local upstream URL as `http://127.0.0.1:8765/mcp`. Keep the tunnel running for discovery and notes requests.
3. On ChatGPT web, go to **Plugins → + → Add custom MCP server**. Select **Tunnel**, choose your private tunnel, and create the Meetily plugin. Use the no-authentication option for the upstream when offered, since the tunnel provides the private connection.
4. In **Plugins → Skills → Add**, upload **meetily-notes.zip** if your eligible workspace has skills enabled. You can also paste **mcp/skills/meetily-notes/SKILL.md** into the skill editor. Start a chat with the Meetily connector enabled and say **Use Meetily Notes to make clean notes from my latest Meetily meeting.** With the connector alone, ask **Read my latest Meetily transcript and draft clean notes, including decisions, action items, and open questions.**

The connector opens Meetily's SQLite database read-only. It lists meetings with saved transcript text and reads selected transcripts in pages. The chosen AI service receives the transcript when you request notes from it. Notes appear in the chat.

## Windows ZIP updates and shared Whisper models

Extract the ZIP into a folder your Windows account can write to. Starting with 0.5.3, the ZIP edition checks for its own signed update under **Settings → Software updates**. It replaces the app files in that folder and restarts Meetily. The first upgrade from an older ZIP needs a fresh extraction.

The Community Edition and Meetily - EC use the same default model folder. Under **Settings → Transcription → Existing Whisper models**, you can choose another folder to reuse compatible Whisper files in place. Select the matching model variant to use a file you already have.

## Build the modified app

The source changes require a fresh desktop build. Follow the [Meetily build instructions](docs/BUILDING.md), including the Windows prerequisites and `llama-helper` sidecar setup. Install the pinned frontend dependencies, then run `pnpm tauri:build` from `frontend`. Meetily - EC uses the original app data identifier to keep the existing database and model location. The Windows fork checks the signed update feed on GitHub. The connector can also read stock Meetily 0.5.0 transcripts.
