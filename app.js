// Hyrule Stock Watch – App (liest nur; geprüft wird auf dem PC alle 2 Minuten).
(function () {
  const cfg = window.HYRULE_CONFIG || {};
  const APP_VERSION = "hsw-v2";
  const DEMO = new URLSearchParams(location.search).has("demo");
  const $app = document.getElementById("app");
  const PRODUCTS = [
    { key: "konsole", name: "Zelda Switch 2", sub: "40th Anniversary Edition · UVP 519,99 €", uvp: 519.99 },
    { key: "controller", name: "Zelda Pro Controller", sub: "40th Anniversary Edition · UVP 99,99 €", uvp: 99.99 },
    { key: "controller_aufsteller", name: "Pro Controller + Aufsteller", sub: "nur Nintendo Store · 109,99 €", uvp: 109.99 },
  ];
  const STATE = { available: ["Verfügbar", "ok"], preorder: ["Vorbestellbar", "ok"], out: ["Ausverkauft", "out"],
    gone: ["Nicht gelistet", "out"], unknown: ["Unklar", "warn"] };
  const LEVEL = { uvp: "UVP", dringend: "Dringend", normal: "Im Budget" };

  let sb = null, data = { status: [], events: [], meta: null }, openGroups = {};

  // ---------------------------------------------------------------- Helfer
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const eur = (v) => v == null ? "–" : v.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
  function ago(iso) {
    if (!iso) return "nie";
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return "gerade eben";
    if (m < 60) return `vor ${m} Min.`;
    const h = Math.round(m / 60);
    if (h < 48) return `vor ${h} Std.`;
    return `vor ${Math.round(h / 24)} Tagen`;
  }
  const time = (iso) => iso ? new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  function toast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 3500);
  }
  const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

  // ---------------------------------------------------------------- Daten
  async function load() {
    if (DEMO) { data = await (await fetch(new URLSearchParams(location.search).get("demo") === "hit" ? "demo-hit.json" : "demo-data.json")).json(); return; }
    const [st, ev, me] = await Promise.all([
      sb.from("hsw_status").select("*"),
      sb.from("hsw_events").select("*").in("kind", ["alert", "restock", "soldout", "health"]).order("at", { ascending: false }).limit(40),
      sb.from("hsw_meta").select("*").eq("key", "heartbeat").maybeSingle(),
    ]);
    if (st.error) throw st.error;
    data = { status: st.data || [], events: ev.data || [], meta: me.data ? me.data.value : null };
    try { localStorage.setItem("hsw-cache", JSON.stringify(data)); } catch (e) { }
  }

  function offersFor(product) {
    const out = [];
    for (const s of data.status) for (const o of (s.offers || [])) if (o.product === product) out.push(Object.assign({ src: s }, o));
    return out;
  }

  // ---------------------------------------------------------------- Ansicht
  function pcStatus() {
    const hb = data.meta;
    if (!hb) return `<span class="pill warn">Noch kein Lebenszeichen vom PC</span>`;
    const min = (Date.now() - new Date(hb.last_tick).getTime()) / 60000;
    const cls = min < 6 ? "ok" : min < 15 ? "warn" : "bad";
    const txt = min < 6 ? `Wächter läuft · ${ago(hb.last_tick)}` : `PC aus oder Wächter steht · letzter Lauf ${ago(hb.last_tick)}`;
    return `<span class="pill ${cls}"><i></i>${txt}</span>`;
  }

  function productCard(p) {
    const offers = offersFor(p.key);
    if (!offers.length && p.key === "controller_aufsteller" && !data.status.length) return "";
    const hits = offers.filter(o => o.alertable).sort((a, b) => (a.price || 1e9) - (b.price || 1e9));
    const direct = offers.filter(o => o.direct && o.trusted);
    const anyPrice = offers.filter(o => o.price >= p.uvp * 0.6 && (o.state === "available" || o.state === "preorder"))
      .sort((a, b) => a.price - b.price)[0];
    let hero;
    if (hits.length) {
      const h = hits[0];
      hero = `<div class="hero hit ${h.level}">
        <div class="hero-top">${h.direct ? "JETZT VERFÜGBAR" : "HINWEIS – im Shop prüfen"} · ${esc(LEVEL[h.level] || "")}</div>
        <div class="hero-price">${eur(h.price)}</div>
        <div class="hero-shop">${esc(h.merchant_name)}${h.seller && !String(h.merchant_name).includes(h.seller) ? " · " + esc(h.seller) : ""}</div>
        <a class="buy" href="${esc(h.url)}" target="_blank" rel="noopener">Zum Shop →</a>
        ${hits.length > 1 ? `<div class="hero-more">+ ${hits.length - 1} weitere Treffer unten</div>` : ""}
      </div>`;
    } else {
      hero = `<div class="hero">
        <div class="hero-top">Nirgends im Budget verfügbar</div>
        <div class="hero-sub">${anyPrice ? `Günstigstes Angebot gerade: <b>${eur(anyPrice.price)}</b> (${esc(anyPrice.merchant_name)})` : "Kein Angebot gefunden"}</div>
      </div>`;
    }
    const rows = direct.sort((a, b) => (b.alertable - a.alertable) || ((a.state === "available") ? -1 : 1) || a.merchant_name.localeCompare(b.merchant_name))
      .map(o => offerRow(o)).join("");
    const hints = offers.filter(o => !(o.direct && o.trusted)).sort((a, b) => (b.alertable - a.alertable) || (a.price || 1e9) - (b.price || 1e9));
    const failing = data.status.filter(s => (s.product === p.key) && s.ok === false);
    const host = (s) => { try { return new URL(s.url).hostname.replace(/^www\./, ""); } catch (e) { return s.label; } };
    const slowed = data.status.filter(s => s.product === p.key && s.slow_until && new Date(s.slow_until) > Date.now());
    const gid = "g-" + p.key;
    return `<section class="card">
      <header><h2>${esc(p.name)}</h2><div class="sub">${esc(p.sub)}</div></header>
      ${hero}
      <div class="rows">${rows || `<div class="empty">Noch keine Shop-Daten</div>`}</div>
      ${failing.length ? `<div class="fail">Gerade nicht prüfbar: ${failing.map(s => `${esc(host(s))} <small>(${esc(s.error || "Fehler")})</small>`).join(", ")}</div>` : ""}
      ${slowed.length ? `<div class="slow">🐢 Gedrosselt nach Sperre (halbes Tempo, schont deine IP): ${slowed.map(s =>
        `${esc(host(s))} <small>alle ${s.every_min} Min. bis ${esc(time(s.slow_until))}</small>`).join(", ")}</div>` : ""}
      ${hints.length ? `<details ${openGroups[gid] ? "open" : ""} data-g="${gid}"><summary>Preisvergleiche, Drittanbieter & Community (${hints.length})</summary>
        <div class="rows">${hints.slice(0, 25).map(o => offerRow(o, true)).join("")}</div></details>` : ""}
    </section>`;
  }

  function offerRow(o, hint) {
    const [label, cls] = STATE[o.state] || [o.state, "warn"];
    return `<a class="row ${o.alertable ? "hit" : ""}" href="${esc(o.url)}" target="_blank" rel="noopener">
      <div class="r-main"><b>${esc(o.merchant_name || "?")}</b>${hint ? ` <small>· ${esc(o.src.label)}</small>` : ""}
        <div class="r-note">${esc(o.note || "")}</div></div>
      <div class="r-side"><span class="chip ${o.alertable ? "hit" : cls}">${o.alertable ? esc(LEVEL[o.level] || "Treffer") : label}</span>
        <div class="r-price">${eur(o.price)}</div><div class="r-age">${ago(o.src.last_ok)}</div></div>
    </a>`;
  }

  function eventsCard() {
    if (!data.events.length) return `<section class="card"><h2>Meldungen</h2><div class="empty">Noch keine Restocks seit dem Start.</div></section>`;
    return `<section class="card"><h2>Meldungen</h2><div class="events">${data.events.map(e => `
      <a class="ev ${e.kind}" href="${esc(e.url || "#")}" target="_blank" rel="noopener">
        <div class="ev-t">${esc(time(e.at))}</div>
        <div class="ev-b"><b>${esc(e.title || e.kind)}</b>${e.mail ? `<div class="ev-m">Mail: ${esc(e.mail)} · Push: ${esc(e.push || "–")}</div>` : ""}</div>
      </a>`).join("")}</div></section>`;
  }

  function settingsCard() {
    const hb = data.meta || {};
    const lim = hb.limits || {};
    const tier = (k) => (lim[k] && lim[k].tiers || []).map(([v, l]) => `${LEVEL[l] || l} ≤ ${eur(v)}`).join(" · ");
    return `<section class="card">
      <h2>Benachrichtigungen</h2>
      <p class="muted">E-Mail: ${hb.mail ? `aktiv (${hb.recipients} Empfänger)` : "<b>noch nicht eingerichtet</b> (am PC: 1 - Einrichten.bat)"}.
        Push kommt nur auf Geräte, die hier eingeschaltet sind.</p>
      <div class="btns">
        <button id="push-on" class="primary">🔔 Push auf diesem Gerät einschalten</button>
        <button id="push-test">Test-Push senden</button>
        <button id="push-off" class="ghost">Ausschalten</button>
      </div>
      <p class="muted small" id="push-diag"></p>
      <h2>Alarm-Grenzen</h2>
      <p class="muted small">Konsole: ${tier("konsole") || "–"}<br>Controller: ${tier("controller") || "–"}<br>
        Controller + Aufsteller: ${tier("controller_aufsteller") || "–"}<br>Ändern am PC in <code>job\\hyrule\\config.py</code>.</p>
      <p class="muted small">Geprüft wird auf dem PC alle ${hb.interval_min || 2} Minuten (Amazon jeden Durchgang, andere Shops alle 4–10 Minuten).
        Quellen: ${hb.sources_ok || 0} von ${hb.sources_total || "?"} ok · ${APP_VERSION}
        ${DEMO ? "" : ` · <a href="#" id="logout">Abmelden</a>`}</p>
    </section>`;
  }

  function render() {
    $app.innerHTML = `
      <header class="top"><div class="brand">HYRULE<span>·</span>STOCK WATCH</div>${pcStatus()}</header>
      ${PRODUCTS.map(productCard).join("")}
      ${eventsCard()}
      ${settingsCard()}`;
    $app.querySelectorAll("details[data-g]").forEach(d => d.addEventListener("toggle", () => openGroups[d.dataset.g] = d.open));
    bindPush();
    const lo = document.getElementById("logout");
    if (lo) lo.onclick = async (e) => { e.preventDefault(); await sb.auth.signOut(); localStorage.removeItem("hsw-cache"); loginView(); };
  }

  // ---------------------------------------------------------------- Push
  function b64ToBytes(s) {
    const pad = "=".repeat((4 - s.length % 4) % 4);
    const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
  }
  async function pushDiag() {
    const el = document.getElementById("push-diag");
    if (!el) return;
    let sub = null, perm = ("Notification" in window) ? Notification.permission : "fehlt";
    try { const reg = await navigator.serviceWorker.getRegistration(); sub = reg && await reg.pushManager.getSubscription(); } catch (e) { }
    el.textContent = `Home-Bildschirm: ${standalone() ? "ja" : "nein"} · Push: ${"PushManager" in window ? "ja" : "nein"} · Erlaubnis: ${perm} · Abo: ${sub ? "aktiv" : "keins"}`;
    if (isIOS() && !standalone()) el.textContent = "iPhone: Push geht nur aus der App auf dem Home-Bildschirm. Safari → Teilen → „Zum Home-Bildschirm“, dann von dort öffnen. · " + el.textContent;
  }
  function bindPush() {
    pushDiag();
    const on = document.getElementById("push-on"), test = document.getElementById("push-test"), off = document.getElementById("push-off");
    if (!on) return;
    on.onclick = async () => {
      if (DEMO) return toast("Demo: Push nicht möglich");
      if (isIOS() && !standalone()) return toast("Erst zum Home-Bildschirm hinzufügen und von dort öffnen");
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return toast("Dieser Browser kann keine Push-Nachrichten");
      try {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") return toast("Benachrichtigungen wurden nicht erlaubt");
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.vapidPublicKey) });
        const j = sub.toJSON();
        const { data: s } = await sb.auth.getSession();
        const { error } = await sb.from("hsw_push_subs").upsert({ user_id: s.session.user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh,
          auth: j.keys.auth, ua: navigator.userAgent.slice(0, 200) }, { onConflict: "endpoint" });
        if (error) throw error;
        toast("Push ist an – „Test-Push senden“ probiert es aus");
      } catch (e) { toast("Fehler: " + (e.message || e)); }
      pushDiag();
    };
    test.onclick = async () => {
      if (DEMO) return toast("Demo: kein Test");
      const { error } = await sb.from("hsw_requests").insert({ kind: "test" });
      toast(error ? "Fehler: " + error.message : "Kommt innerhalb von 2 Minuten (PC muss an sein)");
    };
    off.onclick = async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = reg && await reg.pushManager.getSubscription();
        if (sub) { await sb.from("hsw_push_subs").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
        toast("Push auf diesem Gerät aus");
      } catch (e) { toast("Fehler: " + (e.message || e)); }
      pushDiag();
    };
  }

  // ---------------------------------------------------------------- Login & Start
  function loginView(msg) {
    $app.innerHTML = `<div class="login">
      <div class="brand big">HYRULE<span>·</span>STOCK WATCH</div>
      <p class="muted">Anmelden mit deinem GARAGE/02-Konto.</p>
      <form id="lf"><input type="email" id="le" placeholder="E-Mail" autocomplete="username" required>
      <input type="password" id="lp" placeholder="Passwort" autocomplete="current-password" required>
      <button class="primary" type="submit">Anmelden</button></form>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ""}</div>`;
    document.getElementById("lf").onsubmit = async (e) => {
      e.preventDefault();
      const { error } = await sb.auth.signInWithPassword({ email: document.getElementById("le").value.trim(), password: document.getElementById("lp").value });
      if (error) return loginView("Anmeldung fehlgeschlagen: " + error.message);
      start();
    };
  }

  let reloadT = null;
  function scheduleReload() { clearTimeout(reloadT); reloadT = setTimeout(refresh, 1500); }
  async function refresh() {
    try { await load(); render(); } catch (e) { toast("Laden fehlgeschlagen: " + (e.message || e)); }
  }

  async function start() {
    try {
      const cached = JSON.parse(localStorage.getItem("hsw-cache") || "null");
      if (cached && !DEMO) { data = cached; render(); }
    } catch (e) { }
    await refresh();
    if (!DEMO) {
      sb.channel("hsw").on("postgres_changes", { event: "*", schema: "public", table: "hsw_meta" }, scheduleReload)
        .on("postgres_changes", { event: "*", schema: "public", table: "hsw_events" }, scheduleReload).subscribe();
    }
    setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  }

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => { });
  if (DEMO) { start(); return; }
  if (!window.supabase || !cfg.supabaseUrl) { $app.innerHTML = `<div class="login"><p class="err">config.js fehlt.</p></div>`; return; }
  sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "hyrule-auth" },
  });
  sb.auth.getSession().then(({ data: s }) => s.session ? start() : loginView());
})();
