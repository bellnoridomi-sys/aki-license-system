#!/usr/bin/env python3
"""Export the existing AKI Render PostgreSQL database into a one-time D1 SQL import.

Run locally only. Never commit migration.sql or customer-reset-codes.csv.
"""
from __future__ import annotations

import csv
import hashlib
import os
import secrets
import sys
from datetime import date, datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:
    print("Missing dependency. Run: py -m pip install psycopg[binary]")
    raise SystemExit(1)

OUT = Path(__file__).resolve().parents[1]
SQL_PATH = OUT / "migration.sql"
RESET_PATH = OUT / "customer-reset-codes.csv"


def sql_value(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, (datetime, date)):
        value = value.isoformat()
    return "'" + str(value).replace("'", "''") + "'"


def source_dsn():
    dsn = os.environ.get("DATABASE_URL", "").strip()
    if not dsn:
        raise RuntimeError("Set DATABASE_URL in this PowerShell session to Render's External Database URL.")
    parsed = urlsplit(dsn)
    query = dict(parse_qsl(parsed.query, keep_blank_values=True))
    query.setdefault("sslmode", "require")
    scheme = "postgresql" if parsed.scheme == "postgres" else parsed.scheme
    if scheme == "postgresql+psycopg":
        scheme = "postgresql"
    return urlunsplit((scheme, parsed.netloc, parsed.path, urlencode(query), parsed.fragment))


def get_rows(conn, table):
    # Table names are constants in this script, never user input.
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT * FROM " + table + " ORDER BY id")
        return cur.fetchall()


def insert_sql(table, columns, row):
    names = ", ".join('"' + name + '"' for name in columns)
    values = ", ".join(sql_value(row.get(name)) for name in columns)
    return "INSERT INTO " + table + " (" + names + ") VALUES (" + values + ");"


def main():
    print("Connecting to Render PostgreSQL using TLS...")
    with psycopg.connect(source_dsn(), row_factory=dict_row) as conn:
        licenses = get_rows(conn, "licenses")
        customers = get_rows(conn, "aki_shop_customers")
        orders = get_rows(conn, "aki_shop_orders")

    reset_rows = []
    customer_sql = []
    for customer in customers:
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        row = dict(customer)
        row["password_hash"] = None  # old Werkzeug scrypt hashes are not verified in Workers Free
        row["reset_token_hash"] = token_hash
        row["reset_expires_at"] = (datetime.now().astimezone() + __import__("datetime").timedelta(days=7)).isoformat()
        row["must_reset"] = 1
        columns = [
            "id", "username", "password_hash", "discord_id", "discord_name",
            "created_at", "reset_token_hash", "reset_expires_at", "must_reset"
        ]
        customer_sql.append(insert_sql("aki_shop_customers", columns, row))
        reset_rows.append((customer["username"], token))

    license_sql = []
    license_columns = [
        "id", "key_hash", "key_hint", "duration_days", "label",
        "created_at", "activated_at", "expires_at", "device_hash",
        "hardware_hash", "revoked_at", "last_verified_at"
    ]
    for license_row in licenses:
        row = dict(license_row)
        row.setdefault("hardware_hash", None)
        row.setdefault("last_verified_at", None)
        license_sql.append(insert_sql("licenses", license_columns, row))

    order_sql = []
    order_columns = [
        "id", "order_code", "customer_id", "duration_days", "amount_vnd",
        "status", "payment_ref", "created_at", "reported_at", "paid_at",
        "license_id", "issued_key", "discord_dm_status"
    ]
    for order in orders:
        order_sql.append(insert_sql("aki_shop_orders", order_columns, order))

    statements = [
        "-- AKI License one-time Render -> Cloudflare D1 migration.",
        "-- Apply schema.sql first. Keep this file private; it contains issued license keys.",
        "DELETE FROM aki_shop_orders;",
        "DELETE FROM aki_shop_customers;",
        "DELETE FROM licenses;",
        *license_sql,
        *customer_sql,
        *order_sql,
        "PRAGMA foreign_key_check;",
    ]
    SQL_PATH.write_text("\n".join(statements) + "\n", encoding="utf-8")

    with RESET_PATH.open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file)
        writer.writerow(["username", "one_time_reset_code", "reset_url_template"])
        for username, token in reset_rows:
            writer.writerow([
                username,
                token,
                "https://YOUR-WORKER.workers.dev/store/reset-password?u="
                + str(username) + "&token=" + token,
            ])

    print("Export complete:")
    print("  licenses: " + str(len(licenses)))
    print("  customers: " + str(len(customers)))
    print("  orders: " + str(len(orders)))
    print("  SQL: " + str(SQL_PATH))
    print("  reset codes: " + str(RESET_PATH))
    print("Legacy customer passwords were intentionally invalidated and replaced with one-time reset codes.")
    print("Do not delete the Render database until Cloudflare import and verification are complete.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("Migration export failed: " + str(exc), file=sys.stderr)
        raise SystemExit(1)
