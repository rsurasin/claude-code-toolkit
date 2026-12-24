import sqlite3

from flask import Flask, jsonify, request

from store import find_users

app = Flask(__name__)


@app.get("/users")
def users():
    db = sqlite3.connect("app.db")
    return jsonify(find_users(db, request.args["username"]))
