from users import find_user


def search(db, request):
    """Public endpoint: GET /search?name=..."""
    return {"results": find_user(db, request.args["name"])}
