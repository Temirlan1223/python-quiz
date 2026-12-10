/* Music player — iTunes / Deezer previews, Audius full tracks, local files, YouTube links.
   Lives outside #app, so quiz navigation never interrupts the music. No API keys. */
(function () {
  "use strict";

  var KEY = "pyquiz-player-v1";
  var APP_NAME = "pyquiz-github-pages";
  var SOURCES = {
    itunes: { label: "iTunes", full: false },
    deezer: { label: "Deezer", full: false },
    audius: { label: "Audius", full: true },
    local: { label: "Файл", full: true },
    youtube: { label: "YouTube", full: true }
  };
  var CHIPS = {
    "СНГ": ["Miyagi & Andy Panda", "Скриптонит", "Macan", "Jah Khalib", "Ирина Кайратовна", "Kairat Nurtas", "Dimash", "Баста", "Zivert", "Ninety One", "HammAli & Navai", "Тима Белорусских", "Instasamka", "Moldanazar"],
    "США": ["The Weeknd", "Drake", "Taylor Swift", "Kendrick Lamar", "Billie Eilish", "Travis Scott", "Eminem", "Post Malone", "Ariana Grande", "Imagine Dragons"],
    "Для учёбы": ["lofi", "chill", "study beats", "piano"]
  };

  // ---------- state ----------
  var S = {
    queue: [], index: -1, shuffle: false, repeat: "off", volume: 0.8, muted: false,
    favorites: [], playlists: [], source: "itunes", country: "KZ", query: "",
    collapsed: false, tab: "search", time: 0
  };
  try {
    var saved = JSON.parse(localStorage.getItem(KEY) || "null");
    if (saved && typeof saved === "object") for (var k in saved) if (k in S) S[k] = saved[k];
  } catch (e) { /* ignore corrupted storage */ }
  if (!Array.isArray(S.queue)) S.queue = [];
  if (!Array.isArray(S.favorites)) S.favorites = [];
  if (!Array.isArray(S.playlists)) S.playlists = [];
  if (S.index >= S.queue.length) S.index = S.queue.length ? 0 : -1;

  var saveTimer;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      var copy = {};
      for (var k in S) copy[k] = S[k];
      // local files are blob: URLs that die with the tab -> never persist them
      var cur = S.queue[S.index];
      copy.queue = S.queue.filter(function (t) { return t.src !== "local"; });
      copy.index = cur && cur.src !== "local" ? copy.queue.indexOf(cur) : (copy.queue.length ? 0 : -1);
      try { localStorage.setItem(KEY, JSON.stringify(copy)); } catch (e) {}
    }, 150);
  }

  // ---------- helpers ----------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m + ":" + (s < 10 ? "0" : "") + s;
  }
  function key(t) { return t.src + ":" + t.id; }
  function isFav(t) { return !!t && S.favorites.some(function (f) { return key(f) === key(t); }); }
  var toastTimer;
  function toast(msg) {
    var t = document.querySelector(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }
  var jsonpN = 0;
  function jsonp(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var cb = "__pq_jsonp" + (++jsonpN) + "_" + Date.now();
      var s = document.createElement("script");
      var done = function () { delete window[cb]; s.remove(); clearTimeout(tm); };
      var tm = setTimeout(function () { done(); reject(new Error("timeout")); }, timeoutMs || 10000);
      window[cb] = function (data) { done(); resolve(data); };
      s.onerror = function () { done(); reject(new Error("network")); };
      s.src = url + (url.indexOf("?") === -1 ? "?" : "&") + "callback=" + cb;
      document.head.appendChild(s);
    });
  }
  function fetchJson(url, timeoutMs) {
    var ctl = window.AbortController ? new AbortController() : null;
    var tm = setTimeout(function () { if (ctl) ctl.abort(); }, timeoutMs || 10000);
    return fetch(url, ctl ? { signal: ctl.signal } : {}).then(function (r) {
      clearTimeout(tm);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }, function (e) { clearTimeout(tm); throw e; });
  }

  // ---------- sources ----------
  var audiusHost = null;
  function getAudiusHost() {
    if (audiusHost) return Promise.resolve(audiusHost);
    return fetchJson("https://api.audius.co", 8000).then(function (d) {
      var list = (d && d.data) || [];
      audiusHost = list.length ? list[Math.floor(Math.random() * list.length)] : "https://api.audius.co";
      return audiusHost;
    }).catch(function () { audiusHost = "https://api.audius.co"; return audiusHost; });
  }

  function searchItunes(q) {
    var url = "https://itunes.apple.com/search?media=music&entity=song&limit=40&country=" +
      encodeURIComponent(S.country) + "&term=" + encodeURIComponent(q);
    // JSONP is officially supported by the iTunes Search API and works from any origin (incl. file://)
    return jsonp(url).catch(function () { return fetchJson(url); }).then(function (d) {
      return (d.results || []).filter(function (r) { return r.previewUrl; }).map(function (r) {
        return {
          src: "itunes", id: String(r.trackId), title: r.trackName, artist: r.artistName,
          album: r.collectionName || "",
          cover: (r.artworkUrl100 || "").replace("100x100bb", "300x300bb"),
          url: r.previewUrl, duration: (r.trackTimeMillis || 0) / 1000, preview: true
        };
      });
    });
  }
  function searchDeezer(q) {
    return jsonp("https://api.deezer.com/search?limit=40&output=jsonp&q=" + encodeURIComponent(q)).then(function (d) {
      if (d && d.error) throw new Error(d.error.message || "Deezer error");
      return ((d && d.data) || []).filter(function (r) { return r.preview; }).map(function (r) {
        return {
          src: "deezer", id: String(r.id), title: r.title, artist: r.artist && r.artist.name,
          album: r.album && r.album.title, cover: r.album && (r.album.cover_medium || r.album.cover),
          url: r.preview, duration: r.duration, preview: true
        };
      });
    });
  }
  function searchAudius(q) {
    return getAudiusHost().then(function (h) {
      return fetchJson(h + "/v1/tracks/search?limit=40&app_name=" + APP_NAME + "&query=" + encodeURIComponent(q));
    }).then(function (d) {
      return ((d && d.data) || []).filter(function (r) { return r.is_streamable !== false; }).map(function (r) {
        var a = r.artwork || {};
        return {
          src: "audius", id: String(r.id), title: r.title, artist: r.user && r.user.name,
          album: r.genre || "", cover: a["480x480"] || a["150x150"] || "",
          duration: r.duration, preview: false
        };
      });
    });
  }
  var SEARCH = { itunes: searchItunes, deezer: searchDeezer, audius: searchAudius };

  function resolveUrl(t, fresh) {
    if (t.src === "audius") {
      return getAudiusHost().then(function (h) {
        return h + "/v1/tracks/" + encodeURIComponent(t.id) + "/stream?app_name=" + APP_NAME;
      });
    }
    if (t.src === "deezer" && fresh) {
      // Deezer preview links are signed and expire -> refresh by track id
      return jsonp("https://api.deezer.com/track/" + encodeURIComponent(t.id) + "?output=jsonp").then(function (d) {
        if (!d || !d.preview) throw new Error("no preview");
        t.url = d.preview; save();
        return t.url;
      });
    }
    return Promise.resolve(t.url);
  }

  // ---------- audio engine ----------
  var audio = new Audio();
  audio.preload = "metadata";
  audio.volume = S.volume;
  audio.muted = S.muted;
  var engine = "audio";      // "audio" | "yt"
  var yt = null, ytReady = null, ytTimer = null;
  var retried = {};
  var restoreTime = S.time || 0;

  function current() { return S.queue[S.index] || null; }
  function isPlaying() {
    if (engine === "yt") return !!(yt && yt.getPlayerState && yt.getPlayerState() === 1);
    return !audio.paused && !audio.ended;
  }

  function loadYT() {
    if (ytReady) return ytReady;
    ytReady = new Promise(function (resolve, reject) {
      var prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        if (prev) try { prev(); } catch (e) {}
        yt = new YT.Player("pq-yt", {
          width: "100%", height: "100%",
          playerVars: { playsinline: 1, rel: 0, origin: location.origin !== "null" ? location.origin : undefined },
          events: {
            onReady: function () { yt.setVolume(Math.round(S.volume * 100)); if (S.muted) yt.mute(); resolve(yt); },
            onStateChange: function (e) {
              if (e.data === 0) onEnded();
              if (e.data === 1) {
                var t = current(), vd = yt.getVideoData ? yt.getVideoData() : null;
                if (t && t.src === "youtube" && vd && vd.title && t.title !== vd.title) {
                  t.title = vd.title; t.artist = vd.author || "YouTube"; save(); renderAll();
                }
              }
              updateUI();
            },
            onError: function (e) {
              toast("YouTube не может воспроизвести это видео (код " + e.data + "). Переключаю дальше.");
              setTimeout(function () { next(true); }, 800);
            }
          }
        });
      };
      var s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = function () { ytReady = null; reject(new Error("YouTube API недоступен")); };
      document.head.appendChild(s);
    });
    return ytReady;
  }

  function stopYT() {
    if (yt && yt.pauseVideo) try { yt.pauseVideo(); } catch (e) {}
    clearInterval(ytTimer);
  }

  function playIndex(i, opts) {
    opts = opts || {};
    if (i < 0 || i >= S.queue.length) return;
    S.index = i; save();
    var t = S.queue[i];
    var startAt = opts.startAt || 0;
    renderAll();
    setMediaSession(t);
    if (t.src === "youtube") {
      engine = "yt"; audio.pause();
      document.body.classList.add("pq-has-yt");
      loadYT().then(function (p) {
        if (opts.noAutoplay) p.cueVideoById(t.id, startAt); else p.loadVideoById(t.id, startAt);
        clearInterval(ytTimer);
        ytTimer = setInterval(updateUI, 500);
      }).catch(function (e) { toast("Не удалось загрузить YouTube: " + e.message); });
      return;
    }
    engine = "audio"; stopYT();
    document.body.classList.remove("pq-has-yt");
    resolveUrl(t).then(function (url) {
      audio.src = url;
      if (startAt) {
        audio.addEventListener("loadedmetadata", function once() {
          audio.removeEventListener("loadedmetadata", once);
          try { audio.currentTime = startAt; } catch (e) {}
        });
      }
      if (!opts.noAutoplay) return audio.play();
    }).catch(function (e) {
      if (e && e.name === "NotAllowedError") { updateUI(); return; } // autoplay blocked: user presses play
      if (e && e.name === "AbortError") return;
      toast("Ошибка источника " + SOURCES[t.src].label + ": " + (e.message || e));
    });
  }

  function togglePlay() {
    var t = current();
    if (!t) {
      if (S.queue.length) return playIndex(0);
      openPanel("search"); toast("Очередь пуста — найдите музыку 🎵");
      return;
    }
    if (engine === "yt") {
      if (!yt) return playIndex(S.index);
      if (isPlaying()) yt.pauseVideo(); else yt.playVideo();
      return;
    }
    if (!audio.src) return playIndex(S.index, { startAt: restoreTime });
    if (audio.paused) audio.play().catch(function (e) { toast("Не удалось начать воспроизведение: " + e.message); });
    else audio.pause();
  }

  function next(auto) {
    if (!S.queue.length) return;
    if (auto && S.repeat === "one") return playIndex(S.index);
    var i;
    if (S.shuffle && S.queue.length > 1) {
      do { i = Math.floor(Math.random() * S.queue.length); } while (i === S.index);
    } else {
      i = S.index + 1;
      if (i >= S.queue.length) {
        if (S.repeat === "all" || !auto) i = 0;
        else { updateUI(); return; } // end of queue
      }
    }
    playIndex(i);
  }
  function prev() {
    if (!S.queue.length) return;
    if (getTime() > 3) return seek(0);
    var i = S.index - 1;
    if (i < 0) i = S.queue.length - 1;
    playIndex(i);
  }
  function onEnded() { next(true); }
  function getTime() { return engine === "yt" ? (yt && yt.getCurrentTime ? yt.getCurrentTime() : 0) : audio.currentTime; }
  function getDuration() {
    if (engine === "yt") return yt && yt.getDuration ? yt.getDuration() : 0;
    return isFinite(audio.duration) ? audio.duration : (current() && current().duration) || 0;
  }
  function seek(sec) {
    if (engine === "yt") { if (yt && yt.seekTo) yt.seekTo(sec, true); }
    else if (isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(audio.duration, sec));
    updateUI();
  }
  function setVolume(v) {
    S.volume = Math.max(0, Math.min(1, v));
    audio.volume = S.volume;
    if (yt && yt.setVolume) yt.setVolume(Math.round(S.volume * 100));
    if (S.volume > 0 && S.muted) setMuted(false);
    save(); updateUI();
  }
  function setMuted(m) {
    S.muted = m; audio.muted = m;
    if (yt && yt.mute) { if (m) yt.mute(); else yt.unMute(); }
    save(); updateUI();
  }

  audio.addEventListener("ended", onEnded);
  audio.addEventListener("timeupdate", function () {
    updateUI();
    if (current() && current().src !== "local") { S.time = audio.currentTime; save(); }
  });
  ["play", "pause", "loadedmetadata", "waiting", "playing"].forEach(function (ev) { audio.addEventListener(ev, updateUI); });
  audio.addEventListener("error", function () {
    var t = current();
    if (!t || !audio.getAttribute("src")) return;
    var k = key(t);
    if (t.src === "deezer" && !retried[k]) {
      retried[k] = 1;
      resolveUrl(t, true).then(function () { playIndex(S.index); })
        .catch(function () { toast("Превью Deezer недоступно — следующий трек"); next(true); });
      return;
    }
    toast("Не удалось воспроизвести «" + t.title + "» (" + SOURCES[t.src].label + "). Следующий трек…");
    setTimeout(function () { next(true); }, 900);
  });

  // ---------- media session ----------
  function setMediaSession(t) {
    if (!("mediaSession" in navigator) || !t) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title || "", artist: t.artist || "", album: t.album || SOURCES[t.src].label,
        artwork: t.cover ? [{ src: t.cover, sizes: "300x300", type: "image/jpeg" }] : []
      });
    } catch (e) {}
  }
  if ("mediaSession" in navigator) {
    var ms = navigator.mediaSession;
    var h = function (a, fn) { try { ms.setActionHandler(a, fn); } catch (e) {} };
    h("play", togglePlay); h("pause", togglePlay);
    h("previoustrack", prev); h("nexttrack", function () { next(false); });
    h("seekbackward", function (d) { seek(getTime() - ((d && d.seekOffset) || 10)); });
    h("seekforward", function (d) { seek(getTime() + ((d && d.seekOffset) || 10)); });
    h("seekto", function (d) { if (d && d.seekTime != null) seek(d.seekTime); });
  }

  // ---------- queue / favorites / playlists ----------
  function clone(t) { var c = {}; for (var k in t) c[k] = t[k]; return c; }
  function addToQueue(t, playNow) {
    var c = clone(t);
    if (playNow) {
      var at = S.index >= 0 ? S.index + 1 : S.queue.length;
      S.queue.splice(at, 0, c);
      playIndex(at);
    } else {
      S.queue.push(c);
      if (S.index < 0) S.index = 0;
      save(); renderAll();
      toast("Добавлено в очередь: " + t.title);
    }
  }
  function playNext(t) {
    var at = S.index >= 0 ? S.index + 1 : 0;
    S.queue.splice(at, 0, clone(t));
    if (S.index < 0) S.index = 0;
    save(); renderAll(); toast("Будет следующим: " + t.title);
  }
  function removeAt(i) {
    var wasCurrent = i === S.index;
    S.queue.splice(i, 1);
    if (i < S.index) S.index--;
    if (!S.queue.length) { S.index = -1; audio.pause(); audio.removeAttribute("src"); stopYT(); }
    else if (wasCurrent) { if (S.index >= S.queue.length) S.index = 0; if (isPlaying()) playIndex(S.index); else { audio.pause(); audio.removeAttribute("src"); } }
    save(); renderAll();
  }
  function move(i, d) {
    var j = i + d;
    if (j < 0 || j >= S.queue.length) return;
    var t = S.queue[i]; S.queue[i] = S.queue[j]; S.queue[j] = t;
    if (S.index === i) S.index = j; else if (S.index === j) S.index = i;
    save(); renderAll();
  }
  function clearQueue() {
    if (!S.queue.length || !confirm("Очистить очередь?")) return;
    S.queue = []; S.index = -1; audio.pause(); audio.removeAttribute("src"); stopYT();
    save(); renderAll();
  }
  function replaceQueue(list, start) {
    S.queue = list.map(clone);
    playIndex(start || 0);
  }
  function toggleFav(t) {
    if (!t) return;
    if (t.src === "local") return toast("Локальные файлы нельзя сохранить в избранное");
    if (isFav(t)) S.favorites = S.favorites.filter(function (f) { return key(f) !== key(t); });
    else { S.favorites.unshift(clone(t)); toast("♥ В избранном: " + t.title); }
    save(); renderAll();
  }
  function newPlaylist(withTrack) {
    var name = prompt("Название плейлиста:", "Мой плейлист " + (S.playlists.length + 1));
    if (!name) return;
    var pl = { id: "pl" + Date.now(), name: name.slice(0, 60), tracks: [] };
    S.playlists.push(pl);
    if (withTrack) addToPlaylist(pl, withTrack); else { save(); renderAll(); }
  }
  function addToPlaylist(pl, t) {
    if (t.src === "local") return toast("Локальные файлы нельзя сохранить в плейлист");
    if (!pl.tracks.some(function (x) { return key(x) === key(t); })) pl.tracks.push(clone(t));
    save(); renderAll(); toast("Добавлено в «" + pl.name + "»");
  }

  // ---------- DOM ----------
  var root = document.createElement("div");
  root.id = "pq-player";
  root.innerHTML =
    '<div class="pq-bar" role="region" aria-label="Музыкальный плеер">' +
      '<div class="pq-bar-progress"><div></div></div>' +
      '<button class="pq-cover-btn" data-act="open" title="Открыть плеер"><img class="pq-cover" alt=""><span class="pq-cover-ph">🎵</span></button>' +
      '<div class="pq-meta" data-act="open"><div class="pq-title">Музыка для учёбы</div><div class="pq-artist">Нажмите, чтобы найти трек</div></div>' +
      '<div class="pq-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></div>' +
      '<button class="pq-btn" data-act="prev" title="Предыдущий (Alt+←)">⏮</button>' +
      '<button class="pq-btn pq-play" data-act="play" title="Play/Pause (Alt+K)">▶</button>' +
      '<button class="pq-btn" data-act="next" title="Следующий (Alt+→)">⏭</button>' +
      '<button class="pq-btn pq-hide-sm" data-act="open" title="Открыть плеер">☰</button>' +
      '<button class="pq-btn" data-act="collapse" title="Свернуть плеер">▾</button>' +
    '</div>' +
    '<button class="pq-fab" data-act="expand" title="Показать плеер">🎵</button>' +
    '<div class="pq-panel" aria-hidden="true">' +
      '<div class="pq-panel-head">' +
        '<div class="pq-tabs" role="tablist">' +
          '<button data-tab="now">▶ Сейчас</button><button data-tab="search">🔍 Поиск</button>' +
          '<button data-tab="queue">📜 Очередь</button><button data-tab="fav">♥ Избранное</button>' +
          '<button data-tab="lists">📁 Плейлисты</button><button data-tab="files">💾 Файлы / YouTube</button>' +
        '</div>' +
        '<button class="pq-btn" data-act="close" title="Закрыть">✕</button>' +
      '</div>' +
      '<div class="pq-panel-body">' +
        '<section data-pane="now">' +
          '<div class="pq-now">' +
            '<div class="pq-art"><img class="pq-cover-big" alt=""><span class="pq-cover-ph big">🎧</span></div>' +
            '<div class="pq-yt-wrap"><div id="pq-yt"></div></div>' +
            '<div class="pq-now-title"></div><div class="pq-now-artist"></div><div class="pq-now-src"></div>' +
            '<div class="pq-viz" aria-hidden="true">' + new Array(17).join("<i></i>") + '</div>' +
            '<div class="pq-seek"><span class="pq-cur">0:00</span><input type="range" class="pq-range" min="0" max="1000" value="0" aria-label="Перемотка"><span class="pq-dur">0:00</span></div>' +
            '<div class="pq-controls">' +
              '<button class="pq-btn" data-act="shuffle" title="Перемешать (Alt+S)">🔀</button>' +
              '<button class="pq-btn" data-act="prev">⏮</button>' +
              '<button class="pq-btn pq-play big" data-act="play">▶</button>' +
              '<button class="pq-btn" data-act="next">⏭</button>' +
              '<button class="pq-btn" data-act="repeat" title="Повтор (Alt+R)">🔁</button>' +
            '</div>' +
            '<div class="pq-vol"><button class="pq-btn" data-act="mute" title="Без звука (Alt+M)">🔊</button>' +
              '<input type="range" class="pq-volume" min="0" max="100" aria-label="Громкость">' +
              '<button class="pq-btn" data-act="favcur" title="В избранное (Alt+L)">♡</button>' +
              '<button class="pq-btn" data-act="listcur" title="В плейлист">📁</button></div>' +
            '<p class="pq-hint">Горячие клавиши: Alt+K — пауза, Alt+←/→ — трек, Alt+↑/↓ — громкость, Alt+M — звук, Alt+S — перемешать, Alt+R — повтор, Alt+L — в избранное, Alt+P — открыть плеер.</p>' +
          '</div>' +
        '</section>' +
        '<section data-pane="search">' +
          '<div class="pq-src">' +
            '<button data-srcsel="itunes">iTunes <small>30 сек</small></button>' +
            '<button data-srcsel="deezer">Deezer <small>30 сек</small></button>' +
            '<button data-srcsel="audius">Audius <small>полные</small></button>' +
            '<select class="pq-country" title="Регион каталога iTunes"><option value="KZ">🇰🇿 KZ</option><option value="US">🇺🇸 US</option><option value="RU">🇷🇺 RU</option><option value="UA">🇺🇦 UA</option></select>' +
          '</div>' +
          '<form class="pq-search"><input type="search" class="pq-q" placeholder="Исполнитель или трек…" autocomplete="off" enterkeyhint="search"><button class="btn primary" type="submit">Найти</button></form>' +
          '<div class="pq-chips"></div>' +
          '<div class="pq-results"></div>' +
        '</section>' +
        '<section data-pane="queue"><div class="pq-list-head"><b>Очередь</b><span><button class="btn small" data-act="qshuffle">🔀 Перемешать</button> <button class="btn small danger" data-act="qclear">Очистить</button></span></div><div class="pq-queue"></div></section>' +
        '<section data-pane="fav"><div class="pq-list-head"><b>Избранное</b><button class="btn small primary" data-act="favplay">▶ Слушать всё</button></div><div class="pq-favs"></div></section>' +
        '<section data-pane="lists"><div class="pq-list-head"><b>Плейлисты</b><button class="btn small primary" data-act="newlist">＋ Новый</button></div><div class="pq-lists"></div></section>' +
        '<section data-pane="files">' +
          '<h4>💾 Свои файлы</h4>' +
          '<p class="muted small">Файлы воспроизводятся прямо с устройства и никуда не загружаются. После перезагрузки страницы их нужно выбрать заново.</p>' +
          '<label class="btn primary pq-file-label">Выбрать аудиофайлы<input type="file" class="pq-file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac,.webm" multiple hidden></label>' +
          '<h4>▶️ YouTube по ссылке</h4>' +
          '<form class="pq-ytform"><input type="url" class="pq-yturl" placeholder="https://youtu.be/…"><button class="btn" type="submit" data-ytmode="queue">＋ В очередь</button><button class="btn primary" type="submit" data-ytmode="play">▶ Играть</button></form>' +
          '<p class="muted small">Видео играет во встроенном плеере YouTube (вкладка «Сейчас»). Поиск по YouTube недоступен без API-ключа — вставьте ссылку.</p>' +
        '</section>' +
      '</div>' +
    '</div>';
  document.body.appendChild(root);
  document.body.classList.add("pq-on");

  var els = {
    bar: $(".pq-bar", root), panel: $(".pq-panel", root),
    barFill: $(".pq-bar-progress div", root),
    cover: $(".pq-cover", root), coverBig: $(".pq-cover-big", root),
    title: $(".pq-title", root), artist: $(".pq-artist", root),
    nowTitle: $(".pq-now-title", root), nowArtist: $(".pq-now-artist", root), nowSrc: $(".pq-now-src", root),
    range: $(".pq-range", root), cur: $(".pq-cur", root), dur: $(".pq-dur", root),
    volume: $(".pq-volume", root), q: $(".pq-q", root), results: $(".pq-results", root),
    queue: $(".pq-queue", root), favs: $(".pq-favs", root), lists: $(".pq-lists", root),
    chips: $(".pq-chips", root), country: $(".pq-country", root)
  };
  [els.cover, els.coverBig].forEach(function (img) { img.addEventListener("error", function () { img.hidden = true; }); });
  els.q.value = S.query || "";
  els.country.value = S.country;

  // chips
  els.chips.innerHTML = Object.keys(CHIPS).map(function (g) {
    return '<div class="pq-chip-group"><span>' + g + ':</span>' + CHIPS[g].map(function (c) {
      return '<button class="pq-chip" data-chip="' + esc(c) + '"' + (g === "Для учёбы" ? ' data-chipsrc="audius"' : "") + '>' + esc(c) + '</button>';
    }).join("") + '</div>';
  }).join("");

  var lastResults = [];
  function trackRow(t, i, kind) {
    var badge = '<span class="pq-badge pq-b-' + t.src + '">' + SOURCES[t.src].label + '</span>' +
      '<span class="pq-badge ' + (t.preview ? "pq-b-prev" : "pq-b-full") + '">' + (t.preview ? "превью 30с" : "полный") + '</span>';
    var playing = kind === "queue" && i === S.index;
    var btns;
    if (kind === "queue") {
      btns = '<button class="pq-mini" data-q="up" data-i="' + i + '" title="Выше">↑</button>' +
        '<button class="pq-mini" data-q="down" data-i="' + i + '" title="Ниже">↓</button>' +
        '<button class="pq-mini" data-q="del" data-i="' + i + '" title="Удалить">✕</button>';
    } else {
      btns = '<button class="pq-mini" data-r="queue" data-i="' + i + '" title="В очередь">＋</button>' +
        '<button class="pq-mini" data-r="next" data-i="' + i + '" title="Играть следующим">⤵</button>' +
        '<button class="pq-mini' + (isFav(t) ? " on" : "") + '" data-r="fav" data-i="' + i + '" title="Избранное">' + (isFav(t) ? "♥" : "♡") + '</button>' +
        '<button class="pq-mini" data-r="list" data-i="' + i + '" title="В плейлист">📁</button>' +
        (kind !== "results" ? '<button class="pq-mini" data-r="del" data-i="' + i + '" title="Убрать">✕</button>' : "");
    }
    return '<div class="pq-track' + (playing ? " playing" : "") + '" style="--i:' + Math.min(i, 20) + '">' +
      '<button class="pq-track-main" data-' + (kind === "queue" ? "q" : "r") + '="play" data-i="' + i + '" title="Играть">' +
        (t.cover ? '<img loading="lazy" src="' + esc(t.cover) + '" alt="" onerror="this.outerHTML=\'<span class=pq-noimg>🎵</span>\'">' : '<span class="pq-noimg">🎵</span>') +
        '<span class="pq-tmeta"><b>' + (playing ? "▶ " : "") + esc(t.title) + '</b><small>' + esc(t.artist || "") +
        (t.duration ? " · " + fmt(t.duration) : "") + '</small><span>' + badge + '</span></span>' +
      '</button><span class="pq-tbtns">' + btns + '</span></div>';
  }

  var resultsState = { loading: false, error: "", empty: false, source: "" };
  function renderResults() {
    var srcBtns = root.querySelectorAll("[data-srcsel]");
    srcBtns.forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-srcsel") === S.source); });
    els.country.hidden = S.source !== "itunes";
    if (resultsState.loading) { els.results.innerHTML = '<div class="pq-loading"><span></span><span></span><span></span> Ищу в ' + SOURCES[resultsState.source].label + '…</div>'; return; }
    if (resultsState.error) {
      els.results.innerHTML = '<div class="pq-error">⚠️ ' + esc(resultsState.error) + '<br><small>Попробуйте другой источник: ' +
        ["itunes", "deezer", "audius"].filter(function (s) { return s !== resultsState.source; }).map(function (s) {
          return '<button class="pq-chip" data-srcretry="' + s + '">' + SOURCES[s].label + '</button>';
        }).join(" ") + '</small></div>';
      return;
    }
    if (resultsState.empty) { els.results.innerHTML = '<div class="pq-empty">Ничего не найдено 😕 Попробуйте другое написание (латиницей/кириллицей) или другой источник.</div>'; return; }
    if (!lastResults.length) { els.results.innerHTML = '<div class="pq-empty">Введите исполнителя или нажмите на быстрый поиск выше.</div>'; return; }
    els.results.innerHTML = '<div class="pq-list-head"><small>' + lastResults.length + ' результатов · ' + SOURCES[resultsState.source].label +
      '</small><button class="btn small" data-act="playall">▶ Играть все</button></div>' +
      lastResults.map(function (t, i) { return trackRow(t, i, "results"); }).join("");
  }
  function renderQueue() {
    els.queue.innerHTML = S.queue.length
      ? S.queue.map(function (t, i) { return trackRow(t, i, "queue"); }).join("")
      : '<div class="pq-empty">Очередь пуста. Найдите треки во вкладке «Поиск».</div>';
  }
  function renderFavs() {
    els.favs.innerHTML = S.favorites.length
      ? S.favorites.map(function (t, i) { return trackRow(t, i, "fav"); }).join("")
      : '<div class="pq-empty">Нажмите ♡ у трека, чтобы добавить его сюда.</div>';
  }
  function renderLists() {
    els.lists.innerHTML = S.playlists.length ? S.playlists.map(function (pl, pi) {
      return '<details class="pq-pl"' + (pl._open ? " open" : "") + ' data-pl="' + pi + '"><summary><b>' + esc(pl.name) + '</b> <small>' + pl.tracks.length + ' тр.</small>' +
        '<span class="pq-tbtns"><button class="pq-mini" data-pl-act="play" data-pl="' + pi + '" title="Играть">▶</button>' +
        '<button class="pq-mini" data-pl-act="rename" data-pl="' + pi + '" title="Переименовать">✎</button>' +
        '<button class="pq-mini" data-pl-act="delete" data-pl="' + pi + '" title="Удалить плейлист">🗑</button></span></summary>' +
        (pl.tracks.length ? pl.tracks.map(function (t, i) { return trackRow(t, i, "pl" + pi); }).join("") : '<div class="pq-empty">Пусто. Добавляйте треки кнопкой 📁.</div>') +
        '</details>';
    }).join("") : '<div class="pq-empty">Плейлистов пока нет. Нажмите «＋ Новый».</div>';
  }
  function renderNow() {
    var t = current();
    var title = t ? t.title : "Музыка для учёбы";
    var artist = t ? (t.artist || "") : "Нажмите, чтобы найти трек";
    els.title.textContent = title; els.artist.textContent = artist;
    els.nowTitle.textContent = t ? t.title : "Ничего не играет";
    els.nowArtist.textContent = t ? (t.artist || "") : "Откройте «Поиск» и выберите трек";
    els.nowSrc.innerHTML = t ? '<span class="pq-badge pq-b-' + t.src + '">' + SOURCES[t.src].label + '</span> <span class="pq-badge ' +
      (t.preview ? "pq-b-prev" : "pq-b-full") + '">' + (t.preview ? "превью 30 сек" : "полный трек") + '</span>' : "";
    [els.cover, els.coverBig].forEach(function (img) {
      if (t && t.cover) { if (img.getAttribute("src") !== t.cover) img.src = t.cover; img.hidden = false; }
      else { img.removeAttribute("src"); img.hidden = true; }
    });
    var fb = root.querySelector('[data-act="favcur"]');
    fb.textContent = isFav(t) ? "♥" : "♡"; fb.classList.toggle("on", isFav(t));
    document.title = (t && isPlaying() ? "▶ " + t.title + " · " : "") + "Python тест";
  }
  function renderAll() {
    renderNow(); renderQueue(); renderFavs(); renderLists(); renderResults();
    root.querySelectorAll("[data-tab]").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-tab") === S.tab); });
    root.querySelectorAll("[data-pane]").forEach(function (p) { p.hidden = p.getAttribute("data-pane") !== S.tab; });
    root.classList.toggle("collapsed", !!S.collapsed);
    document.body.classList.toggle("pq-collapsed", !!S.collapsed);
    updateUI();
  }

  var seeking = false;
  function updateUI() {
    var playing = isPlaying();
    root.classList.toggle("playing", playing);
    root.querySelectorAll(".pq-play").forEach(function (b) { b.textContent = playing ? "⏸" : "▶"; });
    var d = getDuration(), c = getTime();
    if (!seeking) els.range.value = d ? Math.round((c / d) * 1000) : 0;
    els.barFill.style.width = d ? (c / d * 100) + "%" : "0%";
    els.cur.textContent = fmt(c); els.dur.textContent = fmt(d);
    els.volume.value = Math.round(S.volume * 100);
    root.querySelector('[data-act="mute"]').textContent = S.muted || S.volume === 0 ? "🔇" : S.volume < 0.5 ? "🔉" : "🔊";
    var sh = root.querySelector('[data-act="shuffle"]'); sh.classList.toggle("on", S.shuffle);
    var rp = root.querySelector('[data-act="repeat"]');
    rp.textContent = S.repeat === "one" ? "🔂" : "🔁"; rp.classList.toggle("on", S.repeat !== "off");
    rp.title = "Повтор: " + ({ off: "выкл", all: "вся очередь", one: "один трек" })[S.repeat] + " (Alt+R)";
    if ("mediaSession" in navigator) {
      try { navigator.mediaSession.playbackState = playing ? "playing" : "paused"; } catch (e) {}
    }
  }

  function openPanel(tab) {
    if (tab) S.tab = tab;
    S.collapsed = false;
    root.classList.add("open"); els.panel.setAttribute("aria-hidden", "false");
    save(); renderAll();
    if (S.tab === "search") setTimeout(function () { els.q.focus(); }, 50);
  }
  function closePanel() { root.classList.remove("open"); els.panel.setAttribute("aria-hidden", "true"); }

  // ---------- search ----------
  var searchSeq = 0;
  function doSearch(q, src) {
    q = (q || "").trim();
    if (!q) return;
    if (src) S.source = src;
    S.query = q; els.q.value = q; save();
    var my = ++searchSeq;
    resultsState = { loading: true, error: "", empty: false, source: S.source };
    lastResults = []; renderResults();
    SEARCH[S.source](q).then(function (list) {
      if (my !== searchSeq) return;
      lastResults = list;
      resultsState = { loading: false, error: "", empty: !list.length, source: S.source };
      renderResults();
    }).catch(function (e) {
      if (my !== searchSeq) return;
      resultsState = { loading: false, error: SOURCES[S.source].label + " сейчас недоступен (" + (e && e.message || "ошибка сети") + ").", empty: false, source: S.source };
      renderResults();
    });
  }

  // ---------- track menu (playlists) ----------
  function playlistMenu(t, anchor) {
    var old = document.querySelector(".pq-menu"); if (old) old.remove();
    var m = document.createElement("div");
    m.className = "pq-menu";
    m.innerHTML = '<b>Добавить в плейлист</b>' + S.playlists.map(function (pl, i) {
      return '<button data-mi="' + i + '">📁 ' + esc(pl.name) + '</button>';
    }).join("") + '<button data-mi="new">＋ Новый плейлист…</button>';
    document.body.appendChild(m);
    var r = anchor.getBoundingClientRect();
    m.style.top = Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4)) + "px";
    m.style.left = Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + "px";
    m.addEventListener("click", function (e) {
      var b = e.target.closest("[data-mi]"); if (!b) return;
      var v = b.getAttribute("data-mi");
      m.remove();
      if (v === "new") newPlaylist(t); else addToPlaylist(S.playlists[+v], t);
    });
    setTimeout(function () {
      document.addEventListener("click", function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener("click", off); } });
    }, 0);
  }

  function listFor(kind) {
    if (kind === "results") return lastResults;
    if (kind === "fav") return S.favorites;
    if (kind && kind.indexOf("pl") === 0) return S.playlists[+kind.slice(2)].tracks;
    return [];
  }

  // ---------- events ----------
  root.addEventListener("click", function (e) {
    var b = e.target.closest("button, [data-act]");
    if (!b || !root.contains(b)) return;
    var act = b.getAttribute("data-act");
    if (act) {
      if (act === "play") togglePlay();
      else if (act === "next") next(false);
      else if (act === "prev") prev();
      else if (act === "open") { if (root.classList.contains("open")) closePanel(); else openPanel(current() ? "now" : "search"); }
      else if (act === "close") closePanel();
      else if (act === "collapse") { S.collapsed = true; closePanel(); save(); renderAll(); }
      else if (act === "expand") { S.collapsed = false; save(); renderAll(); }
      else if (act === "shuffle") { S.shuffle = !S.shuffle; save(); updateUI(); toast(S.shuffle ? "🔀 Перемешивание включено" : "Перемешивание выключено"); }
      else if (act === "repeat") { S.repeat = { off: "all", all: "one", one: "off" }[S.repeat]; save(); updateUI(); toast("Повтор: " + ({ off: "выкл", all: "вся очередь", one: "один трек" })[S.repeat]); }
      else if (act === "mute") setMuted(!S.muted);
      else if (act === "favcur") toggleFav(current());
      else if (act === "listcur") { if (current()) playlistMenu(current(), b); }
      else if (act === "playall") replaceQueue(lastResults, 0);
      else if (act === "qclear") clearQueue();
      else if (act === "qshuffle") {
        var cur = current();
        for (var i = S.queue.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = S.queue[i]; S.queue[i] = S.queue[j]; S.queue[j] = t; }
        S.index = cur ? S.queue.indexOf(cur) : -1; save(); renderAll();
      }
      else if (act === "favplay") { if (S.favorites.length) replaceQueue(S.favorites, 0); else toast("Избранное пусто"); }
      else if (act === "newlist") newPlaylist();
      return;
    }
    var tab = b.getAttribute("data-tab");
    if (tab) { S.tab = tab; save(); renderAll(); return; }
    var srcsel = b.getAttribute("data-srcsel") || b.getAttribute("data-srcretry");
    if (srcsel) { S.source = srcsel; save(); if (els.q.value.trim()) doSearch(els.q.value); else renderResults(); return; }
    var chip = b.getAttribute("data-chip");
    if (chip) { doSearch(chip, b.getAttribute("data-chipsrc") || (S.source === "audius" ? "itunes" : S.source)); return; }
    var qa = b.getAttribute("data-q");
    if (qa) {
      var qi = +b.getAttribute("data-i");
      if (qa === "play") playIndex(qi); else if (qa === "up") move(qi, -1); else if (qa === "down") move(qi, 1); else if (qa === "del") removeAt(qi);
      return;
    }
    var ra = b.getAttribute("data-r");
    if (ra) {
      var row = b.closest("[data-pane]");
      var kind = row.getAttribute("data-pane") === "search" ? "results" : row.getAttribute("data-pane") === "fav" ? "fav" : "pl" + b.closest("[data-pl]").getAttribute("data-pl");
      var list = listFor(kind), ri = +b.getAttribute("data-i"), tr = list[ri];
      if (!tr) return;
      if (ra === "play") { if (kind === "results") addToQueue(tr, true); else replaceQueue(list, ri); }
      else if (ra === "queue") addToQueue(tr, false);
      else if (ra === "next") playNext(tr);
      else if (ra === "fav") toggleFav(tr);
      else if (ra === "list") playlistMenu(tr, b);
      else if (ra === "del") {
        if (kind === "fav") toggleFav(tr);
        else { list.splice(ri, 1); save(); renderAll(); }
      }
      return;
    }
    var pla = b.getAttribute("data-pl-act");
    if (pla) {
      e.preventDefault();
      var pl = S.playlists[+b.getAttribute("data-pl")];
      if (pla === "play") { if (pl.tracks.length) replaceQueue(pl.tracks, 0); else toast("Плейлист пуст"); }
      else if (pla === "rename") { var n = prompt("Новое название:", pl.name); if (n) { pl.name = n.slice(0, 60); save(); renderAll(); } }
      else if (pla === "delete") { if (confirm("Удалить плейлист «" + pl.name + "»?")) { S.playlists.splice(+b.getAttribute("data-pl"), 1); save(); renderAll(); } }
    }
  });
  root.addEventListener("toggle", function (e) {
    var d = e.target; if (!d.matches || !d.matches("details.pq-pl")) return;
    var pl = S.playlists[+d.getAttribute("data-pl")]; if (pl) pl._open = d.open;
  }, true);

  $(".pq-search", root).addEventListener("submit", function (e) { e.preventDefault(); doSearch(els.q.value); });
  els.country.addEventListener("change", function () { S.country = els.country.value; save(); if (els.q.value.trim()) doSearch(els.q.value); });
  els.range.addEventListener("input", function () { seeking = true; var d = getDuration(); els.cur.textContent = fmt(d * els.range.value / 1000); });
  els.range.addEventListener("change", function () { seeking = false; seek(getDuration() * els.range.value / 1000); });
  els.volume.addEventListener("input", function () { setVolume(els.volume.value / 100); });

  $(".pq-file", root).addEventListener("change", function (e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    if (!files.length) return;
    var first = S.queue.length;
    files.forEach(function (f, n) {
      S.queue.push({
        src: "local", id: "f" + Date.now() + "_" + n, title: f.name.replace(/\.[^.]+$/, ""),
        artist: "Мой файл · " + (f.size / 1048576).toFixed(1) + " МБ", url: URL.createObjectURL(f), preview: false
      });
    });
    e.target.value = "";
    toast("Добавлено файлов: " + files.length);
    playIndex(first);
  });

  function ytId(u) {
    u = (u || "").trim();
    var m = u.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/)|music\.youtube\.com\/watch\?(?:.*&)?v=)([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    return /^[A-Za-z0-9_-]{11}$/.test(u) ? u : null;
  }
  var ytMode = "play";
  root.querySelectorAll("[data-ytmode]").forEach(function (b) { b.addEventListener("click", function () { ytMode = b.getAttribute("data-ytmode"); }); });
  $(".pq-ytform", root).addEventListener("submit", function (e) {
    e.preventDefault();
    var inp = $(".pq-yturl", root), id = ytId(inp.value);
    if (!id) return toast("Не похоже на ссылку YouTube");
    var t = { src: "youtube", id: id, title: "YouTube видео", artist: "YouTube", cover: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg", preview: false };
    inp.value = "";
    if (ytMode === "play") { addToQueue(t, true); S.tab = "now"; renderAll(); } else addToQueue(t, false);
  });

  // hotkeys: Alt + key (quiz uses plain keys, so no conflict)
  document.addEventListener("keydown", function (e) {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    var c = e.code, handled = true;
    if (c === "KeyK") togglePlay();
    else if (c === "ArrowRight") next(false);
    else if (c === "ArrowLeft") prev();
    else if (c === "ArrowUp") setVolume(S.volume + 0.1);
    else if (c === "ArrowDown") setVolume(S.volume - 0.1);
    else if (c === "KeyM") setMuted(!S.muted);
    else if (c === "KeyS") { S.shuffle = !S.shuffle; save(); updateUI(); toast(S.shuffle ? "🔀 Перемешивание включено" : "Перемешивание выключено"); }
    else if (c === "KeyR") { S.repeat = { off: "all", all: "one", one: "off" }[S.repeat]; save(); updateUI(); toast("Повтор: " + ({ off: "выкл", all: "вся очередь", one: "один трек" })[S.repeat]); }
    else if (c === "KeyL") toggleFav(current());
    else if (c === "KeyP") { if (root.classList.contains("open")) closePanel(); else openPanel(); }
    else handled = false;
    if (handled) e.preventDefault();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && root.classList.contains("open")) closePanel();
  });

  // restore last track (paused) so ▶ resumes where the user stopped
  renderAll();
  var ct = current();
  if (ct) { setMediaSession(ct); if (ct.src === "youtube") engine = "yt"; }

  // debug/test handle
  window.MusicPlayer = {
    state: S, audio: audio, search: doSearch, open: openPanel, close: closePanel,
    play: playIndex, toggle: togglePlay, next: next, prev: prev,
    results: function () { return lastResults; }
  };
})();
