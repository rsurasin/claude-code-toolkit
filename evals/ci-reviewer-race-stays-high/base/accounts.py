import sqlite3


class InsufficientFunds(Exception):
    pass


def transfer(db: sqlite3.Connection, src: int, dst: int, amount: int) -> None:
    if amount <= 0:
        raise ValueError("amount must be positive")
    with db:
        cur = db.execute(
            "UPDATE accounts SET balance = balance - ? WHERE id = ? AND balance >= ?",
            (amount, src, amount),
        )
        if cur.rowcount != 1:
            raise InsufficientFunds(src)
        db.execute("UPDATE accounts SET balance = balance + ? WHERE id = ?", (amount, dst))
