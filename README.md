# Cube Timer

Needs Python 3.10+ and internet. Keep `main.py` and `index.html` in the same folder, then run these from it.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install fastapi uvicorn
python -m uvicorn main:app --reload
```

Open http://127.0.0.1:8000 (don't open the HTML file directly or use "Go Live"). Stop with `Ctrl+C`.

No need to create a database file: `solves.db` is created automatically when you run the app and open the page. Solves are saved there. There's no login, so don't expose the server publicly, and use one tab at a time.

## Database

This app uses **SQLite**, stored in the `solves.db` file. To see it as a table, install the **Sqlite DB Viewer** extension (by keyshout) from the VS Code Extensions tab (`Cmd+Shift+X`), then click `solves.db`. If new solves don't appear, close and reopen the file.
