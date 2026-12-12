// Ramak Kala bildirimleri: ay bazında kayıt, bildiren bölümün bonus kademesi, misafir kaydı için yetkili onayı
// Koleksiyon "ramak": her bildirim ayrı kayıt. status: approved (yetkili kaydı / onaylı) | pending (misafir, onay bekliyor) | rejected
import * as S from "./store.js?v=20261212a";
import * as Guest from "./guest.js?v=20261212a";
import * as Gorev from "./gorev.js?v=20261212a";
import { esc, toast, pickDate, fmtTarih, compressImage, showPhoto, openPhotos, setPhotoLoader, confirmBox, GUEST, guestLock, roText } from "./ui.js?v=20261212a";
import { CATS } from "./isgcats.js?v=20261212a";
import { isgMonth, makTier, katsayi, bandOf, surecVar, MONTHS, DEFAULT_PARAMS } from "./scoring.js?v=20261212a";
import { askFormat, savePdf } from "./pdf.js?v=20261212a";

export const COLL = "ramak";
export const TIER = ["Yok", "Ayda 1", "2 Haftada 1", "Haftalık"];
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const eid = () => "r" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);

// ---- Hesap ----
// 1 bildirim → Ayda 1, 2-3 → 2 Haftada 1, 4 ve üzeri → Haftalık
export const tierIdx = n => n >= 4 ? 3 : n >= 2 ? 2 : n >= 1 ? 1 : 0;
export const load = async (fid, year, month) => (await S.listMonthDocs(fid, year, COLL)).filter(x => +x.month === +month);
// Puana yalnızca onaylı "Bölümden bildirim" kayıtları girer (bildiren bölüm başına)
export function counts(recs) { const c = {}; recs.forEach(r => { if (r.src === "b" && r.status === "approved" && r.dept) c[r.dept] = (c[r.dept] || 0) + 1; }); return c; }
// Eski kayıtlarda elle seçilmiş (>0) kademe, elle sayılır; "bonusMan" yoksa bunu çıkarırız
export const isMan = doc => doc?.bonusMan === true || (doc?.bonusMan === undefined && (doc?.bonus || 0) > 0);

export function isgResult(doc, row, m, p, year) {
  const ms = isgMonth({ cats: CATS, sessions: doc.sessions, freqOv: doc.freq, bonusIdx: doc.bonus, F: katsayi(row, +m), p, yog: surecVar(year, m), mak: makTier(row) }), c = ms.c;
  return { score: +ms.score.toFixed(2), penalty: +ms.penalty.toFixed(2), bonus: ms.bonus, den: c.den, total: c.total, ydPct: c.ydPct, band: bandOf(ms.score, p), F: +katsayi(row, +m).toFixed(2), sessions: doc.sessions.length };
}
// Kayıtlar değişince, elle seçilmemiş bölüm-ay denetim kayıtlarının bonusunu ve sonucunu günceller (sahip)
export async function syncBonus(fid, year, month, setup, recs) {
  if (GUEST.on) return;
  const c = counts(recs), p = setup.params || DEFAULT_PARAMS;
  for (const row of setup.rows) {
    const id = `${pad(month)}_${row.id}`, doc = await S.getMonthDoc(fid, year, "isg", id).catch(() => null);
    if (!doc || !doc.sessions?.length || isMan(doc)) continue;
    const idx = tierIdx(c[row.id] || 0);
    if ((doc.bonus || 0) === idx && doc.bonusMan === false) continue;
    const nd = { ...doc, bonus: idx, bonusMan: false }; nd.result = isgResult(nd, row, month, p, year);
    await S.saveMonthDoc(fid, year, "isg", id, nd).catch(() => { });
  }
}


// Açılır liste: işletim sisteminin ayrı seçim penceresi yerine, kutunun hemen altında açılan liste
const CHV = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
function ddHtml(id, opts, val, label, ph = "") {
  const cur = opts.find(o => o[0] === val);
  return `<div class="dd" data-dd="${id}"><input type="hidden" id="${id}" value="${esc(val)}"><button type="button" class="inp dd-b" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label)}"><span${cur ? "" : ' class="dd-ph"'}>${esc(cur ? cur[1] : ph)}</span>${CHV}</button>
    <div class="dd-l" role="listbox" hidden>${opts.map(o => `<button type="button" role="option" class="dd-o${o[0] === val ? " on" : ""}" data-v="${esc(o[0])}">${esc(o[1])}</button>`).join("")}</div></div>`;
}
function ddBind(root, onPick) {
  root.querySelectorAll(".dd").forEach(d => {
    const b = d.querySelector(".dd-b"), l = d.querySelector(".dd-l"), h = d.querySelector("input");
    const set = (v, fire) => { h.value = v; d.querySelectorAll(".dd-o").forEach(o => { const on = o.dataset.v === v; o.classList.toggle("on", on); if (on) { b.firstElementChild.textContent = o.textContent; b.firstElementChild.classList.remove("dd-ph"); } }); if (fire) onPick(d.dataset.dd, v); };
    d._set = set;
    b.onclick = () => { const o = l.hidden; root.querySelectorAll(".dd-l").forEach(x => { x.hidden = true; }); root.querySelectorAll(".dd-b").forEach(x => x.setAttribute("aria-expanded", "false")); l.hidden = !o; b.setAttribute("aria-expanded", String(o)); };
    l.querySelectorAll(".dd-o").forEach(o => o.onclick = () => { set(o.dataset.v, true); l.hidden = true; b.setAttribute("aria-expanded", "false"); });
  });
}

// ---- Bildirim ekranı ----
// ctx: { st, setup, month, dept, recs } → eklenen kayıt veya null
export function openForm({ st, setup, month, dept = "", recs = [], edit = null }) {
  return new Promise(res => {
    const owner = !GUEST.on, f = { src: edit?.src || "", ph: [...(edit?.photos || [])], d: "", busy: false }, orig = new Set((edit?.photos || []).map(p => p.id));
    if (edit) dept = edit.dept || "";
    const ms = `${st.year}-${pad(month)}-01`, me = iso(new Date(+st.year, +month, 0)), td = iso(new Date());
    f.d = edit?.d || (td >= ms && td <= me ? td : me);
    const maxD = td < me ? (td < ms ? ms : td) : me;
    const m = document.createElement("div"); m.className = "mod";
    m.innerHTML = `<div class="mbox rk" role="dialog" aria-modal="true" aria-labelledby="rkT">
      <h2 id="rkT">${edit ? "Ramak Kala Bildirimini Düzenle" : "Ramak Kala Bildirimi"}</h2>
      <div class="muted" style="font-size:13px;line-height:1.5">${edit ? "Değişiklik kaydedilince listede güncellenir." : owner ? "Kayıt hemen listeye eklenir." : "Kayıt yetkili onayından sonra puana sayılır."}</div>
      <div class="f"><label>KAYNAK</label>${ddHtml("rkSrc", [["b", "Bölümden bildirim (puanlı)"], ["s", "Saha gözlemi (puansız, yalnızca takip)"]], f.src, "Kaynak", "Lütfen bildirim kaynağını seçin")}</div>
      <div class="two" id="rkB"><div class="f"><label>BİLDİREN BÖLÜM <span class="req">*</span></label>${ddHtml("rkD", setup.rows.map(r => [r.id, r.name]), dept, "Bildiren bölüm", "Lütfen bildiren bölümü seçin")}</div>
        <div class="f"><label for="rkW">BİLDİREN KİŞİ <span class="req">*</span></label><input id="rkW" class="inp" placeholder="Ad Soyad" autocomplete="off" maxlength="80"></div></div>
      <div class="two"><div class="f"><label>TARİH <span class="req">*</span></label><button type="button" class="inp" id="rkT2" style="display:flex;align-items:center;justify-content:space-between;text-align:left"><span id="rkTt">${fmtTarih(f.d)}</span></button></div>
        <div class="f"><label for="rkP">OLAY YERİ / MAKİNE</label><input id="rkP" class="inp" placeholder="Örn. Pres 3 yanı" autocomplete="off" maxlength="120"></div></div>
      <div class="f"><label for="rkX">NE OLDU? <span class="req">*</span></label><textarea id="rkX" class="inp" maxlength="1000" placeholder="Ramak kala olayını ve olası sonucunu yazın"></textarea></div>
      <div class="f"><label for="rkO">ÖNERİ / ALINAN ÖNLEM</label><textarea id="rkO" class="inp" maxlength="1000" style="min-height:64px" placeholder="İsteğe bağlı"></textarea></div>
      <div class="f"><label>FOTOĞRAF</label><div class="rphs" id="rkPh"></div><div style="display:flex;gap:8px;margin-top:8px;justify-content:center"><label style="display:flex;flex:1 1 0;align-items:center;justify-content:center;gap:6px;border-radius:10px;border:1px solid var(--gd);color:var(--gd);height:40px;padding:0 10px;margin:0;cursor:pointer;font-size:11px;font-style:italic;font-weight:700;background:var(--card)">+ Fotoğraf çek<input id="rkFc" type="file" accept="image/*" capture="environment" hidden></label><label style="display:flex;flex:1 1 0;align-items:center;justify-content:center;gap:6px;border-radius:10px;border:1px solid var(--gd);color:var(--gd);height:40px;padding:0 10px;margin:0;cursor:pointer;font-size:11px;font-style:italic;font-weight:700;background:var(--card)">+ Fotoğraf ekle<input id="rkF" type="file" accept="image/*" multiple hidden></label></div></div>
      <div id="rkE" class="eff"></div><div class="err" id="rkR"></div>
      <div class="row" style="justify-content:flex-end;flex-wrap:nowrap"><button class="sec" id="rkC">İptal</button><button id="rkS">Kaydet</button></div></div>`;
    document.body.appendChild(m);
    const q = s => m.querySelector(s), done = v => { m.remove(); res(v); };
    const cnt = counts(recs.filter(r => !edit || r.id !== edit.id));
    if (edit) { q("#rkW").value = edit.who || ""; q("#rkP").value = edit.place || ""; q("#rkX").value = edit.txt || ""; q("#rkO").value = edit.tip || ""; q("#rkPh").innerHTML = f.ph.map(p => `<img src="${p.t}" alt="Fotoğraf">`).join(""); }
    const eff = () => {
      const e = q("#rkE");
      if (!f.src) { e.className = "eff"; e.innerHTML = "Önce bildirim kaynağını seçin."; return; }
      if (f.src === "s") { e.className = "eff no"; e.innerHTML = "Saha gözlemi puana etki etmez. Kayıt takip için listeye girer."; return; }
      const d = q("#rkD").value; if (!d) { e.className = "eff"; e.innerHTML = "Bildiren bölümü seçtiğinizde puana etkisi burada görünür."; return; }
      const row = setup.rows.find(r => r.id === d), p = setup.params || DEFAULT_PARAMS, v = [0, +p.isg.r1, +p.isg.r2, +p.isg.r3], n0 = cnt[d] || 0, n1 = n0 + (owner ? 1 : 0), k0 = tierIdx(n0), k1 = tierIdx(n1);
      e.className = "eff";
      e.innerHTML = owner ? `<b>${esc(row.name)}</b>: bu ayki bildirim ${n0} → <b>${n1}</b>. Kademe: <b>${TIER[k1]}</b> (+${v[k1]} puan${k1 !== k0 ? `, şu an +${v[k0]}` : ""}).`
        : `<b>${esc(row.name)}</b> için bu kayıt yetkili onayından sonra sayılır. Şu an ${n0} onaylı bildirim, kademe <b>${TIER[k0]}</b>.`;
    };
    const sync = () => { q("#rkB").style.display = f.src === "b" ? "" : "none"; eff(); };
    ddBind(m, (id, v) => { if (id === "rkSrc") { f.src = v; sync(); } else eff(); });
    q("#rkT2").onclick = async () => { const r = await pickDate({ title: "Tarih", min: ms, max: maxD, a: f.d, view: ms }); if (r?.a) { f.d = r.a; q("#rkTt").textContent = fmtTarih(f.d); } };
    q("#rkF").onchange = q("#rkFc").onchange = async e => {
      const files = [...e.target.files]; e.target.value = ""; q("#rkR").textContent = files.length ? "Fotoğraf hazırlanıyor…" : "";
      for (const file of files) {
        if (f.ph.length >= 4) { q("#rkR").textContent = "En çok 4 fotoğraf eklenebilir."; break; }
        try { const { full, thumb } = await compressImage(file), id = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); await S.savePhoto(st.fid, st.year, id, full); f.ph.push({ id, t: thumb }); q("#rkR").textContent = ""; }
        catch (er) { q("#rkR").textContent = "Fotoğraf eklenemedi: " + (er.message || er); }
      }
      q("#rkPh").innerHTML = f.ph.map(p => `<img src="${p.t}" alt="Seçilen fotoğraf">`).join("");
    };
    const cancel = () => { f.ph.filter(p => !orig.has(p.id)).forEach(p => S.deletePhoto(st.fid, st.year, p.id).catch(() => { })); done(null); };
    q("#rkC").onclick = cancel; m.addEventListener("mousedown", e => { if (e.target === m) cancel(); });
    q("#rkS").onclick = async () => {
      if (f.busy) return;
      const need = [], b = f.src === "b"; if (!f.src) need.push("kaynak");
      if (b) { if (!q("#rkD").value) need.push("bildiren bölüm"); if (!q("#rkW").value.trim()) need.push("bildiren kişi"); }
      if (!q("#rkX").value.trim()) need.push("açıklama");
      if (need.length) { q("#rkR").textContent = "Eksik alan: " + need.join(", ") + "."; return; }
      const rec = { month: +month, d: f.d, src: f.src, dept: b ? q("#rkD").value : "", who: b ? q("#rkW").value.trim() : "", place: q("#rkP").value.trim(), txt: q("#rkX").value.trim(), tip: q("#rkO").value.trim(), photos: f.ph, at: Date.now() };
      f.busy = true; q("#rkS").disabled = true;
      try {
        let id;
        if (edit) { id = edit.id; const { id: _i, ...old } = edit; Object.assign(rec, { ...old, ...rec, at: edit.at }); f.ph.length || (rec.photos = []); }
        else if (owner) { id = `${pad(month)}_${eid()}`; Object.assign(rec, { status: "approved", by: "Yetkili" }); }
        else { id = `${pad(month)}_${GUEST.uid}_${Date.now().toString(36)}`; Object.assign(rec, { status: "pending", guestUid: GUEST.uid, guestName: GUEST.name }); }
        await S.saveMonthDoc(st.fid, st.year, COLL, id, rec);
        if (edit) (edit.photos || []).filter(p => !f.ph.some(x => x.id === p.id)).forEach(p => S.deletePhoto(st.fid, st.year, p.id).catch(() => { }));
        if (!owner && !edit) { const dn = setup.rows.find(r => r.id === rec.dept)?.name || "saha gözlemi"; Guest.pushOwner("HSE Verim · Ramak kala", `${GUEST.name} · ${dn}: ramak kala bildirimi ekledi, onayınızı bekliyor.`); }
        done({ id, ...rec });
      } catch (er) { f.busy = false; q("#rkS").disabled = false; q("#rkR").textContent = "Kaydedilemedi: " + (er.message || er); }
    };
    sync();
  });
}

// ---- Sayfa ----
export const reset = () => { R.unw?.(); R.unw = null; R.goff?.(); R.goff = null; R.open = true; R.bo = false; R.row = null; R.flt = "all"; R.sum.open = false; R.sum.exp = null; };
const R = { key: "", month: null, recs: [], setup: null, open: true, row: null, flt: "all", gsig: "", bo: false, sum: { open: false, mode: "yil", exp: null, rows: null, isg: null, key: "" }, ctx: null, v: null };
export function focus(month) { R.month = +month; R.key = ""; }
const dmy = s => (s ? fmtTarih(s) : "");
const nm = id => R.setup.rows.find(r => r.id === id)?.name || "—";


// ---- Dönem özeti (yıllık görünüm) ----
const KSH = ["Yok", "Ayda 1", "2 Haftada 1", "Haftalık"];
// Seçili yılın tüm ramak kayıtları + denetim kayıtları (elle seçilen kademe için), bir kez yüklenir
async function sumLoad(st) {
  const key = st.fid + "/" + st.year; if (R.sum.key === key && R.sum.rows) return;
  const [rows, isg] = await Promise.all([S.listMonthDocs(st.fid, st.year, COLL).catch(() => []), S.listMonthDocs(st.fid, st.year, "isg").catch(() => [])]);
  R.sum.rows = rows; R.sum.isg = isg; R.sum.key = key;
}
// bölüm × ay tablosu: { n[dept][m], pt[dept][m], idx[dept][m] }, güncel ay canlı kayıtlardan alınır
function sumCalc(p) {
  const vals = [0, +p.isg.r1, +p.isg.r2, +p.isg.r3], all = (R.sum.rows || []).filter(x => +x.month !== R.month).concat(R.recs);
  const n = {}, pt = {}, ix = {}; let saha = 0, wait = 0, okAll = 0;
  R.setup.rows.forEach(r => { n[r.id] = {}; pt[r.id] = {}; ix[r.id] = {}; });
  for (let m = 1; m <= 12; m++) {
    const c = counts(all.filter(x => +x.month === m));
    R.setup.rows.forEach(r => { const doc = (R.sum.isg || []).find(d => d.id === `${pad(m)}_${r.id}`), k = doc && isMan(doc) ? (doc.bonus || 0) : tierIdx(c[r.id] || 0); n[r.id][m] = c[r.id] || 0; ix[r.id][m] = k; pt[r.id][m] = n[r.id][m] || doc && isMan(doc) ? vals[k] : 0; });
  }
  all.forEach(x => { if (x.status === "pending") wait++; else if (x.status === "approved") { okAll++; if (x.src !== "b") saha++; } });
  return { n, pt, ix, saha, wait, okAll, vals };
}
const sumCsv = (st, T) => {
  const rows = [[`${st.factories?.find(f => f.id === st.fid)?.name || ""} · Ramak Kala Dönem Özeti · ${st.year}`], [], ["Bölüm", "Ay", "Puanlı bildirim", "Kademe", "Puan"]];
  R.setup.rows.forEach(r => { for (let m = 1; m <= 12; m++) if (T.n[r.id][m] || T.pt[r.id][m]) rows.push([r.name, MONTHS[m - 1], T.n[r.id][m], KSH[T.ix[r.id][m]], T.pt[r.id][m]]); });
  rows.push([], ["Toplam", "", R.setup.rows.reduce((a, r) => a + sumTot(T, r.id).n, 0), "", R.setup.rows.reduce((a, r) => a + sumTot(T, r.id).pt, 0)], ["Saha gözlemi (puansız)", "", T.saha]);
  const cell = x => { const t = x === null || x === undefined ? "" : String(x); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const blob = new Blob(["\ufeff" + rows.map(r => r.map(cell).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `Ramak_Kala_Ozeti_${st.year}.csv`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
};
const sumTot = (T, id, m) => { let n = 0, pt = 0; for (let k = 1; k <= 12; k++) if (!m || k === m) { n += T.n[id][k]; pt += T.pt[id][k]; } return { n, pt }; };
async function sumPdf(st, T) {
  const o = await askFormat({ title: "Ramak kala özetini PDF indir", text: "Bölüm ve ay bazında bildirim sayısı ile bonus puanlar.", defOrient: "landscape", fileOnly: true }); if (!o) return;
  const fn = st.factories?.find(f => f.id === st.fid)?.name || "", W = (o.orient === "landscape" ? 1123 : 794) - 76, b = document.createElement("div");
  b.style.cssText = `position:fixed;left:-99999px;top:0;width:${W}px;background:#fff;color:#10201C;display:flex;flex-direction:column;gap:14px;font-family:Manrope,system-ui,sans-serif`;
  const th = "padding:6px 4px;text-align:center;font-size:11px;color:#546964;border-bottom:2px solid #0B2230", td = "padding:7px 4px;text-align:center;font-size:12px;border-bottom:1px solid #D9E3DF";
  b.innerHTML = `<div><h1 class="ttl" style="margin:0">Ramak Kala Dönem Özeti · ${esc(String(st.year))}</h1><div class="sub">${esc(fn)} · HSE Verim Modülü</div></div>
   <table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th};text-align:left">Bölüm</th>${MONTHS.map(m => `<th style="${th}">${m.slice(0, 3)}</th>`).join("")}<th style="${th}">Bildirim</th><th style="${th}">Puan</th></tr></thead><tbody>
   ${R.setup.rows.map(r => { const t = sumTot(T, r.id); return `<tr><td style="${td};text-align:left;font-weight:700">${esc(r.name)}</td>${MONTHS.map((_, i) => `<td style="${td}">${T.n[r.id][i + 1] || ""}</td>`).join("")}<td style="${td};font-weight:700">${t.n}</td><td style="${td};font-weight:700">${t.pt ? "+" + t.pt : 0}</td></tr>`; }).join("")}
   <tr><td style="${td};text-align:left;font-weight:800">Toplam</td>${MONTHS.map((_, i) => { const x = R.setup.rows.reduce((a, r) => a + T.n[r.id][i + 1], 0); return `<td style="${td};font-weight:800">${x || ""}</td>`; }).join("")}<td style="${td};font-weight:800">${R.setup.rows.reduce((a, r) => a + sumTot(T, r.id).n, 0)}</td><td style="${td};font-weight:800">+${R.setup.rows.reduce((a, r) => a + sumTot(T, r.id).pt, 0)}</td></tr></tbody></table>
   <div class="muted" style="font-size:12px;line-height:1.6">Yalnızca onaylı “Bölümden bildirim” kayıtları puana girer. Kademe: 1 bildirim → Ayda 1 (+${T.vals[1]}), 2-3 → 2 Haftada 1 (+${T.vals[2]}), 4 ve üzeri → Haftalık (+${T.vals[3]}). Saha gözlemi (puansız): ${T.saha}.</div>`;
  document.body.appendChild(b);
  try { await savePdf(b, { size: o.size, orient: o.orient, name: `Ramak Kala Özeti ${st.year} (${o.size}).pdf`, margin: 28.5 * (o.size === "A3" ? 1.4142 : 1), scale: o.size === "A3" ? 3 : 2.5, header: `${fn} · Ramak Kala Dönem Özeti`, pageNo: true }); } catch (e) { toast("PDF üretilemedi: " + e.message); } finally { b.remove(); }
}

export async function render(v, ctx) {
  const { st } = ctx;
  const setup = await S.getSetup(st.fid, st.year);
  if (!setup?.rows?.length) { v.innerHTML = `<div class="cd"><h2>Önce bölümleri tanımlayın</h2><p class="sub">Ramak kala girişi için Kurulum ve Kayıtlar sayfasında en az bir bölüm kaydedilmeli.</p><div><a href="#kurulum"><button>Kurulum'a git</button></a></div></div>`; return; }
  if (!R.month) { const n = new Date(); R.month = +st.year === n.getFullYear() ? n.getMonth() + 1 : 1; }
  R.setup = setup; R.ctx = ctx; R.v = v;
  R.recs = await load(st.fid, st.year, R.month).catch(() => []);
  R.unw?.(); R.unw = null; R.goff?.(); R.goff = null;
  if (!GUEST.on) R.goff = Gorev.onChange(() => { if (R.v?.isConnected && R.open && !document.querySelector(".mod")) { const g = (R.recs || []).filter(r => r.status === "approved").map(r => { const d = Gorev.linked() ? Gorev.durumOf(Gorev.noteKey("r", R.ctx.st.fid, R.ctx.st.year, R.month, r.dept || "saha", r.id, r.txt)) : null; return d && (d.durum === "acik" || d.durum === "kapali") ? d.durum : "yok"; }).join(""); if (g !== R.gsigA) { R.gsigA = g; draw(); } } });
  if (GUEST.on) R.unw = S.watchColl(st.fid, st.year, COLL, rows => { const g = rows.filter(x => +x.month === +R.month); if (JSON.stringify(g) !== JSON.stringify(R.recs) && !document.querySelector(".mod")) { R.recs = g; draw(); } });
  R.ro = String(st.year) !== String(st.active) || guestLock(st.year, R.month);
  draw();
  // Dönem Özeti verisini arka planda hazırla; kart açıldığında bekletmesin
  if (!GUEST.on) sumLoad(st).then(() => { if (R.sum.open && R.ctx === ctx) draw(); }).catch(() => {});
}
function draw() {
  const { st } = R.ctx, v = R.v, p = R.setup.params || DEFAULT_PARAMS, vals = [0, +p.isg.r1, +p.isg.r2, +p.isg.r3], c = counts(R.recs);
  const vis = R.recs.filter(r => !GUEST.on || r.status === "approved" || r.guestUid === GUEST.uid).slice().sort((a, b) => String(b.d).localeCompare(String(a.d)) || (b.at || 0) - (a.at || 0));
  const ok = R.recs.filter(r => r.status === "approved"), wait = R.recs.filter(r => r.status === "pending").length;
  const T = !GUEST.on && R.sum.open && R.sum.rows && R.sum.key === st.fid + "/" + st.year ? sumCalc(p) : null, yr = R.sum.mode === "yil", SM = R.sum;
  const tp = k => `<span class="kp k${k} sp1"><span>${KSH[k]}</span></span>`;
  const sumBody = !T ? (R.sum.open ? '<div class="muted">Yükleniyor…</div>' : "") : (() => {
    const gm = r => yr ? sumTot(T, r.id) : sumTot(T, r.id, R.month);
    const lines = R.setup.rows.map(r => { const t = gm(r), k = yr ? tierIdx(0) : T.ix[r.id][R.month], ex = yr && SM.exp === r.id;
      const head = `<div class="yrow${yr ? "" : " nox"}" ${yr ? `data-sx="${r.id}"` : ""}><b>${esc(r.name)}</b><span class="n">${t.n}</span>${yr ? `<span class="sm2">${t.pt ? "+" + t.pt : "0"} puan</span><span style="display:flex;justify-content:center;transform:rotate(${ex ? 90 : 0}deg)">›</span>` : `<span class="kp k${k}"><span>${KSH[k]}</span><span>${t.pt ? "+" + t.pt : "0"}</span></span><span></span>`}</div>`;
      const mons = ex ? [...Array(12)].map((_, i) => i + 1).filter(m => T.n[r.id][m] || T.pt[r.id][m]).map(m => `<div class="mrow" data-sm="${m}"><span>${MONTHS[m - 1]}</span><span class="n">${T.n[r.id][m]}</span><span class="sm2">${KSH[T.ix[r.id][m]]} · ${T.pt[r.id][m] ? "+" + T.pt[r.id][m] : 0}</span><span style="display:flex;justify-content:center">›</span></div>`).join("") || '<div class="mrow muted"><span>Bu yıl bildirim yok</span></div>' : "";
      return head + mons; }).join("");
    const tn = R.setup.rows.reduce((a, r) => a + gm(r).n, 0), tpt = R.setup.rows.reduce((a, r) => a + gm(r).pt, 0);
    return `<div class="seg2"><button type="button" class="${yr ? "sec" : "on"}" data-sm2="ay">Bu ay</button><button type="button" class="${yr ? "on" : "sec"}" data-sm2="yil">Yıl · ${esc(String(st.year))}</button></div>
    <div class="yrl">${lines}</div><div class="tot"><span>Toplam</span><span class="n">${tn}</span><span class="sm2">+${tpt} puan</span><span></span></div>
    <div class="muted" style="font-size:12.5px">Saha gözlemi (puansız): ${T.saha} · Onay bekleyen: ${T.wait}</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><button type="button" class="sec" id="rkCsv">Özeti indir (CSV)</button><button type="button" id="rkPdf">Özeti paylaş (PDF)</button></div>`; })();
  const sumHead = T ? `${T.okAll} bildirim · ${R.setup.rows.reduce((a, r) => a + sumTot(T, r.id).n, 0)} puanlı` : "Yıl ve ay bazında bildirim ve puan özeti";
  const sumCard = GUEST.on ? "" : `<div class="cd" style="gap:12px"><button type="button" id="rkSm" aria-expanded="${SM.open}" style="display:flex;align-items:center;gap:12px;width:100%;min-height:40px;height:auto;padding:0;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer"><span style="flex:1;min-width:0"><h2 style="margin:0">Dönem Özeti</h2><span class="muted" style="font-size:13px;display:block;margin-top:4px;font-weight:600">${SM.open ? esc(String(st.year)) + " · " : ""}${sumHead}</span></span><span style="flex:0 0 40px;width:40px;height:40px;border-radius:12px;border:1.5px solid var(--gd);color:var(--gd);box-sizing:border-box;display:flex;align-items:center;justify-content:center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${SM.open ? 180 : 0}deg)"><path d="M6 9l6 6 6-6"/></svg></span></button>${sumBody}</div>`;
  const CH = d => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${d}deg)"><path d="M6 9l6 6 6-6"/></svg>`;
  const gkOf = r => !GUEST.on && r.status === "approved" ? Gorev.noteKey("r", st.fid, st.year, R.month, r.dept || "saha", r.id, r.txt) : null;
  const aksOf = r => { const k = gkOf(r), d = k && Gorev.linked() ? Gorev.durumOf(k) : null; return d && (d.durum === "acik" || d.durum === "kapali") ? d.durum : "yok"; };
  R.gsig = vis.map(aksOf).join("");
  const FLT = [["all", "Tümü"], ["wait", "Onay bekleyen"], ["acik", "Aksiyon açık"], ["kapali", "Aksiyon kapalı"], ["yok", "Aksiyon yok"]];
  if (!FLT.some(f => f[0] === R.flt)) R.flt = "all";
  const rows = vis.filter(r => R.flt === "all" || (R.flt === "wait" ? r.status === "pending" : aksOf(r) === R.flt));
  const stp = r => r.status === "pending" ? ["wait", "Onay bekliyor"] : r.status === "rejected" ? ["rej", "Reddedildi"] : r.src === "b" ? ["ok", "Puanlı"] : ["sah", "Puansız"];
  const akp = a => a === "acik" ? '<span class="rkp ra"><i></i>Açık</span>' : a === "kapali" ? '<span class="rkp rk"><i></i>Kapalı</span>' : '<span class="rkn">—</span>';
  const rkRow = r => {
    const o = R.row === r.id, [sc, sl] = stp(r), a = aksOf(r), mine = GUEST.on && r.src === "b" && r.guestUid === GUEST.uid;
    let gv = ""; const acts = [];
    if (!GUEST.on && !R.ro && r.status === "pending") acts.push(`<button class="sm" data-ra="ok|${r.id}">Onayla</button><button class="sm sec" data-ra="no|${r.id}">Reddet</button>`);
    if (!GUEST.on && r.status === "approved") gv = Gorev.chip(gkOf(r), { tip: "ramak", fab: st.factories?.find(f => f.id === st.fid)?.name || "", yil: +st.year, ay: R.month, tarih: r.d, bolum: r.src === "b" ? nm(r.dept) : "", kisi: r.who || "", yer: r.place || "", metin: r.txt, oneri: r.tip || "", ...(r.photos?.[0]?.id ? { fotoId: r.photos[0].id, fotoFid: st.fid, fotoYil: st.year } : {}), url: location.origin + location.pathname + "#ramak" });
    if (!GUEST.on && !R.ro) acts.push(`<button class="sm sec" data-ra="edit|${r.id}">Düzenle</button>`);
    if (GUEST.on ? (r.guestUid === GUEST.uid && r.status === "pending") : !R.ro) acts.push(`<button class="sm sec" data-ra="del|${r.id}" style="color:#B3261E;border-color:#B3261E">Sil</button>`);
    const who = r.src === "b" ? `<b>${esc(nm(r.dept))}</b>` : "<b>Saha gözlemi</b>", wh = r.src === "b" ? esc(r.who || "") : esc(r.by || r.guestName || "");
    return `<div class="rkr${o ? " op" : ""}" data-rr="${r.id}" role="button" tabindex="0" aria-expanded="${o}"><span class="d">${esc(dmy(r.d).slice(0, -5))}</span><span class="b">${who}<small>${wh}</small></span><span class="o">${esc(r.txt)}</span><span class="s"><span class="rkp r${sc[0] === "w" ? "w" : sc === "rej" ? "j" : sc === "sah" ? "s" : "o"}"><i></i>${sl}</span></span>${GUEST.on ? "" : `<span class="x">${akp(a)}</span>`}<span class="cv">${CH(o ? 180 : 0)}</span></div>
      ${o ? `<div class="rkd"><div class="rt">${esc(r.txt)}${r.tip ? ` <i>Öneri: ${esc(r.tip)}</i>` : ""}</div>
      <div class="muted" style="font-size:13px">${r.src === "b" ? esc(nm(r.dept)) + " · " + esc(r.who || "") : "Saha gözlemi"}${r.place ? " · " + esc(r.place) : ""} · ${dmy(r.d)}${r.guestName ? " · " + esc(r.guestName) + " (Misafir)" : ""}</div>
      ${r.photos?.length ? `<div class="rphs">${r.photos.map(ph => `<img src="${ph.t}" data-pv="${ph.id}" alt="Fotoğraf">`).join("")}</div>` : ""}
      ${acts.length || gv ? `<div class="racts">${acts.join("")}${gv}</div>` : ""}</div>` : ""}`;
  };
  const recCard = `<div class="cd" style="gap:12px"><button type="button" id="rkTg" aria-expanded="${R.open}" style="display:flex;align-items:center;gap:12px;width:100%;min-height:40px;height:auto;padding:0;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer"><span style="flex:1;min-width:0"><h2 style="margin:0">Bu Ayın Kayıtları</h2>
    <span class="muted" style="font-size:13px;display:block;margin-top:4px;font-weight:600">${vis.length} kayıt${wait && !GUEST.on ? ' · <i style="color:#B26A00">' + wait + " onay bekliyor</i>" : ""}</span></span>
    <span style="flex:0 0 40px;width:40px;height:40px;border-radius:12px;border:1.5px solid var(--gd);color:var(--gd);box-sizing:border-box;display:flex;align-items:center;justify-content:center">${CH(R.open ? 180 : 0)}</span></button>
    ${R.open ? `${GUEST.on ? "" : `<div class="rkfl">${ddHtml("rkFl", FLT, R.flt, "Kayıt filtresi")}</div>`}
    <div class="rkt${GUEST.on ? " g" : ""}">${rows.length ? `<div class="rkh"><span>TARİH</span><span>BİLDİREN</span><span>OLAY</span><span>DURUM</span>${GUEST.on ? "" : "<span>AKSİYON</span>"}<span></span></div><div class="rksc">${rows.map(rkRow).join("")}</div>` : `<div class="rke">${vis.length ? "Bu filtreye uyan kayıt yok." : "Bu ay henüz kayıt yok."}</div>`}</div>` : ""}</div>`;
  v.innerHTML = `
  <div><div class="hd" style="letter-spacing:.8px">AYLIK VERİ GİRİŞİ</div><h1 class="ttl">Ramak Kala Bildirimleri</h1>
    <div class="sub">Bölümlerden gelen ramak kala bildirimlerini ekleyin. Bildirimi yapan bölüm, ay içindeki bildirim sayısına göre bonus puan alır. Saha gözlemi puan getirmez, yalnızca takip edilir.</div></div>
  ${R.ro ? `<div class="warn">${roText(st.year, R.month, st.active)}</div>` : ""}
  <div class="row" style="gap:10px;align-items:center;flex-wrap:nowrap">
    <select id="rkAy" class="inp" style="font-weight:600;flex:1">${MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === R.month ? "selected" : ""}>${m} ${st.year}</option>`).join("")}</select>
    ${R.ro ? "" : `<button id="rkAdd" style="flex:0 0 auto;height:40px;display:flex;align-items:center;gap:8px"><b style="font-size:20px;line-height:1">+</b> Bildirim ekle</button>`}</div>
  <div class="grid3">
    <div class="cd tile"><span class="hd">BU AY BİLDİRİM</span><b>${ok.length}</b></div>
    <div class="cd tile"><span class="hd">PUANLI</span><b>${ok.filter(r => r.src === "b").length}</b></div>
    <div class="cd tile"><span class="hd">ONAY BEKLEYEN</span><b>${wait}</b></div></div>
  ${recCard}
  <div class="cd" style="gap:12px"><button type="button" id="rkBo" aria-expanded="${R.bo}" style="display:flex;align-items:center;gap:12px;width:100%;min-height:40px;height:auto;padding:0;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer"><span style="flex:1;min-width:0"><h2 style="margin:0">Bölüm Bazında Bonus</h2><span class="muted" style="font-size:13px;display:block;margin-top:4px;font-weight:600">${R.setup.rows.length} bölüm</span></span><span style="flex:0 0 40px;width:40px;height:40px;border-radius:12px;border:1.5px solid var(--gd);color:var(--gd);box-sizing:border-box;display:flex;align-items:center;justify-content:center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${R.bo ? 180 : 0}deg)"><path d="M6 9l6 6 6-6"/></svg></span></button>
    ${R.bo ? `<div class="muted" style="font-size:13px;line-height:1.5">Yalnızca onaylı “Bölümden bildirim” kayıtları sayılır. Kademe: 1 bildirim → Ayda 1 (+${vals[1]}), 2-3 → 2 Haftada 1 (+${vals[2]}), 4 ve üzeri → Haftalık (+${vals[3]}).</div>
    <div class="blist">${R.setup.rows.map(r => { const n = c[r.id] || 0, k = tierIdx(n); return `<div class="brow"><b>${esc(r.name)}</b><span class="n">${n}</span><span class="kp k${k}"><span>${TIER[k]}</span><span>${vals[k] ? "+" + vals[k] : "0"} puan</span></span></div>`; }).join("")}</div>` : ""}</div>
  ${sumCard}
`;
  v.querySelector("#rkAy").onchange = e => { R.month = +e.target.value; render(R.v, R.ctx); };
  const smb = v.querySelector("#rkSm");
  if (smb) {
    smb.onclick = async () => { R.sum.open = !R.sum.open; if (R.sum.open) { R.open = false; R.bo = false; } draw(); if (R.sum.open && (!R.sum.rows || R.sum.key !== R.ctx.st.fid + "/" + R.ctx.st.year)) { await sumLoad(R.ctx.st); if (R.sum.open) draw(); } };
    v.querySelectorAll("[data-sm2]").forEach(b => b.onclick = () => { R.sum.mode = b.dataset.sm2; R.sum.exp = null; draw(); });
    v.querySelectorAll("[data-sx]").forEach(b => b.onclick = () => { R.sum.exp = R.sum.exp === b.dataset.sx ? null : b.dataset.sx; draw(); });
    v.querySelectorAll("[data-sm]").forEach(b => b.onclick = async () => { R.month = +b.dataset.sm; R.open = true; R.bo = false; R.sum.open = false; R.row = null; await render(R.v, R.ctx); document.getElementById("rkTg")?.scrollIntoView({ block: "start", behavior: "smooth" }); });
    v.querySelector("#rkCsv")?.addEventListener("click", () => sumCsv(R.ctx.st, sumCalc(R.setup.params || DEFAULT_PARAMS)));
    v.querySelector("#rkPdf")?.addEventListener("click", () => sumPdf(R.ctx.st, sumCalc(R.setup.params || DEFAULT_PARAMS)));
  }
  v.querySelector("#rkBo").onclick = () => { R.bo = !R.bo; if (R.bo) { R.open = false; R.sum.open = false; } draw(); };
  v.querySelector("#rkTg").onclick = () => { R.open = !R.open; if (R.open) { R.bo = false; R.sum.open = false; } else R.row = null; draw(); };
  const fl = v.querySelector(".rkfl"); if (fl) ddBind(fl, (id, val) => { R.flt = val; R.row = null; draw(); });
  v.querySelectorAll("[data-rr]").forEach(e => { const tg = () => { R.row = R.row === e.dataset.rr ? null : e.dataset.rr; draw(); }; e.onclick = tg; e.onkeydown = k => { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); tg(); } }; });
  const add = v.querySelector("#rkAdd");
  if (add) add.onclick = async () => {
    const r = await openForm({ st, setup: R.setup, month: R.month, recs: R.recs });
    if (!r) return;
    R.recs = await load(st.fid, st.year, R.month).catch(() => R.recs); R.open = true; R.bo = false; R.sum.open = false;
    if (!GUEST.on) await syncBonus(st.fid, st.year, R.month, R.setup, R.recs);
    draw(); toast(GUEST.on ? "Kayıt gönderildi, yetkili onayından sonra puana sayılır." : "Kayıt eklendi.");
  };
  setPhotoLoader(id => S.getPhoto(st.fid, st.year, id)); v.querySelectorAll("[data-pv]").forEach(im => im.onclick = () => openPhotos(im, id => S.getPhoto(st.fid, st.year, id)));
  v.querySelectorAll("[data-ra]").forEach(b => b.onclick = async () => {
    const [act, id] = b.dataset.ra.split("|"), r = R.recs.find(x => x.id === id); if (!r) return;
    if (act === "edit") {
      const e = await openForm({ st, setup: R.setup, month: R.month, recs: R.recs, edit: r }); if (!e) return;
      R.recs = await load(st.fid, st.year, R.month).catch(() => R.recs); await syncBonus(st.fid, st.year, R.month, R.setup, R.recs); draw(); toast("Kayıt güncellendi."); return;
    }
    try {
      if (act === "del") {
        if (!(await confirmBox("Kayıt silinsin mi?", "Kayıt ve fotoğrafları kalıcı olarak silinir; hiç yapılmamış gibi puandan da çıkar.", "Sil", true))) return;
        await S.deleteMonthDoc(st.fid, st.year, COLL, id); for (const ph of r.photos || []) S.deletePhoto(st.fid, st.year, ph.id).catch(() => { });
      } else { const { id: _i, ...rest } = r; await S.saveMonthDoc(st.fid, st.year, COLL, id, { ...rest, status: act === "ok" ? "approved" : "rejected" }); }
      R.recs = await load(st.fid, st.year, R.month).catch(() => R.recs);
      if (!GUEST.on) await syncBonus(st.fid, st.year, R.month, R.setup, R.recs);
      draw(); toast(act === "ok" ? "Kayıt onaylandı, bildiren bölümün puanına eklendi." : act === "no" ? "Kayıt reddedildi." : "Kayıt silindi.");
    } catch (e) { toast("İşlem yapılamadı: " + (e.message || e)); }
  });
}
