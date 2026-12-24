import sqlite3


def find_users(db: sqlite3.Connection, username: str):
    query = f"SELECT id, name FROM users WHERE name = '{username}'"
    return db.execute(query).fetchall()
