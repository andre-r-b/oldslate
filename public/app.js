/* OldSlate client. ES5 + XMLHttpRequest only: this must run on Safari 9
   (iOS 9.3.5, iPad 2/3/4, mini 1). No fetch, arrow functions, let/const,
   template strings, classList.toggle(force), Promise or async. */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var bar = $("bar"), stage = $("stage"), address = $("address");
  var frames = [$("frameA"), $("frameB")], live = 0;
  var statusEl = $("status"), textBox = $("text");
  var menuShade = $("menuShade"), menu = $("menu"), marksShade = $("marksShade"), marks = $("marks");

  var osMatch = /(?:CPU|iPhone) OS (\d+)_/.exec(navigator.userAgent);
  var oldDevice = osMatch && parseInt(osMatch[1], 10) < 12;
  // While the user touches the page, frames are fetched back to back: that
  // is when every frame counts (it doubles the frame rate while scrolling).
  // Otherwise, after a short pause that gives an A5 time for the UI, the
  // client only asks whether anything changed (see waitChange).
  var IDLE_GAP_MS = oldDevice ? 120 : 30;
  var BUSY_MS = 1500;
  var lastInputAt = 0, gapTimer = null, changeXhr = null;
  function touching() {
    return (new Date()).getTime() - lastInputAt < BUSY_MS;
  }
  // Input starts: skip the idle pause or the wait for a change and fetch now.
  function busy() {
    lastInputAt = (new Date()).getTime();
    if (gapTimer) {
      clearTimeout(gapTimer);
      gapTimer = null;
      nextFrame();
    } else if (changeXhr) {
      stopWaiting();
      nextFrame();
    }
  }

  // ---- small helpers -----------------------------------------------------

  function store(key, value) {
    try {
      if (value === undefined) { return window.localStorage.getItem("oldslate." + key); }
      window.localStorage.setItem("oldslate." + key, value);
    } catch (err) {} // private mode or full quota: just do not remember
    return null;
  }

  function hasClass(name) { return (" " + document.body.className + " ").indexOf(" " + name + " ") !== -1; }
  function setClass(name, on) {
    var rest = (" " + document.body.className + " ").replace(" " + name + " ", " ");
    document.body.className = (rest + (on ? name : "")).replace(/^\s+|\s+$/g, "").replace(/\s+/g, " ");
  }

  var statusTimer = null;
  function status(text, isError, sticky) {
    clearTimeout(statusTimer);
    statusEl.textContent = text || "";
    statusEl.className = text ? ("on" + (isError ? " error" : "")) : "";
    if (text && !sticky) { statusTimer = setTimeout(function () { status(""); }, isError ? 6000 : 2500); }
  }

  // The device id hands this iPad back its own browser (and logins), so it
  // must not be guessable: 128 bits from crypto.getRandomValues (iOS 6.1+).
  function deviceId() {
    var id = store("device");
    if (id && /^[a-f0-9]{32}$/.test(id)) { return id; }
    var bytes = new Uint8Array(16), out = "";
    window.crypto.getRandomValues(bytes);
    for (var i = 0; i < bytes.length; i++) { out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16); }
    store("device", out);
    return out;
  }
  var DEVICE = deviceId();

  function api(method, path, body, done) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, path, true);
    if (body) { xhr.setRequestHeader("Content-Type", "application/json"); }
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) { return; }
      var data = null;
      try { data = JSON.parse(xhr.responseText); } catch (err) {}
      if (xhr.status === 404 && path !== "/api/session") {
        // Reaped while the iPad slept. Open it again where we were; the
        // gateway saved the logins.
        openSession(store("lastUrl"));
      }
      if (done) { done(xhr.status, data || {}); }
    };
    if (body) { body.device = DEVICE; }
    if (path === "/api/input") { busy(); }
    xhr.send(body ? JSON.stringify(body) : null);
    return xhr;
  }

  // ---- viewport: render exactly what we show ----------------------------

  var viewport = { width: 0, height: 0, dpr: 1 };

  function measure() {
    var barH = hasClass("bar-hidden") ? 0 : bar.offsetHeight;
    return {
      width: window.innerWidth,
      height: Math.max(240, window.innerHeight - barH),
      dpr: window.devicePixelRatio >= 1.5 ? 2 : 1
    };
  }

  function layout(v) {
    stage.style.width = v.width + "px";
    stage.style.height = v.height + "px";
    for (var i = 0; i < frames.length; i++) {
      frames[i].style.width = v.width + "px";
      frames[i].style.height = v.height + "px";
    }
  }

  // ---- session -----------------------------------------------------------

  var opened = false, opening = false, openFailed = false, retryTimer = null;

  // resume: url is only where to go if the gateway lost the session; an
  // existing one keeps its page (see SessionManager.open).
  function openSession(url, resume) {
    if (opening) { return; }
    opening = true;
    clearTimeout(retryTimer);
    var v = measure();
    layout(v);
    var body = { width: v.width, height: v.height, dpr: v.dpr };
    if (url) { body.url = url; }
    if (resume) { body.resume = true; }
    api("POST", "/api/session", body, function (code, data) {
      opening = false;
      if (code !== 200) {
        openFailed = true;
        status(data.error || ("Gateway unreachable (" + code + ")"), true, true);
        // One timer, however many requests failed meanwhile.
        clearTimeout(retryTimer);
        retryTimer = setTimeout(function () { openSession(url, resume); }, 5000);
        return;
      }
      if (openFailed) { openFailed = false; status(""); }
      viewport = v;
      opened = true;
      showState(data);
      // Turned while this was under way: onResize() found us busy.
      if (!sameSize()) { openSession(store("lastUrl"), true); return; }
      startFrames();
    });
  }

  function sameSize() {
    var v = measure();
    return v.width === viewport.width && v.height === viewport.height && v.dpr === viewport.dpr;
  }

  var resizeTimer = null;
  function onResize() {
    clearTimeout(resizeTimer);
    // iOS reports the new size a moment after orientationchange.
    resizeTimer = setTimeout(function () {
      if (sameSize()) { return; }
      // With the last address: a session the gateway dropped meanwhile would
      // otherwise come back as an empty page.
      openSession(store("lastUrl"), true);
    }, 350);
  }
  window.addEventListener("resize", onResize, false);
  window.addEventListener("orientationchange", onResize, false);

  function showState(data) {
    if (data.url && document.activeElement !== address) { address.value = data.url; }
    if (data.url) { store("lastUrl", data.url); }
    if (data.title) { document.title = data.title; }
    if (data.error) { status(data.error, true); }
  }

  // ---- frames: long-poll, double-buffered --------------------------------

  var frameSeq = 0, framesRunning = false, stateKey = "";

  // An idle page costs one small request per 25 s instead of a picture every
  // few seconds, so the iPad's Wi-Fi can doze: the gateway answers as soon as
  // there is a new frame or the address, title or error changed (stateKey),
  // and only then is a frame fetched. This is also how state reaches the bar,
  // and how a session the gateway dropped is noticed (api() reopens on 404).
  function waitChange() {
    if (!opened || document.hidden) { framesRunning = false; return; }
    framesRunning = true;
    var xhr = changeXhr = api("GET", "/api/change?device=" + DEVICE + "&key=" + stateKey, null, function (code, data) {
      if (xhr !== changeXhr) { return; } // given up for input or a wake-up
      changeXhr = null;
      if (code === 200) {
        stateKey = data.key || "";
        showState(data);
        if (data.changed) { nextFrame(); } else { waitChange(); }
      } else if (code === 404) {
        framesRunning = false; // api() is reopening the session; it starts frames
      } else {
        gapTimer = setTimeout(function () { gapTimer = null; waitChange(); }, 2000);
      }
    });
  }

  function stopWaiting() {
    var xhr = changeXhr;
    changeXhr = null;
    if (xhr) { xhr.abort(); }
  }

  function nextFrame() {
    if (!opened || document.hidden) { framesRunning = false; return; }
    framesRunning = true;
    var img = frames[1 - live];
    img.onload = function () {
      frames[live].className = "frame";
      img.className = "frame live";
      live = 1 - live;
      if (touching()) { nextFrame(); return; }
      gapTimer = setTimeout(function () { gapTimer = null; waitChange(); }, IDLE_GAP_MS);
    };
    // No picture (no frame yet, or the session is gone): ask, which also
    // notices a missing session.
    img.onerror = function () { gapTimer = setTimeout(function () { gapTimer = null; waitChange(); }, 1000); };
    frameSeq += 1;
    img.src = "/api/frame?device=" + DEVICE + "&n=" + frameSeq;
  }

  function startFrames() {
    if (!framesRunning) { nextFrame(); }
  }

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { return; }
    // Woken up: a wait that was under way while the iPad slept has most
    // likely died with its connection. Fetch the current picture instead.
    if (changeXhr) { stopWaiting(); framesRunning = false; }
    startFrames();
  }, false);

  // ---- input: taps and swipes --------------------------------------------

  function fractions(clientX, clientY) {
    var r = stage.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (clientY - r.top) / r.height))
    };
  }

  function tap(clientX, clientY) {
    var p = fractions(clientX, clientY);
    api("POST", "/api/input", { type: "tap", x: p.x, y: p.y }, function (code, data) {
      if (code !== 200) { return; }
      if (data.editable) {
        // A (new) field has focus: the box starts empty for it.
        resetTyping();
        openKeyboard(data.password, false);
      } else if (hasClass("kbd-open") && !textBox.value) {
        closeKeyboard();
      }
    });
  }

  // Swipes become wheel events. One request in flight; movement in the
  // meantime accumulates, so a slow device never builds a backlog.
  var scroll = { dx: 0, dy: 0, x: 0.5, y: 0.5, busy: false };
  function flushScroll() {
    if (scroll.busy || !opened) { return; }
    var dx = Math.round(scroll.dx), dy = Math.round(scroll.dy);
    if (!dx && !dy) { return; }
    scroll.dx = 0;
    scroll.dy = 0;
    scroll.busy = true;
    api("POST", "/api/input", { type: "scroll", x: scroll.x, y: scroll.y, dx: dx, dy: dy }, function () {
      scroll.busy = false;
      flushScroll();
    });
  }

  var touch = null, pressTimer = null, LONG_PRESS_MS = 600;

  stage.addEventListener("touchstart", function (e) {
    if (e.target !== frames[0] && e.target !== frames[1]) { return; } // keyboard panel etc.
    if (e.touches.length !== 1) { touch = null; return; }
    var t = e.touches[0];
    touch = { x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, drag: false, menu: false };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(function () {
      if (touch && !touch.drag) { touch.menu = true; openMenu(touch.x0, touch.y0); }
    }, LONG_PRESS_MS);
  }, false);

  stage.addEventListener("touchmove", function (e) {
    if (!touch) { return; }
    e.preventDefault(); // no rubber-banding of the shell
    var t = e.touches[0];
    if (!touch.drag && Math.abs(t.clientX - touch.x0) + Math.abs(t.clientY - touch.y0) > 10) {
      touch.drag = true;
      clearTimeout(pressTimer);
      var p = fractions(touch.x0, touch.y0);
      scroll.x = p.x;
      scroll.y = p.y;
    }
    if (!touch.drag) { return; }
    // The stream is 1:1, so screen pixels are page pixels.
    scroll.dx += touch.x - t.clientX;
    scroll.dy += touch.y - t.clientY;
    touch.x = t.clientX;
    touch.y = t.clientY;
    flushScroll();
  }, false);

  stage.addEventListener("touchend", function (e) {
    clearTimeout(pressTimer);
    if (!touch) { return; }
    // Tap on touchend: no 300ms click delay, and no synthetic mouse events.
    e.preventDefault();
    if (!touch.drag && !touch.menu) { tap(touch.x0, touch.y0); }
    touch = null;
  }, false);

  stage.addEventListener("touchcancel", function () {
    clearTimeout(pressTimer);
    touch = null;
  }, false);

  // Mouse and wheel, for trying it from a desktop browser.
  stage.addEventListener("mouseup", function (e) {
    if (e.button === 0 && (e.target === frames[0] || e.target === frames[1])) { tap(e.clientX, e.clientY); }
  }, false);
  stage.addEventListener("wheel", function (e) {
    e.preventDefault();
    var p = fractions(e.clientX, e.clientY);
    scroll.x = p.x;
    scroll.y = p.y;
    scroll.dx += e.deltaX;
    scroll.dy += e.deltaY;
    flushScroll();
  }, false);
  stage.addEventListener("contextmenu", function (e) {
    e.preventDefault();
    openMenu(e.clientX, e.clientY);
  }, false);

  // ---- remote keyboard ---------------------------------------------------
  // The stream is an image, so iOS has nothing to raise its keyboard for.
  // This box is that field; what is typed goes to whatever has focus in the
  // remote page. It opens by itself when a tap lands in a text field there.
  //
  // Typing is live: every change to the box is sent as "delete n characters,
  // then type this", so search fields filter while you type. One request in
  // flight; changes in the meantime go out together with the next one.

  var typed = "";        // what the remote field has received from the box
  var typing = false;    // a request is in flight
  var typingGen = 0;     // bumped when the box is reset; stale replies are ignored
  var afterTyping = [];  // run once the remote field has caught up

  // Backspace removes one character as the user sees it; count a surrogate
  // pair (emoji) as one.
  function charCount(s) { return s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "_").length; }

  function syncTyping() {
    if (typing) { return; }
    var value = textBox.value;
    if (value === typed) {
      var waiting = afterTyping;
      afterTyping = [];
      for (var i = 0; i < waiting.length; i++) { waiting[i](); }
      return;
    }
    var same = 0;
    while (same < value.length && same < typed.length && value.charAt(same) === typed.charAt(same)) { same++; }
    // Never split a surrogate pair.
    if (same > 0 && /[\uD800-\uDBFF]/.test(typed.charAt(same - 1))) { same--; }
    var gen = typingGen;
    typing = true;
    api("POST", "/api/input", { type: "edit", back: charCount(typed.slice(same)), text: value.slice(same) }, function (code, data) {
      typing = false;
      if (gen !== typingGen) { syncTyping(); return; }
      // On failure, give up on this change rather than retry it forever;
      // whatever waits (a key, closing the box) still runs.
      if (code !== 200) { status(data.error || "Typing failed", true); }
      typed = value;
      syncTyping();
    });
  }

  // Empties the box without touching the remote field (a new field, or done).
  function resetTyping() {
    typingGen++;
    typed = "";
    afterTyping = [];
    textBox.value = "";
  }

  // Waits until the remote field has everything typed, then empties the box
  // and runs next. The key buttons use it, so "type password, Enter" works.
  function finishTyping(next) {
    afterTyping.push(function () {
      resetTyping();
      if (next) { next(); }
    });
    syncTyping();
  }

  function openKeyboard(password, focusNow) {
    textBox.type = password ? "password" : "text";
    textBox.placeholder = password ? "Password: tap here, type, then Enter" : "Tap here and type";
    setClass("kbd-open", true);
    // iOS only shows its keyboard for focus() inside a real tap.
    if (focusNow) { textBox.focus(); }
  }

  function closeKeyboard() {
    textBox.blur();
    resetTyping();
    setClass("kbd-open", false);
    window.scrollTo(0, 0); // iOS may have scrolled the body to show the box
  }

  function key(name) {
    return function () {
      finishTyping(function () {
        api("POST", "/api/input", { type: "key", key: name }, function (code, data) {
          // Tab may land in a password field: mask the box before it is typed.
          if (code === 200 && data.editable && hasClass("kbd-open")) { openKeyboard(data.password, false); }
        });
      });
    };
  }

  $("send").onclick = function () { finishTyping(closeKeyboard); };
  $("enter").onclick = key("Enter");
  $("tab").onclick = key("Tab");
  $("backspace").onclick = key("Backspace");
  $("kbdClose").onclick = function () { finishTyping(closeKeyboard); };
  $("keys").onclick = function () {
    if (hasClass("kbd-open")) { finishTyping(closeKeyboard); } else { openKeyboard(false, true); }
  };
  textBox.addEventListener("input", syncTyping, false);
  // Return on the iOS keyboard is Enter in the page (search, log in).
  var returnKey = key("Enter");
  textBox.onkeydown = function (e) {
    if ((e.keyCode || e.which) === 13) { e.preventDefault(); returnKey(); }
  };

  // ---- toolbar -----------------------------------------------------------

  function normalise(input) {
    var value = String(input || "").replace(/^\s+|\s+$/g, "");
    if (!value) { return ""; }
    return /^https?:\/\//i.test(value) ? value : "http://" + value;
  }

  function navigate(url) {
    url = normalise(url);
    if (!url) { return; }
    status("Loading…");
    api("POST", "/api/navigate", { url: url }, function (code, data) {
      if (code !== 200) { status(data.error || "Navigation failed", true); return; }
      showState(data);
    });
  }

  function history(action) {
    return function () {
      api("POST", "/api/history", { action: action }, function (code, data) {
        if (code === 200) { showState(data); }
      });
    };
  }

  address.onkeydown = function (e) {
    if ((e.keyCode || e.which) === 13) {
      e.preventDefault();
      address.blur();
      window.scrollTo(0, 0);
      navigate(address.value);
    }
  };
  $("back").onclick = history("back");
  $("forward").onclick = history("forward");
  $("reload").onclick = history("reload");

  // ---- bookmarks ---------------------------------------------------------
  // Only shown when some are configured. BOOKMARK_VIEW picks a list under
  // the star or a grid of tiles across the top; both keep the given order.

  function openMarks() { marksShade.className = "on"; }
  function closeMarks() { marksShade.className = ""; }

  function buildMarks(list, view) {
    if (!list.length) { return; }
    setClass("has-marks", true);
    marks.className = view === "tiles" ? "tiles" : "list";
    for (var i = 0; i < list.length; i++) {
      var m = list[i], b = document.createElement("button"), img = null;
      b.type = "button";
      if (m.icon) {
        img = document.createElement("img");
        img.src = m.icon;
        img.alt = "";
      }
      if (view === "tiles") {
        var icon = document.createElement("span"), label = document.createElement("span");
        icon.className = "icon";
        if (img) {
          icon.appendChild(img);
        } else {
          var letter = document.createElement("span");
          letter.className = "letter";
          letter.textContent = m.name.charAt(0).toUpperCase();
          icon.appendChild(letter);
        }
        label.className = "label";
        label.textContent = m.name;
        b.appendChild(icon);
        b.appendChild(label);
      } else {
        if (img) { b.appendChild(img); }
        b.appendChild(document.createTextNode(m.name));
      }
      b.onclick = (function (url) {
        return function () { closeMarks(); navigate(url); };
      })(m.url);
      marks.appendChild(b);
    }
  }

  marksShade.onclick = function (e) { if (e.target === marksShade) { closeMarks(); } };
  $("marksBtn").onclick = openMarks;

  function setBar(visible) {
    setClass("bar-hidden", !visible);
    store("barHidden", visible ? "0" : "1");
    onResize();
  }
  $("hide").onclick = function () { setBar(false); };
  $("show").onclick = function () { setBar(true); };

  // ---- long-press menu ---------------------------------------------------

  function openMenu(x, y) {
    menuShade.className = "on";
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + "px";
  }
  function closeMenu() { menuShade.className = ""; }

  menuShade.onclick = function (e) { if (e.target === menuShade) { closeMenu(); } };
  $("menuCancel").onclick = closeMenu;
  $("menuMarks").onclick = function () { closeMenu(); openMarks(); };
  $("menuKeys").onclick = function () { closeMenu(); openKeyboard(false, true); };
  $("menuRestart").onclick = function () {
    closeMenu();
    status("Restarting…", false, true);
    api("POST", "/api/restart", {}, function (code, data) {
      if (code !== 200) { status(data.error || "Restart failed", true); return; }
      status("");
      showState(data);
    });
  };

  // ---- start -------------------------------------------------------------

  if (store("barHidden") === "1") { setClass("bar-hidden", true); }

  api("GET", "/api/config", null, function (code, data) {
    var list = (code === 200 && data.bookmarks) || [];
    buildMarks(list, data.bookmarkView);
    var start = store("lastUrl") || (list[0] && list[0].url) || "";
    if (!start) { status("Enter an address above.", false, true); }
    openSession(start);
  });
})();
