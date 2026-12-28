/* بينا — تطبيق أسئلة وكروت للاتنين
   كل البيانات بتتخزن على التليفون نفسه (localStorage). مفيش سيرفر ومفيش حساب. */

(function () {
  "use strict";

  var KEY = "byna.v1";
  var QUIZ_COUNT = 10;
  var BASE = 1048576; // 4^10

  /* ---------------- helpers ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad(n) { return String(n).padStart(2, "0"); }
  function todayKey(d) { d = d || new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function dateLabel(d) {
    d = d || new Date();
    try { return new Intl.DateTimeFormat("ar-EG", { weekday: "long", day: "numeric", month: "long" }).format(d); }
    catch (e) { return todayKey(d); }
  }
  function dayBefore(key) {
    var p = key.split("-");
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    d.setDate(d.getDate() - 1);
    return todayKey(d);
  }
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffled(arr, rnd) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ---------------- storage ---------------- */
  function blank() {
    return {
      v: 1,
      code: "",
      me: "",
      partner: "",
      daily: {},
      streak: { n: 0, last: "" },
      cards: { pos: {}, saved: [] },
      quiz: { lastCode: "", history: [] },
      created: todayKey()
    };
  }
  function load() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
    if (!raw) return null;
    try {
      var st = JSON.parse(raw);
      if (!st || typeof st !== "object") return null;
      var b = blank();
      for (var k in b) { if (!(k in st)) st[k] = b[k]; }
      return st;
    } catch (e) { return null; }
  }
  var state = load();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
  }

  /* ---------------- ui bits ---------------- */
  var toastTimer = null;
  function toast(msg) {
    var t = $("#toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }
  function copyText(text) {
    return new Promise(function (resolve) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { resolve(true); }, function () { resolve(fallbackCopy(text)); });
      } else { resolve(fallbackCopy(text)); }
    });
  }
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function shareText(text) {
    if (navigator.share) {
      navigator.share({ text: text }).catch(function () {});
      return;
    }
    copyText(text).then(function (ok) {
      toast(ok ? "اتنسخ، ابعته لشريكك" : "مقدرتش أنسخ، اختار النص بإيدك");
    });
  }

  /* ---------------- app data ---------------- */
  function coupleCode() { return state && state.code ? state.code : "BYNA"; }
  function appLink() { return location.origin + location.pathname; }
  function dailyQuestion() {
    var k = todayKey();
    var idx = fnv1a(coupleCode() + "|" + k) % DAILY_QUESTIONS.length;
    return { idx: idx, text: DAILY_QUESTIONS[idx], day: k };
  }
  function deckOrder(deckName) {
    var deck = CARD_DECKS.filter(function (d) { return d.name === deckName; })[0];
    if (!deck) return [];
    return shuffled(deck.cards.map(function (_, i) { return i; }), mulberry32(fnv1a(coupleCode() + "|cards|" + deckName)));
  }
  function allCards() {
    var out = [];
    CARD_DECKS.forEach(function (d) {
      d.cards.forEach(function (c, i) { out.push({ deck: d.name, emoji: d.emoji, i: i, text: c }); });
    });
    return out;
  }

  /* ---------------- quiz codes ---------------- */
  function encodeQuiz(seed, answers) {
    var v = seed * BASE;
    for (var i = 0; i < QUIZ_COUNT; i++) v += answers[i] * Math.pow(4, i);
    return v.toString(36).toUpperCase().padStart(8, "0");
  }
  function decodeQuiz(code) {
    var s = String(code || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
    if (s.length < 4 || s.length > 10) return null;
    var v = parseInt(s, 36);
    if (!isFinite(v) || v <= 0) return null;
    var seed = Math.floor(v / BASE);
    var rest = v % BASE;
    if (seed < 1 || seed > 9999) return null;
    var answers = [];
    for (var i = 0; i < QUIZ_COUNT; i++) { answers.push(rest % 4); rest = Math.floor(rest / 4); }
    if (rest !== 0) return null;
    return { seed: seed, answers: answers };
  }
  function quizQuestionsFor(seed) {
    var order = shuffled(QUIZ_QUESTIONS.map(function (_, i) { return i; }), mulberry32(seed));
    return order.slice(0, QUIZ_COUNT);
  }
  function prettyCode(c) { return c.slice(0, 4) + "-" + c.slice(4); }

  /* ---------------- views ---------------- */
  var app = $("#view");
  var nav = $("#nav");

  function go(hash) {
    if (location.hash === hash) render(); else location.hash = hash;
  }

  function route() {
    var h = (location.hash || "#/home").replace(/^#/, "");
    if (!state) return "start";
    if (h === "/" || h === "/home" || h === "") return "home";
    return h.slice(1);
  }

  function setNav(active) {
    if (!state) { nav.hidden = true; return; }
    nav.hidden = false;
    $$("a", nav).forEach(function (a) {
      a.classList.toggle("on", a.getAttribute("data-nav") === active);
    });
  }

  function render() {
    var r = route();
    if (r === "start") return renderStart();
    setNav(r);
    if (r === "daily") return renderDaily();
    if (r === "quiz") return renderQuiz();
    if (r === "cards") return renderCards();
    if (r === "settings") return renderSettings();
    return renderHome();
  }

  /* ---- onboarding ---- */
  function renderStart() {
    setNav(null);
    app.innerHTML =
      '<section class="screen start">' +
        '<div class="brand">' +
          '<div class="brand-mark">' + heartSvg() + "</div>" +
          '<h1>بينا</h1>' +
          '<p class="muted">أسئلة وكروت بينك وبين اللي بتحبه</p>' +
        "</div>" +
        '<div class="card">' +
          '<label class="field"><span>اسمك</span><input id="in-me" type="text" maxlength="24" placeholder="اكتب اسمك" autocomplete="given-name"></label>' +
          '<label class="field"><span>اسم شريكك (اختياري)</span><input id="in-partner" type="text" maxlength="24" placeholder="اكتب اسمه/اسمها"></label>' +
          '<label class="field"><span>كود الاتنين</span>' +
            '<div class="row">' +
              '<input id="in-code" type="text" maxlength="12" placeholder="مثال: BYNA7" style="text-transform:uppercase">' +
              '<button class="btn ghost" id="btn-newcode" type="button">كود جديد</button>' +
            "</div>" +
          "</label>" +
          '<p class="hint">الكود ده هو اللي بيخلي أسئلة اليوم والكروت تبقى واحدة عندكم انتوا الاتنين. اكتبوا نفس الكود على التليفونين.</p>' +
          '<button class="btn primary wide" id="btn-start" type="button">يلا نبدأ</button>' +
        "</div>" +
        '<p class="tiny">كل حاجة بتتخزن على تليفونك بس. مفيش حساب ومفيش سيرفر.</p>' +
      "</section>";

    $("#btn-newcode").addEventListener("click", function () {
      $("#in-code").value = newCoupleCode();
    });
    $("#btn-start").addEventListener("click", function () {
      var me = $("#in-me").value.trim();
      var code = $("#in-code").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!me) { toast("اكتب اسمك الأول"); $("#in-me").focus(); return; }
      if (code.length < 3) { code = newCoupleCode(); }
      state = blank();
      state.me = me;
      state.partner = $("#in-partner").value.trim();
      state.code = code;
      save();
      go("#/home");
    });
  }
  function newCoupleCode() {
    var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var out = "";
    for (var i = 0; i < 5; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }
  function heartSvg() {
    return '<svg viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="hg" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#ff6f91"/><stop offset="1" stop-color="#ffab6b"/></linearGradient></defs>' +
      '<path d="M24 41s-15-9.2-15-20.2A8.8 8.8 0 0 1 24 14a8.8 8.8 0 0 1 15 6.8C39 31.8 24 41 24 41z" fill="url(#hg)"/></svg>';
  }

  /* ---- home ---- */
  function renderHome() {
    var q = dailyQuestion();
    var answered = !!state.daily[q.day];
    var n = state.streak.n || 0;
    var who = state.partner ? esc(state.me) + " و" + esc(state.partner) : esc(state.me);
    app.innerHTML =
      '<section class="screen">' +
        '<header class="top">' +
          "<div>" +
            '<p class="tiny">أهلاً</p>' +
            '<h2 class="hello">' + who + "</h2>" +
          "</div>" +
          '<button class="chip" id="btn-code" type="button">كود: ' + esc(state.code) + "</button>" +
        "</header>" +

        '<div class="card daily-card">' +
          '<div class="row between">' +
            '<span class="pill">🔥 ' + n + " يوم متتابع</span>" +
            '<span class="tiny">' + esc(dateLabel()) + "</span>" +
          "</div>" +
          '<p class="q">' + esc(q.text) + "</p>" +
          (answered
            ? '<p class="answered">إجابتك: ' + esc(state.daily[q.day]) + "</p>"
            : "") +
          '<button class="btn primary wide" id="btn-daily" type="button">' +
            (answered ? "شوف إجابتك أو عدّلها" : "جاوب سؤال النهاردة") + "</button>" +
        "</div>" +

        '<div class="grid">' +
          '<a class="tile" href="#/quiz"><span class="tile-emoji">💭</span><b>بتعرفني قد إيه؟</b><span class="tiny">اعمل اختبار أو حل اختبار شريكك</span></a>' +
          '<a class="tile" href="#/cards"><span class="tile-emoji">🃏</span><b>كروت الكلام</b><span class="tiny">' + allCards().length + " كارت في خمس مجموعات</span></a>" +
        "</div>" +

        '<p class="tiny center">كل حاجة بتتخزن على تليفونك انت بس. الكود بيخلي سؤال اليوم وترتيب الكروت واحد عندكم الاتنين، ومش بيبعت إجابات بينكم.</p>' +
      "</section>";

    $("#btn-code").addEventListener("click", function () {
      copyText(state.code).then(function (ok) { toast(ok ? "الكود اتنسخ" : "الكود: " + state.code); });
    });
    $("#btn-daily").addEventListener("click", function () { go("#/daily"); });
  }

  /* ---- daily ---- */
  function renderDaily() {
    var q = dailyQuestion();
    var mine = state.daily[q.day] || "";
    var history = Object.keys(state.daily).sort().reverse().filter(function (k) { return k !== q.day; }).slice(0, 7);
    app.innerHTML =
      '<section class="screen">' +
        '<header class="top"><h2>سؤال اليوم</h2><span class="pill">🔥 ' + (state.streak.n || 0) + "</span></header>" +
        '<p class="tiny">' + esc(dateLabel()) + "</p>" +
        '<div class="card">' +
          '<p class="q big">' + esc(q.text) + "</p>" +
          '<label class="field"><span>إجابتك</span>' +
            '<textarea id="ta-answer" rows="4" maxlength="600" placeholder="اكتب براحتك...">' + esc(mine) + "</textarea>" +
          "</label>" +
          '<div class="row gap">' +
            '<button class="btn primary" id="btn-save" type="button">' + (mine ? "حدّث الإجابة" : "احفظ الإجابة") + "</button>" +
            '<button class="btn ghost" id="btn-share-q" type="button">ابعت السؤال</button>' +
          "</div>" +
        "</div>" +
        (history.length
          ? '<h3 class="sec">إجابات فاتت</h3><div class="stack">' +
            history.map(function (k) {
              var idx = fnv1a(coupleCode() + "|" + k) % DAILY_QUESTIONS.length;
              return '<div class="card slim"><p class="tiny">' + esc(k) + "</p>" +
                '<p class="q small">' + esc(DAILY_QUESTIONS[idx]) + "</p>" +
                '<p class="answered">' + esc(state.daily[k]) + "</p></div>";
            }).join("") + "</div>"
          : "") +
      "</section>";

    $("#btn-save").addEventListener("click", function () {
      var v = $("#ta-answer").value.trim();
      if (!v) { toast("اكتب إجابتك الأول"); return; }
      state.daily[q.day] = v;
      if (state.streak.last !== q.day) {
        state.streak.n = state.streak.last === dayBefore(q.day) ? (state.streak.n || 0) + 1 : 1;
        state.streak.last = q.day;
      }
      save();
      toast("اتحفظت ✅");
      render();
    });
    $("#btn-share-q").addEventListener("click", function () {
      shareText("سؤال النهاردة في بينا:\n" + q.text + "\n\nالتطبيق: " + appLink());
    });
  }

  /* ---- quiz ---- */
  var quizSession = null;

  function renderQuiz() {
    if (quizSession) return renderQuizStep();
    var last = state.quiz.lastCode;
    app.innerHTML =
      '<section class="screen">' +
        '<header class="top"><h2>بتعرفني قد إيه؟</h2></header>' +
        '<div class="card">' +
          "<h3>اعمل اختبار عنك</h3>" +
          '<p class="muted">هنجاوب عشرة أسئلة عنك انت، وفي الآخر يطلع كود. ابعت الكود لشريكك، وهو يحل ويشوف جاب كام من عشرة.</p>' +
          '<button class="btn primary wide" id="btn-make" type="button">ابدأ اختبار عني</button>' +
        "</div>" +
        '<div class="card">' +
          "<h3>حل اختبار شريكك</h3>" +
          '<p class="muted">لو شريكك بعتلك كود، اكتبه هنا وجاوب انت عن إجاباته.</p>' +
          '<label class="field"><span>كود الاختبار</span><input id="in-quizcode" type="text" maxlength="12" placeholder="مثال: 1K3F9Q2M" style="text-transform:uppercase"></label>' +
          '<button class="btn primary wide" id="btn-solve" type="button">ابدأ الحل</button>' +
        "</div>" +
        (last ? '<p class="tiny center">آخر كود عملته: <b>' + esc(prettyCode(last)) + "</b></p>" : "") +
        (state.quiz.history.length
          ? '<h3 class="sec">نتايج سابقة</h3><div class="stack">' + state.quiz.history.slice(-5).reverse().map(function (h) {
              return '<div class="card slim row between"><span class="tiny">' + esc(h.date) + "</span><span><b>" + h.score + "</b> من 10</span></div>";
            }).join("") + "</div>"
          : "") +
      "</section>";

    $("#btn-make").addEventListener("click", function () {
      var seed = 1 + Math.floor(Math.random() * 9999);
      quizSession = { mode: "make", seed: seed, qIdx: quizQuestionsFor(seed), answers: [], step: 0 };
      render();
    });
    $("#btn-solve").addEventListener("click", function () {
      var parsed = decodeQuiz($("#in-quizcode").value);
      if (!parsed) { toast("الكود مش مظبوط، راجعه تاني"); return; }
      quizSession = { mode: "solve", seed: parsed.seed, qIdx: quizQuestionsFor(parsed.seed), answers: [], partner: parsed.answers, step: 0 };
      render();
    });
  }

  function renderQuizStep() {
    var s = quizSession;
    if (s.step >= QUIZ_COUNT) return renderQuizResult();
    var qi = s.qIdx[s.step];
    var question = QUIZ_QUESTIONS[qi];
    app.innerHTML =
      '<section class="screen">' +
        '<header class="top">' +
          '<h2>' + (s.mode === "make" ? "اختبار عني" : "بحل اختبار شريكي") + "</h2>" +
          '<button class="btn tiny-btn" id="btn-quit" type="button">إلغاء</button>' +
        "</header>" +
        '<div class="bar"><i style="width:' + Math.round((s.step / QUIZ_COUNT) * 100) + '%"></i></div>' +
        '<p class="tiny">سؤال ' + (s.step + 1) + " من " + QUIZ_COUNT + "</p>" +
        '<div class="card">' +
          '<p class="q">' + esc(question.q) + "</p>" +
          '<div class="options">' +
            question.o.map(function (opt, i) {
              return '<button class="opt" data-opt="' + i + '" type="button">' + esc(opt) + "</button>";
            }).join("") +
          "</div>" +
        "</div>" +
        (s.step > 0 ? '<button class="btn ghost" id="btn-back" type="button">السؤال اللي فات</button>' : "") +
      "</section>";

    $$(".opt", app).forEach(function (b) {
      b.addEventListener("click", function () {
        s.answers[s.step] = Number(b.getAttribute("data-opt"));
        s.answers.length = s.step + 1;
        s.step += 1;
        render();
      });
    });
    $("#btn-quit").addEventListener("click", function () { quizSession = null; render(); });
    if ($("#btn-back")) $("#btn-back").addEventListener("click", function () { s.step = Math.max(0, s.step - 1); render(); });
  }

  function renderQuizResult() {
    var s = quizSession;
    if (s.mode === "make") {
      var code = encodeQuiz(s.seed, s.answers);
      state.quiz.lastCode = code;
      save();
      app.innerHTML =
        '<section class="screen">' +
          '<header class="top"><h2>تمام، الاختبار جاهز</h2></header>' +
          '<div class="card center">' +
            '<p class="tiny">كود اختبارك</p>' +
            '<p class="code">' + esc(prettyCode(code)) + "</p>" +
            '<p class="muted">ابعت الكود ده لشريكك، وهو يكتبه في التطبيق ويحل الأسئلة العشرة ويطلعله نتيجته.</p>' +
            '<div class="row gap center">' +
              '<button class="btn primary" id="btn-share-code" type="button">ابعت الكود</button>' +
              '<button class="btn ghost" id="btn-copy-code" type="button">انسخ</button>' +
            "</div>" +
          "</div>" +
          '<div class="card slim">' +
            "<h3>إجاباتك</h3>" +
            s.qIdx.map(function (qi, i) {
              var q = QUIZ_QUESTIONS[qi];
              return '<p class="tiny"><b>' + esc(q.q) + "</b> — " + esc(q.o[s.answers[i]]) + "</p>";
            }).join("") +
          "</div>" +
          '<button class="btn ghost wide" id="btn-done" type="button">خلاص</button>' +
        "</section>";
      $("#btn-done").addEventListener("click", function () { quizSession = null; render(); });
      $("#btn-copy-code").addEventListener("click", function () {
        copyText(code).then(function (ok) { toast(ok ? "الكود اتنسخ" : "الكود: " + code); });
      });
      $("#btn-share-code").addEventListener("click", function () {
        shareText("اعملتلك اختبار في بينا 💭\nافتح " + appLink() + "\nواكتب الكود ده: " + prettyCode(code) + "\nوجاوب عشرة أسئلة عني وشوف جبت كام من عشرة.");
      });
      return;
    }

    var score = 0;
    var rows = s.qIdx.map(function (qi, i) {
      var ok = s.answers[i] === s.partner[i];
      if (ok) score++;
      var q = QUIZ_QUESTIONS[qi];
      return '<div class="card slim' + (ok ? " ok" : " bad") + '">' +
        '<p class="q small">' + esc(q.q) + "</p>" +
        '<p class="tiny">انت اخترت: ' + esc(q.o[s.answers[i]]) + "</p>" +
        '<p class="tiny">الإجابة الصح: ' + esc(q.o[s.partner[i]]) + "</p>" +
        "</div>";
    }).join("");

    state.quiz.history.push({ date: todayKey(), score: score });
    if (state.quiz.history.length > 20) state.quiz.history = state.quiz.history.slice(-20);
    save();

    app.innerHTML =
      '<section class="screen">' +
        '<header class="top"><h2>النتيجة</h2></header>' +
        '<div class="card center">' +
          '<p class="score">' + score + "<span>/10</span></p>" +
          '<p class="muted">' + (score >= 8 ? "انت عارفه كويس جداً 💚" : score >= 5 ? "مش وحش، لسه فيه أسئلة تتعرفوا عليها 😄" : "شكلك محتاج قعدة تتعرفوا فيها أكتر 😅") + "</p>" +
        "</div>" +
        '<div class="stack">' + rows + "</div>" +
        '<button class="btn primary wide" id="btn-done2" type="button">تمام</button>' +
      "</section>";
    $("#btn-done2").addEventListener("click", function () { quizSession = null; render(); });
  }

  /* ---- cards ---- */
  var cardDeck = "";

  function renderCards() {
    if (!cardDeck) cardDeck = CARD_DECKS[0].name;
    var deck = CARD_DECKS.filter(function (d) { return d.name === cardDeck; })[0];
    var order = deckOrder(cardDeck);
    var pos = state.cards.pos[cardDeck] || 0;
    if (pos >= order.length) pos = 0;
    var text = deck.cards[order[pos]];
    var savedKey = cardDeck + "::" + order[pos];
    var isSaved = state.cards.saved.indexOf(savedKey) !== -1;

    app.innerHTML =
      '<section class="screen">' +
        '<header class="top"><h2>كروت الكلام</h2></header>' +
        '<div class="chips">' +
          CARD_DECKS.map(function (d) {
            return '<button class="chip' + (d.name === cardDeck ? " on" : "") + '" data-deck="' + esc(d.name) + '" type="button">' + d.emoji + " " + esc(d.name) + "</button>";
          }).join("") +
        "</div>" +
        '<div class="card card-face">' +
          '<span class="pill">' + deck.emoji + " " + esc(deck.name) + "</span>" +
          '<p class="q big center">' + esc(text) + "</p>" +
          '<p class="tiny center">كارت ' + (pos + 1) + " من " + order.length + "</p>" +
        "</div>" +
        '<div class="row gap">' +
          '<button class="btn ghost" id="btn-prev" type="button">اللي فات</button>' +
          '<button class="btn primary" id="btn-next" type="button">كارت تاني</button>' +
          '<button class="btn ghost" id="btn-save-card" type="button">' + (isSaved ? "★ محفوظ" : "☆ احفظ") + "</button>" +
        "</div>" +
        (state.cards.saved.length ? '<h3 class="sec">محفوظة</h3><div class="stack">' + savedCardsHtml() + "</div>" : "") +
      "</section>";

    $$("[data-deck]", app).forEach(function (b) {
      b.addEventListener("click", function () { cardDeck = b.getAttribute("data-deck"); render(); });
    });
    $("#btn-next").addEventListener("click", function () {
      state.cards.pos[cardDeck] = (pos + 1) % order.length;
      save(); render();
    });
    $("#btn-prev").addEventListener("click", function () {
      state.cards.pos[cardDeck] = (pos - 1 + order.length) % order.length;
      save(); render();
    });
    $("#btn-save-card").addEventListener("click", function () {
      if (isSaved) {
        state.cards.saved = state.cards.saved.filter(function (k) { return k !== savedKey; });
        toast("اتشال من المحفوظة");
      } else {
        state.cards.saved.push(savedKey);
        toast("اتحفظ في المحفوظة ★");
      }
      save(); render();
    });
    $$("[data-unsave]", app).forEach(function (b) {
      b.addEventListener("click", function () {
        var k = b.getAttribute("data-unsave");
        state.cards.saved = state.cards.saved.filter(function (x) { return x !== k; });
        save(); render();
      });
    });
  }
  function savedCardsHtml() {
    return state.cards.saved.map(function (k) {
      var parts = k.split("::");
      var deck = CARD_DECKS.filter(function (d) { return d.name === parts[0]; })[0];
      if (!deck) return "";
      var text = deck.cards[Number(parts[1])];
      if (!text) return "";
      return '<div class="card slim"><p class="tiny">' + deck.emoji + " " + esc(deck.name) + "</p>" +
        '<p class="q small">' + esc(text) + "</p>" +
        '<button class="btn tiny-btn" data-unsave="' + esc(k) + '" type="button">شيل</button></div>';
    }).join("");
  }

  /* ---- settings ---- */
  function renderSettings() {
    app.innerHTML =
      '<section class="screen">' +
        '<header class="top"><h2>الإعدادات</h2></header>' +
        '<div class="card">' +
          '<label class="field"><span>اسمك</span><input id="s-me" type="text" maxlength="24" value="' + esc(state.me) + '"></label>' +
          '<label class="field"><span>اسم شريكك</span><input id="s-partner" type="text" maxlength="24" value="' + esc(state.partner) + '"></label>' +
          '<label class="field"><span>كود الاتنين</span><input id="s-code" type="text" maxlength="12" value="' + esc(state.code) + '" style="text-transform:uppercase"></label>' +
          '<p class="hint">لو غيرت الكود، سؤال اليوم والكروت هيتغيروا. الإجابات القديمة بتفضل محفوظة.</p>' +
          '<button class="btn primary wide" id="s-save" type="button">احفظ</button>' +
        "</div>" +
        '<div class="card">' +
          "<h3>لينك التطبيق</h3>" +
          '<p class="muted" dir="ltr" style="text-align:left;font-size:13px;word-break:break-all">' + esc(appLink()) + "</p>" +
          '<button class="btn primary wide" id="s-share-link" type="button">ابعت اللينك لشريكك</button>' +
        "</div>" +
        '<div class="card">' +
          "<h3>تثبيت التطبيق على الموبايل</h3>" +
          '<p class="muted">آيفون: افتح اللينك في Safari ← زر المشاركة ← «إضافة إلى الشاشة الرئيسية».</p>' +
          '<p class="muted">أندرويد: افتح اللينك في Chrome ← القائمة (⋮) ← «إضافة إلى الشاشة الرئيسية».</p>' +
        "</div>" +
        '<div class="card">' +
          "<h3>عن بينا</h3>" +
          '<p class="muted">تجربة أولية. كل حاجة بتتخزن على تليفونك انت بس، مفيش حسابات ولا سيرفر، ومحدش بيشوف إجاباتك غيرك.</p>' +
          '<p class="muted">الاختبار شغال بالكود: صاحب الاختبار يبعت الكود، والتاني يحل. مفيش مزامنة لحظية بين التليفونين في النسخة دي.</p>' +
        "</div>" +
        '<button class="btn danger wide" id="s-reset" type="button">امسح كل البيانات من التليفون</button>' +
      "</section>";

    $("#s-save").addEventListener("click", function () {
      var me = $("#s-me").value.trim();
      var code = $("#s-code").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!me) { toast("الاسم مينفعش يبقى فاضي"); return; }
      state.me = me;
      state.partner = $("#s-partner").value.trim();
      if (code.length >= 3) state.code = code;
      save();
      toast("اتحفظ");
      render();
    });
    $("#s-share-link").addEventListener("click", function () {
      shareText("التطبيق اللي عملتهولك 💞 " + appLink() + "\nافتحه، اكتب كودنا " + state.code + "، وهتلاقي سؤال اليوم والكروت.");
    });
    $("#s-reset").addEventListener("click", function () {
      if (confirmReset()) {
        try { localStorage.removeItem(KEY); } catch (e) {}
        state = null;
        location.hash = "#/start";
        render();
      }
    });
  }
  var resetArmed = false;
  function confirmReset() {
    if (resetArmed) { resetArmed = false; return true; }
    resetArmed = true;
    toast("اضغط تاني عشان تأكد المسح");
    setTimeout(function () { resetArmed = false; }, 3000);
    return false;
  }

  /* ---------------- boot ---------------- */
  window.addEventListener("hashchange", render);
  render();

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js").catch(function () {});
    });
  }
})();
