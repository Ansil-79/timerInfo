import sqlite3
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

HERE = Path(__file__).parent
DB = HERE / "solves.db"
app = FastAPI()

# Only these files are served to the browser (not solves.db or main.py)
PAGE_FILES = {"index.html", "main.js", "styles.css", "referencepic.jpg"}


class Solve(BaseModel):
    t: float
    p: int = 0
    d: float = 0
    sc: str = ""
    s: str = "3x3"
    f: str | None = None
    mode: str = "3x3"


def connect():
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    con.execute("CREATE TABLE IF NOT EXISTS solves (time_ms REAL, penalty INTEGER, solved_at_unix_ms REAL, scramble TEXT, session TEXT, source_file TEXT, mode TEXT NOT NULL DEFAULT '3x3')")
    # rename the short column names used by the earlier version; data is kept
    cols = [r["name"] for r in con.execute("PRAGMA table_info(solves)")]
    if "t" in cols:
        for old, new in [("t", "time_ms"), ("p", "penalty"), ("d", "solved_at_unix_ms"),
                         ("sc", "scramble"), ("s", "session"), ("f", "source_file")]:
            con.execute(f"ALTER TABLE solves RENAME COLUMN {old} TO {new}")
    cols = [r["name"] for r in con.execute("PRAGMA table_info(solves)")]
    if "mode" not in cols:
        con.execute("ALTER TABLE solves ADD COLUMN mode TEXT NOT NULL DEFAULT '3x3'")
    con.execute("""CREATE VIEW IF NOT EXISTS readable AS SELECT
        time_ms / 1000.0 AS seconds,
        CASE penalty WHEN -1 THEN 'DNF' WHEN 2000 THEN '+2' ELSE 'OK' END AS type,
        CASE WHEN solved_at_unix_ms > 0 THEN strftime('%m/%d/%Y', solved_at_unix_ms / 1000, 'unixepoch', 'localtime') END AS date,
        scramble, session, source_file
        FROM solves""")
    return con


@app.get("/")
def index():
    return FileResponse(HERE / "index.html")


@app.get("/solves")
def get_solves():
    with closing(connect()) as con:
        return [dict(r) for r in con.execute(
            "SELECT time_ms AS t, penalty AS p, solved_at_unix_ms AS d, scramble AS sc, session AS s, source_file AS f, mode "
            "FROM solves ORDER BY solved_at_unix_ms, rowid")]


@app.put("/solves")
def put_solves(solves: list[Solve]):
    with closing(connect()) as con, con:  # one transaction: all or nothing
        con.execute("DELETE FROM solves")
        con.executemany(
            "INSERT INTO solves (time_ms, penalty, solved_at_unix_ms, scramble, session, source_file, mode) "
            "VALUES (:t, :p, :d, :sc, :s, :f, :mode)",
            [x.model_dump() for x in solves],
        )


# Defined after /solves so the API routes take priority
@app.get("/{name}")
def page_file(name: str):
    if name not in PAGE_FILES:
        raise HTTPException(status_code=404)
    return FileResponse(HERE / name)
