#!/usr/bin/env python3
"""Generate the Ed25519 key pair used to sign offline AKI leases.

Keep the private key only on the server (Cloudflare Worker secret).
Embed only the public key in the Python client.
"""
import base64
import sys

try:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
except ImportError:
    print("Missing dependency. Run: py -m pip install cryptography")
    raise SystemExit(1)

private_key = Ed25519PrivateKey.generate()
private_der = private_key.private_bytes(
    encoding=serialization.Encoding.DER,
    format=serialization.PrivateFormat.PKCS8,
    encryption_algorithm=serialization.NoEncryption(),
)
public_der = private_key.public_key().public_bytes(
    encoding=serialization.Encoding.DER,
    format=serialization.PublicFormat.SubjectPublicKeyInfo,
)
private_b64 = base64.b64encode(private_der).decode("ascii")
public_b64 = base64.b64encode(public_der).decode("ascii")

print("PRIVATE KEY (paste into Cloudflare secret LEASE_PRIVATE_KEY_PKCS8_B64; never share):")
print(private_b64)
print()
print("PUBLIC KEY (safe to embed in your Python client):")
print(public_b64)
