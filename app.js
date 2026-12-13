// KFF Media Hub - beta 0.1
// Three tabs: Match day (planner), Post log (data collection + ER), Insights (real analytics).
// Data is stored in the browser (localStorage) and can be exported as CSV
// in the same format as analysis/schema.sql, so analysis/analysis.py can read it.
{
  // ---------- settings ----------
  const POPULAR_CLUBS = ["Kairat", "Astana", "Aktobe", "Ordabasy"];
  const ALL_CLUBS = [...POPULAR_CLUBS, "Tobol", "Elimai", "Zhenis", "Kaisar", "Atyrau",
    "Kyzylzhar", "Okzhetpes", "Zhetysu", "Ulytau", "Turan", "Kaspiy"];
  const STORE = "kff-media-hub-v1";

  // Rule-based priority model v0.1.
  // Weights come from hypotheses H1-H4; they will be re-fitted with a regression
  // on log(views) once the post log has a full season of real posts.
  const WEIGHTS = { base: 20, popular: 25, bothPopular: 10, lateGoal: 20, goals4: 15, star: 15 };

  // ---------- small helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtK = (n) => n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1000 ? Math.round(n / 1000) + "K" : String(n);
  const median = (arr) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const pad = (n) => String(n).padStart(2, "0");
  // local "YYYY-MM-DDTHH:MM" for datetime-local inputs (not UTC)
  const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const addHours = (d, h) => new Date(d.getTime() + h * 3600e3);

  // ---------- storage ----------
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE));
      if (saved && saved.matches) return saved;
    } catch (e) { /* storage blocked: use sample */ }
    return sampleData();
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  // Sample data so the log is not empty on first open (clearly marked in the UI)
  function sampleData() {
    const day = new Date(); day.setHours(20, 0, 0, 0); day.setDate(day.getDate() - 3);
    const m = [
      { id: 1, round: 24, home: "Kairat", away: "Astana", hg: 2, ag: 2, lastGoal: 88, star: "", end: toLocalInput(day) },
      { id: 2, round: 24, home: "Zhetysu", away: "Turan", hg: 1, ag: 0, lastGoal: 34, star: "", end: toLocalInput(addHours(day, -3)) },
      { id: 3, round: 24, home: "Ordabasy", away: "Tobol", hg: 3, ag: 1, lastGoal: 71, star: "", end: toLocalInput(addHours(day, 24)) },
    ];
    const p = (match, platform, format, h, views, likes, comments, shares, saves) => {
      const end = new Date(m[match - 1].end);
      return { id: Math.random().toString(36).slice(2), match, platform, format,
        time: toLocalInput(addHours(end, h)), views, likes, comments, shares, saves };
    };
    return {
      sample: true,
      matches: m,
      posts: [
        p(1, "TikTok", "Key-moment short", 1, 64000, 4100, 180, 260, 90),
        p(1, "Instagram", "Key-moment short", 1.5, 52000, 3300, 240, 120, 160),
        p(1, "Instagram", "Highlights", 4, 41000, 1700, 90, 40, 70),
        p(1, "TikTok", "Interview", 18, 15000, 600, 30, 10, 5),
        p(2, "TikTok", "Key-moment short", 2, 22000, 1200, 40, 50, 20),
        p(2, "Instagram", "Highlights", 15, 14500, 520, 12, 6, 9),
        p(3, "TikTok", "Key-moment short", 0.8, 48000, 3200, 150, 210, 70),
        p(3, "Instagram", "Highlights", 5, 37000, 1500, 70, 30, 60),
        p(3, "Instagram", "Interview", 20, 17000, 700, 45, 8, 12),
      ],
    };
  }

  let state = load();

  // ---------- tabs ----------
  const tabs = document.querySelectorAll("nav button");
  function showTab(name) {
    tabs.forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
    document.querySelectorAll("main section").forEach((s) => s.classList.toggle("on", s.id === name));
    if (name === "insights") drawHistogram();
  }
  tabs.forEach((b) => b.addEventListener("click", () => { showTab(b.dataset.tab); history.replaceState(null, "", "#" + b.dataset.tab); }));

  // =====================================================================
  // 1. MATCH DAY
  // =====================================================================
  $("clubs").innerHTML = ALL_CLUBS.map((c) => `<option value="${c}">`).join("");
  $("whistle").value = toLocalInput(new Date());

  function readMatchForm() {
    return {
      home: $("home").value.trim(), away: $("away").value.trim(),
      hg: +$("hg").value || 0, ag: +$("ag").value || 0,
      lastGoal: +$("lastGoal").value || 0, round: +$("round").value || 0,
      star: $("star").value.trim(), end: $("whistle").value,
    };
  }

  // Priority score 0-100 + the reasons behind it
  function scoreMatch(m) {
    const isPop = (club) => POPULAR_CLUBS.some((p) => p.toLowerCase() === club.toLowerCase());
    let score = WEIGHTS.base;
    const reasons = [];
    const pops = [m.home, m.away].filter(isPop);
    if (pops.length) { score += WEIGHTS.popular; reasons.push(`Popular club: ${pops.join(", ")} (+${WEIGHTS.popular})`); }
    if (pops.length === 2) { score += WEIGHTS.bothPopular; reasons.push(`Big-club derby (+${WEIGHTS.bothPopular})`); }
    if (m.lastGoal > 85 && m.hg + m.ag > 0) { score += WEIGHTS.lateGoal; reasons.push(`Late goal, ${m.lastGoal}' (+${WEIGHTS.lateGoal})`); }
    if (m.hg + m.ag >= 4) { score += WEIGHTS.goals4; reasons.push(`${m.hg + m.ag} goals in the match (+${WEIGHTS.goals4})`); }
    if (m.star) { score += WEIGHTS.star; reasons.push(`Star in focus: ${m.star} (+${WEIGHTS.star})`); }
    if (!reasons.length) reasons.push("No strong reach factor: keep the standard plan");
    score = Math.min(score, 100);
    const level = score >= 65 ? "High" : score >= 40 ? "Medium" : "Normal";
    return { score, level, reasons };
  }

  // Timed posting plan from the final whistle
  function buildPlan(m, level) {
    const end = new Date(m.end);
    const evening = new Date(end); evening.setHours(23, 0, 0, 0);
    if (evening <= addHours(end, 2)) evening.setTime(addHours(end, 3).getTime());
    const nextDay = new Date(end); nextDay.setDate(nextDay.getDate() + 1); nextDay.setHours(12, 0, 0, 0);
    const plan = [
      { at: addHours(end, 2), what: "Key-moment short", where: "TikTok + Reels", note: "One moment, 10-20 s, vertical" },
      { at: evening, what: "Full highlights", where: "Instagram + YouTube", note: "Same evening" },
      { at: nextDay, what: "30-second interview", where: "Instagram + TikTok", note: "Next day, keep it short" },
    ];
    if (level === "High") plan.splice(1, 0, { at: addHours(end, 2.5), what: "Second short (other moment / reaction)", where: "TikTok", note: "High priority: extra post" });
    if (m.star) plan.push({ at: addHours(nextDay, 6), what: `Player story: ${m.star}`, where: "Instagram", note: "People follow players, not only clubs" });
    return plan;
  }

  function timeLeft(target) {
    const mins = Math.round((target - new Date()) / 60000);
    if (mins < 0) return { text: "deadline passed", late: true };
    if (mins < 60) return { text: `${mins} min left`, late: false };
    if (mins < 48 * 60) return { text: `${Math.floor(mins / 60)} h ${mins % 60} min left`, late: false };
    return { text: `in ${Math.round(mins / 1440)} days`, late: false };
  }

  function renderMatchDay() {
    const m = readMatchForm();
    if (!m.end) return;
    const { score, level, reasons } = scoreMatch(m);
    $("dial").style.setProperty("--p", score);
    $("scoreNum").textContent = score;
    $("level").textContent = level + " priority";
    $("level").className = "level" + (level === "High" ? " high" : "");
    $("reasons").innerHTML = reasons.map((r) => `<li>${esc(r)}</li>`).join("");

    $("plan").innerHTML = buildPlan(m, level).map((p) => {
      const t = timeLeft(p.at);
      return `<li><time>${hhmm(p.at)}</time>
        <div><b>${esc(p.what)}</b><br><small>${esc(p.where)} · ${esc(p.note)}</small></div>
        <span class="left${t.late ? " late" : ""}">${t.text}</span></li>`;
    }).join("");

    const checklist = [
      "Film every goal from the main camera + phone (vertical)",
      "Fans' reaction right after goals",
      "Coach and players at the final whistle",
      m.lastGoal > 85 ? "Late goal: get 2-3 angles, it is the main short" : "Pick one key moment for the short",
      m.star ? `Close-ups of ${m.star}` : "One player close-up for a story",
      "Ask one player for a 30-second interview",
    ];
    $("checklist").innerHTML = checklist.map((c, i) =>
      `<li><label><input type="checkbox" id="chk${i}"> ${esc(c)}</label></li>`).join("");
  }

  $("matchForm").addEventListener("input", renderMatchDay);
  $("nowBtn").addEventListener("click", () => { $("whistle").value = toLocalInput(new Date()); renderMatchDay(); });
  $("matchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const m = readMatchForm();
    m.id = state.matches.reduce((max, x) => Math.max(max, x.id), 0) + 1;
    state.matches.push(m);
    save(); renderLog();
    $("matchMsg").textContent = `Saved: ${m.home} ${m.hg}:${m.ag} ${m.away}. You can now log its posts.`;
  });
  setInterval(renderMatchDay, 60000); // update the countdowns every minute

  // =====================================================================
  // 2. POST LOG
  // =====================================================================
  const matchName = (id) => {
    const m = state.matches.find((x) => x.id === id);
    return m ? `${m.home} ${m.hg}:${m.ag} ${m.away}` : "-";
  };
  // Engagement rate = (likes + comments + shares + saves) / views
  const er = (p) => (p.likes + p.comments + p.shares + p.saves) / p.views;
  const hoursAfter = (p) => {
    const m = state.matches.find((x) => x.id === p.match);
    return m ? (new Date(p.time) - new Date(m.end)) / 3600e3 : null;
  };
  // "On time" = short within 2 h, highlights within 12 h
  const onTime = (p) => {
    const h = hoursAfter(p);
    if (h === null) return null;
    if (p.format === "Key-moment short") return h <= 2;
    if (p.format === "Highlights") return h <= 12;
    return null;
  };

  function barsHTML(rows, fmt) {
    const max = Math.max(...rows.map((r) => r.value), 1);
    return rows.map((r) => `<div class="bar"><span>${esc(r.label)}</span>
      <i style="width:${(r.value / max) * 100}%"></i><b>${fmt(r.value)}</b></div>`).join("");
  }

  function renderLog() {
    $("sampleNote").style.display = state.sample ? "" : "none";
    $("pMatch").innerHTML = state.matches.map((m) => `<option value="${m.id}">${esc(matchName(m.id))}</option>`).join("");
    if (!$("pTime").value) $("pTime").value = toLocalInput(new Date());

    const posts = state.posts;
    const timed = posts.map(onTime).filter((x) => x !== null);
    const allER = posts.length ? posts.reduce((s, p) => s + er(p), 0) / posts.length : 0;
    $("logFigs").innerHTML = [
      { v: posts.length, t: "posts logged" },
      { v: fmtK(median(posts.map((p) => p.views))), t: "median views" },
      { v: (allER * 100).toFixed(1) + "%", t: "average engagement rate" },
      { v: timed.length ? Math.round(timed.filter(Boolean).length / timed.length * 100) + "%" : "-", t: "shorts & highlights on time", gold: true },
    ].map((f) => `<div class="fig${f.gold ? " gold" : ""}"><b>${f.v}</b><span>${f.t}</span></div>`).join("");

    // group by format
    const formats = [...new Set(posts.map((p) => p.format))];
    const group = formats.map((f) => {
      const ps = posts.filter((p) => p.format === f);
      return { label: f, views: median(ps.map((p) => p.views)), er: ps.reduce((s, p) => s + er(p), 0) / ps.length };
    });
    $("byFormat").innerHTML = barsHTML(group.map((g) => ({ label: g.label, value: g.views })), fmtK);
    $("erFormat").innerHTML = barsHTML(group.map((g) => ({ label: g.label, value: g.er })), (v) => (v * 100).toFixed(1) + "%");

    $("postRows").innerHTML = posts.map((p) => {
      const h = hoursAfter(p), ot = onTime(p);
      return `<tr><td>${esc(matchName(p.match))}</td><td>${esc(p.platform)}</td><td>${esc(p.format)}</td>
        <td class="num ${ot === true ? "ok" : ot === false ? "late" : ""}">${h === null ? "-" : h.toFixed(1)}</td>
        <td class="num">${fmtK(p.views)}</td><td class="num">${(er(p) * 100).toFixed(1)}%</td>
        <td><button class="del" data-id="${esc(p.id)}" aria-label="Delete post">✕</button></td></tr>`;
    }).join("");
  }

  $("postForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.sample) { state = { sample: false, matches: state.matches, posts: [] }; }
    state.posts.push({
      id: Date.now().toString(36), match: +$("pMatch").value,
      platform: $("pPlatform").value, format: $("pFormat").value, time: $("pTime").value,
      views: +$("pViews").value, likes: +$("pLikes").value || 0, comments: +$("pComments").value || 0,
      shares: +$("pShares").value || 0, saves: +$("pSaves").value || 0,
    });
    save(); renderLog();
    ["pViews", "pLikes", "pComments", "pShares", "pSaves"].forEach((id) => { $(id).value = id === "pViews" ? "" : 0; });
  });

  $("postRows").addEventListener("click", (e) => {
    const id = e.target.dataset.id;
    if (!id) return;
    state.posts = state.posts.filter((p) => p.id !== id);
    save(); renderLog();
  });

  $("clearAll").addEventListener("click", () => {
    state = { sample: false, matches: [], posts: [] };
    save(); renderLog();
  });

  // CSV export in the same columns as analysis/schema.sql
  function toCSV(rows, cols) {
    const cell = (v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? "");
    return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
  }
  async function copy(text, label) {
    try { await navigator.clipboard.writeText(text); $("copyMsg").textContent = `${label} copied: paste into Excel or Google Sheets.`; }
    catch (e) { $("copyMsg").textContent = "Copy was blocked by the browser."; }
  }
  $("copyCsv").addEventListener("click", () => copy(toCSV(state.posts.map((p) => ({
    post_id: p.id, match_id: p.match, platform: p.platform, format: p.format,
    published_at: p.time.replace("T", " "), views: p.views, likes: p.likes,
    comments: p.comments, shares: p.shares, saves: p.saves,
  })), ["post_id", "match_id", "platform", "format", "published_at", "views", "likes", "comments", "shares", "saves"]), "Posts CSV"));
  $("copyMatches").addEventListener("click", () => copy(toCSV(state.matches.map((m) => ({
    match_id: m.id, round: m.round, home: m.home, away: m.away, home_goals: m.hg, away_goals: m.ag,
    last_goal_minute: m.lastGoal, match_end: (m.end || "").replace("T", " "),
  })), ["match_id", "round", "home", "away", "home_goals", "away_goals", "last_goal_minute", "match_end"]), "Matches CSV"));

  // =====================================================================
  // 3. INSIGHTS (real data from data.js, made by analysis/real_stats.py)
  // =====================================================================
  function renderInsights() {
    const tt = REAL_DATA.tiktok, ig = REAL_DATA.instagram, mt = tt.metrics;
    $("ttFigs").innerHTML = [
      { v: `${tt.er_before}% → ${tt.er_after}%`, t: "engagement rate", gold: true },
      { v: "+53%", t: "video views, 976K → 1.5M" },
      { v: "+317%", t: "comments" },
      { v: "26.6K", t: "followers" },
    ].map((f) => `<div class="fig${f.gold ? " gold" : ""}"><b>${f.v}</b><span>${f.t}</span></div>`).join("");

    const names = { post_views: "Video views", profile_views: "Profile views", likes: "Likes", comments: "Comments", shares: "Shares" };
    $("ttBars").innerHTML = Object.entries(mt).map(([k, v]) => {
      const max = Math.max(v.before, v.after);
      return `<div class="bar"><span>${names[k]}</span><div>
          <i class="old" style="width:${v.before / max * 100}%"></i>
          <i style="width:100%;margin-top:3px"></i></div>
        <b>+${Math.round(v.growth_pct)}%</b></div>`;
    }).join("");

    $("traffic").innerHTML = barsHTML(tt.traffic.map((t) => ({ label: t.source, value: t.share_pct })), (v) => v + "%");

    $("igFigs").innerHTML = [
      { v: ig.n, t: "reels analysed" },
      { v: ig.mean_k + "K", t: "mean views" },
      { v: ig.median_k + "K", t: "median views", gold: true },
      { v: tt.top1_share_pct + "%", t: "views from one video" },
    ].map((f) => `<div class="fig${f.gold ? " gold" : ""}"><b>${f.v}</b><span>${f.t}</span></div>`).join("");

    const hyps = [
      ["Short posted fast", '<span class="tag ok">Supported</span>'],
      ["Big match / popular club", '<span class="tag sig">Signal</span>'],
      ["Late goal (85'+)", '<span class="tag">Needs data</span>'],
      ["4+ goals", '<span class="tag">Needs data</span>'],
      ["Star player in focus", '<span class="tag">Needs data</span>'],
      ["TikTok vs Instagram", '<span class="tag">Needs data</span>'],
    ];
    $("hyps").innerHTML = hyps.map(([h, s]) => `<tr><td>${h}</td><td>${s}</td></tr>`).join("");

    const playbook = [
      "Short within 2 hours of the whistle",
      "Highlights the same evening",
      "30-second interview next day",
      "TikTok for reach: 74% from For You",
      "Extra posts for big matches",
      "Log every post",
    ];
    $("playbook").innerHTML = playbook.map((p) => `<li>${p}</li>`).join("");
  }

  // Histogram of Instagram views, drawn at the SVG's real width
  function drawHistogram() {
    const svg = $("hist"), w = svg.clientWidth, h = 230;
    if (!w) return;
    const bins = REAL_DATA.instagram.hist, max = Math.max(...bins.map((b) => b.count));
    const left = 30, bottom = 30, top = 44, bw = (w - left) / bins.length;
    const x = (k) => left + (k / 220) * (w - left);
    const y = (c) => h - bottom - (c / max) * (h - bottom - top);
    let out = bins.map((b, i) => `<rect x="${left + i * bw + 2}" y="${y(b.count)}" width="${bw - 4}" height="${h - bottom - y(b.count)}" rx="3" fill="var(--sky)"></rect>
      <text x="${left + i * bw + bw / 2}" y="${y(b.count) - 5}" text-anchor="middle">${b.count || ""}</text>
      <text x="${left + i * bw}" y="${h - 10}">${b.from}K</text>`).join("");
    const ig = REAL_DATA.instagram;
    [["median", ig.median_k, "var(--gold)"], ["mean", ig.mean_k, "var(--ink)"]].forEach(([name, v, col], i) => {
      out += `<line x1="${x(v)}" x2="${x(v)}" y1="${top}" y2="${h - bottom}" stroke="${col}" stroke-width="2" stroke-dasharray="5 4"></line>
        <text x="${x(v) + 5}" y="${14 + i * 16}" style="fill:${col};font-weight:700">${name} ${v}K</text>`;
    });
    svg.innerHTML = out;
  }
  const histObserver = new ResizeObserver(drawHistogram);
  histObserver.observe($("hist"));

  // ---------- start ----------
  renderMatchDay();
  renderLog();
  renderInsights();
  const start = location.hash.slice(1);
  if (["match", "log", "insights"].includes(start)) showTab(start);
  window.scrollTo(0, 0); // the hash equals a section id, so the browser would jump past the header
}
