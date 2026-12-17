const CATEGORIES = ["Kelas 1","Kelas 2","Kelas 3","Mahasiswa","Alumni","Magang","Staf/Pengurus"];
const COOKIE = "amp_session";
const SESSION_SECONDS = 60 * 60 * 24 * 7;

const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: { "content-type":"application/json; charset=utf-8", "cache-control":"no-store", ...headers }
});
const fail = (message, status=400) => json({ error: message }, status);
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const clean = (s, max) => typeof s === "string" ? s.trim().slice(0,max) : "";
const cookieValue = (request, name) => {
  const raw = request.headers.get("Cookie") || "";
  const part = raw.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));
  return part ? decodeURIComponent(part.slice(name.length+1)) : null;
};
const setCookie = (token, maxAge=SESSION_SECONDS) =>
  `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

async function hashPassword(password, saltHex) {
  const salt = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2", salt, iterations:210000, hash:"SHA-256"}, key, 256);
  return `${bytesToHex(salt)}:${bytesToHex(new Uint8Array(bits))}`;
}
function bytesToHex(bytes){ return [...bytes].map(b=>b.toString(16).padStart(2,"0")).join(""); }
function hexToBytes(hex){ return new Uint8Array((hex.match(/.{1,2}/g)||[]).map(x=>parseInt(x,16))); }
async function verifyPassword(password, stored) {
  const [salt, expected] = (stored||"").split(":");
  if(!salt || !expected) return false;
  const actual = (await hashPassword(password,salt)).split(":")[1];
  return constantTimeEqual(actual, expected);
}
function constantTimeEqual(a,b){
  if(a.length!==b.length) return false;
  let n=0; for(let i=0;i<a.length;i++) n |= a.charCodeAt(i)^b.charCodeAt(i);
  return n===0;
}
async function createSession(env, user) {
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256(token);
  await env.DB.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind("session:"+tokenHash, JSON.stringify({userId:user.id, role:user.role, expires:Date.now()+SESSION_SECONDS*1000})).run();
  return token;
}
async function sha256(value){
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}
async function getSession(request, env) {
  const token = cookieValue(request, COOKIE);
  if(!token) return null;
  const key = "session:"+await sha256(token);
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  if(!row) return null;
  let session; try { session=JSON.parse(row.value); } catch { return null; }
  if(session.expires < Date.now()) {
    await env.DB.prepare("DELETE FROM settings WHERE key=?").bind(key).run();
    return null;
  }
  const user = await env.DB.prepare("SELECT id,name,username,role,account_status FROM users WHERE id=?").bind(session.userId).first();
  if(!user || user.account_status!=="active" || user.role!==session.role) return null;
  return user;
}
async function requireRole(request, env, role) {
  const user = await getSession(request,env);
  return user && (role==="any" || user.role===role) ? user : null;
}
async function log(env, adminId, action, messageId=null, details=null) {
  await env.DB.prepare("INSERT INTO admin_logs(id,admin_id,action,message_id,details) VALUES(?,?,?,?,?)")
    .bind(id(),adminId,action,messageId,details).run();
}
async function body(request) {
  try { return await request.json(); } catch { return null; }
}
function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if(!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}
async function verifyTurnstile(token, env, ip) {
  if(!env.TURNSTILE_SECRET_KEY) return true;
  if(!token) return false;
  const form = new FormData();
  form.append("secret",env.TURNSTILE_SECRET_KEY);
  form.append("response",token);
  if(ip) form.append("remoteip",ip);
  const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:form});
  const data = await result.json();
  return !!data.success;
}
async function limitSubmission(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const secret = env.RATE_HASH_SECRET || env.SETUP_TOKEN || "local-development-only";
  const fingerprint = await sha256(secret+":"+ip);
  const window = Math.floor(Date.now()/3600000);
  const row = await env.DB.prepare("SELECT window_start,count FROM submission_limits WHERE ip_hash=?").bind(fingerprint).first();
  if(row && row.window_start===window && row.count>=8) return false;
  await env.DB.prepare(`INSERT INTO submission_limits(ip_hash,window_start,count) VALUES(?,?,1)
    ON CONFLICT(ip_hash) DO UPDATE SET window_start=excluded.window_start,
    count=CASE WHEN submission_limits.window_start=excluded.window_start THEN submission_limits.count+1 ELSE 1 END`)
    .bind(fingerprint,window).run();
  return true;
}

async function api(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if(method==="GET" && path==="/api/health") return json({ok:true,service:"anonymous-message-portal"});
  if(method==="GET" && path==="/api/recipients") {
    const rows = await env.DB.prepare("SELECT id,name FROM users WHERE role='recipient' AND account_status='active' ORDER BY name").all();
    return json({recipients:rows.results||[]});
  }

  if(path==="/api/setup/admin" && method==="POST") {
    if(!env.SETUP_TOKEN) return fail("Initial setup is disabled. Configure SETUP_TOKEN first.",503);
    const data=await body(request);
    if(!data || !constantTimeEqual(String(data.setupToken||""),String(env.SETUP_TOKEN))) return fail("Invalid setup token.",403);
    const exists=await env.DB.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").first();
    if(exists) return fail("An administrator already exists.",409);
    const username=clean(data.username,60).toLowerCase();
    const name=clean(data.name,100);
    const password=String(data.password||"");
    if(!/^[a-z0-9._-]{3,60}$/.test(username) || name.length<2 || password.length<12) return fail("Use a valid username, name, and password of at least 12 characters.");
    const userId=id();
    await env.DB.prepare("INSERT INTO users(id,name,username,password_hash,role) VALUES(?,?,?,?, 'admin')")
      .bind(userId,name,username,await hashPassword(password)).run();
    await env.DB.prepare("DELETE FROM settings WHERE key='setup:unused'").run();
    return json({ok:true,message:"Administrator created. You can now sign in."},201);
  }

  if(path==="/api/login" && method==="POST") {
    if(!sameOrigin(request)) return fail("Invalid request origin.",403);
    const data=await body(request);
    const username=clean(data?.username,60).toLowerCase();
    const password=String(data?.password||"");
    const user=await env.DB.prepare("SELECT * FROM users WHERE username=? AND account_status='active'").bind(username).first();
    if(!user || !(await verifyPassword(password,user.password_hash))) return fail("Username or password is incorrect.",401);
    const token=await createSession(env,user);
    return json({ok:true,user:{id:user.id,name:user.name,role:user.role}},200,{ "set-cookie":setCookie(token) });
  }
  if(path==="/api/logout" && method==="POST") {
    const token=cookieValue(request,COOKIE);
    if(token) await env.DB.prepare("DELETE FROM settings WHERE key=?").bind("session:"+await sha256(token)).run();
    return json({ok:true},200,{"set-cookie":clearCookie()});
  }
  if(path==="/api/me" && method==="GET") {
    const user=await getSession(request,env);
    return user ? json({user:{id:user.id,name:user.name,role:user.role}}) : fail("Not signed in.",401);
  }

  if(path==="/api/messages" && method==="POST") {
    if(!sameOrigin(request)) return fail("Invalid request origin.",403);
    const data=await body(request);
    const recipientId=clean(data?.recipientId,80);
    const senderName=clean(data?.senderName,100);
    const category=clean(data?.category,40);
    const content=typeof data?.content==="string" ? data.content.trim() : "";
    if(senderName.length<2 || !CATEGORIES.includes(category) || content.length<2 || content.length>5000 || !recipientId)
      return fail("Please complete all fields. Messages must be 2–5,000 characters.");
    if(!(await verifyTurnstile(data?.turnstileToken,env,request.headers.get("CF-Connecting-IP")))) return fail("Spam verification failed.",403);
    if(!(await limitSubmission(request,env))) return fail("Too many submissions. Please try again later.",429);
    const recipient=await env.DB.prepare("SELECT id FROM users WHERE id=? AND role='recipient' AND account_status='active'").bind(recipientId).first();
    if(!recipient) return fail("Please choose an available recipient.");
    await env.DB.prepare("INSERT INTO messages(id,sender_name,sender_category,recipient_id,message_content) VALUES(?,?,?,?,?)")
      .bind(id(),senderName,category,recipientId,content).run();
    // Deliberately return no message ID, moderation state, sender data, or recipient delivery information.
    return json({ok:true,message:"Your message has been received. Thank you."},201);
  }

  if(path==="/api/inbox" && method==="GET") {
    const user=await requireRole(request,env,"recipient");
    if(!user) return fail("Not authorized.",401);
    const rows=await env.DB.prepare(`SELECT id,message_content,released_at FROM messages
      WHERE recipient_id=? AND message_status='released' ORDER BY released_at DESC LIMIT 200`).bind(user.id).all();
    return json({messages:rows.results||[]});
  }

  if(path==="/api/admin/summary" && method==="GET") {
    const admin=await requireRole(request,env,"admin"); if(!admin) return fail("Not authorized.",401);
    const total=await env.DB.prepare("SELECT COUNT(*) AS n FROM messages").first();
    const byCategory=await env.DB.prepare(`SELECT sender_category,
      COUNT(*) AS total,
      SUM(CASE WHEN message_status='pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN message_status='released' THEN 1 ELSE 0 END) AS released
      FROM messages GROUP BY sender_category`).all();
    return json({total:total.n,byCategory:byCategory.results||[]});
  }
  if(path==="/api/admin/messages" && method==="GET") {
    const admin=await requireRole(request,env,"admin"); if(!admin) return fail("Not authorized.",401);
    const status=url.searchParams.get("status");
    const category=url.searchParams.get("category");
    const search=clean(url.searchParams.get("q")||"",100);
    if(!["pending","released","trash","all"].includes(status||"pending")) return fail("Invalid status.");
    let sql=`SELECT m.id,m.sender_name,m.sender_category,m.recipient_id,m.message_content,m.message_status,m.submitted_at,m.released_at,m.deleted_at,u.name AS recipient_name
      FROM messages m JOIN users u ON u.id=m.recipient_id WHERE 1=1`;
    const args=[];
    if(status && status!=="all"){sql+=" AND m.message_status=?";args.push(status);}
    if(category && CATEGORIES.includes(category)){sql+=" AND m.sender_category=?";args.push(category);}
    if(search){sql+=" AND (m.sender_name LIKE ? OR m.message_content LIKE ? OR u.name LIKE ?)";args.push("%"+search+"%","%"+search+"%","%"+search+"%");}
    sql+=" ORDER BY m.submitted_at DESC LIMIT 500";
    const rows=await env.DB.prepare(sql).bind(...args).all();
    return json({messages:rows.results||[]});
  }
  if(path==="/api/admin/release-all" && method==="POST") {
    const admin=await requireRole(request,env,"admin"); if(!admin) return fail("Not authorized.",401);
    const data=await body(request); if(data?.confirm!=="RELEASE_ALL") return fail("Confirmation required.");
    const batchId=id();
    await env.DB.batch([
      env.DB.prepare(`UPDATE messages SET message_status='released',released_at=?,released_by=?
        WHERE message_status='pending'`).bind(now(),admin.id),
      env.DB.prepare("INSERT INTO admin_logs(id,admin_id,action,details) VALUES(?,?,?,?)")
        .bind(batchId,admin.id,"release_all","Released all pending messages")
    ]);
    return json({ok:true});
  }
  const actionMatch=path.match(/^\/api\/admin\/messages\/([a-f0-9-]+)\/(release|hold|trash|restore|permanent-delete)$/i);
  if(actionMatch && method==="POST") {
    const admin=await requireRole(request,env,"admin"); if(!admin) return fail("Not authorized.",401);
    const [,messageId,action]=actionMatch;
    const row=await env.DB.prepare("SELECT id,message_status FROM messages WHERE id=?").bind(messageId).first();
    if(!row) return fail("Message not found.",404);
    let status=row.message_status, sql="", logAction=action;
    if(action==="release" && status==="pending") {status="released";sql="UPDATE messages SET message_status='released',released_at=?,released_by=? WHERE id=? AND message_status='pending'";}
    else if(action==="hold" && status==="pending") {sql="UPDATE messages SET message_status='pending' WHERE id=? AND message_status='pending'";}
    else if(action==="trash" && status!=="trash") {status="trash";sql="UPDATE messages SET message_status='trash',deleted_at=? WHERE id=?";}
    else if(action==="restore" && status==="trash") {status="pending";sql="UPDATE messages SET message_status='pending',deleted_at=NULL,released_at=NULL,released_by=NULL WHERE id=? AND message_status='trash'";}
    else if(action==="permanent-delete" && status==="trash") {sql="DELETE FROM messages WHERE id=? AND message_status='trash'";}
    else return fail("This action is not valid for the current message state.",409);
    if(action==="release") await env.DB.prepare(sql).bind(now(),admin.id,messageId).run();
    else if(action==="trash") await env.DB.prepare(sql).bind(now(),messageId).run();
    else await env.DB.prepare(sql).bind(messageId).run();
    await log(env,admin.id,logAction,messageId);
    return json({ok:true});
  }
  if(path==="/api/admin/recipients" && method==="GET") {
    const admin=await requireRole(request,env,"admin"); if(!admin) return fail("Not authorized.",401);
    const rows=await env.DB.prepare(`SELECT u.id,u.name,u.username,u.account_status,
      (SELECT COUNT(*) FROM messages m WHERE m.recipient_id=u.id AND m.message_status='released') AS released_count
      FROM users u WHERE u.role='recipient' ORDER BY u.name`).all();
    return json({recipients:rows.results||[]});
  }
  if(path==="/api/admin/recipients" && method==="POST") {
    const admin=await requireRole(request,env,"admin"); if(!admin) return fail("Not authorized.",401);
    const data=await body(request), name=clean(data?.name,100), username=clean(data?.username,60).toLowerCase(), password=String(data?.password||"");
    if(name.length<2 || !/^[a-z0-9._-]{3,60}$/.test(username) || password.length<12) return fail("Enter a name, valid username, and password of at least 12 characters.");
    const userId=id();
    try {
      await env.DB.prepare("INSERT INTO users(id,name,username,password_hash,role) VALUES(?,?,?,?, 'recipient')")
        .bind(userId,name,username,await hashPassword(password)).run();
    } catch { return fail("That username may already be in use.",409); }
    await log(env,admin.id,"recipient_created",null,username);
    return json({ok:true},201);
  }
  const recipientMatch=path.match(/^\/api\/admin\/recipients\/([a-f0-9-]+)$/i);
  if(recipientMatch && method==="PATCH") {
    const admin=await requireRole(request,env,"admin"); if(!admin) return fail("Not authorized.",401);
    const data=await body(request), target=recipientMatch[1];
    const status=data?.active===false?"inactive":"active";
    const name=clean(data?.name,100);
    if(name.length<2) return fail("Name is required.");
    await env.DB.prepare("UPDATE users SET name=?,account_status=? WHERE id=? AND role='recipient'").bind(name,status,target).run();
    await log(env,admin.id,"recipient_updated",null,target);
    return json({ok:true});
  }
  if(path==="/api/admin/logs" && method==="GET") {
    const admin=await requireRole(request,env,"admin"); if(!admin) return fail("Not authorized.",401);
    const rows=await env.DB.prepare(`SELECT l.action,l.message_id,l.details,l.created_at,u.name AS admin_name
      FROM admin_logs l JOIN users u ON u.id=l.admin_id ORDER BY l.created_at DESC LIMIT 200`).all();
    return json({logs:rows.results||[]});
  }
  return fail("Not found.",404);
}

export default {
  async fetch(request, env) {
    const url=new URL(request.url);
    if(url.pathname.startsWith("/api/")) {
      try { return await api(request,env); }
      catch(error) { console.error("API error",error); return fail("A server error occurred. Please try again.",500); }
    }
    return env.ASSETS.fetch(request);
  }
};