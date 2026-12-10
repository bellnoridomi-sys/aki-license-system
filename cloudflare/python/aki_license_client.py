"""AKI hybrid online/offline license verification helper.

Python 3.10+. Install: py -m pip install cryptography
Set API_URL and PUBLIC_KEY_B64 in your protected tool.
The helper reuses the existing %APPDATA%/AKI/device.id used by the Render client.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import platform
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API_URL = "https://YOUR-WORKER.workers.dev/api/verify"
PUBLIC_KEY_B64 = "PASTE_AKI_ED25519_PUBLIC_KEY_B64_HERE"
OFFLINE_LEASE_HOURS = 72


def _data_dir() -> Path:
    base = os.getenv("APPDATA") or str(Path.home())
    path = Path(base) / "AKI"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _device_id() -> str:
    path = _data_dir() / "device.id"
    try:
        value = path.read_text(encoding="utf-8").strip()
        if len(value) >= 8:
            return value
    except OSError:
        pass
    import uuid
    value = str(uuid.uuid4())
    path.write_text(value, encoding="utf-8")
    return value


def _windows_machine_guid() -> str:
    if os.name != "nt":
        return platform.node() or platform.machine() or "non-windows-device"
    try:
        import winreg
        with winreg.OpenKey(
            winreg.HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Cryptography"
        ) as key:
            value, _ = winreg.QueryValueEx(key, "MachineGuid")
            return str(value)
    except Exception as exc:
        raise RuntimeError("Cannot read Windows MachineGuid for HWID binding.") from exc


def _hardware_id() -> str:
    # The server stores only a SHA-256 digest of this value.
    raw = "AKI-HWID-V1|" + _windows_machine_guid()
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _b64url_decode(value: str) -> bytes:
    value += "=" * ((4 - len(value) % 4) % 4)
    return base64.urlsafe_b64decode(value.encode("ascii"))


def _verify_signed_lease(token: str) -> dict:
    try:
        from cryptography.hazmat.primitives import serialization
    except ImportError as exc:
        raise RuntimeError("Missing dependency: py -m pip install cryptography") from exc

    parts = token.split(".")
    if len(parts) != 2:
        raise ValueError("Malformed offline lease.")
    payload_part, signature_part = parts
    public_der = base64.b64decode(PUBLIC_KEY_B64, validate=True)
    public_key = serialization.load_der_public_key(public_der)
    public_key.verify(_b64url_decode(signature_part), payload_part.encode("ascii"))
    payload = json.loads(_b64url_decode(payload_part).decode("utf-8"))
    if payload.get("version") != 1:
        raise ValueError("Unsupported offline lease version.")
    return payload


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_time(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _check_lease(token: str, license_key: str, device_id: str, hardware_id: str, cache: dict) -> dict:
    lease = _verify_signed_lease(token)
    normalized_key = re.sub(r"[^A-Z0-9]", "", license_key.strip().upper())
    key_hash = hashlib.sha256(normalized_key.encode("utf-8")).hexdigest()
    if lease.get("key_hash") != key_hash:
        raise ValueError("Offline lease does not match the entered license key.")
    device_hash = hashlib.sha256(device_id.encode("utf-8")).hexdigest()
    hardware_hash = hashlib.sha256(hardware_id.encode("utf-8")).hexdigest()

    if lease.get("device_hash") != device_hash:
        raise ValueError("This license belongs to another device.")
    if lease.get("hardware_hash") and lease.get("hardware_hash") != hardware_hash:
        raise ValueError("HWID does not match this device.")

    now = _utc_now()
    offline_until = _parse_time(lease["offline_until"])
    if now >= offline_until:
        raise ValueError("Offline lease expired. Connect to the internet to verify again.")

    expiry = lease.get("license_expires_at")
    if expiry and now >= _parse_time(expiry):
        raise ValueError("License key has expired.")

    # Best-effort clock rollback detection. Fully tamper-proof offline time is not possible.
    last_seen = cache.get("last_seen_utc")
    if last_seen:
        previous = _parse_time(last_seen)
        if now < previous.replace(microsecond=0):
            raise ValueError("System clock moved backwards. Connect online to re-verify.")

    cache["last_seen_utc"] = now.isoformat()
    cache["lease_token"] = token
    return lease


def _read_cache() -> dict:
    try:
        return json.loads((_data_dir() / "license.lease.json").read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return {}


def _write_cache(cache: dict) -> None:
    path = _data_dir() / "license.lease.json"
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(cache, separators=(",", ":")), encoding="utf-8")
    os.replace(temp, path)


def _read_or_prompt_key() -> str:
    path = _data_dir() / "license.key"
    try:
        key = path.read_text(encoding="utf-8").strip()
    except OSError:
        key = ""
    if not key:
        key = input("Enter AKI License Key: ").strip()
    if not key:
        raise ValueError("License key is required.")
    return key


def verify_aki_license() -> bool:
    key = _read_or_prompt_key()
    device_id = _device_id()
    hardware_id = _hardware_id()
    cache = _read_cache()
    payload = json.dumps({
        "key": key,
        "device_id": device_id,
        "hardware_id": hardware_id,
    }).encode("utf-8")
    request = urllib.request.Request(
        API_URL,
        data=payload,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            result = json.loads(response.read().decode("utf-8"))

        if result.get("valid") is not True:
            # Definitive API rejection (revoked, wrong device, expired): never use fallback lease.
            raise ValueError(result.get("message", "License verification failed."))

        lease_token = result.get("lease_token")
        if not lease_token:
            raise RuntimeError("API verified the key but did not return a signed offline lease.")
        lease = _check_lease(lease_token, key, device_id, hardware_id, cache)
        cache["last_seen_utc"] = _utc_now().isoformat()
        _write_cache(cache)
        (_data_dir() / "license.key").write_text(key, encoding="utf-8")
        print("[AKI] Online license verified.")
        print("[AKI] Expires:", "Vĩnh viễn" if lease.get("permanent") else (lease.get("license_expires_at") or "Unknown"))
        return True

    except urllib.error.HTTPError as exc:
        # 4xx responses are definitive key/device/expiry denials. 5xx may be transient.
        if 400 <= exc.code < 500 and exc.code not in (408, 425, 429):
            try:
                message = json.loads(exc.read().decode("utf-8")).get("message", "License verification failed.")
            except Exception:
                message = "License verification failed."
            raise ValueError(message) from exc
        network_error = True
    except (urllib.error.URLError, TimeoutError, OSError):
        network_error = True
    except (ValueError, RuntimeError):
        raise

    if network_error:
        token = cache.get("lease_token")
        if not token:
            raise RuntimeError("AKI API is unreachable and no offline lease is stored.")
        lease = _check_lease(token, key, device_id, hardware_id, cache)
        _write_cache(cache)
        print("[AKI] API unavailable; verified using the signed offline lease.")
        print("[AKI] Offline access ends:", lease["offline_until"])
        return True


def aki_license_guard() -> None:
    try:
        verify_aki_license()
    except Exception as exc:
        print("[AKI] " + str(exc))
        raise SystemExit(1)


if __name__ == "__main__":
    aki_license_guard()
