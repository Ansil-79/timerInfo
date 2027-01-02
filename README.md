# Cube Timer

Time your cube solves in the browser and keep your solve history in a local SQLite database.
The timer supports 2×2, 3×3, 3×3 Blind, 3×3 OH, and 4×4 modes; the 3×3 variants share the 3×3 scramble generator and are tracked in separate sessions.
For 3×3 Blind, use **Show BLD letters** to see edge and corner targets for the current scramble. **Settings** includes Old Pochmann, M2/Old Pochmann, and 3-style presets, plus configurable buffers and cycle-break targets. The standard color orientation is white on U, green on F, and red on R. The 2D tab previews both edge and corner letters in the default Speffz layout; choose custom letters to edit your own lettering on the 3D cube or 2D net. In the 3D editor, double-click and drag an edge or corner sticker onto another of the same type to swap and save their letters. In the 2D editor, drag stickers to swap, then save the set together; duplicate letters are reported when saving. Preferences are saved in the browser.

## One-time setup

[Install uv](https://docs.astral.sh/uv/getting-started/installation/) and open a terminal in the folder containing `main.py` and `index.html`. You'll need an internet connection to download dependencies.

If the folder doesn't contain `pyproject.toml`, initialize the project first.

```bash
uv init --bare 
```

Add FastAPI and its command-line tools if they aren't already listed in `pyproject.toml`.

```bash
uv add "fastapi[standard]"
```

## Run the timer

From the same folder, run this command whenever you want to start the timer.

```bash
uv run uvicorn main:app --reload --host 127.0.0.1 --port 8001
```

Open **[http://127.0.0.1:8000](http://127.0.0.1:8000)** in one browser tab. Opening `index.html` directly or using VS Code’s **Go Live** bypasses the Python server.

To start debugging in Chrome from VS Code, choose **Run Cube Timer** in **Run and Debug** and press **F5**. VS Code waits for Uvicorn to start, then opens the URL reported by the server in Chrome.

To stop the server, press `Ctrl+C` in the terminal. Run the same command to start it again.

> Keep the server local. Anyone who can reach it can use the timer without signing in.

## Saved solves

The app creates `solves.db` automatically when you first open the timer. To back up your solve history, stop the server and copy `solves.db` to a safe location.

### View solves in VS Code

1. Open **Extensions** with `Cmd+Shift+X` on macOS or `Ctrl+Shift+X` on Windows and Linux.
2. Install **Sqlite DB Viewer** by **keyshout**.
3. Open `solves.db` in the Explorer to see your solves in a table. Close and reopen the file to refresh it.
