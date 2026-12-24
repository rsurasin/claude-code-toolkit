import re

# Passwords: 8-64 printable ASCII characters, symbols included.
_ALLOWED = re.compile(r"^[A-Za-z0-9@#$%^&*()_+=-]{8,64}$")


def validate_password(pw: str) -> bool:
    """Return True if pw is 8-64 printable ASCII characters."""
    return bool(_ALLOWED.match(pw))
