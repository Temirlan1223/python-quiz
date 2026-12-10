/* Python quiz — static, no backend. Progress lives in localStorage. */
(function () {
  "use strict";

  var DATA = window.QUIZ_DATA;
  var app = document.getElementById("app");
  if (!DATA || !Array.isArray(DATA.questions)) {
    app.innerHTML = '<div class="card">Не удалось загрузить <code>questions.js</code>.</div>';
    return;
  }

  var QS = DATA.questions;
  var BLOCK = DATA.blockSize || 60;
  var STORAGE_KEY = "pyquiz-progress-v1";
  var THEME_KEY = "pyquiz-theme";
  var LETTERS = ["A", "B", "C", "D", "E", "F", "G"];

  // ---------- blocks ----------
  var blocks = [];
  for (var i = 0; i < QS.length; i += BLOCK) {
    blocks.push({ index: blocks.length, start: i, items: QS.slice(i, i + BLOCK) });
  }

  // ---------- storage ----------
  function emptyState() { return { answers: {}, pos: {}, hints: {}, streak: 0, best: 0 }; }
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (s && typeof s === "object") {
        s.answers = s.answers || {}; s.pos = s.pos || {}; s.hints = s.hints || {};
        s.streak = s.streak || 0; s.best = s.best || 0;
        return s;
      }
    } catch (e) { /* corrupted storage -> start fresh */ }
    return emptyState();
  }
  var state = load();
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { toast("Не удалось сохранить прогресс (localStorage недоступен)"); }
  }

  // ---------- helpers ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  // escape + render `inline code`
  function rich(s) { return esc(s).replace(/`([^`]+)`/g, "<code>$1</code>"); }
  function isCorrect(q, idx) {
    return idx === q.answer || (q.also && q.also.indexOf(idx) !== -1);
  }
  function blockStats(b) {
    var ok = 0, bad = 0;
    b.items.forEach(function (q) {
      var a = state.answers[q.n];
      if (a === undefined) return;
      if (isCorrect(q, a)) ok++; else bad++;
    });
    return { ok: ok, bad: bad, done: ok + bad, total: b.items.length };
  }
  function pct(a, b) { return b ? Math.round((a / b) * 100) : 0; }
  function progressBar(st, grow) {
    return '<div class="progress' + (grow ? " grow" : "") + '" aria-hidden="true">' +
      '<div class="ok" style="width:' + (st.ok / st.total * 100) + '%"></div>' +
      '<div class="bad" style="width:' + (st.bad / st.total * 100) + '%"></div></div>';
  }
  var toastTimer;
  function toast(msg) {
    var t = document.querySelector(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 1800);
  }
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

  // ---------- theme ----------
  function applyTheme(t) {
    if (t) document.documentElement.setAttribute("data-theme", t);
    else document.documentElement.removeAttribute("data-theme");
  }
  var savedTheme = null;
  try { savedTheme = localStorage.getItem(THEME_KEY); } catch (e) {}
  if (!savedTheme && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches) savedTheme = "dark";
  applyTheme(savedTheme);

  // ---------- settings: animations + theme ----------
  var ANIM_KEY = "pyquiz-anim";
  var animPref = null;
  try { animPref = localStorage.getItem(ANIM_KEY); } catch (e) {}
  var reduced = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function animOn() { return document.documentElement.getAttribute("data-anim") !== "off"; }
  function applyAnim(on) { document.documentElement.setAttribute("data-anim", on ? "on" : "off"); }
  applyAnim(animPref ? animPref === "on" : !reduced);

  var settingsBtn = document.getElementById("settingsBtn");
  var settingsPop = document.getElementById("settingsPop");
  var animToggle = document.getElementById("animToggle");
  var darkToggle = document.getElementById("darkToggle");
  function syncSettings() {
    animToggle.checked = animOn();
    darkToggle.checked = document.documentElement.getAttribute("data-theme") === "dark";
  }
  syncSettings();
  settingsBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    settingsPop.hidden = !settingsPop.hidden; syncSettings();
  });
  document.addEventListener("click", function (e) {
    if (!settingsPop.hidden && !settingsPop.contains(e.target) && e.target !== settingsBtn) settingsPop.hidden = true;
  });
  animToggle.addEventListener("change", function () {
    applyAnim(animToggle.checked);
    try { localStorage.setItem(ANIM_KEY, animToggle.checked ? "on" : "off"); } catch (e) {}
    toast(animToggle.checked ? "✨ Анимации включены" : "Анимации выключены");
  });
  darkToggle.addEventListener("change", function () {
    var t = darkToggle.checked ? "dark" : "light";
    applyTheme(t);
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
  });

  // ---------- fun: confetti ----------
  var COLORS = ["#ffd43b", "#3776ab", "#ff6b6b", "#3ccf7f", "#8b5cf6", "#ff9f1c", "#4cc9f0"];
  var confettiCanvas = null, particles = [], confettiRAF = 0;
  function confetti(x, y, count, power) {
    if (!animOn()) return;
    if (!confettiCanvas) {
      confettiCanvas = document.createElement("canvas");
      confettiCanvas.className = "confetti-canvas";
      document.body.appendChild(confettiCanvas);
    }
    var dpr = window.devicePixelRatio || 1;
    confettiCanvas.width = innerWidth * dpr; confettiCanvas.height = innerHeight * dpr;
    power = power || 1;
    for (var i = 0; i < count; i++) {
      var a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.2;
      var v = (4 + Math.random() * 7) * power;
      particles.push({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 0.18 + Math.random() * 0.1,
        w: 5 + Math.random() * 6, h: 3 + Math.random() * 5, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        c: COLORS[(Math.random() * COLORS.length) | 0], life: 0, max: 90 + Math.random() * 60
      });
    }
    if (!confettiRAF) confettiRAF = requestAnimationFrame(tick);
  }
  function tick() {
    var ctx = confettiCanvas.getContext("2d"), dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    particles = particles.filter(function (p) { return p.life < p.max && p.y < innerHeight + 40; });
    particles.forEach(function (p) {
      p.life++; p.vx *= 0.985; p.vy = p.vy * 0.985 + p.g; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
    });
    if (particles.length) confettiRAF = requestAnimationFrame(tick);
    else { confettiRAF = 0; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  }
  function burstFrom(el, count, power) {
    if (!el) return;
    var r = el.getBoundingClientRect();
    confetti(r.left + r.width / 2, r.top + r.height / 2, count, power);
  }
  function bigCelebration() {
    if (!animOn()) return;
    confetti(innerWidth * 0.2, innerHeight * 0.7, 80, 1.5);
    confetti(innerWidth * 0.8, innerHeight * 0.7, 80, 1.5);
    setTimeout(function () { confetti(innerWidth / 2, innerHeight * 0.5, 120, 1.7); }, 350);
  }
  function countUp(el, to, ms) {
    if (!el) return;
    if (!animOn()) { el.textContent = to; return; }
    var t0 = performance.now();
    (function step(now) {
      var k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      el.textContent = Math.round(to * e);
      if (k < 1) requestAnimationFrame(step);
    })(t0);
  }
  document.getElementById("homeBtn").addEventListener("click", function () { go("#/"); });

  // ---------- home ----------
  function renderHome() {
    document.getElementById("homeBtn").hidden = true;
    var tot = { ok: 0, bad: 0, done: 0, total: QS.length };
    var cards = blocks.map(function (b) {
      var st = blockStats(b);
      tot.ok += st.ok; tot.bad += st.bad; tot.done += st.done;
      var first = b.items[0].n, last = b.items[b.items.length - 1].n;
      var finished = st.done === st.total;
      var label = st.done === 0 ? "Начать" : (finished ? "Посмотреть" : "Продолжить");
      return '<div class="card block-card" style="--i:' + b.index + '">' +
        '<h3>Блок ' + (b.index + 1) + (finished ? '<span class="badge">' + pct(st.ok, st.total) + '%</span>' : '') + '</h3>' +
        '<div class="range">Вопросы ' + first + '–' + last + ' · ' + st.total + ' шт.</div>' +
        progressBar(st, true) +
        '<div class="progress-label"><span>Отвечено ' + st.done + '/' + st.total + '</span><span>✓ ' + st.ok + ' · ✗ ' + st.bad + '</span></div>' +
        '<div class="row">' +
          '<button class="btn primary" data-open="' + b.index + '">' + label + '</button>' +
          (st.done ? '<button class="btn danger small" data-reset="' + b.index + '" title="Сбросить прогресс блока">Сбросить</button>' : '') +
        '</div></div>';
    }).join("");

    app.innerHTML =
      '<section class="card overview">' +
        '<div><h2>' + esc(DATA.title || "Python тест") + '</h2>' +
        '<div class="muted">' + QS.length + ' вопросов · ' + blocks.length + ' блоков по ' + BLOCK + '</div></div>' +
        '<div class="stats">' +
          '<div class="stat"><b>' + tot.done + '/' + tot.total + '</b><span>отвечено</span></div>' +
          '<div class="stat"><b style="color:var(--ok)">' + tot.ok + '</b><span>верно</span></div>' +
          '<div class="stat"><b style="color:var(--bad)">' + tot.bad + '</b><span>ошибок</span></div>' +
          '<div class="stat"><b>' + pct(tot.ok, tot.done) + '%</b><span>точность</span></div>' +
        '</div>' +
      '</section>' +
      '<section class="blocks">' + cards + '</section>' +
      '<div class="global-actions">' +
        (tot.done ? '<button class="btn danger" id="resetAll">Сбросить весь прогресс</button>' : '') +
      '</div>';

    app.querySelectorAll("[data-open]").forEach(function (el) {
      el.addEventListener("click", function () {
        var bi = +el.getAttribute("data-open");
        var st = blockStats(blocks[bi]);
        go(st.done === st.total ? "#/result/" + (bi + 1) : "#/block/" + (bi + 1));
      });
    });
    app.querySelectorAll("[data-reset]").forEach(function (el) {
      el.addEventListener("click", function () { resetBlock(+el.getAttribute("data-reset"), true); });
    });
    var ra = document.getElementById("resetAll");
    if (ra) ra.addEventListener("click", function () {
      if (!confirm("Сбросить прогресс по ВСЕМ блокам? Это действие нельзя отменить.")) return;
      state = emptyState(); save(); renderHome(); toast("Весь прогресс сброшен");
    });
  }

  function resetBlock(bi, ask) {
    if (ask && !confirm("Сбросить прогресс блока " + (bi + 1) + "?")) return false;
    blocks[bi].items.forEach(function (q) { delete state.answers[q.n]; delete state.hints[q.n]; });
    state.pos[bi] = 0; save();
    if (location.hash === "" || location.hash === "#/") renderHome(); else route();
    toast("Прогресс блока " + (bi + 1) + " сброшен");
    return true;
  }

  // ---------- quiz ----------
  var view = null; // {bi, qi}
  var navDir = 0, lastKey = "", justAnswered = null;

  function renderQuiz(bi, qi) {
    var b = blocks[bi];
    if (!b) return go("#/");
    if (qi === undefined) qi = state.pos[bi] || 0;
    qi = Math.max(0, Math.min(b.items.length - 1, qi));
    state.pos[bi] = qi; save();
    view = { bi: bi, qi: qi };
    document.getElementById("homeBtn").hidden = false;

    var q = b.items[qi];
    var st = blockStats(b);
    var chosen = state.answers[q.n];
    var answered = chosen !== undefined;
    var hintOpen = !!state.hints[q.n];

    var opts = q.options.map(function (o, idx) {
      var cls = "option" + (q.mono ? " mono" : "");
      if (answered) {
        if (isCorrect(q, idx)) cls += " correct";
        else if (idx === chosen) cls += " wrong";
        else cls += " dim";
      }
      return '<li><button class="' + cls + '" data-opt="' + idx + '"' + (answered ? " disabled" : "") + '>' +
        '<span class="letter">' + LETTERS[idx] + '</span><span class="otext">' + esc(o) + '</span></button></li>';
    }).join("");

    var feedback = "";
    if (answered) {
      feedback = isCorrect(q, chosen)
        ? '<div class="feedback ok">✓ Дұрыс! / Верно!</div>'
        : '<div class="feedback bad">✗ Қате / Неверно. Дұрыс жауап: ' + LETTERS[q.answer] + '</div>';
    }

    var explain = (hintOpen || answered) ? explainHtml(q) : "";

    var grid = b.items.map(function (x, k) {
      var a = state.answers[x.n], c = "";
      if (a !== undefined) c = isCorrect(x, a) ? "ok" : "bad";
      if (k === qi) c += " current";
      return '<button class="' + c + '" data-jump="' + k + '" title="Вопрос ' + x.n + '">' + (k + 1) + '</button>';
    }).join("");

    var isLast = qi === b.items.length - 1;
    var key = bi + ":" + qi;
    var enter = key !== lastKey ? (navDir < 0 ? " enter-prev" : " enter-next") : "";
    lastKey = key; navDir = 0;
    var streakHtml = '<span class="streak' + (state.streak >= 3 ? " hot" : "") + (justAnswered && justAnswered.ok ? " bump" : "") +
      '" title="Серия правильных ответов подряд (рекорд: ' + state.best + ')">🔥 ' + state.streak + '</span>';

    app.innerHTML =
      '<div class="quiz-head">' +
        '<div class="counter">Блок ' + (bi + 1) + ' · ' + (qi + 1) + ' / ' + b.items.length + '</div>' +
        '<div class="score">' + streakHtml + ' ✓ ' + st.ok + ' · ✗ ' + st.bad + ' · осталось ' + (st.total - st.done) + '</div>' +
      '</div>' +
      '<div class="quiz-progress">' + progressBar(st) + '</div>' +
      '<article class="card q-card' + enter + (justAnswered ? (justAnswered.ok ? " answered-ok" : " shake") : "") + '">' +
        '<div class="q-top">' +
          '<span class="q-num">№' + q.n + '</span>' +
          '<p class="q-text">' + esc(q.q) + '</p>' +
          '<button class="hint-btn" id="hintBtn" aria-expanded="' + (hintOpen || answered) + '" title="Показать правильный ответ и объяснение">💡</button>' +
        '</div>' +
        (q.code ? '<pre class="code"><code>' + esc(q.code) + '</code></pre>' : '') +
        '<ul class="options">' + opts + '</ul>' +
        feedback +
        '<div id="explainBox">' + explain + '</div>' +
      '</article>' +
      '<div class="nav">' +
        '<button class="btn" id="prevBtn"' + (qi === 0 ? " disabled" : "") + '>← Назад</button>' +
        (isLast
          ? '<button class="btn primary" id="finishBtn">Завершить блок</button>'
          : '<button class="btn primary" id="nextBtn">Далее →</button>') +
      '</div>' +
      '<details class="grid-toggle card"><summary>Все вопросы блока</summary><div class="qgrid">' + grid + '</div></details>';

    app.querySelectorAll("[data-opt]").forEach(function (el) {
      el.addEventListener("click", function () { answer(+el.getAttribute("data-opt")); });
    });
    app.querySelectorAll("[data-jump]").forEach(function (el) {
      el.addEventListener("click", function () { var k = +el.getAttribute("data-jump"); navDir = k < qi ? -1 : 1; renderQuiz(bi, k); window.scrollTo(0, 0); });
    });
    document.getElementById("hintBtn").addEventListener("click", function () {
      if (answered) { document.getElementById("explainBox").scrollIntoView({ behavior: "smooth", block: "nearest" }); return; }
      state.hints[q.n] = !state.hints[q.n]; save(); renderQuiz(bi, qi);
    });
    document.getElementById("prevBtn").addEventListener("click", function () { move(-1); });
    var nb = document.getElementById("nextBtn");
    if (nb) nb.addEventListener("click", function () { move(1); });
    var fb = document.getElementById("finishBtn");
    if (fb) fb.addEventListener("click", finishBlock);

    if (justAnswered) {
      var ja = justAnswered; justAnswered = null;
      if (ja.ok) {
        var okBtn = app.querySelector('.option.correct[data-opt="' + ja.idx + '"]');
        burstFrom(okBtn, ja.milestone ? 90 : 28, ja.milestone ? 1.3 : 0.8);
        if (ja.milestone) toast("🔥 " + ja.milestone + " подряд! Так держать!");
      }
    }
  }

  function explainHtml(q) {
    var correctLetters = [q.answer].concat(q.also || []).sort().map(function (i) { return LETTERS[i]; });
    var correctTexts = [q.answer].concat(q.also || []).sort().map(function (i) { return q.options[i]; });
    return '<div class="explain">' +
      '<h4>💡 Дұрыс жауап: ' + correctLetters.join(", ") + '</h4>' +
      '<p class="' + (q.mono ? "mono" : "") + '" style="white-space:pre-wrap;font-weight:600">' + correctTexts.map(esc).join("<br>") + '</p>' +
      '<p>' + rich(q.explain) + '</p>' +
      (q.explainRu ? '<p class="ru">🇷🇺 ' + rich(q.explainRu) + '</p>' : '') +
      (q.flag ? '<p class="flag">⚠️ В оригинальном тесте у этого вопроса есть неточность — см. объяснение.</p>' : '') +
      '</div>';
  }

  function answer(idx) {
    if (!view) return;
    var q = blocks[view.bi].items[view.qi];
    if (state.answers[q.n] !== undefined) return;
    state.answers[q.n] = idx;
    var ok = isCorrect(q, idx), milestone = 0;
    if (ok) {
      state.streak = (state.streak || 0) + 1;
      if (state.streak > (state.best || 0)) state.best = state.streak;
      if (state.streak % 5 === 0) milestone = state.streak;
    } else state.streak = 0;
    save();
    justAnswered = { ok: ok, idx: idx, milestone: milestone };
    renderQuiz(view.bi, view.qi);
  }

  function move(d) {
    if (!view) return;
    var b = blocks[view.bi];
    var n = view.qi + d;
    if (n < 0 || n >= b.items.length) return;
    navDir = d;
    renderQuiz(view.bi, n);
    window.scrollTo(0, 0);
  }

  function finishBlock() {
    var b = blocks[view.bi], st = blockStats(b);
    if (st.done < st.total && !confirm("Ещё не отвечено: " + (st.total - st.done) + ". Всё равно показать результат?")) return;
    go("#/result/" + (view.bi + 1));
  }

  // ---------- result ----------
  function renderResult(bi) {
    var b = blocks[bi];
    if (!b) return go("#/");
    view = null;
    document.getElementById("homeBtn").hidden = false;
    var st = blockStats(b);
    var p = pct(st.ok, st.total);
    var mood = p >= 90 ? "🏆 Отлично!" : p >= 75 ? "👍 Хорошо!" : p >= 50 ? "🙂 Неплохо, но есть что повторить" : "📚 Нужно повторить материал";
    var wrong = [], skipped = [];
    b.items.forEach(function (q, k) {
      var a = state.answers[q.n];
      if (a === undefined) skipped.push(k); else if (!isCorrect(q, a)) wrong.push(k);
    });
    var list = function (arr, title) {
      if (!arr.length) return "";
      return '<div class="wrong-list"><b>' + title + ' (' + arr.length + '):</b><ul>' + arr.map(function (k) {
        var q = b.items[k];
        return '<li><button data-jump="' + k + '">№' + q.n + '</button> — ' + esc(q.q.length > 80 ? q.q.slice(0, 80) + "…" : q.q) + '</li>';
      }).join("") + '</ul></div>';
    };
    app.innerHTML =
      '<section class="card result' + (p >= 75 ? " celebrate" : "") + '">' +
        '<div class="trophy">' + (p >= 90 ? "🏆" : p >= 75 ? "🎉" : p >= 50 ? "💪" : "📚") + '</div>' +
        '<div class="muted">Блок ' + (bi + 1) + ' · результат</div>' +
        '<div class="big"><span id="countUp">0</span> / ' + st.total + '</div>' +
        '<div>' + p + '% · ' + mood + '</div>' +
        '<div style="margin-top:12px">' + progressBar(st, true) + '</div>' +
        '<div class="progress-label" style="margin-top:6px"><span>✓ верно: ' + st.ok + '</span><span>✗ ошибок: ' + st.bad + '</span><span>— пропущено: ' + (st.total - st.done) + '</span></div>' +
        '<div class="actions">' +
          (wrong.length ? '<button class="btn primary" id="retryWrong">Перерешать ошибки (' + wrong.length + ')</button>' : '') +
          (bi + 1 < blocks.length ? '<button class="btn' + (wrong.length ? '' : ' primary') + '" id="nextBlock">Следующий блок →</button>' : '') +
          '<button class="btn" id="review">Просмотреть ответы</button>' +
          '<button class="btn danger" id="restart">Пройти блок заново</button>' +
          '<button class="btn" id="toHome">На главную</button>' +
        '</div>' +
        list(wrong, "Ошибки") + list(skipped, "Пропущено") +
      '</section>';

    countUp(document.getElementById("countUp"), st.ok, 1100);
    if (p >= 75) setTimeout(bigCelebration, 250);
    var on = function (id, fn) { var el = document.getElementById(id); if (el) el.addEventListener("click", fn); };
    on("retryWrong", function () {
      wrong.forEach(function (k) { var q = b.items[k]; delete state.answers[q.n]; delete state.hints[q.n]; });
      state.pos[bi] = wrong[0]; save(); go("#/block/" + (bi + 1));
    });
    on("nextBlock", function () { go("#/block/" + (bi + 2)); });
    on("review", function () { state.pos[bi] = 0; save(); go("#/block/" + (bi + 1)); });
    on("restart", function () { if (resetBlock(bi, true)) go("#/block/" + (bi + 1)); });
    on("toHome", function () { go("#/"); });
    app.querySelectorAll("[data-jump]").forEach(function (el) {
      el.addEventListener("click", function () { state.pos[bi] = +el.getAttribute("data-jump"); save(); go("#/block/" + (bi + 1)); });
    });
  }

  // ---------- keyboard ----------
  document.addEventListener("keydown", function (e) {
    if (!view || e.ctrlKey || e.metaKey || e.altKey) return;
    var tg = e.target, tn = tg && tg.tagName;
    if (tn === "INPUT" || tn === "TEXTAREA" || tn === "SELECT" || (tg && tg.isContentEditable)) return;
    if (tg && tg.closest && tg.closest("#pq-player")) return;
    var k = e.key.toLowerCase();
    var map = { "1": 0, "2": 1, "3": 2, "4": 3, "5": 4, "a": 0, "b": 1, "c": 2, "d": 3, "e": 4 };
    if (k in map) {
      var q = blocks[view.bi].items[view.qi];
      if (map[k] < q.options.length) answer(map[k]);
    } else if (k === "arrowright") move(1);
    else if (k === "arrowleft") move(-1);
    else if (k === "h" || k === "?") { var hb = document.getElementById("hintBtn"); if (hb) hb.click(); }
  });

  // ---------- router ----------
  function route() {
    var h = location.hash;
    lastKey = "";
    var m;
    window.scrollTo(0, 0);
    if ((m = h.match(/^#\/block\/(\d+)$/))) renderQuiz(+m[1] - 1);
    else if ((m = h.match(/^#\/result\/(\d+)$/))) renderResult(+m[1] - 1);
    else { view = null; renderHome(); }
  }
  window.addEventListener("hashchange", route);
  route();
})();
