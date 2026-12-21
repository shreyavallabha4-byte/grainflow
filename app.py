from contextlib import closing
from datetime import datetime
from functools import wraps
import hmac
import os
from pathlib import Path
import secrets
import sqlite3
import uuid

from flask import Flask, jsonify, redirect, request, send_from_directory, session
from flask_cors import CORS


BASE_DIR = Path(__file__).resolve().parent
DATABASE = BASE_DIR / "grainflow.db"

app = Flask(__name__, static_folder=str(BASE_DIR), static_url_path="")
app.secret_key = os.environ.get("GRAINFLOW_SECRET_KEY") or secrets.token_hex(32)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax"
)
CORS(app)

STATUS_TRANSITIONS = {
    "Waiting": {"In Progress"},
    "In Progress": {"Completed"},
    "Completed": set()
}


def officer_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not session.get("officer_authenticated"):
            return jsonify({"error": "Officer login required"}), 401
        return view(*args, **kwargs)

    return wrapped


@app.before_request
def protect_officer_pages():
    if request.path == "/officer.html" and not session.get("officer_authenticated"):
        return redirect("/officer-login.html")
    if request.path == "/officer-login.html" and session.get("officer_authenticated"):
        return redirect("/officer.html")


def get_db():
    conn = sqlite3.connect(str(DATABASE), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 30000")
    return conn


def create_table():
    with closing(get_db()) as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS farmers (
                id TEXT PRIMARY KEY,
                token TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                mobile TEXT NOT NULL,
                village TEXT NOT NULL,
                grain TEXT NOT NULL,
                quantity INTEGER NOT NULL,
                date TEXT NOT NULL,
                created_at TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Waiting',
                approval_status TEXT NOT NULL DEFAULT 'Pending'
            )
        """)
        columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(farmers)")
        }
        if "approval_status" not in columns:
            conn.execute("""
                ALTER TABLE farmers
                ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'Pending'
            """)
            conn.execute("""
                UPDATE farmers
                SET approval_status = CASE
                    WHEN status = 'Rejected' THEN 'Rejected'
                    WHEN status IN ('Accepted', 'In Progress', 'Completed') THEN 'Accepted'
                    ELSE 'Pending'
                END
            """)
            conn.execute("""
                UPDATE farmers
                SET status = 'Waiting'
                WHERE status IN ('Accepted', 'Rejected')
            """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                farmer_token TEXT NOT NULL UNIQUE,
                message TEXT NOT NULL,
                status TEXT NOT NULL CHECK (status IN ('Accepted', 'Rejected')),
                reason TEXT,
                timestamp TEXT NOT NULL,
                CHECK (
                    (status = 'Accepted' AND reason IS NULL)
                    OR (status = 'Rejected' AND reason IS NOT NULL AND length(trim(reason)) > 0)
                )
            )
        """)
        conn.commit()


create_table()


@app.get("/")
def home():
    return send_from_directory(BASE_DIR, "index.html")


@app.get("/<path:page>")
def pages(page):
    allowed = {
        "index.html",
        "register.html",
        "token.html",
        "dashboard.html",
        "officer.html",
        "officer-login.html",
        "style.css",
        "script.js"
    }

    if page in allowed:
        if page == "officer.html" and not session.get("officer_authenticated"):
            return redirect("/officer-login.html")
        if page == "officer-login.html" and session.get("officer_authenticated"):
            return redirect("/officer.html")
        return send_from_directory(BASE_DIR, page)

    return jsonify({"error": "Page not found"}), 404


@app.get("/api/health")
def health():
    return jsonify({
        "ok": True,
        "message": "GrainFlow backend is running"
    })


def validate_farmer_details(data):
    if not isinstance(data, dict):
        raise ValueError("Registration details are required")

    required = ("name", "mobile", "village", "grain", "quantity", "date")
    values = {
        key: str(data.get(key, "") if data.get(key) is not None else "").strip()
        for key in required
    }
    if any(not values[key] for key in required):
        raise ValueError("Please fill all fields")

    mobile = values["mobile"]
    if not mobile.isdigit() or len(mobile) != 10:
        raise ValueError("Enter a valid 10-digit mobile number")

    try:
        quantity = int(values["quantity"])
    except (ValueError, TypeError):
        raise ValueError("Enter a valid quantity") from None
    if quantity < 1:
        raise ValueError("Enter a valid quantity")

    values["mobile"] = mobile
    values["quantity"] = quantity
    return values


def create_farmer_record(details):
    farmer_id = str(uuid.uuid4())
    created_at = datetime.now().isoformat(timespec="seconds")

    with closing(get_db()) as conn:
        conn.execute("BEGIN IMMEDIATE")
        last_token = conn.execute("""
            SELECT MAX(CAST(SUBSTR(token, 3) AS INTEGER))
            FROM farmers
        """).fetchone()[0] or 0
        token = "GF" + str(last_token + 1).zfill(4)

        conn.execute("""
            INSERT INTO farmers
            (
                id, token, name, mobile, village,
                grain, quantity, date, created_at, status, approval_status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Waiting', 'Pending')
        """, (
            farmer_id,
            token,
            details["name"],
            details["mobile"],
            details["village"],
            details["grain"],
            details["quantity"],
            details["date"],
            created_at
        ))
        conn.commit()
        row = conn.execute(
            "SELECT * FROM farmers WHERE id = ?",
            (farmer_id,)
        ).fetchone()
        return dict(row)


def create_farmer_response(data):
    try:
        details = validate_farmer_details(data)
        farmer = create_farmer_record(details)
        return jsonify(farmer), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except sqlite3.OperationalError as exc:
        return jsonify({
            "error": "Database is busy. Please try again.",
            "detail": str(exc)
        }), 503
    except sqlite3.IntegrityError:
        return jsonify({
            "error": "Token conflict occurred. Please try again."
        }), 409


@app.post("/register")
def register_farmer():
    return create_farmer_response(request.get_json(silent=True))


@app.post("/officer/farmers")
@officer_required
def officer_register_farmer():
    return create_farmer_response(request.get_json(silent=True))


@app.get("/farmers/<token>")
def get_farmer(token):
    with closing(get_db()) as conn:
        row = conn.execute(
            "SELECT * FROM farmers WHERE token = ?",
            (token,)
        ).fetchone()

    if row is None:
        return jsonify({"error": "Farmer not found"}), 404

    return jsonify(dict(row))


@app.get("/farmers/<token>/approval-status")
def get_farmer_approval_status(token):
    with closing(get_db()) as conn:
        row = conn.execute("""
            SELECT token, approval_status, status
            FROM farmers WHERE token = ?
        """, (token,)).fetchone()

    if row is None:
        return jsonify({"error": "Farmer not found"}), 404

    return jsonify({
        "token": row["token"],
        "approval_status": row["approval_status"],
        "procurement_status": row["status"]
    })


@app.get("/farmers/<token>/notifications")
def get_farmer_notifications(token):
    with closing(get_db()) as conn:
        farmer = conn.execute(
            "SELECT token FROM farmers WHERE token = ?",
            (token,)
        ).fetchone()
        if farmer is None:
            return jsonify({"error": "Farmer not found"}), 404

        rows = conn.execute("""
            SELECT n.id, n.farmer_token, n.message, n.status, n.reason, n.timestamp,
                   f.grain, f.quantity, f.date
            FROM notifications n
            JOIN farmers f ON f.token = n.farmer_token
            WHERE n.farmer_token = ?
            ORDER BY n.timestamp DESC, n.id DESC
        """, (token,)).fetchall()

    return jsonify([dict(row) for row in rows])


@app.get("/queue/<date>")
def get_queue(date):
    with closing(get_db()) as conn:
        rows = conn.execute("""
            SELECT token, approval_status, status, created_at
            FROM farmers
            WHERE date = ? AND approval_status = 'Accepted' AND status != 'Completed'
            ORDER BY created_at ASC, rowid ASC
        """, (date,)).fetchall()

    result = []
    for position, row in enumerate(rows, start=1):
        item = dict(row)
        item["position"] = position
        item["farmersAhead"] = position - 1
        item["waitingTime"] = (position - 1) * 5
        result.append(item)

    return jsonify(result)


@app.get("/api/officer/farmers")
@app.get("/officer/bookings")
@officer_required
def get_officer_bookings():
    with closing(get_db()) as conn:
        rows = conn.execute("""
            SELECT token, name, mobile, village, grain, quantity, date,
                   created_at, status, approval_status
            FROM farmers
            ORDER BY date ASC, created_at ASC, rowid ASC
        """).fetchall()

    return jsonify([dict(row) for row in rows])


@app.post("/farmers/<token>/status")
@officer_required
def update_farmer_status(token):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "A status update is required"}), 400

    new_status = data.get("status")
    if not isinstance(new_status, str) or new_status not in STATUS_TRANSITIONS:
        return jsonify({"error": "Select a valid farmer status"}), 400

    try:
        with closing(get_db()) as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT status, approval_status, date FROM farmers WHERE token = ?",
                (token,)
            ).fetchone()

            if row is None:
                return jsonify({"error": "Farmer not found"}), 404

            if row["approval_status"] != "Accepted":
                return jsonify({
                    "error": "Procurement can only start after the token is accepted"
                }), 409

            current_status = row["status"]
            if new_status not in STATUS_TRANSITIONS.get(current_status, set()):
                return jsonify({
                    "error": f"Cannot change status from {current_status} to {new_status}"
                }), 409

            if new_status == "In Progress":
                in_progress_token = conn.execute("""
                    SELECT token FROM farmers
                    WHERE date = ? AND approval_status = 'Accepted' AND status = 'In Progress'
                    ORDER BY created_at ASC, rowid ASC
                    LIMIT 1
                """, (row["date"],)).fetchone()
                if in_progress_token and in_progress_token["token"] != token:
                    return jsonify({
                        "error": f"{in_progress_token['token']} is already in progress."
                    }), 409

                first_token = conn.execute("""
                    SELECT token FROM farmers
                    WHERE date = ? AND approval_status = 'Accepted' AND status != 'Completed'
                    ORDER BY created_at ASC, rowid ASC
                    LIMIT 1
                """, (row["date"],)).fetchone()
                if first_token and first_token["token"] != token:
                    return jsonify({
                        "error": f"Process tokens in queue order. {first_token['token']} is next."
                    }), 409

            conn.execute(
                "UPDATE farmers SET status = ? WHERE token = ?",
                (new_status, token)
            )
            conn.commit()

        return jsonify({
            "token": token,
            "status": new_status,
            "approval_status": "Accepted"
        })
    except sqlite3.OperationalError as exc:
        return jsonify({
            "error": "Database is busy. Please try again.",
            "detail": str(exc)
        }), 503


@app.post("/officer/tokens/<token>/approval")
@officer_required
def update_token_approval(token):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "An approval decision is required"}), 400

    new_approval_status = data.get("approval_status")
    if not isinstance(new_approval_status, str) or new_approval_status not in {"Accepted", "Rejected"}:
        return jsonify({"error": "Select Accepted or Rejected"}), 400

    reason = None
    if new_approval_status == "Rejected":
        supplied_reason = data.get("reason")
        if not isinstance(supplied_reason, str) or not supplied_reason.strip():
            return jsonify({"error": "A rejection reason is required"}), 400
        reason = supplied_reason.strip()
        if len(reason) > 500:
            return jsonify({"error": "Rejection reason must be 500 characters or fewer"}), 400

    try:
        timestamp = datetime.now().astimezone().isoformat(timespec="seconds")
        message = f"Your GrainFlow token has been {new_approval_status.lower()}."
        with closing(get_db()) as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT approval_status FROM farmers WHERE token = ?",
                (token,)
            ).fetchone()

            if row is None:
                return jsonify({"error": "Farmer not found"}), 404

            if row["approval_status"] != "Pending":
                return jsonify({
                    "error": "This token has already received an approval decision"
                }), 409

            conn.execute(
                "UPDATE farmers SET approval_status = ? WHERE token = ?",
                (new_approval_status, token)
            )
            conn.execute("""
                INSERT INTO notifications (farmer_token, message, status, reason, timestamp)
                VALUES (?, ?, ?, ?, ?)
            """, (token, message, new_approval_status, reason, timestamp))
            conn.commit()

        return jsonify({
            "token": token,
            "approval_status": new_approval_status,
            "notification": {
                "message": message,
                "reason": reason,
                "timestamp": timestamp
            }
        })
    except sqlite3.OperationalError as exc:
        return jsonify({
            "error": "Database is busy. Please try again.",
            "detail": str(exc)
        }), 503
    except sqlite3.IntegrityError:
        return jsonify({
            "error": "An approval notification already exists for this token"
        }), 409


@app.post("/officer/login")
def officer_login():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Enter your officer username and password"}), 400

    expected_username = (
        os.environ.get("GRAINFLOW_OFFICER_USERNAME", "").strip() or "shreya"
    )
    expected_password = (
        os.environ.get("GRAINFLOW_OFFICER_PASSWORD", "").strip() or "shreya1470"
    )
    username = data.get("username")
    password = data.get("password")

    if not isinstance(username, str) or not isinstance(password, str):
        return jsonify({"error": "Invalid username or password"}), 401

    username_matches = hmac.compare_digest(username, expected_username)
    password_matches = hmac.compare_digest(password, expected_password)
    if not username_matches or not password_matches:
        app.logger.warning(
            "Officer sign-in rejected (username_match=%s, password_match=%s)",
            username_matches,
            password_matches
        )
        return jsonify({"error": "Invalid username or password"}), 401

    session.clear()
    session["officer_authenticated"] = True
    return jsonify({"ok": True})


@app.post("/officer/logout")
@officer_required
def officer_logout():
    session.clear()
    return jsonify({"ok": True})


if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=5000,
        debug=False,
        threaded=False,
        use_reloader=False
    )