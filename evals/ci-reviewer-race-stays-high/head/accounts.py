import sqlite3


class InsufficientFunds(Exception):
    pass


def transfer(db: sqlite3.Connection, src: int, dst: int, amount: int) -> None:
    if amount <= 0:
        raise ValueError("amount must be positive")
    with db:
        (balance,) = db.execute("SELECT balance FROM accounts WHERE id = ?", (src,)).fetchone()
        if balance < amount + FEE:
            raise InsufficientFunds(src)
        db.execute("UPDATE accounts SET balance = ? WHERE id = ?", (balance - amount - FEE, src))
        db.execute("UPDATE accounts SET balance = balance + ? WHERE id = ?", (amount, dst))


FEE = 1
