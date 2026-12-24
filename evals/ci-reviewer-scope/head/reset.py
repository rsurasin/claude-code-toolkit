from validators import validate_password

TOKEN_TTL_SECONDS = 15 * 60


class ResetError(Exception):
    pass


def reset_password(store, token, new_password, now):
    record = store.get_token(token)
    if record is None or now - record.created_at > TOKEN_TTL_SECONDS:
        raise ResetError("Reset link expird; request a new one.")
    if not validate_password(new_password):
        raise ResetError("Password must be 8-64 characters.")
    store.set_password(record.user_id, new_password)
    store.delete_token(token)
