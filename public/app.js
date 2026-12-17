const $ = (s)=>document.querySelector(s);
const categories=["Kelas 1","Kelas 2","Kelas 3","Mahasiswa","Alumni","Magang","Staf/Pengurus"];
let currentTab="pending", adminUser=null, currentUser=null, refreshTimer=null, cachedMessages=[];
async function api(path, options={}) {
  const response=await fetch(path,{credentials:"same-origin",headers:{"content-type":"application/json",...(options.headers||{})},...options});
  const data=await response.json().catch(()=>({error:"Unexpected server response."}));
  if(!response.ok) throw new Error(data.error||"Request failed.");
  return data;
}
function feedback(el,msg,error=false){el.textContent=msg;el.classList.toggle("error",error)}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function date(s){return s?new Date(s).toLocaleString():"";}
async function loadRecipients(){
  try{const d=await api("/api/recipients");$("#recipientSelect").innerHTML='<option value="">Choose a recipient</option>'+d.recipients.map(r=>`<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");}
  catch{$("#recipientSelect").innerHTML='<option value="">Recipients are not available yet</option>';}
}
$("#sendForm").addEventListener("submit",async e=>{
  e.preventDefault();const form=e.currentTarget,button=form.querySelector("button[type=submit]"),data=Object.fromEntries(new FormData(form));
  button.disabled=true;feedback($("#sendFeedback"),"Sending…");
  try{await api("/api/messages",{method:"POST",body:JSON.stringify(data)});form.reset();feedback($("#sendFeedback"),"Your message has been received. Thank you for taking the time to write.");}
  catch(err){feedback($("#sendFeedback"),err.message,true);}
  finally{button.disabled=false;}
});
async function signIn(form,feedbackEl){
  const button=form.querySelector("button");button.disabled=true;
  try{const data=Object.fromEntries(new FormData(form));const result=await api("/api/login",{method:"POST",body:JSON.stringify(data)});form.reset();currentUser=result.user;feedback(feedbackEl,"Signed in.");await routeUser();}
  catch(err){feedback(feedbackEl,err.message,true);}
  finally{button.disabled=false;}
}
$("#loginForm").addEventListener("submit",e=>{e.preventDefault();signIn(e.currentTarget,$("#loginFeedback"));});
$("#adminLoginForm").addEventListener("submit",async e=>{e.preventDefault();await signIn(e.currentTarget,$("#adminFeedback"));$("#adminDialog").close();});
$("#adminOpen").onclick=()=>$("#adminDialog").showModal();
$("#closeAdmin").onclick=()=>$("#adminDialog").close();
$("#closeMessage").onclick=()=>$("#messageDialog").close();
async function routeUser(){
  $("#inboxView").classList.add("hidden");$("#adminView").classList.add("hidden");
  if(currentUser.role==="admin"){adminUser=currentUser;$("#adminView").classList.remove("hidden");$("#send").classList.add("hidden");$("#access").classList.add("hidden");await loadAdmin();}
  else{$("#access").classList.add("hidden");$("#inboxView").classList.remove("hidden");$("#welcomeName").textContent=`Hello, ${currentUser.name}.`;await loadInbox();startPolling();}
  window.location.hash=currentUser.role==="admin"?"admin":"inbox";
}
async function logout(){
  if(refreshTimer)clearInterval(refreshTimer);await api("/api/logout",{method:"POST"}).catch(()=>{});currentUser=null;adminUser=null;
  $("#send").classList.remove("hidden");$("#access").classList.remove("hidden");$("#inboxView").classList.add("hidden");$("#adminView").classList.add("hidden");window.location.hash="home";
}
$("#logoutBtn").onclick=logout;$("#adminLogout").onclick=logout;
async function checkSession(){try{const d=await api("/api/me");currentUser=d.user;await routeUser();}catch{}}
async function loadInbox(){
  try{const d=await api("/api/inbox");$("#inboxList").innerHTML=d.messages.length?d.messages.map(m=>`<article class="inbox-card" data-id="${esc(m.id)}"><div class="date">${esc(date(m.released_at))}</div><p>${esc(m.message_content.length>180?m.message_content.slice(0,180)+"…":m.message_content)}</p><span class="quiet-link">Read message →</span></article>`).join(""):'<div class="empty">Your inbox is quiet for now.</div>';
    [...document.querySelectorAll(".inbox-card")].forEach((el,i)=>el.onclick=()=>openRecipientMessage(d.messages[i]));
  }catch(err){$("#inboxList").innerHTML=`<div class="empty">${esc(err.message)}</div>`;}
}
function openRecipientMessage(m){$("#messageDetails").innerHTML=`<div class="date">${esc(date(m.released_at))}</div><div class="message-body">${esc(m.message_content)}</div>`;$("#messageDialog").showModal();}
function startPolling(){if(refreshTimer)clearInterval(refreshTimer);refreshTimer=setInterval(()=>{if(currentUser?.role==="recipient")loadInbox();},12000);}
async function loadAdmin(){
  try{const s=await api("/api/admin/summary");$("#adminSummary").innerHTML=`<div class="stat"><strong>${s.total}</strong><span>Total messages</span></div>`+categories.map(c=>{const r=s.byCategory.find(x=>x.sender_category===c)||{total:0,pending:0,released:0};return `<div class="stat"><strong>${r.total}</strong><span>${esc(c)} · ${r.pending} pending / ${r.released} released</span></div>`;}).join("");}
  catch(err){$("#adminSummary").innerHTML=`<div class="empty">${esc(err.message)}</div>`;}
  if(currentTab==="recipients")return loadRecipientsAdmin();
  if(currentTab==="logs")return loadLogs();
  await loadAdminMessages();
}
async function loadAdminMessages(){
  const q=encodeURIComponent($("#adminSearch").value||""),category=encodeURIComponent($("#categoryFilter").value||"");
  try{const d=await api(`/api/admin/messages?status=${currentTab}&q=${q}&category=${category}`);cachedMessages=d.messages;
    $("#adminContent").innerHTML=d.messages.length?d.messages.map(m=>`<article class="admin-card">
      <div class="admin-card-head"><div><strong>${esc(m.sender_name)}</strong> <span class="pill">${esc(m.sender_category)}</span><div class="admin-meta">To ${esc(m.recipient_name)} · ${esc(date(m.submitted_at))}</div></div><span class="date">${esc(m.message_status)}</span></div>
      <p>${esc(m.message_content.length>240?m.message_content.slice(0,240)+"…":m.message_content)}</p>
      <div class="admin-actions">${currentTab==="pending"?`<button class="small-btn good" data-action="release" data-id="${esc(m.id)}">Release</button><button class="small-btn" data-action="hold" data-id="${esc(m.id)}">Keep pending</button><button class="small-btn" data-action="trash" data-id="${esc(m.id)}">Move to Trash</button>`:""}
      ${currentTab==="released"?`<button class="small-btn" data-action="trash" data-id="${esc(m.id)}">Move to Trash</button>`:""}
      ${currentTab==="trash"?`<button class="small-btn good" data-action="restore" data-id="${esc(m.id)}">Restore to pending</button><button class="small-btn" data-action="permanent-delete" data-id="${esc(m.id)}">Permanently delete</button>`:""}
      <button class="small-btn" data-action="read" data-id="${esc(m.id)}">Read full</button></div></article>`).join(""):'<div class="empty">No messages in this section.</div>';
    $("#adminContent").querySelectorAll("[data-action]").forEach(b=>b.onclick=()=>adminAction(b.dataset.action,b.dataset.id));
  }catch(err){$("#adminContent").innerHTML=`<div class="empty">${esc(err.message)}</div>`;}
}
async function adminAction(action,id){
  const m=cachedMessages.find(x=>x.id===id);
  if(action==="read"&&m){$("#messageDetails").innerHTML=`<div><strong>${esc(m.sender_name)}</strong> · ${esc(m.sender_category)}</div><div class="date">To ${esc(m.recipient_name)} · ${esc(date(m.submitted_at))}</div><div class="message-body">${esc(m.message_content)}</div>`;$("#messageDialog").showModal();return;}
  if(action==="permanent-delete"&&!confirm("Permanently delete this message? This cannot be undone."))return;
  try{await api(`/api/admin/messages/${id}/${action}`,{method:"POST",body:"{}"});await loadAdmin();}
  catch(err){alert(err.message);}
}
$("#releaseAll").onclick=async()=>{
  if(currentTab!=="pending"){alert("Open Pending to release messages.");return;}
  if(!confirm("Release ALL pending messages to their recipients? This cannot be undone."))return;
  try{await api("/api/admin/release-all",{method:"POST",body:JSON.stringify({confirm:"RELEASE_ALL"})});await loadAdmin();}
  catch(err){alert(err.message);}
};
document.querySelectorAll(".admin-tabs button").forEach(b=>b.onclick=()=>{currentTab=b.dataset.tab;document.querySelectorAll(".admin-tabs button").forEach(x=>x.classList.toggle("active",x===b));$("#releaseAll").classList.toggle("hidden",currentTab!=="pending");$("#categoryFilter").classList.toggle("hidden",["recipients","logs"].includes(currentTab));loadAdmin();});
let searchDebounce;$("#adminSearch").addEventListener("input",()=>{clearTimeout(searchDebounce);searchDebounce=setTimeout(loadAdminMessages,250);});$("#categoryFilter").onchange=loadAdminMessages;
async function loadRecipientsAdmin(){
  $("#adminContent").innerHTML=`<form id="newRecipient" class="recipient-form"><h3>Add recipient</h3><input name="name" placeholder="Recipient name" required><input name="username" placeholder="Username" required><input name="password" type="password" placeholder="Temporary password (12+ characters)" required><button class="button dark">Create recipient</button></form><div id="recipientRows"></div>`;
  $("#newRecipient").onsubmit=async e=>{e.preventDefault();try{await api("/api/admin/recipients",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)))});await loadRecipientsAdmin();await loadRecipients();}catch(err){alert(err.message);}};
  try{const d=await api("/api/admin/recipients");$("#recipientRows").innerHTML=d.recipients.map(r=>`<div class="admin-card"><strong>${esc(r.name)}</strong><div class="admin-meta">@${esc(r.username)} · ${r.released_count} released messages · ${esc(r.account_status)}</div><button class="small-btn" data-id="${esc(r.id)}" data-name="${esc(r.name)}" data-active="${r.account_status==="active"}">${r.account_status==="active"?"Deactivate":"Reactivate"}</button></div>`).join("")||'<div class="empty">No recipients yet.</div>';
    $("#recipientRows").querySelectorAll("button").forEach(b=>b.onclick=async()=>{const name=prompt("Recipient display name:",b.dataset.name);if(!name)return;await api(`/api/admin/recipients/${b.dataset.id}`,{method:"PATCH",body:JSON.stringify({name,active:b.dataset.active!=="true"})});loadRecipientsAdmin();loadRecipients();});
  }catch(err){$("#recipientRows").innerHTML=`<div class="empty">${esc(err.message)}</div>`;}
}
async function loadLogs(){try{const d=await api("/api/admin/logs");$("#adminContent").innerHTML=d.logs.map(l=>`<div class="log-row"><strong>${esc(l.action)}</strong> · ${esc(l.admin_name)} ${esc(l.details||"")}<span>${esc(date(l.created_at))}</span></div>`).join("")||'<div class="empty">No activity yet.</div>';}catch(err){$("#adminContent").innerHTML=`<div class="empty">${esc(err.message)}</div>`;}}
loadRecipients();checkSession();