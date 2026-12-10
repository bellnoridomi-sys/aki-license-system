const enc = new TextEncoder();
const DAY = 86400000;
const PLANS = {
  "7d": { days: 7, price: 5000, name: "7 ngày" },
  "10d": { days: 10, price: 20000, name: "10 ngày" },
  "forever": { days: 0, price: 80000, name: "Vĩnh viễn" }
};

function nowIso() { return new Date().toISOString(); }
function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function money(value) { return new Intl.NumberFormat("vi-VN").format(Number(value || 0)) + "đ"; }
function hex(bytes) { return Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join(""); }
function randomBytes(size) { return crypto.getRandomValues(new Uint8Array(size)); }
function randomHex(size) { return hex(randomBytes(size)).toUpperCase(); }
function b64(bytes) {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
}
function b64url(bytes) { return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function fromB64(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, function (c) { return c.charCodeAt(0); });
}
async function sha(value) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(String(value)))));
}
function normalizeKey(value) { return String(value || "").trim().toUpperCase(); }
function makeKey() {
  return "AKI-" + randomHex(5) + "-" + randomHex(5);
}
function safeEqual(a, b) {
  const x = enc.encode(String(a == null ? "" : a));
  const y = enc.encode(String(b == null ? "" : b));
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
function html(body, status, extra) {
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
  });
  if (extra) Object.keys(extra).forEach(function (key) { headers.set(key, extra[key]); });
  return new Response(body, { status: status || 200, headers: headers });
}
function redirect(path, cookie) {
  const headers = new Headers({ Location: path, "Cache-Control": "no-store" });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers: headers });
}
function cookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const prefix = name + "=";
  for (const part of raw.split(";")) {
    const value = part.trim();
    if (value.startsWith(prefix)) return value.slice(prefix.length);
  }
  return "";
}
async function signSession(payload, env) {
  if (!env.SESSION_SECRET || String(env.SESSION_SECRET).length < 32) {
    throw new Error("SESSION_SECRET is not configured.");
  }
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return body + "." + b64url(new Uint8Array(sig));
}
async function getSession(request, env) {
  const token = cookie(request, "aki_session");
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  try {
    const key = await crypto.subtle.importKey(
      "raw", enc.encode(env.SESSION_SECRET || ""),
      { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
    );
    const valid = await crypto.subtle.verify("HMAC", key, fromB64(parts[1]), enc.encode(parts[0]));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64(parts[0])));
    if (!payload.exp || Date.now() >= payload.exp) return null;
    return payload;
  } catch (error) { return null; }
}
async function sessionCookie(payload, env) {
  const token = await signSession(Object.assign({}, payload, {
    exp: Date.now() + 12 * 60 * 60 * 1000,
    csrf: b64url(randomBytes(24))
  }), env);
  return "aki_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200";
}
function clearCookie() {
  return "aki_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
}
function layout(title, inner, session, note) {
  const admin = session && session.role === "admin";
  const customer = session && session.role === "customer";
  let links = "";
  if (admin) {
    links = '<a href="/admin">License</a><a href="/admin/orders">Đơn hàng</a><a href="/admin/customers">Khách hàng</a>' +
      '<form method="post" action="/admin/logout" class="inline"><input type="hidden" name="_csrf" value="' + esc(session.csrf) + '">' +
      '<button class="nav-button">Đăng xuất</button></form>';
  } else {
    links = '<a href="/store">Cửa hàng</a>';
    if (customer) {
      links += '<a href="/store/orders">Đơn của tôi</a><a href="/store/account">Tài khoản</a>' +
        '<form method="post" action="/store/logout" class="inline"><input type="hidden" name="_csrf" value="' + esc(session.csrf) + '">' +
        '<button class="nav-button">Đăng xuất</button></form>';
    } else {
      links += '<a href="/store/login">Đăng nhập</a><a class="nav-cta" href="/store/register">Tạo tài khoản</a>';
    }
  }
  return '<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="theme-color" content="#08090b"><title>' + esc(title) + ' · AKI DEV</title><style>' +
    ':root{color-scheme:dark;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:#08090b;color:#f5f5f3}' +
    '*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 50% -20%,rgba(255,255,255,.12),transparent 42%),linear-gradient(140deg,#070809,#0b0c0e 55%,#070809);color:#f5f5f3}' +
    'a{color:inherit;text-decoration:none}button,input,select{font:inherit}button,a{-webkit-tap-highlight-color:transparent}' +
    '.shell{width:min(1120px,calc(100% - 32px));margin:auto;padding:26px 0 60px}' +
    '.nav{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:13px 16px;margin-bottom:30px;border:1px solid rgba(255,255,255,.13);border-radius:18px;background:rgba(255,255,255,.055);backdrop-filter:blur(18px)}' +
    '.brand{font-weight:850;letter-spacing:.15em}.brand small{display:block;margin-top:4px;color:#85868b;font-size:9px;font-weight:600;letter-spacing:.2em}' +
    '.navlinks{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}.navlinks a,.nav-button{border:1px solid transparent;border-radius:999px;padding:9px 13px;background:transparent;color:#bfc0c4;font-size:12px;cursor:pointer}' +
    '.navlinks a:hover,.nav-button:hover{border-color:rgba(255,255,255,.15);background:rgba(255,255,255,.08);color:#fff}.navlinks .nav-cta{background:#f2f2ee;color:#090a0b;font-weight:750}.inline{display:inline}' +
    '.hero{padding:34px 0 20px}.eyebrow{font-size:10px;letter-spacing:.22em;color:#92949a;text-transform:uppercase}.hero h1{font-size:clamp(34px,6vw,62px);line-height:1.02;letter-spacing:-.06em;margin:12px 0}.muted{color:#a4a5aa;line-height:1.7;font-size:13px}' +
    '.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:24px 0}.card,.panel{border:1px solid rgba(255,255,255,.12);border-radius:22px;background:linear-gradient(145deg,rgba(255,255,255,.09),rgba(255,255,255,.025));backdrop-filter:blur(18px);box-shadow:0 22px 56px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.08)}' +
    '.card{padding:22px;transition:transform .25s ease,border-color .25s ease}.card:hover{transform:translateY(-3px);border-color:rgba(255,255,255,.25)}.card h3{font-size:14px;color:#c8c9cc;margin:0 0 12px}.price{font-size:34px;font-weight:800;letter-spacing:-.05em;margin:5px 0 14px}' +
    '.panel{max-width:900px;margin:25px auto;padding:clamp(18px,4vw,30px)}.panel h1{font-size:clamp(24px,4vw,34px);letter-spacing:-.045em;margin:4px 0 8px}.field{display:grid;gap:7px;margin:14px 0}.field label{font-size:12px;color:#c1c2c5}.field input,.field select{width:100%;padding:13px 14px;border:1px solid rgba(255,255,255,.14);border-radius:13px;background:rgba(0,0,0,.28);color:#fff;outline:none}' +
    '.field input:focus,.field select:focus{border-color:rgba(255,255,255,.5);box-shadow:0 0 0 3px rgba(255,255,255,.06)}.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:42px;padding:10px 16px;border:1px solid rgba(255,255,255,.17);border-radius:999px;background:rgba(255,255,255,.08);color:#fff;font-size:12px;font-weight:700;cursor:pointer;transition:transform .2s ease,background .2s ease}' +
    '.btn:hover{transform:translateY(-1px);background:rgba(255,255,255,.14)}.btn.primary{background:#f1f1ed;color:#101113;border-color:#f1f1ed}.btn.danger{border-color:rgba(255,110,110,.35);color:#ffbdbd}' +
    '.table-wrap{overflow:auto;border:1px solid rgba(255,255,255,.1);border-radius:16px;margin-top:16px}table{width:100%;border-collapse:collapse;min-width:620px}th,td{text-align:left;padding:13px 12px;border-bottom:1px solid rgba(255,255,255,.07);font-size:12px;vertical-align:middle}th{color:#96989e;font-weight:650}td{color:#dedfe2}' +
    '.pill{display:inline-block;padding:5px 9px;border:1px solid rgba(255,255,255,.14);border-radius:999px;color:#cfd0d3;font-size:10px;white-space:nowrap}.pill.good{color:#b5edc6;border-color:rgba(120,220,150,.3)}.pill.wait{color:#efd69a;border-color:rgba(230,190,100,.3)}.pill.bad{color:#ffb3b3;border-color:rgba(255,100,100,.3)}' +
    '.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:20px 0}.stat{padding:14px;border:1px solid rgba(255,255,255,.1);border-radius:15px;background:rgba(255,255,255,.04)}.stat strong{display:block;font-size:25px}.stat span{display:block;color:#92949a;font-size:10px;margin-top:5px}' +
    '.key{padding:15px;border:1px solid rgba(255,255,255,.17);border-radius:14px;background:rgba(0,0,0,.3);font:600 14px/1.6 ui-monospace,monospace;overflow-wrap:anywhere;margin:14px 0}.qr{padding:20px;text-align:center;border:1px dashed rgba(255,255,255,.22);border-radius:18px;background:rgba(0,0,0,.18);margin:20px 0}.flash{padding:12px 14px;border:1px solid rgba(255,255,255,.13);border-radius:13px;margin:12px 0;background:rgba(255,255,255,.06);color:#d9dadd;font-size:13px}.actions{display:flex;gap:7px;flex-wrap:wrap}.footer{padding:30px 0 0;text-align:center;color:#66686e;font-size:10px;letter-spacing:.12em}' +
    '@media(max-width:760px){.nav{align-items:flex-start;flex-direction:column}.navlinks{justify-content:flex-start}.grid{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.shell{width:calc(100% - 24px);padding-top:12px}.hero{padding-top:22px}.panel{padding:18px}}' +
    '@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;transition:none!important;animation:none!important}}' +
    '</style></head><body><div class="shell"><nav class="nav"><a class="brand" href="' + (admin ? "/admin" : "/store") + '">AKI DEV<small>LICENSE SYSTEM</small></a>' +
    '<div class="navlinks">' + links + '</div></nav>' + (note ? '<div class="flash">' + esc(note) + '</div>' : "") + inner +
    '<footer class="footer">AKI DEV · LICENSE MANAGEMENT</footer></div></body></html>';
}
function field(label, name, type, extra) {
  return '<div class="field"><label for="' + esc(name) + '">' + esc(label) + '</label><input id="' + esc(name) + '" name="' + esc(name) + '" type="' + (type || "text") + '" ' + (extra || "") + '></div>';
}
function csrf(session) { return '<input type="hidden" name="_csrf" value="' + esc(session && session.csrf) + '">'; }
async function formWithCsrf(request, session) {
  if (!session || !session.csrf) return null;
  const form = await request.formData();
  return safeEqual(form.get("_csrf"), session.csrf) ? form : null;
}
async function passwordHash(password) {
  const salt = randomBytes(16);
  const material = await crypto.subtle.importKey("raw", enc.encode(password), { name: "PBKDF2" }, false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256" },
    material, 256
  );
  return "pbkdf2_sha256$100000$" + b64url(salt) + "$" + b64url(new Uint8Array(bits));
}
async function passwordVerify(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > 100000) return false;
  try {
    const salt = fromB64(parts[2]);
    const expected = fromB64(parts[3]);
    const material = await crypto.subtle.importKey("raw", enc.encode(password), { name: "PBKDF2" }, false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: salt, iterations: iterations, hash: "SHA-256" },
      material, expected.length * 8
    );
    return safeEqual(b64url(new Uint8Array(bits)), parts[3]);
  } catch (error) { return false; }
}
async function adminFor(request, env) {
  const session = await getSession(request, env);
  return session && session.role === "admin" ? session : null;
}
async function customerFor(request, env) {
  const session = await getSession(request, env);
  if (!session || session.role !== "customer") return null;
  const customer = await env.DB.prepare(
    "SELECT id, username, must_reset FROM aki_shop_customers WHERE id = ?"
  ).bind(session.sub).first();
  if (!customer || Number(customer.must_reset)) return null;
  return Object.assign({}, session, { customer: customer });
}
async function createLease(item, deviceHash, hardwareHash, env, now) {
  if (!env.LEASE_PRIVATE_KEY_PKCS8_B64) return null;
  const configured = Number(env.OFFLINE_LEASE_HOURS || 72);
  const hours = Math.min(72, Math.max(1, Number.isFinite(configured) ? configured : 72));
  let offlineUntil = now.getTime() + hours * 3600000;
  if (item.expires_at) offlineUntil = Math.min(offlineUntil, Date.parse(item.expires_at));
  const payload = {
    version: 1,
    license_id: Number(item.id),
    key_hash: item.key_hash,
    device_hash: deviceHash,
    hardware_hash: hardwareHash || null,
    issued_at: now.toISOString(),
    offline_until: new Date(offlineUntil).toISOString(),
    license_expires_at: item.expires_at || null,
    duration_days: Number(item.duration_days),
    permanent: Number(item.duration_days) === 0
  };
  const payloadPart = b64url(enc.encode(JSON.stringify(payload)));
  const privateKey = await crypto.subtle.importKey(
    "pkcs8", fromB64(env.LEASE_PRIVATE_KEY_PKCS8_B64),
    { name: "Ed25519" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" }, privateKey, enc.encode(payloadPart)
  );
  return payloadPart + "." + b64url(new Uint8Array(signature));
}
async function verifyLicense(request, env) {
  let data;
  try { data = await request.json(); }
  catch (error) { return json({ valid: false, message: "Invalid JSON request." }, 400); }

  const key = data && data.key;
  const device = data && data.device_id;
  const hardware = data && data.hardware_id;
  if (typeof key !== "string" || typeof device !== "string" ||
      (hardware != null && typeof hardware !== "string")) {
    return json({ valid: false, message: "License key or device ID is invalid." }, 400);
  }
  const normalized = normalizeKey(key);
  if (normalized.length < 12 || normalized.length > 80 ||
      device.trim().length < 8 || device.trim().length > 256 ||
      (hardware && (hardware.trim().length < 8 || hardware.trim().length > 256))) {
    return json({ valid: false, message: "License key or device ID is invalid." }, 400);
  }

  const keyHash = await sha(normalized);
  let item = await env.DB.prepare("SELECT * FROM licenses WHERE key_hash = ? LIMIT 1").bind(keyHash).first();
  if (!item) return json({ valid: false, message: "License key không tồn tại." }, 404);
  if (item.revoked_at) return json({ valid: false, message: "License key đã bị thu hồi." }, 403);

  const now = new Date();
  const deviceHash = await sha(device.trim());
  const hardwareHash = hardware ? await sha(hardware.trim()) : null;

  if (!item.activated_at && !hardwareHash) {
    return json({ valid: false, message: "Bản AKI Tool cần cập nhật HWID trước khi kích hoạt key mới." }, 400);
  }

  if (!item.activated_at) {
    const expiry = Number(item.duration_days) === 0
      ? null : new Date(now.getTime() + Number(item.duration_days) * DAY).toISOString();
    await env.DB.prepare(
      "UPDATE licenses SET activated_at = ?, expires_at = ?, device_hash = ?, hardware_hash = ?, last_verified_at = ? WHERE id = ? AND activated_at IS NULL AND revoked_at IS NULL"
    ).bind(now.toISOString(), expiry, deviceHash, hardwareHash, now.toISOString(), item.id).run();
    item = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(item.id).first();
  }

  if (!item.device_hash) {
    await env.DB.prepare("UPDATE licenses SET device_hash = ?, hardware_hash = COALESCE(hardware_hash, ?) WHERE id = ? AND device_hash IS NULL")
      .bind(deviceHash, hardwareHash, item.id).run();
    item = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(item.id).first();
  }

  if (item.device_hash && !safeEqual(item.device_hash, deviceHash)) {
    if (item.hardware_hash && hardwareHash && safeEqual(item.hardware_hash, hardwareHash)) {
      await env.DB.prepare("UPDATE licenses SET device_hash = ? WHERE id = ? AND hardware_hash = ?")
        .bind(deviceHash, item.id, hardwareHash).run();
      item = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(item.id).first();
    } else {
      return json({ valid: false, message: "License key đã được kích hoạt trên thiết bị khác." }, 403);
    }
  }
  if (!item.device_hash || !safeEqual(item.device_hash, deviceHash)) {
    return json({ valid: false, message: "License key đã được kích hoạt trên thiết bị khác." }, 403);
  }
  if (item.hardware_hash) {
    if (!hardwareHash || !safeEqual(item.hardware_hash, hardwareHash)) {
      return json({ valid: false, message: "HWID không khớp hoặc client chưa hỗ trợ HWID." }, 403);
    }
  } else if (hardwareHash) {
    await env.DB.prepare(
      "UPDATE licenses SET hardware_hash = ? WHERE id = ? AND hardware_hash IS NULL"
    ).bind(hardwareHash, item.id).run();
    item = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(item.id).first();
    if (!safeEqual(item.hardware_hash || "", hardwareHash)) {
      return json({ valid: false, message: "HWID không khớp với thiết bị đã đăng ký." }, 403);
    }
  }

  if (Number(item.duration_days) !== 0) {
    const expiry = item.expires_at ? Date.parse(item.expires_at) : NaN;
    if (!Number.isFinite(expiry) || now.getTime() >= expiry) {
      return json({ valid: false, message: "License key đã hết hạn." }, 403);
    }
  }

  await env.DB.prepare("UPDATE licenses SET last_verified_at = ? WHERE id = ?")
    .bind(now.toISOString(), item.id).run();

  const expiryTime = item.expires_at ? Date.parse(item.expires_at) : null;
  const daysLeft = expiryTime === null ? null : Math.max(0, Math.ceil((expiryTime - now.getTime()) / DAY));
  let leaseToken = null;
  try {
    leaseToken = await createLease(item, deviceHash, item.hardware_hash || hardwareHash, env, now);
  } catch (error) {
    console.error("AKI lease signer error:", error);
    return json({ valid: false, message: "Không thể tạo offline lease. Kiểm tra cấu hình chữ ký Ed25519." }, 503);
  }
  return json({
    valid: true,
    message: "License verified.",
    status: "active",
    duration_days: Number(item.duration_days),
    expires_at: item.expires_at || null,
    days_remaining: daysLeft,
    permanent: Number(item.duration_days) === 0,
    lease_token: leaseToken
  });
}

async function adminLogin(request, env) {
  if (request.method === "GET") {
    const body = '<section class="panel"><div class="eyebrow">PRIVATE ACCESS</div><h1>AKI Admin</h1>' +
      '<p class="muted">Đăng nhập để quản lý license và duyệt đơn hàng.</p><form method="post" action="/admin/login">' +
      field("Tên quản trị", "username", "text", 'autocomplete="username" required') +
      field("Mật khẩu", "password", "password", 'autocomplete="current-password" required') +
      '<button class="btn primary" type="submit">Đăng nhập</button></form></section>';
    return html(layout("Admin login", body));
  }
  const form = await request.formData();
  const user = String(form.get("username") || "");
  const password = String(form.get("password") || "");
  if (!env.AKI_ADMIN_USERNAME || !env.AKI_ADMIN_PASSWORD ||
      !safeEqual(user, env.AKI_ADMIN_USERNAME) || !safeEqual(password, env.AKI_ADMIN_PASSWORD)) {
    const body = '<section class="panel"><h1>Không thể đăng nhập</h1><p class="muted">Tên quản trị hoặc mật khẩu không đúng.</p><a class="btn" href="/admin/login">Thử lại</a></section>';
    return html(layout("Admin login", body), 401);
  }
  return redirect("/admin", await sessionCookie({ role: "admin", sub: "admin" }, env));
}
async function adminDashboard(env, session, url) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const query = q
    ? env.DB.prepare("SELECT * FROM licenses WHERE key_hint LIKE ? OR label LIKE ? ORDER BY created_at DESC LIMIT 120").bind("%" + q + "%", "%" + q + "%")
    : env.DB.prepare("SELECT * FROM licenses ORDER BY created_at DESC LIMIT 120");
  const result = await query.all();
  const counts = await env.DB.prepare(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN activated_at IS NULL AND revoked_at IS NULL THEN 1 ELSE 0 END) AS unused, SUM(CASE WHEN revoked_at IS NOT NULL THEN 1 ELSE 0 END) AS revoked FROM licenses"
  ).first();
  const activeResult = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM licenses WHERE activated_at IS NOT NULL AND revoked_at IS NULL AND (duration_days = 0 OR julianday(expires_at) > julianday(?))"
  ).bind(nowIso()).first();

  const rows = (result.results || []).map(function (item) {
    let state = "Chưa kích hoạt";
    let css = "wait";
    if (item.revoked_at) { state = "Đã thu hồi"; css = "bad"; }
    else if (item.activated_at && (Number(item.duration_days) === 0 || (item.expires_at && Date.parse(item.expires_at) > Date.now()))) {
      state = "Đang hoạt động"; css = "good";
    } else if (item.activated_at) { state = "Hết hạn"; css = "bad"; }
    const duration = Number(item.duration_days) === 0 ? "Vĩnh viễn" : Number(item.duration_days) + " ngày";
    let actions = "—";
    if (item.revoked_at) {
      actions = '<div class="actions"><form method="post" action="/admin/keys/' + item.id + '/restore">' + csrf(session) +
        '<button class="btn" type="submit">Khôi phục key</button></form></div>';
    } else {
      actions = '<div class="actions"><form method="post" action="/admin/keys/' + item.id + '/revoke">' + csrf(session) +
        '<button class="btn danger" type="submit">Thu hồi</button></form>';
      if (item.device_hash || item.hardware_hash) {
        actions += '<form method="post" action="/admin/keys/' + item.id + '/reset-device">' + csrf(session) +
          '<button class="btn" type="submit">Reset máy</button></form>';
      }
      if (Number(item.duration_days) !== 0) {
        actions += '<form method="post" action="/admin/keys/' + item.id + '/extend" class="actions">' + csrf(session) +
          '<input name="days" type="number" min="1" max="3650" value="30" aria-label="Số ngày" style="width:76px;padding:8px;border-radius:10px;background:#111;color:#fff;border:1px solid #333">' +
          '<button class="btn" type="submit">Gia hạn</button></form>';
      }
      actions += '</div>';
    }
    return "<tr><td>" + item.id + "</td><td>" + esc(item.key_hint) + "</td><td>" + esc(item.label || "—") +
      "</td><td>" + duration + "</td><td><span class=\"pill " + css + "\">" + state + "</span></td><td>" +
      esc(item.expires_at || "Chưa kích hoạt") + "</td><td>" + actions + "</td></tr>";
  }).join("");

  const body = '<section class="hero"><div class="eyebrow">LICENSE CONTROL</div><h1>AKI License Manager</h1>' +
    '<p class="muted">Tạo key, khóa thiết bị, theo dõi thời hạn và duyệt đơn mua.</p></section>' +
    '<div class="stats"><div class="stat"><strong>' + Number(counts.total || 0) + '</strong><span>Tổng license</span></div>' +
    '<div class="stat"><strong>' + Number(activeResult.n || 0) + '</strong><span>Đang hoạt động</span></div>' +
    '<div class="stat"><strong>' + Number(counts.unused || 0) + '</strong><span>Chưa kích hoạt</span></div>' +
    '<div class="stat"><strong>' + Number(counts.revoked || 0) + '</strong><span>Đã thu hồi</span></div></div>' +
    '<section class="panel"><div class="eyebrow">CREATE KEY</div><h1>Cấp license mới</h1><form method="post" action="/admin/keys/create">' + csrf(session) +
    '<div class="field"><label for="plan">Thời hạn</label><select name="plan" id="plan">' +
    '<option value="7">7 ngày</option><option value="10">10 ngày</option><option value="30" selected>30 ngày</option>' +
    '<option value="permanent">Vĩnh viễn</option><option value="custom">Tùy chỉnh</option></select></div>' +
    field("Số ngày tùy chỉnh (1–3650)", "custom_days", "number", 'min="1" max="3650"') +
    field("Nhãn / ghi chú", "label", "text", 'maxlength="120"') +
    '<button class="btn primary" type="submit">Tạo license</button></form></section>' +
    '<section class="panel"><div class="eyebrow">LICENSE DATABASE</div><h1>Danh sách license</h1>' +
    '<form method="get" action="/admin" class="actions"><input style="max-width:320px;flex:1;padding:12px;border-radius:12px;background:#111;color:#fff;border:1px solid #333" name="q" value="' + esc(q) + '" placeholder="Tìm theo hint hoặc nhãn">' +
    '<button class="btn" type="submit">Tìm kiếm</button></form><div class="table-wrap"><table><thead><tr><th>ID</th><th>Key hint</th><th>Nhãn</th><th>Thời hạn</th><th>Trạng thái</th><th>Hết hạn</th><th></th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="7">Chưa có license.</td></tr>') + '</tbody></table></div></section>';
  return html(layout("License Manager", body, session));
}
async function createLicense(request, env, session) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>', session), 403);
  const plan = String(form.get("plan") || "30");
  let days = plan === "permanent" ? 0 : Number(plan);
  if (plan === "custom") days = Number(form.get("custom_days") || 0);
  if (!Number.isInteger(days) || days < 0 || days > 3650 || (days === 0 && plan !== "permanent")) {
    return html(layout("Thời hạn không hợp lệ", '<section class="panel"><h1>Thời hạn không hợp lệ</h1><a class="btn" href="/admin">Quay lại</a></section>', session), 400);
  }
  const key = makeKey();
  await env.DB.prepare(
    "INSERT INTO licenses (key_hash, key_hint, duration_days, label, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(await sha(normalizeKey(key)), key.slice(-4), days, String(form.get("label") || "").trim().slice(0, 120), nowIso()).run();
  const body = '<section class="panel"><div class="eyebrow">LICENSE CREATED</div><h1>Đã tạo key</h1>' +
    '<p class="muted">Key chỉ hiện đầy đủ ở lần này. Hãy sao chép và gửi cho khách an toàn.</p>' +
    '<div class="key" id="new-key">' + esc(key) + '</div>' +
    '<button class="btn primary" type="button" onclick="navigator.clipboard.writeText(document.getElementById(\'new-key\').innerText).then(()=>this.innerText=\'Đã copy\')">Copy key</button>' +
    '<p class="muted">Thời hạn: ' + (days === 0 ? "Vĩnh viễn" : days + " ngày từ lần kích hoạt đầu tiên") + '.</p><a class="btn" href="/admin">Về License Manager</a></section>';
  return html(layout("Key đã tạo", body, session));
}
async function revokeLicense(request, env, session, id) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>', session), 403);
  await env.DB.prepare("UPDATE licenses SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(nowIso(), id).run();
  return redirect("/admin");
}
async function restoreLicense(request, env, session, id) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>', session), 403);
  await env.DB.prepare("UPDATE licenses SET revoked_at = NULL WHERE id = ? AND revoked_at IS NOT NULL").bind(id).run();
  return redirect("/admin");
}
async function resetLicenseDevice(request, env, session, id) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>', session), 403);
  await env.DB.prepare("UPDATE licenses SET device_hash = NULL, hardware_hash = NULL WHERE id = ? AND revoked_at IS NULL").bind(id).run();
  return redirect("/admin");
}
async function extendLicense(request, env, session, id) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>', session), 403);
  const days = Number(form.get("days") || 0);
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    return html(layout("Thời hạn không hợp lệ", '<section class="panel"><h1>Nhập số ngày từ 1 đến 3650.</h1><a class="btn" href="/admin">Quay lại</a></section>', session), 400);
  }
  const item = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(id).first();
  if (!item || item.revoked_at || Number(item.duration_days) === 0) return redirect("/admin");
  if (!item.activated_at) {
    const totalDays = Math.min(3650, Number(item.duration_days) + days);
    await env.DB.prepare("UPDATE licenses SET duration_days = ? WHERE id = ? AND activated_at IS NULL AND revoked_at IS NULL")
      .bind(totalDays, id).run();
  } else {
    const previousExpiry = item.expires_at ? Date.parse(item.expires_at) : NaN;
    const base = Number.isFinite(previousExpiry) && previousExpiry > Date.now() ? previousExpiry : Date.now();
    const nextExpiry = new Date(base + days * DAY).toISOString();
    await env.DB.prepare("UPDATE licenses SET expires_at = ? WHERE id = ? AND revoked_at IS NULL")
      .bind(nextExpiry, id).run();
  }
  return redirect("/admin");
}
async function adminOrders(env, session) {
  const result = await env.DB.prepare(
    "SELECT o.*, c.username FROM aki_shop_orders o LEFT JOIN aki_shop_customers c ON c.id = o.customer_id ORDER BY o.created_at DESC LIMIT 200"
  ).all();
  const labels = { pending: "Chưa báo chuyển", reported: "Khách báo đã chuyển", processing: "Đang xử lý", paid: "Đã cấp key", rejected: "Đã từ chối" };
  const rows = (result.results || []).map(function (order) {
    const badge = order.status === "paid" ? "good" : order.status === "rejected" ? "bad" : "wait";
    let actions;
    if (order.status === "pending" || order.status === "reported") {
      actions = '<form method="post" action="/admin/orders/' + order.id + '/action" class="actions">' + csrf(session) +
        '<button class="btn primary" name="action" value="approve">Xác nhận + cấp key</button>' +
        '<button class="btn danger" name="action" value="reject">Từ chối</button></form>';
    } else if (order.status === "paid") actions = '<span class="muted">Key đã lưu trong tài khoản khách</span>';
    else actions = '<span class="muted">Không có thao tác</span>';
    return "<tr><td>" + esc(order.order_code) + "<br><small>" + esc(order.created_at) + "</small></td><td>" +
      esc(order.username || order.customer_id) + "</td><td>" + (Number(order.duration_days) === 0 ? "Vĩnh viễn" : Number(order.duration_days) + " ngày") +
      "</td><td>" + money(order.amount_vnd) + "</td><td><span class=\"pill " + badge + "\">" + esc(labels[order.status] || order.status) +
      "</span></td><td>" + esc(order.payment_ref || "—") + "</td><td>" + actions + "</td></tr>";
  }).join("");
  const body = '<section class="hero"><div class="eyebrow">PAYMENT REVIEW</div><h1>Duyệt đơn hàng</h1>' +
    '<p class="muted">Kiểm tra tiền đã vào ví ZaloPay trước khi xác nhận. Key sẽ được lưu vào tài khoản khách.</p></section>' +
    '<section class="panel"><div class="table-wrap"><table><thead><tr><th>Đơn</th><th>Khách</th><th>Gói</th><th>Tiền</th><th>Trạng thái</th><th>Mã giao dịch</th><th>Thao tác</th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="7">Chưa có đơn hàng.</td></tr>') + '</tbody></table></div></section>';
  return html(layout("Duyệt đơn", body, session));
}
async function adminOrderAction(request, env, session, id) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>', session), 403);
  const order = await env.DB.prepare("SELECT * FROM aki_shop_orders WHERE id = ?").bind(id).first();
  if (!order) return html(layout("Không tìm thấy đơn", '<section class="panel"><h1>Đơn không tồn tại</h1></section>', session), 404);
  if (order.status === "paid" || order.status === "rejected") return redirect("/admin/orders");
  const action = String(form.get("action") || "");
  if (action === "reject") {
    await env.DB.prepare("UPDATE aki_shop_orders SET status = 'rejected' WHERE id = ? AND status IN ('pending','reported')").bind(id).run();
    return redirect("/admin/orders");
  }
  if (action !== "approve") return html(layout("Thao tác không hợp lệ", '<section class="panel"><h1>Thao tác không hợp lệ</h1></section>', session), 400);

  const claim = await env.DB.prepare("UPDATE aki_shop_orders SET status = 'processing' WHERE id = ? AND status IN ('pending','reported')").bind(id).run();
  if (!claim.meta || !claim.meta.changes) return redirect("/admin/orders");
  const key = makeKey();
  try {
    const inserted = await env.DB.prepare(
      "INSERT INTO licenses (key_hash, key_hint, duration_days, label, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(await sha(normalizeKey(key)), key.slice(-4), Number(order.duration_days), "SALE-" + order.order_code, nowIso()).run();
    await env.DB.prepare(
      "UPDATE aki_shop_orders SET status = 'paid', license_id = ?, issued_key = ?, paid_at = ? WHERE id = ? AND status = 'processing'"
    ).bind(inserted.meta.last_row_id, key, nowIso(), id).run();
  } catch (error) {
    console.error("AKI order approval failed:", error);
    await env.DB.prepare("UPDATE aki_shop_orders SET status = 'reported' WHERE id = ? AND status = 'processing'").bind(id).run();
    return html(layout("Không thể duyệt đơn", '<section class="panel"><h1>Không thể tạo key</h1><p class="muted">Hãy thử lại và kiểm tra log Worker.</p><a class="btn" href="/admin/orders">Quay lại</a></section>', session), 500);
  }
  return redirect("/admin/orders");
}
async function adminCustomers(env, session) {
  const result = await env.DB.prepare("SELECT id, username, discord_id, created_at, must_reset FROM aki_shop_customers ORDER BY created_at DESC").all();
  const rows = (result.results || []).map(function (c) {
    const resetForm = '<form method="post" action="/admin/customers/' + c.id + '/reset">' + csrf(session) +
      '<button class="btn" type="submit">Tạo link reset</button></form>';
    return "<tr><td>" + c.id + "</td><td>" + esc(c.username) + "</td><td>" + esc(c.discord_id || "—") +
      "</td><td>" + esc(c.created_at) + '</td><td><span class="pill ' + (Number(c.must_reset) ? "wait" : "good") + '">' +
      (Number(c.must_reset) ? "Cần đặt lại mật khẩu" : "Hoạt động") + "</span></td><td>" + resetForm + "</td></tr>";
  }).join("");
  const body = '<section class="hero"><div class="eyebrow">CUSTOMERS</div><h1>Tài khoản khách</h1><p class="muted">Có thể tạo lại link reset dùng một lần cho khách. Đơn và license cũ vẫn được giữ.</p></section>' +
    '<section class="panel"><div class="table-wrap"><table><thead><tr><th>ID</th><th>Tên tài khoản</th><th>Discord</th><th>Ngày tạo</th><th>Trạng thái</th><th></th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="6">Chưa có tài khoản.</td></tr>') + '</tbody></table></div></section>';
  return html(layout("Khách hàng", body, session));
}
async function issueCustomerReset(request, env, session, id, origin) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>', session), 403);
  const customer = await env.DB.prepare("SELECT id, username FROM aki_shop_customers WHERE id = ?").bind(id).first();
  if (!customer) return html(layout("Không tìm thấy khách", '<section class="panel"><h1>Tài khoản không tồn tại.</h1></section>', session), 404);
  const token = b64url(randomBytes(32));
  const expires = new Date(Date.now() + 7 * DAY).toISOString();
  await env.DB.prepare(
    "UPDATE aki_shop_customers SET password_hash = NULL, must_reset = 1, reset_token_hash = ?, reset_expires_at = ? WHERE id = ?"
  ).bind(await sha(token), expires, id).run();
  const link = origin + "/store/reset-password?u=" + encodeURIComponent(customer.username) + "&token=" + encodeURIComponent(token);
  const body = '<section class="panel"><div class="eyebrow">ACCOUNT RECOVERY</div><h1>Đã tạo link reset</h1>' +
    '<p class="muted">Gửi riêng link này cho ' + esc(customer.username) + '. Link chỉ dùng một lần và hết hạn sau 7 ngày.</p>' +
    '<div class="key" id="reset-link">' + esc(link) + '</div>' +
    '<button class="btn primary" type="button" onclick="navigator.clipboard.writeText(document.getElementById(\'reset-link\').innerText).then(()=>this.innerText=\'Đã copy\')">Copy link</button>' +
    '<p style="margin-top:20px"><a class="btn" href="/admin/customers">Về khách hàng</a></p></section>';
  return html(layout("Link reset đã tạo", body, session));
}
async function storeHome(env, session) {
  const cards = Object.keys(PLANS).map(function (code) {
    const p = PLANS[code];
    return '<article class="card"><div class="eyebrow">AKI LICENSE</div><h3>' + esc(p.name) + '</h3><div class="price">' + money(p.price) + '</div>' +
      '<p class="muted">' + (p.days === 0 ? "Sử dụng vĩnh viễn" : "Thời hạn " + p.days + " ngày từ lần kích hoạt đầu tiên") + '</p>' +
      '<form method="post" action="/store/create-order">' + csrf(session) + '<input type="hidden" name="plan" value="' + code + '">' +
      '<button class="btn primary" type="submit">Mua gói này</button></form></article>';
  }).join("");
  const body = '<section class="hero"><div class="eyebrow">AKI DEV · LICENSE STORE</div><h1>Chọn license.<br>Nhận key sau khi duyệt.</h1>' +
    '<p class="muted">Chọn gói, thanh toán QR ZaloPay và gửi xác nhận. Sau khi AKI kiểm tra giao dịch, key sẽ xuất hiện trong tài khoản.</p></section>' +
    '<div class="grid">' + cards + '</div><p class="muted">License khóa theo thiết bị khi kích hoạt. Khi API tạm gián đoạn, bản tool hỗ trợ signed offline lease tối đa 72 giờ.</p>';
  return html(layout("Cửa hàng", body, session));
}
async function storeRegister(request, env) {
  if (request.method === "GET") {
    const body = '<section class="panel"><div class="eyebrow">NEW CUSTOMER</div><h1>Tạo tài khoản AKI</h1>' +
      '<p class="muted">Tài khoản dùng để lưu đơn hàng và key đã mua.</p><form method="post" action="/store/register">' +
      field("Tên tài khoản", "username", "text", 'minlength="3" maxlength="32" autocomplete="username" required') +
      field("Mật khẩu (tối thiểu 8 ký tự)", "password", "password", 'minlength="8" autocomplete="new-password" required') +
      '<button class="btn primary" type="submit">Tạo tài khoản</button></form></section>';
    return html(layout("Tạo tài khoản", body));
  }
  const form = await request.formData();
  const username = String(form.get("username") || "").trim();
  const password = String(form.get("password") || "");
  if (!/^[A-Za-z0-9_]{3,32}$/.test(username) || password.length < 8 || password.length > 128) {
    return html(layout("Thông tin không hợp lệ", '<section class="panel"><h1>Thông tin không hợp lệ</h1><a class="btn" href="/store/register">Thử lại</a></section>'), 400);
  }
  const exists = await env.DB.prepare("SELECT id FROM aki_shop_customers WHERE username = ? COLLATE NOCASE").bind(username).first();
  if (exists) return html(layout("Tên đã tồn tại", '<section class="panel"><h1>Tên tài khoản đã được sử dụng</h1><a class="btn" href="/store/register">Thử tên khác</a></section>'), 409);
  const result = await env.DB.prepare(
    "INSERT INTO aki_shop_customers (username, password_hash, created_at, must_reset) VALUES (?, ?, ?, 0)"
  ).bind(username, await passwordHash(password), nowIso()).run();
  return redirect("/store", await sessionCookie({ role: "customer", sub: result.meta.last_row_id }, env));
}
async function storeLogin(request, env) {
  if (request.method === "GET") {
    const body = '<section class="panel"><div class="eyebrow">WELCOME BACK</div><h1>Đăng nhập</h1><form method="post" action="/store/login">' +
      field("Tên tài khoản", "username", "text", 'autocomplete="username" required') +
      field("Mật khẩu", "password", "password", 'autocomplete="current-password" required') +
      '<button class="btn primary" type="submit">Đăng nhập</button></form><p class="muted">Tài khoản cũ chuyển từ Render cần dùng mã đặt lại mật khẩu một lần do AKI cung cấp.</p></section>';
    return html(layout("Đăng nhập", body));
  }
  const form = await request.formData();
  const username = String(form.get("username") || "").trim();
  const password = String(form.get("password") || "");
  const customer = await env.DB.prepare("SELECT * FROM aki_shop_customers WHERE username = ? COLLATE NOCASE").bind(username).first();
  if (customer && Number(customer.must_reset)) {
    return html(layout("Cần đặt lại mật khẩu", '<section class="panel"><h1>Tài khoản cần đặt lại mật khẩu</h1><p class="muted">Đơn hàng và license vẫn được giữ. Dùng mã reset một lần do AKI cung cấp.</p></section>'), 403);
  }
  if (!customer || !(await passwordVerify(password, customer.password_hash))) {
    return html(layout("Đăng nhập thất bại", '<section class="panel"><h1>Tên tài khoản hoặc mật khẩu không đúng</h1><a class="btn" href="/store/login">Thử lại</a></section>'), 401);
  }
  return redirect("/store", await sessionCookie({ role: "customer", sub: customer.id }, env));
}
async function storeResetPassword(request, env, url) {
  if (request.method === "GET") {
    const username = url.searchParams.get("u") || "";
    const token = url.searchParams.get("token") || "";
    const body = '<section class="panel"><div class="eyebrow">ACCOUNT RECOVERY</div><h1>Đặt lại mật khẩu</h1>' +
      '<p class="muted">Mã reset chỉ dùng một lần và hết hạn sau 7 ngày.</p><form method="post" action="/store/reset-password">' +
      '<div class="field"><label for="username">Tên tài khoản</label><input id="username" name="username" value="' + esc(username) + '" autocomplete="username" required></div>' +
      '<div class="field"><label for="token">Mã reset</label><input id="token" name="token" value="' + esc(token) + '" autocomplete="off" required></div>' +
      field("Mật khẩu mới", "password", "password", 'minlength="8" autocomplete="new-password" required') +
      '<button class="btn primary" type="submit">Lưu mật khẩu mới</button></form></section>';
    return html(layout("Đặt lại mật khẩu", body));
  }
  const form = await request.formData();
  const username = String(form.get("username") || "").trim();
  const token = String(form.get("token") || "").trim();
  const password = String(form.get("password") || "");
  if (!token || password.length < 8 || password.length > 128) {
    return html(layout("Thông tin không hợp lệ", '<section class="panel"><h1>Mã reset hoặc mật khẩu không hợp lệ</h1></section>'), 400);
  }
  const customer = await env.DB.prepare("SELECT id, reset_token_hash, reset_expires_at, must_reset FROM aki_shop_customers WHERE username = ? COLLATE NOCASE").bind(username).first();
  if (!customer || !Number(customer.must_reset) || !customer.reset_token_hash ||
      !customer.reset_expires_at || Date.parse(customer.reset_expires_at) <= Date.now() ||
      !safeEqual(customer.reset_token_hash, await sha(token))) {
    return html(layout("Mã reset không hợp lệ", '<section class="panel"><h1>Mã reset đã dùng hoặc không hợp lệ</h1><p class="muted">Liên hệ AKI để được cấp mã mới.</p></section>'), 403);
  }
  await env.DB.prepare(
    "UPDATE aki_shop_customers SET password_hash = ?, reset_token_hash = NULL, reset_expires_at = NULL, must_reset = 0 WHERE id = ? AND must_reset = 1"
  ).bind(await passwordHash(password), customer.id).run();
  return redirect("/store/account", await sessionCookie({ role: "customer", sub: customer.id }, env));
}
async function getCustomer(session, env) {
  if (!session || session.role !== "customer") return null;
  return env.DB.prepare("SELECT * FROM aki_shop_customers WHERE id = ? AND must_reset = 0").bind(session.sub).first();
}
async function storeCreateOrder(request, env, session) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Phiên không hợp lệ", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>'), 403);
  const customer = await getCustomer(session, env);
  if (!customer) return redirect("/store/login");
  const plan = PLANS[String(form.get("plan") || "")];
  if (!plan) return html(layout("Gói không hợp lệ", '<section class="panel"><h1>Gói license không hợp lệ</h1></section>', session), 400);
  const code = "AKI" + randomHex(4);
  const result = await env.DB.prepare(
    "INSERT INTO aki_shop_orders (order_code, customer_id, duration_days, amount_vnd, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)"
  ).bind(code, customer.id, plan.days, plan.price, nowIso()).run();
  return redirect("/store/orders/" + result.meta.last_row_id);
}
async function storeOrders(env, session) {
  const customer = await getCustomer(session, env);
  if (!customer) return redirect("/store/login");
  const result = await env.DB.prepare("SELECT * FROM aki_shop_orders WHERE customer_id = ? ORDER BY created_at DESC").bind(customer.id).all();
  const labels = { pending: "Chưa báo chuyển khoản", reported: "Chờ admin xác nhận", processing: "Đang xử lý", paid: "Đã cấp key", rejected: "Đã từ chối" };
  const rows = (result.results || []).map(function (order) {
    return "<tr><td>" + esc(order.order_code) + "</td><td>" + (Number(order.duration_days) === 0 ? "Vĩnh viễn" : Number(order.duration_days) + " ngày") +
      "</td><td>" + money(order.amount_vnd) + "</td><td>" + esc(labels[order.status] || order.status) +
      '</td><td><a class="btn" href="/store/orders/' + order.id + '">Chi tiết</a></td></tr>';
  }).join("");
  const body = '<section class="panel"><div class="eyebrow">YOUR PURCHASES</div><h1>Đơn hàng của tôi</h1><div class="table-wrap"><table>' +
    '<thead><tr><th>Mã đơn</th><th>Gói</th><th>Giá</th><th>Trạng thái</th><th></th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="5">Chưa có đơn hàng.</td></tr>') + '</tbody></table></div></section>';
  return html(layout("Đơn hàng", body, session));
}
async function storeOrderDetail(env, session, id) {
  const customer = await getCustomer(session, env);
  if (!customer) return redirect("/store/login");
  const order = await env.DB.prepare("SELECT * FROM aki_shop_orders WHERE id = ? AND customer_id = ?").bind(id, customer.id).first();
  if (!order) return html(layout("Không tìm thấy đơn", '<section class="panel"><h1>Đơn hàng không tồn tại</h1></section>', session), 404);
  const labels = { pending: "Chưa báo chuyển khoản", reported: "Chờ admin xác nhận", processing: "Đang xử lý", paid: "Đã thanh toán · Đã cấp key", rejected: "Đơn bị từ chối" };
  const qrPage = env.PAYMENT_QR_PAGE_URL || "https://ibb.co/Ps7bJrJ8";
  const qrImage = env.PAYMENT_QR_IMAGE_URL ? '<img src="' + esc(env.PAYMENT_QR_IMAGE_URL) + '" alt="QR ZaloPay" style="display:block;width:min(100%,300px);height:auto;margin:0 auto 14px;border-radius:14px;background:#fff;padding:8px">' : "";
  let details = "";
  if (order.status === "paid" && order.issued_key) {
    details = '<h3>License key của bro</h3><div class="key" id="aki-key">' + esc(order.issued_key) + '</div>' +
      '<button class="btn primary" type="button" onclick="navigator.clipboard.writeText(document.getElementById(\'aki-key\').innerText).then(()=>this.innerText=\'Đã copy\')">Copy key</button>' +
      '<p class="muted">Thời hạn: ' + (Number(order.duration_days) === 0 ? "Vĩnh viễn" : Number(order.duration_days) + " ngày") + ' từ lần kích hoạt đầu tiên.</p>';
  } else if (order.status === "rejected") {
    details = '<p class="muted">Đơn này đã bị từ chối. Liên hệ AKI DEV nếu cần kiểm tra lại.</p>';
  } else if (order.status === "processing") {
    details = '<p class="muted">Đơn đang được xử lý. Vui lòng không gửi lại yêu cầu thanh toán.</p>';
  } else {
    details = '<div class="qr">' + qrImage + '<p class="muted">Quét mã QR ZaloPay và nhập đúng nội dung chuyển khoản bên dưới.</p>' +
      '<a class="btn primary" href="' + esc(qrPage) + '" target="_blank" rel="noopener noreferrer">Mở ảnh QR thanh toán</a></div>' +
      '<div class="field"><label>Số tiền cần chuyển</label><input readonly value="' + money(order.amount_vnd) + '"></div>' +
      '<div class="field"><label>Nội dung chuyển khoản</label><input readonly id="aki-memo" value="' + esc(order.order_code) + '"></div>' +
      '<button class="btn" type="button" onclick="navigator.clipboard.writeText(document.getElementById(\'aki-memo\').value).then(()=>this.innerText=\'Đã copy\')">Copy nội dung</button>';
    if (order.status === "pending") {
      details += '<form method="post" action="/store/orders/' + order.id + '/report">' + csrf(session) +
        field("Mã giao dịch / ghi chú (không bắt buộc)", "payment_ref", "text", 'maxlength="120"') +
        '<button class="btn primary" type="submit">Tôi đã chuyển khoản</button></form>';
    } else details += '<p class="muted">Đã gửi thông báo thanh toán. Đơn đang chờ kiểm tra.</p>';
  }
  const body = '<section class="panel"><div class="eyebrow">ORDER ' + esc(order.order_code) + '</div><h1>' +
    (Number(order.duration_days) === 0 ? "Vĩnh viễn" : Number(order.duration_days) + " ngày") + " · " + money(order.amount_vnd) +
    '</h1><p class="muted">Trạng thái: ' + esc(labels[order.status] || order.status) + '</p>' + details +
    '<p style="margin-top:20px"><a class="btn" href="/store/orders">Quay lại đơn hàng</a></p></section>';
  return html(layout("Chi tiết đơn hàng", body, session));
}
async function storeReport(request, env, session, id) {
  const form = await formWithCsrf(request, session);
  if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>', session), 403);
  const customer = await getCustomer(session, env);
  if (!customer) return redirect("/store/login");
  const reference = String(form.get("payment_ref") || "").trim().slice(0, 120) || null;
  await env.DB.prepare(
    "UPDATE aki_shop_orders SET payment_ref = ?, status = 'reported', reported_at = ? WHERE id = ? AND customer_id = ? AND status = 'pending'"
  ).bind(reference, nowIso(), id, customer.id).run();
  return redirect("/store/orders/" + id);
}
async function storeAccount(env, session) {
  const customer = await getCustomer(session, env);
  if (!customer) return redirect("/store/login");
  const result = await env.DB.prepare("SELECT * FROM aki_shop_orders WHERE customer_id = ? AND status = 'paid' ORDER BY paid_at DESC").bind(customer.id).all();
  const rows = (result.results || []).map(function (order) {
    return '<article class="card"><h3>' + (Number(order.duration_days) === 0 ? "Vĩnh viễn" : Number(order.duration_days) + " ngày") +
      '</h3><p class="muted">Đơn ' + esc(order.order_code) + ' · ' + money(order.amount_vnd) + '</p><div class="key" id="key-' +
      order.id + '">' + esc(order.issued_key || "") + '</div><button class="btn primary" type="button" onclick="navigator.clipboard.writeText(document.getElementById(\'key-' +
      order.id + '\').innerText).then(()=>this.innerText=\'Đã copy\')">Copy key</button></article>';
  }).join("");
  const body = '<section class="panel"><div class="eyebrow">MY AKI ACCOUNT</div><h1>' + esc(customer.username) + '</h1>' +
    '<p class="muted">License đã mua được lưu ở đây sau khi admin xác nhận thanh toán.</p><h2>License của tôi</h2><div class="grid">' +
    (rows || '<p class="muted">Chưa có license nào.</p>') + '</div><a class="btn" href="/store/orders">Xem đơn hàng</a></section>';
  return html(layout("Tài khoản", body, session));
}
async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const session = await getSession(request, env);

  if (path === "/healthz" && method === "GET") {
    await env.DB.prepare("SELECT 1 AS ready").first();
    return json({ ok: true, service: "aki-license-worker", database: "d1", ready: true });
  }
  if (path === "/api/verify" && method === "POST") return verifyLicense(request, env);
  if (path === "/") return redirect("/store");

  if (path === "/admin/login") return adminLogin(request, env);
  if (path === "/admin/logout" && method === "POST") {
    const admin = await adminFor(request, env);
    const form = admin ? await formWithCsrf(request, admin) : null;
    if (!form) return html(layout("Lỗi bảo mật", '<section class="panel"><h1>Phiên không hợp lệ</h1></section>'), 403);
    return redirect("/admin/login", clearCookie());
  }
  if (path === "/admin" && method === "GET") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return adminDashboard(env, admin, url);
  }
  if (path === "/admin/keys/create" && method === "POST") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return createLicense(request, env, admin);
  }
  let match = path.match(/^\/admin\/keys\/(\d+)\/revoke$/);
  if (match && method === "POST") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return revokeLicense(request, env, admin, Number(match[1]));
  }
  match = path.match(/^\\/admin\\/keys\\/(\\d+)\\/restore$/);
  if (match && method === "POST") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return restoreLicense(request, env, admin, Number(match[1]));
  }
  match = path.match(/^\/admin\/keys\/(\d+)\/reset-device$/);
  if (match && method === "POST") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return resetLicenseDevice(request, env, admin, Number(match[1]));
  }
  match = path.match(/^\/admin\/keys\/(\d+)\/extend$/);
  if (match && method === "POST") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return extendLicense(request, env, admin, Number(match[1]));
  }
  if (path === "/admin/orders" && method === "GET") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return adminOrders(env, admin);
  }
  match = path.match(/^\/admin\/orders\/(\d+)\/action$/);
  if (match && method === "POST") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return adminOrderAction(request, env, admin, Number(match[1]));
  }
  if (path === "/admin/customers" && method === "GET") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return adminCustomers(env, admin);
  }
  match = path.match(/^\/admin\/customers\/(\d+)\/reset$/);
  if (match && method === "POST") {
    const admin = await adminFor(request, env);
    if (!admin) return redirect("/admin/login");
    return issueCustomerReset(request, env, admin, Number(match[1]), url.origin);
  }

  if (path === "/store" && method === "GET") return storeHome(env, session);
  if (path === "/store/register") return storeRegister(request, env);
  if (path === "/store/login") return storeLogin(request, env);
  if (path === "/store/reset-password") return storeResetPassword(request, env, url);
  if (path === "/store/logout" && method === "POST") {
    const customer = await customerFor(request, env);
    const form = customer ? await formWithCsrf(request, customer) : null;
    if (!form) return redirect("/store/login");
    return redirect("/store", clearCookie());
  }
  if (path === "/store/create-order" && method === "POST") {
    if (!session || session.role !== "customer") return redirect("/store/login");
    return storeCreateOrder(request, env, session);
  }
  if (path === "/store/orders" && method === "GET") {
    if (!session || session.role !== "customer") return redirect("/store/login");
    return storeOrders(env, session);
  }
  if (path === "/store/account" && method === "GET") {
    if (!session || session.role !== "customer") return redirect("/store/login");
    return storeAccount(env, session);
  }
  match = path.match(/^\/store\/orders\/(\d+)$/);
  if (match && method === "GET") return storeOrderDetail(env, session, Number(match[1]));
  match = path.match(/^\/store\/orders\/(\d+)\/report$/);
  if (match && method === "POST") return storeReport(request, env, session, Number(match[1]));

  return html(layout("Không tìm thấy", '<section class="panel"><h1>404 · Không tìm thấy trang</h1><a class="btn" href="/">Về trang chính</a></section>', session), 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      console.error("AKI Worker error:", error && error.name ? error.name : "Error", error && error.message ? error.message : String(error), error && error.stack ? error.stack : "");
      const path = new URL(request.url).pathname;
      if (path.startsWith("/api/") || (request.headers.get("Accept") || "").includes("application/json")) {
        return json({ ok: false, valid: false, message: "AKI License API is temporarily unavailable." }, 500);
      }
      return html(layout("Lỗi hệ thống", '<section class="panel"><h1>AKI License đang gặp lỗi</h1><p class="muted">Vui lòng thử lại sau.</p></section>'), 500);
    }
  }
};
