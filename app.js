const STORAGE_KEY = "pocket-expenses-v1";
const $ = (id) => document.getElementById(id);
// Plain number formatting, with no region or currency code.
const grouped = (value, places=2) => value.toFixed(places).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const money = value => `${value <= -0.005 ? "-" : ""}$${grouped(Math.abs(value))}`;
const today = new Date();
const dateString = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const monthKey = dateString(today).slice(0,7);
const icons = {"Food & drink":"🍜","Transport":"🚆","Shopping":"🛍️","Bills":"🧾","Health":"💊","Entertainment":"🎟️","Travel":"✈️","Other":"📌"};
const META_KEY = "pocket-expenses-meta-v1";
const defaults = {
  expense: Object.keys(icons),
  income: ["Salary","Freelance","Gift","Interest","Refund","Other"],
  account: ["Cash","Bank account","Credit card","E-wallet"]
};
const COLOR_KEY = "pocket-expenses-colors";
const PALETTE = ["#e4572e","#2e86de","#8e44ad","#d4a017","#16a085","#d6457a","#5c6bc0","#7a9e1f","#a0663a","#00a3bf","#c0392b","#607d8b"];
let colors = {};
try { colors = JSON.parse(localStorage.getItem(COLOR_KEY) || "{}") || {}; } catch {}
function saveColors(){ localStorage.setItem(COLOR_KEY, JSON.stringify(colors)); }
// A new name takes the next palette colour and keeps it.
function colorOf(kind, name){
  const id = `${kind}:${name}`;
  if (!colors[id]) { colors[id] = PALETTE[Object.keys(colors).filter(k => k.startsWith(kind+":")).length % PALETTE.length]; saveColors(); }
  return colors[id];
}
function pill(kind, name){
  const el = Object.assign(document.createElement("span"), {className:"pill", textContent:name});
  el.style.setProperty("--c", colorOf(kind,name));
  return el;
}
let lists = loadLists();
let manageTab = "expense", manageNote = null; // manageNote: {text, undo}
let sort = {key:"date", dir:-1};
let shown = []; // rows currently in the table, used by export
let draft = null;
const ORDER_KEY = "pocket-expenses-columns";
const COLUMNS = ["date","title","type","category","account","amount"];
let order = loadOrder(), dragged = false;
function loadOrder(){
  try { const o = JSON.parse(localStorage.getItem(ORDER_KEY)); if (o.length === COLUMNS.length && COLUMNS.every(k => o.includes(k))) return o; } catch {}
  return [...COLUMNS];
}
// Keep a total under the Amount column wherever it has been moved.
function placeTotal(row, label, total){
  const i = order.indexOf("amount"), rest = document.createElement("td");
  label.colSpan = i || COLUMNS.length; rest.colSpan = i ? COLUMNS.length - i : 1;
  row.replaceChildren(...(i ? [label,total,rest] : [total,label,rest]));
}
function applyOrder(){
  document.querySelectorAll(".sheet tr:not(.month-row):not(.total-row)").forEach(row => {
    if (!row.querySelector(":scope > [data-col]")) [...row.children].slice(0,COLUMNS.length).forEach((c,i) => c.dataset.col = COLUMNS[i]);
    const cells = order.map(k => row.querySelector(`:scope > [data-col="${k}"]`));
    // Only move cells when needed, so a filter being typed in keeps focus.
    if (cells.some((c,i) => row.children[i] !== c)) cells.forEach(c => row.insertBefore(c, row.lastElementChild));
  });
  document.querySelectorAll(".month-row").forEach(r => placeTotal(r, r.querySelector("th"), r.querySelector(".num")));
  placeTotal($("sheetTotal").parentElement, $("sheetCount"), $("sheetTotal"));
}
function moveColumn(from, to){
  if (!from || !to || from === to) return;
  const target = order.indexOf(to);
  order.splice(order.indexOf(from),1); order.splice(target,0,from);
  try { localStorage.setItem(ORDER_KEY, JSON.stringify(order)); } catch {}
  applyOrder();
} // copy of the row being edited, kept across re-renders

function button(text, label, onClick){
  const b = document.createElement("button"); b.type="button"; b.className="delete-btn";
  b.textContent=text; b.setAttribute("aria-label",label); b.addEventListener("click",onClick); return b;
}
function saveDraft(){
  const title = draft.title.trim(), amount = Math.round(Number(draft.amount)*100)/100;
  if (!title || !(amount > 0) || !Number.isFinite(amount) || !draft.date || draft.date > dateString(new Date()))
    return alert("Enter a description, an amount above zero and a date that isn't in the future.");
  expenses = expenses.map(e => e.id === draft.id ? {...draft, title, amount} : e);
  draft = null; save(); renderLists(); render();
}
function editRow(){
  const row = document.createElement("tr"); row.className="editing";
  const add = el => { const td = document.createElement("td"); td.append(el); row.append(td); };
  const field = (key, label, el) => {
    el.value = draft[key]; el.setAttribute("aria-label",label);
    el.addEventListener("input",()=>{ draft[key] = el.value; });
    el.addEventListener("keydown",ev=>{ if(ev.key==="Enter"){ev.preventDefault();saveDraft();} if(ev.key==="Escape"){draft=null;render();} });
    add(el); return el;
  };
  const input = (kind, extra={}) => Object.assign(document.createElement("input"), {type:kind, ...extra});
  const select = values => { const s = document.createElement("select"); fill(s, [...new Set(values)]); return s; };
  field("date","Date",input("date",{max:dateString(new Date())}));
  field("title","Description",input("text",{maxLength:60}));
  const type = select(["expense","income"]);
  type.options[0].text="Expense"; type.options[1].text="Income";
  field("type","Type",type).addEventListener("change",()=>{ draft.category = lists[draft.type][0]; render(); });
  field("category","Category",select([...lists[draft.type], draft.category]));
  field("account","Account",select([...lists.account, draft.account]));
  field("amount","Amount",input("number",{min:"0.01",step:"0.01"}));
  const actions = document.createElement("div");
  actions.append(button("Save","Save changes",saveDraft), " ", button("Cancel","Cancel editing",()=>{draft=null;render();}));
  add(actions);
  return row;
}
// Entries saved before this update have no type or account.
let expenses = loadExpenses().map(e => ({...e, type: e.type || "expense", account: e.account || "Unspecified"}));

function loadLists(){
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(META_KEY) || "{}") || {}; } catch {}
  return Object.fromEntries(Object.keys(defaults).map(k => [k, Array.isArray(saved[k]) ? saved[k] : [...defaults[k]]]));
}
function saveLists(){ localStorage.setItem(META_KEY, JSON.stringify(lists)); }
const currentType = () => document.querySelector('input[name="type"]:checked').value;
function fill(select, values, selected, allLabel){
  select.replaceChildren(...(allLabel ? [new Option(allLabel,"")] : []), ...values.map(v => new Option(v,v)));
  if (values.includes(selected)) select.value = selected;
}
// Refresh every dropdown and the manage panel.
function renderLists(){
  const type = currentType();
  fill($("category"), lists[type], $("category").value);
  fill($("account"), lists.account, $("account").value);
  const used = key => expenses.map(e => e[key]);
  fill($("filter"), [...new Set([...lists.expense, ...lists.income, ...used("category")])], $("filter").value, "All");
  fill($("accountFilter"), [...new Set([...lists.account, ...used("account")])], $("accountFilter").value, "All");
  const months = [...new Set(expenses.map(e => e.date.slice(0,7)))].sort().reverse();
  const chosen = $("monthFilter").value;
  $("monthFilter").replaceChildren(new Option("All",""), ...months.map(m => new Option(m, m)));
  if (months.includes(chosen)) $("monthFilter").value = chosen;
  refreshBulk();
  $("formTitle").textContent = type === "income" ? "Add income" : "Add an expense";
  $("accountLabel").textContent = type === "income" ? "Received into" : "Paid from";
  $("title").placeholder = type === "income" ? "e.g. December salary" : "e.g. Lunch with friends";
  document.querySelector(".submit-btn").firstChild.textContent = type === "income" ? "Add income " : "Add expense ";
  renderManager();
}
function renderManager(){
  const key = manageTab, field = key === "account" ? "account" : "category";
  const tabs = Object.assign(document.createElement("div"), {className:"manage-tabs"});
  [["expense","Expense"],["income","Income"],["account","Accounts"]].forEach(([id,label]) => {
    const tab = Object.assign(document.createElement("button"), {type:"button", textContent:label});
    tab.setAttribute("aria-pressed", id === key);
    tab.addEventListener("click",()=>{ manageTab = id; manageNote = null; renderManager(); });
    tabs.append(tab);
  });
  const rows = lists[key].map(name => {
    const row = Object.assign(document.createElement("div"), {className:"manage-row"});
    const picker = Object.assign(document.createElement("input"), {type:"color", value:colorOf(field,name)});
    picker.setAttribute("aria-label",`Colour for ${name}`);
    picker.addEventListener("change",()=>{ colors[`${field}:${name}`] = picker.value; saveColors(); render(); renderLists(); });
    const input = Object.assign(document.createElement("input"), {type:"text", value:name, maxLength:30, enterKeyHint:"done"});
    input.setAttribute("aria-label",`Name of ${name}`);
    input.addEventListener("change",()=>renameItem(key, name, input.value.trim()));
    input.addEventListener("keydown",ev=>{
      if (ev.key === "Enter") input.blur();
      if (ev.key === "Escape") { ev.preventDefault(); input.value = name; input.blur(); }
    });
    const count = expenses.filter(e => e[field] === name && (key === "account" || e.type === key)).length;
    const used = Object.assign(document.createElement("small"), {textContent:`${count} ${count === 1 ? "entry" : "entries"}`});
    const remove = button("Remove", `Remove ${name}`, () => {
      const index = lists[key].indexOf(name);
      lists[key].splice(index,1); saveLists();
      manageNote = {text:`Removed "${name}". Saved entries keep it.`, undo:() => { lists[key].splice(index,0,name); saveLists(); manageNote = null; renderLists(); }};
      renderLists();
    });
    remove.disabled = lists[key].length === 1;
    row.append(picker, input, used, remove);
    return row;
  });
  const add = Object.assign(document.createElement("div"), {className:"manage-add"});
  const field2 = Object.assign(document.createElement("input"), {type:"text", id:"newItem", maxLength:30, placeholder:key === "account" ? "New account" : "New category"});
  field2.setAttribute("aria-label", field2.placeholder);
  const submit = () => {
    const name = field2.value.trim();
    if (!name) return field2.focus();
    const exists = lists[key].some(v => v.toLowerCase() === name.toLowerCase());
    if (!exists) { lists[key].push(name); saveLists(); }
    manageNote = {text: exists ? `"${name}" is already in the list.` : `Added "${name}".`};
    renderLists(); $("newItem").focus();
  };
  field2.addEventListener("keydown",ev=>{ if (ev.key === "Enter") { ev.preventDefault(); submit(); } });
  const addBtn = Object.assign(document.createElement("button"), {type:"button", className:"btn primary", textContent:"Add"});
  addBtn.addEventListener("click",submit);
  add.append(field2, addBtn);
  const note = Object.assign(document.createElement("p"), {className:"manage-note"});
  note.setAttribute("role","status");
  if (manageNote) { note.textContent = manageNote.text; if (manageNote.undo) note.append(" ", button("Undo","Undo removal",manageNote.undo)); }
  $("manageList").replaceChildren(tabs, add, note, ...rows);
}
function renameItem(key, old, name){
  if (!name || name === old) return renderManager();
  const field = key === "account" ? "account" : "category";
  const inList = e => key === "account" || e.type === key;
  const clash = [...lists[key], ...expenses.filter(inList).map(e => e[field])].some(v => v !== old && v.toLowerCase() === name.toLowerCase());
  if (clash) { manageNote = {text:`"${name}" is already in use. Choose a different name.`}; return renderManager(); }
  const filterId = field === "account" ? "accountFilter" : "filter";
  const selected = [field, filterId, field === "account" ? "bulkAccount" : "bulkCategory"].filter(id => $(id).value === old);
  const color = colorOf(field, old);
  lists[key] = lists[key].map(v => v === old ? name : v);
  expenses = expenses.map(e => inList(e) && e[field] === old ? {...e, [field]:name} : e);
  if (draft && inList(draft) && draft[field] === old) draft[field] = name;
  colors[`${field}:${name}`] = color;
  // "Other" exists for both expenses and income, so keep its colour if still used.
  const stillUsed = field === "category" && [...lists.expense, ...lists.income, ...expenses.map(e => e.category)].includes(old);
  if (!stillUsed) delete colors[`${field}:${old}`];
  manageNote = {text:`Renamed "${old}" to "${name}".`};
  save(); saveLists(); saveColors(); renderLists();
  selected.forEach(id => { $(id).value = name; });
  render();
}
function addItem(key, selectId){
  const name = (prompt(key === "account" ? "New account name" : "New category name") || "").trim().slice(0,30);
  if (!name) return;
  const existing = lists[key].find(v => v.toLowerCase() === name.toLowerCase());
  if (!existing) { lists[key].push(name); saveLists(); }
  renderLists(); $(selectId).value = existing || name;
}
const net = items => items.reduce((s,e) => s + (e.type === "income" ? e.amount : -e.amount), 0);
const sumType = (items,type) => items.filter(e => e.type === type).reduce((s,e) => s + e.amount, 0);

function loadExpenses(){
  try { const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); return Array.isArray(data) ? data : []; }
  catch { return []; }
}
function save(){ localStorage.setItem(STORAGE_KEY, JSON.stringify(expenses)); }
function formatDate(value){ return value; }
function render(){
  const monthItems = expenses.filter(e => e.date.startsWith(monthKey));
  $("monthTotal").textContent = money(net(monthItems));
  $("allTotal").textContent = money(net(expenses));
  $("monthIn").textContent = money(sumType(monthItems,"income"));
  $("monthOut").textContent = money(sumType(monthItems,"expense"));
  const active = filterIds.filter(id => $(id).value).length;
  $("filterToggle").textContent = active ? `Filters (${active})` : "Filters";
  $("clearFilters").hidden = !active;
  $("entryCount").textContent = `${expenses.length} ${expenses.length===1?"entry":"entries"}`;
  const query = $("search").value.trim().toLowerCase();
  const category = $("filter").value, type = $("typeFilter").value, account = $("accountFilter").value;
  const month = $("monthFilter").value, min = Number($("minAmount").value);
  const signed = e => e.type === "income" ? e.amount : -e.amount;
  const compare = (a,b) => sort.key === "amount" ? signed(a)-signed(b) : String(a[sort.key]).localeCompare(String(b[sort.key]));
  const filtered = expenses
    .filter(e => (!query || e.title.toLowerCase().includes(query)) && (!category || e.category===category) && (!type || e.type===type) && (!account || e.account===account) && (!month || e.date.startsWith(month)) && e.amount >= min)
    .sort((a,b) => compare(a,b)*sort.dir || b.date.localeCompare(a.date) || b.createdAt-a.createdAt);
  document.querySelectorAll("th[data-col]").forEach(th => th.setAttribute("aria-sort", th.dataset.col !== sort.key ? "none" : sort.dir > 0 ? "ascending" : "descending"));
  shown = filtered;
  $("sheetCount").textContent = `${filtered.length} shown, net total`;
  $("sheetTotal").textContent = money(net(filtered));
  $("expenseList").innerHTML = "";
  $("emptyState").style.display = filtered.length ? "none" : "block";
  if (!filtered.length) {
    $("emptyState").querySelector("h3").textContent = expenses.length ? "No matching entries" : "No entries yet";
    $("emptyState").querySelector("p").textContent = expenses.length ? "Try another search or filter." : "Add your first expense or income to get started.";
  }
  let currentMonth = "";
  for (const e of filtered){
    const groupMonth = e.date.slice(0,7);
    if (sort.key === "date" && groupMonth !== currentMonth) {
      currentMonth = groupMonth;
      const heading = document.createElement("tr"); heading.className = "month-row";
      const name = Object.assign(document.createElement("th"), {colSpan:5, scope:"rowgroup", textContent:groupMonth});
      const total = Object.assign(document.createElement("td"), {className:"num", textContent:money(net(filtered.filter(item => item.date.startsWith(groupMonth))))});
      const items = filtered.filter(item => item.date.startsWith(groupMonth));
      const label = Object.assign(document.createElement("span"), {textContent:name.textContent});
      const sums = Object.assign(document.createElement("small"), {textContent:`In ${money(sumType(items,"income"))} · Out ${money(sumType(items,"expense"))} · Net ${money(net(items))}`});
      label.append(sums); name.replaceChildren(label);
      heading.append(name, total, document.createElement("td"));
      $("expenseList").append(heading);
    }
    if (draft && draft.id === e.id) { $("expenseList").append(editRow()); continue; }
    const row = document.createElement("tr");
    const cell = (text, cls="") => { const td = document.createElement("td"); td.textContent = text; td.className = cls; row.append(td); return td; };
    cell(formatDate(e.date)); cell(e.title,"wide"); cell(e.type === "income" ? "Income" : "Expense");
    cell("").append(pill("category",e.category)); cell("").append(pill("account",e.account));
    cell((e.type==="income"?"+":"−")+money(e.amount), `num ${e.type}`);
    const del = document.createElement("button"); del.className="delete-btn"; del.textContent="Delete"; del.setAttribute("aria-label",`Delete ${e.title}`);
    del.addEventListener("click",()=>removeEntry(e));
    const edit = () => { draft = {...e}; render(); };
    cell("").append(button("Edit",`Edit ${e.title}`,edit), " ", del);
    row.addEventListener("dblclick",edit);
    $("expenseList").append(row);
  }
  applyOrder();
}
$("date").value = dateString(today);
$("date").max = dateString(today);
$("todayLabel").textContent = dateString(today);
$("expenseForm").addEventListener("submit", event=>{
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const title = String(data.get("title")).trim();
  const amount = Number(data.get("amount"));
  const date = String(data.get("date"));
  if(!title || !Number.isFinite(amount) || amount<=0 || !date) return;
  expenses.push({id:crypto.randomUUID?.() || String(Date.now()),title,amount:Math.round(amount*100)/100,date,category:String(data.get("category")),type:String(data.get("type")),account:String(data.get("account")),createdAt:Date.now()});
  // Clear only what changes per entry, so type, category and account stay selected.
  save(); $("title").value=""; $("amount").value=""; renderLists(); render(); const added = expenses[expenses.length-1];
  toast(`Added "${added.title}", ${money(added.amount)}`, () => undoAdd([added]));
  $("amount").focus();
});
const filterIds = ["monthFilter","search","typeFilter","filter","accountFilter","minAmount"];
$("sheetTotal").parentElement.className = "total-row";
document.querySelectorAll("[data-sort]").forEach(b => {
  const key = b.dataset.sort;
  let start = null;
  const end = () => { start = null; b.classList.remove("dragging"); setTimeout(()=>{ dragged = false; }); };
  b.title = "Click to sort. Drag, or press Shift and an arrow key, to move.";
  b.addEventListener("pointerdown",ev=>{ if (ev.button) return; start = ev.clientX; b.setPointerCapture(ev.pointerId); });
  b.addEventListener("pointermove",ev=>{ if (start !== null && Math.abs(ev.clientX-start) > 8) { dragged = true; b.classList.add("dragging"); } });
  b.addEventListener("pointerup",ev=>{
    if (dragged) moveColumn(key, document.elementFromPoint(ev.clientX,ev.clientY)?.closest("th[data-col]")?.dataset.col);
    end();
  });
  b.addEventListener("pointercancel",end);
  b.addEventListener("keydown",ev=>{
    const step = {ArrowLeft:-1, ArrowRight:1}[ev.key];
    if (!ev.shiftKey || !step) return;
    ev.preventDefault(); moveColumn(key, order[order.indexOf(key)+step]); b.focus();
  });
});
filterIds.forEach(id => $(id).addEventListener("input",render));
// Quote every text value, and stop spreadsheets running text as a formula.
const csvText = v => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g,'""')}"`;
$("exportBtn").addEventListener("click",()=>{
  if (!shown.length) return alert("There are no entries to export.");
  const rows = shown.map(e => [e.date, csvText(e.title), e.type, csvText(e.category), csvText(e.account), (e.type==="income" ? e.amount : -e.amount).toFixed(2)].join(","));
  const csv = "\uFEFF" + [`Date,Description,Type,Category,Account,Amount`, ...rows].join("\r\n");
  const url = URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link = Object.assign(document.createElement("a"), {href:url, download:`pocket-${dateString(new Date())}.csv`});
  document.body.append(link); link.click(); link.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
});
$("clearFilters").addEventListener("click",()=>{ filterIds.forEach(id => $(id).value=""); render(); });
document.querySelectorAll("[data-sort]").forEach(b => b.addEventListener("click",()=>{
  if (dragged) return;
  const key = b.dataset.sort;
  sort = {key, dir: sort.key === key ? -sort.dir : (key === "date" || key === "amount" ? -1 : 1)};
  render();
}));
document.querySelectorAll('input[name="type"]').forEach(r => r.addEventListener("change",renderLists));
$("addCategory").addEventListener("click",()=>addItem(currentType(),"category"));
$("addAccount").addEventListener("click",()=>addItem("account","account"));
renderLists();
render();

let installPrompt;
window.addEventListener("beforeinstallprompt", event=>{
  event.preventDefault(); installPrompt=event; $("installBtn").hidden=false;
});
$("installBtn").addEventListener("click",async()=>{
  if(!installPrompt)return;
  installPrompt.prompt(); await installPrompt.userChoice; installPrompt=null; $("installBtn").hidden=true;
});
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(console.error));

// Panels, filters, toast
let toastTimer;
function toast(message, undo){
  const box = $("toast"), btn = box.querySelector("button");
  box.querySelector("span").textContent = message; box.hidden = false;
  btn.hidden = !undo; btn.onclick = () => { undo(); box.hidden = true; };
  clearTimeout(toastTimer); toastTimer = setTimeout(()=>{ box.hidden = true; }, undo ? 8000 : 3000);
}
function removeEntry(entry){
  expenses = expenses.filter(x => x.id !== entry.id); save(); renderLists(); render();
  toast(`Deleted "${entry.title}"`, () => { expenses.push(entry); save(); renderLists(); render(); });
}
document.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click",()=>{
  if (b.dataset.open === "entry") $("date").value = $("date").max = dateString(new Date());
  $(b.dataset.open).showModal();
  if (b.dataset.open === "entry") $("amount").focus();
}));
document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click",()=>b.closest("dialog").close()));
$("filterToggle").addEventListener("click",()=>{
  const open = document.querySelector(".sheet").classList.toggle("show-filters");
  $("filterToggle").setAttribute("aria-expanded",open);
});

// Fast entry
function undoAdd(added){
  expenses = expenses.filter(e => !added.includes(e)); save(); renderLists(); render();
}
$("date").addEventListener("focus",()=>{ $("date").max = dateString(new Date()); });
// Enter moves from amount to description, and saves from any other field.
$("expenseForm").addEventListener("keydown",ev=>{
  if (ev.key !== "Enter" || ev.target.tagName === "BUTTON") return;
  if (ev.target.id === "amount" && !$("title").value.trim()) { ev.preventDefault(); $("title").focus(); }
  else if (ev.target.tagName === "SELECT") { ev.preventDefault(); $("expenseForm").requestSubmit(); }
});
function isFixed(key){ return document.querySelector(`[data-fix="${key}"]`).checked; }
// Columns the text must supply, in order: everything that isn't ticked.
function bulkColumns(){
  return ["date","description","amount","type","category","account"].filter(k => k === "description" || k === "amount" || !isFixed(k));
}
function splitCsv(line){
  const sep = line.includes("\t") ? "\t" : ",", cells = [""];
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') cells[cells.length-1] += c;
      else if (line[i+1] === '"') { cells[cells.length-1] += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cells[cells.length-1].trim()) { quoted = true; cells[cells.length-1] = ""; }
    else if (c === sep) cells.push("");
    else cells[cells.length-1] += c;
  }
  return cells.map(c => c.trim());
}
// Accepts 2026-12-31 or 31/12/2026, and rejects impossible or future dates.
function parseDate(text){
  const m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso = m ? `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}` : text;
  const d = new Date(iso+"T12:00:00");
  return !isNaN(d) && dateString(d) === iso && iso <= dateString(new Date()) ? iso : null;
}
function parseBulk(){
  const columns = bulkColumns(), entries = [], errors = [], fresh = [];
  // A name matches an existing one regardless of case; otherwise it's new.
  const resolve = (key,name) => {
    const found = [...lists[key], ...fresh.filter(f => f[0] === key).map(f => f[1])].find(v => v.toLowerCase() === name.toLowerCase());
    if (found) return found;
    fresh.push([key,name]); return name;
  };
  $("bulkText").value.split("\n").forEach((line,i) => {
    if (!line.trim()) return;
    const fail = why => errors.push(`Line ${i+1}: ${why}`);
    // Phone keyboards type curly quotes and full-width commas.
    const cells = splitCsv(line.replace(/[“”]/g,'"').replace(/，/g,","));
    while (cells.length > columns.length && !cells[cells.length-1]) cells.pop();
    // "Lunch 12.50" works when only a description and amount are needed.
    if (cells.length === 1 && columns.length === 2) {
      const m = cells[0].match(/^(.+?)\s+(\$?\d+(?:\.\d{1,2})?)$/);
      if (m) cells.splice(0,1,m[1],m[2]);
    }
    if (cells.length !== columns.length) return fail(`expected ${columns.length} values (${columns.join(", ")}), found ${cells.length}. Put quotes around anything with a comma, such as "1,200"`);
    const get = key => !["description","amount"].includes(key) && isFixed(key) ? $("bulk"+key[0].toUpperCase()+key.slice(1)).value : cells[columns.indexOf(key)];
    const title = get("description").slice(0,60), date = parseDate(get("date")), type = get("type").toLowerCase();
    const raw = get("amount").replace(/^\$\s*|,/g,""), amount = Math.round(Number(raw)*100)/100;
    if (!title) return fail("description is missing");
    if (!/^\d+(\.\d+)?$/.test(raw) || !(amount > 0)) return fail("amount must be a number above zero");
    if (!date) return fail("date is invalid or in the future");
    if (type !== "expense" && type !== "income") return fail("type must be expense or income");
    const category = get("category").slice(0,30), account = get("account").slice(0,30);
    if (!category || !account) return fail("category or account is missing");
    entries.push({id:crypto.randomUUID?.() || `${Date.now()}-${i}`, title, amount, date, type, category:resolve(type,category), account:resolve("account",account), createdAt:Date.now()+i});
  });
  return {entries, errors, fresh};
}
function previewBulk(){
  const {entries, errors} = parseBulk();
  $("bulkPreview").className = errors.length ? "error" : "";
  $("bulkPreview").textContent = errors.length ? errors.slice(0,3).join(". ") : entries.length ? `${entries.length} ready: money in ${money(sumType(entries,"income"))}, out ${money(sumType(entries,"expense"))}` : "";
}
function refreshBulk(){
  const type = $("bulkType").value;
  const categories = isFixed("type") ? lists[type] : [...new Set([...lists.expense, ...lists.income])];
  fill($("bulkCategory"), categories, $("bulkCategory").value);
  fill($("bulkAccount"), lists.account, $("bulkAccount").value);
  document.querySelectorAll("[data-fix]").forEach(box => { box.closest("div").querySelector("input[type=date],select").disabled = !box.checked; });
  const columns = bulkColumns();
  $("bulkFormat").textContent = `One entry per line: ${columns.join(", ")}`;
  const sample = {date:dateString(new Date()), description:"Lunch", amount:"12.50", type:"expense", category:"Food & drink", account:"Cash"};
  $("bulkText").placeholder = columns.map(k => sample[k]).join(", ");
  previewBulk();
}
function addBulk(){
  const {entries, errors, fresh} = parseBulk();
  if (errors.length) return alert(`Nothing was added.\n${errors.slice(0,8).join("\n")}`);
  if (!entries.length) return;
  if (fresh.length && !confirm(`Create these new names?\n${fresh.map(([key,name]) => `${name} (${key === "account" ? "account" : key+" category"})`).join("\n")}`)) return;
  fresh.forEach(([key,name]) => lists[key].push(name)); saveLists();
  expenses.push(...entries); save(); $("bulkText").value = ""; renderLists(); render();
  toast(`Added ${entries.length} ${entries.length===1?"entry":"entries"}`, () => undoAdd(entries));
}
$("bulkDate").value = dateString(today);
$("bulkText").addEventListener("input",previewBulk);
$("bulkText").addEventListener("keydown",ev=>{ if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) addBulk(); });
document.querySelector(".same").addEventListener("change",refreshBulk);
$("bulkBtn").addEventListener("click",addBulk);
refreshBulk();

// Backup and restore
$("backupBtn").addEventListener("click",()=>{
  const backup = {app:"pocket-expenses", version:1, expenses, lists, colors, order};
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:"application/json"}));
  const link = Object.assign(document.createElement("a"), {href:url, download:`pocket-backup-${dateString(new Date())}.json`});
  document.body.append(link); link.click(); link.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
});
const isText = v => typeof v === "string" && v.trim() !== "";
const validEntry = e => e && isText(e.id) && isText(e.title) && isText(e.category) && isText(e.account)
  && (e.type === "expense" || e.type === "income") && Number.isFinite(e.amount) && e.amount > 0
  && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && Number.isFinite(e.createdAt);
function validBackup(b){
  return b?.app === "pocket-expenses" && b.version === 1
    && Array.isArray(b.expenses) && b.expenses.every(validEntry)
    && Object.keys(defaults).every(k => Array.isArray(b.lists?.[k]) && b.lists[k].length && b.lists[k].every(isText))
    && b.colors && Object.values(b.colors).every(c => /^#[0-9a-f]{6}$/i.test(c))
    && Array.isArray(b.order);
}
$("restoreBtn").addEventListener("click",()=>$("restoreFile").click());
$("restoreFile").addEventListener("change",async event=>{
  const file = event.target.files[0];
  event.target.value = ""; // lets the same file be chosen again
  if (!file) return;
  let backup;
  try { backup = JSON.parse(await file.text()); } catch {}
  if (!validBackup(backup)) return alert("This isn't a valid Pocket backup. Nothing was changed.");
  if (!confirm(`Replace the ${expenses.length} entries on this device with the ${backup.expenses.length} in this backup?`)) return;
  const writes = [[STORAGE_KEY,backup.expenses],[META_KEY,backup.lists],[COLOR_KEY,backup.colors],[ORDER_KEY,backup.order]];
  const previous = writes.map(([key]) => [key, localStorage.getItem(key)]);
  try { writes.forEach(([key,value]) => localStorage.setItem(key, JSON.stringify(value))); }
  catch {
    previous.forEach(([key,value]) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key,value));
    return alert("There isn't enough storage to restore this backup. Nothing was changed.");
  }
  location.reload();
});

// Dashboard
let overviewReady = false;
const el = (tag, text="", cls="") => Object.assign(document.createElement(tag), {textContent:text, className:cls});
const shiftMonth = (month, n) => { const [y,m] = month.split("-").map(Number); return dateString(new Date(y, m-1+n, 1)).slice(0,7); };
const monthLabel = month => month; // ISO, e.g. 2026-12
const spending = (month, lastDay=31) => expenses.filter(e => e.type==="expense" && e.date.startsWith(month) && Number(e.date.slice(8)) <= lastDay);
const total = items => items.reduce((s,e)=>s+e.amount,0);
const byCategory = items => items.reduce((map,e) => map.set(e.category, (map.get(e.category)||0) + e.amount), new Map());
const percent = (part, whole) => whole ? `${Math.round(part/whole*100)}%` : "0%";

function insightsFor(month){
  const now = new Date(), current = month === dateString(now).slice(0,7);
  const [y,m] = month.split("-").map(Number);
  const days = current ? now.getDate() : new Date(y,m,0).getDate();
  const items = spending(month), spent = total(items), out = [];
  if (!items.length) return ["No spending recorded for this month."];
  // For the current month, compare with the same days of last month.
  const prevMonth = shiftMonth(month,-1), prev = spending(prevMonth, current ? days : 31), before = total(prev);
  const period = current ? `by this day in ${monthLabel(prevMonth)}` : `in ${monthLabel(prevMonth)}`;
  if (before) out.push(`You spent ${money(Math.abs(spent-before))} ${spent>=before?"more":"less"} than ${period} (${percent(Math.abs(spent-before),before)}).`);
  const cats = [...byCategory(items)].sort((a,b)=>b[1]-a[1]);
  out.push(`${cats[0][0]} is your biggest category: ${money(cats[0][1])}, or ${percent(cats[0][1],spent)} of spending.`);
  const old = byCategory(prev);
  const rise = cats.map(([c,v]) => [c, v-(old.get(c)||0)]).sort((a,b)=>b[1]-a[1])[0];
  if (before && rise[1] > 0) out.push(`${rise[0]} rose the most, up ${money(rise[1])} on ${period.replace(/^(by|in) /,"")}.`);
  const big = items.reduce((a,b)=>b.amount>a.amount?b:a);
  out.push(`Your largest expense was "${big.title}" at ${money(big.amount)}.`);
  out.push(`You're averaging ${money(spent/days)} a day.`);
  const past = [1,2,3].map(n => total(spending(shiftMonth(month,-n)))).filter(v => v > 0);
  if (!current && past.length > 1) out.push(`The average of recent months with spending was ${money(total(past.map(amount=>({amount})))/past.length)}.`);
  const income = sumType(expenses.filter(e=>e.date.startsWith(month)),"income");
  if (income) out.push(income >= spent ? `You kept ${percent(income-spent,income)} of your income.` : `You spent ${money(spent-income)} more than you received.`);
  return out;
}
function drawDashboard(){
  const select = $("dashMonth"), chosen = select.value;
  const months = [...new Set([dateString(new Date()).slice(0,7), ...expenses.map(e=>e.date.slice(0,7))])].sort().reverse();
  select.replaceChildren(...months.map(m => new Option(monthLabel(m), m)));
  if (months.includes(chosen)) select.value = chosen;
  const month = select.value;
  $("insights").replaceChildren(...insightsFor(month).map(t => el("li",t)));

  const spent = total(spending(month));
  const cats = [...byCategory(spending(month))].sort((a,b)=>b[1]-a[1]);
  $("catBars").replaceChildren(...(cats.length ? cats.map(([name,value]) => {
    const row = el("div","","cat-row"), track = el("div","","track"), bar = el("i");
    bar.style.width = `${value/spent*100}%`; bar.style.background = colorOf("category",name); track.append(bar);
    row.append(el("span",name), el("span",`${money(value)} (${percent(value,spent)})`,"num"), track);
    return row;
  }) : [el("p","Nothing to show yet.")]));

  const year = Array.from({length:12},(_,i)=>shiftMonth(month,i-11));
  const sums = year.map(m => { const items = expenses.filter(e=>e.date.startsWith(m)); return [sumType(items,"income"), sumType(items,"expense")]; });
  const max = Math.max(1, ...sums.flat());
  $("trend").replaceChildren(...year.map((m,i) => {
    const col = el("div","","col"), bars = el("div","","bars");
    const [income,out] = sums[i];
    [[income,"in"],[out,"out"]].forEach(([v,cls]) => { const bar = el("i","",cls); bar.style.height = `${v/max*100}%`; bars.append(bar); });
    col.title = `${monthLabel(m)}: in ${money(income)}, out ${money(out)}`;
    col.append(el("small", out ? grouped(out,0) : "0"), bars, el("small", monthLabel(m)));
    return col;
  }));

  if (overviewReady) drawOverview();
}
function showPage(){
  const dash = location.hash === "#dashboard";
  $("dashboard").hidden = !dash;
  document.querySelectorAll(".quick,.activity,.summary").forEach(s => { s.hidden = dash; });
  document.querySelectorAll(".tabs a").forEach(a => a.toggleAttribute("aria-current", a.hash === (dash ? "#dashboard" : "#activity")));
  if (dash) drawDashboard();
}
window.addEventListener("hashchange",showPage);
$("dashMonth").addEventListener("change",drawDashboard);
$("settings").addEventListener("close",()=>{ if (!$("dashboard").hidden) drawDashboard(); });
showPage();

// Category trends: one row per category, one column per month
const hiddenCats = new Set();
function drawOverview(){
  const type = $("ovType").value, end = $("dashMonth").value;
  const count = Number($("ovRange").value);
  const months = Array.from({length:count},(_,i)=>shiftMonth(end,i-count+1));
  fill($("ovAccount"), [...new Set(expenses.map(e=>e.account))], $("ovAccount").value, "All");
  const account = $("ovAccount").value;
  const items = expenses.filter(e => e.type===type && (!account || e.account===account) && months.includes(e.date.slice(0,7)));
  const names = [...new Set(items.map(e=>e.category))].sort();
  $("ovCats").replaceChildren(...names.map(name => {
    const chip = el("button",name,"chip"); chip.type = "button";
    chip.style.setProperty("--c", colorOf("category",name));
    chip.setAttribute("aria-pressed", !hiddenCats.has(name));
    chip.addEventListener("click",()=>{ hiddenCats.has(name) ? hiddenCats.delete(name) : hiddenCats.add(name); drawOverview(); });
    return chip;
  }));
  const shown = items.filter(e => !hiddenCats.has(e.category));
  const monthTotals = months.map(m => total(shown.filter(e=>e.date.startsWith(m))));
  const rows = names.filter(n => !hiddenCats.has(n)).map(name => {
    const values = months.map(m => total(shown.filter(e => e.category===name && e.date.startsWith(m))));
    const last = values[count-1], average = total(values.slice(0,-1).map(amount=>({amount}))) / (count-1);
    return {name, values, sum: total(values.map(amount=>({amount}))), rise: last-average, change: average ? (last-average)/average : null, last};
  });
  const order = {total:(a,b)=>b.sum-a.sum, change:(a,b)=>b.rise-a.rise, name:(a,b)=>a.name.localeCompare(b.name)};
  rows.sort(order[$("ovSort").value]);
  const short = v => grouped(v,0);
  const head = el("tr");
  head.append(el("th","Category"), ...months.map(m=>el("th",monthLabel(m))), el("th","Trend"), el("th","Latest vs average"), el("th","Total"));
  const body = rows.map(r => {
    const tr = el("tr"), label = el("th"); label.append(pill("category",r.name)); tr.append(label);
    const max = Math.max(...r.values, 1);
    r.values.forEach((v,i) => {
      const td = el("td", v ? short(v) : "–");
      if (v) td.append(el("small", percent(v,monthTotals[i])));
      if (v) td.style.background = `color-mix(in srgb, ${colorOf("category",r.name)} ${Math.round(v/max*35)}%, white)`;
      td.title = money(v); tr.append(td);
    });
    const spark = el("div","","spark");
    r.values.forEach(v => { const bar = el("i"); bar.style.height = `${v/max*100}%`; bar.style.background = colorOf("category",r.name); spark.append(bar); });
    const trend = el("td"); trend.append(spark);
    const change = r.change === null ? (r.last ? "New" : "–") : Math.round(r.change*100) === 0 ? "Level" : `${r.change>0?"▲":"▼"} ${Math.abs(Math.round(r.change*100))}%`;
    const sum = el("td",money(r.sum));
    sum.append(el("small", percent(r.sum, total(monthTotals.map(amount=>({amount}))))));
    tr.append(trend, el("td",change), sum);
    return tr;
  });
  const foot = el("tr","","foot");
  foot.append(el("th","Total"), ...monthTotals.map(v=>el("td",short(v))), el("td"), el("td"), el("td",money(total(monthTotals.map(amount=>({amount}))))));
  $("overview").replaceChildren(...(rows.length ? [head, ...body, foot] : []));
  $("ovNote").textContent = !rows.length ? "Nothing to show for these choices." :
    `The latest month is compared with the average of the ${count-1} before it.` + (end === dateString(new Date()).slice(0,7) ? " This month isn't over yet." : "");
}
["ovType","ovRange","ovAccount","ovSort"].forEach(id => $(id).addEventListener("change",drawOverview));
overviewReady = true;
if (!$("dashboard").hidden) drawOverview();

// Prefill from a link, such as #add?amount=4.50&title=Coffee (or ?amount=4.50&title=Coffee).
// It only fills the form: nothing is saved until you press Add.
function prefillFromUrl(){
  const fromHash = location.hash.startsWith("#add?");
  const params = new URLSearchParams(fromHash ? location.hash.slice(5) : location.search);
  if (!["amount","title","type","category","account","date"].some(k => params.has(k))) return;
  const skipped = [];
  const type = (params.get("type") || "expense").toLowerCase() === "income" ? "income" : "expense";
  document.querySelector(`input[name="type"][value="${type}"]`).checked = true;
  renderLists();
  // Start clean so nothing from an earlier entry is mixed in.
  $("title").value = (params.get("title") || "").trim().slice(0,60);
  const amount = Number((params.get("amount") || "").replace(/^\$|,/g,""));
  $("amount").value = amount > 0 && Number.isFinite(amount) ? amount.toFixed(2) : "";
  if (params.has("amount") && !$("amount").value) skipped.push("amount");
  for (const [key,list] of [["category",lists[type]],["account",lists.account]]) {
    if (!params.has(key)) continue;
    const match = list.find(v => v.toLowerCase() === params.get(key).trim().toLowerCase());
    if (match) $(key).value = match; else skipped.push(key);
  }
  const date = params.has("date") ? parseDate(params.get("date")) : null;
  if (params.has("date") && !date) skipped.push("date");
  $("date").value = date || dateString(new Date());
  // Clear the parameters so a reload doesn't fill the form again.
  history.replaceState(null, "", location.pathname + "#activity");
  showPage();
  toast(skipped.length ? `Check the form. Couldn't use: ${skipped.join(", ")}` : "Form filled. Check it, then add.");
  (amount > 0 ? $("expenseForm").querySelector(".submit-btn") : $("amount")).focus();
}
window.addEventListener("hashchange",prefillFromUrl);
prefillFromUrl();
