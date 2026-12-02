// PaperLift shared workout page. Reads the workout from the #fragment only (browsers never send it to this site),
// decodes it here and draws it. No network requests, no analytics, no storage. Everything in the link is untrusted:
// it is length-checked, validated, and written with textContent only.
(function () {
  "use strict";
  var MAX_FRAGMENT = 4096, MAX_JSON = 256 * 1024, MAX_EXERCISES = 30, MAX_SETS = 20;
  function $(id) { return document.getElementById(id); }
  function fail() { $("error").hidden = false; $("totals").textContent = ""; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function num(x) { return (Math.round(x * 2) / 2).toLocaleString("en-US", { maximumFractionDigits: 1 }); }

  function fromB64url(s) {
    if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error("bad");
    var b = s.replace(/-/g, "+").replace(/_/g, "/");
    while (b.length % 4) b += "=";
    var bin = atob(b), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // "z" links: raw DEFLATE (what iOS writes), inflated in the browser, at most 256 KB.
  async function inflate(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    var reader = stream.getReader(), chunks = [], total = 0;
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      total += r.value.length;
      if (total > MAX_JSON) throw new Error("too big");
      chunks.push(r.value);
    }
    var all = new Uint8Array(total), at = 0;
    chunks.forEach(function (c) { all.set(c, at); at += c.length; });
    return new TextDecoder().decode(all);
  }

  // "c" links (PaperLift 1.5): a compact binary form. Built-in exercises travel as a 3-byte id (names in names.js).
  // Format: Paperlift/Sharing/CompactLink.swift. Read strictly; anything unexpected fails.
  var LOG_TYPES = ["weightReps", "reps", "assistanceReps", "time", "distance", "cardio"];
  var THEME_IDS = ["notebook", "graphPaper", "chalkboard", "leather", "kraft", "oxblood", "black", "canvas"];
  function Newer() {}
  function compact(bytes) {
    var i = 0;
    function byte() { if (i >= bytes.length) throw new Error("bad"); return bytes[i++]; }
    function number() {
      var n = 0;
      for (var shift = 0; shift <= 21; shift += 7) {
        var b = byte();
        n += (b & 127) * Math.pow(2, shift);
        if (!(b & 128)) return n;
      }
      throw new Error("bad");
    }
    function text() {
      var n = number();
      if (n > 1024 || i + n > bytes.length) throw new Error("bad");
      var t = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(i, i + n));
      i += n;
      return t;
    }
    var f = byte();
    if (f > 1) throw new Newer();
    if (f !== 1) throw new Error("bad");
    var flags = byte();
    if (flags >= 16) throw new Newer();
    var w = { v: 2, u: flags & 1 ? "lb" : "kg", e: [] };
    if (flags & 8) w.t = THEME_IDS[byte()];
    w.n = text();
    if (flags & 4) w.s = text();
    var count = number();
    if (count < 1 || count > MAX_EXERCISES) throw new Error("bad");
    var table = window.PL_EXERCISES || {};
    for (var k = 0; k < count; k++) {
      var head = byte(), e = { s: [] };
      if (head >= 8) throw new Newer();
      if (head & 1) {
        e.n = text(); e.l = "weightReps";
        if (!e.n.trim() || !(head & 2)) throw new Error("bad");
      } else {
        var id = byte() * 65536 + byte() * 256 + byte();
        if (!Object.prototype.hasOwnProperty.call(table, id)) throw new Newer();
        e.n = table[id][0]; e.l = table[id][1];
      }
      if (head & 2) {
        var a = byte(), l = byte();
        if (a >= 128 || (a & 31) > 18 || l >= LOG_TYPES.length) throw new Newer();
        e.l = LOG_TYPES[l];
      }
      if (head & 4) byte();
      var sets = number(), last = null;
      if (sets < 1 || sets > MAX_SETS) throw new Error("bad");
      for (var j = 0; j < sets; j++) {
        var n = number();
        if (!(n & 1)) last = number();
        if (last === null) throw new Error("bad");
        e.s.push([last > 0 ? (last - 1) / 2 : null, Math.floor(n / 2)]);
      }
      w.e.push(e);
    }
    if (i !== bytes.length) throw new Error("bad");
    return w;
  }

  // The app's set summary (F7): consecutive sets at one weight grouped, "185 lb × 10, 8 · 195 lb × 8".
  function setsText(e, unit) {
    var s = e.s;
    var timed = e.l === "time" || e.l === "cardio";
    function amount(r) {
      if (!timed) return String(r);
      var m = Math.floor(r / 60), sec = r % 60;
      return m + ":" + (sec < 10 ? "0" : "") + sec;
    }
    var weighted = s.some(function (x) { return typeof x[0] === "number" && x[0] > 0; });
    if (!weighted) {
      var all = s.map(function (x) { return x[1]; });
      var same = all.every(function (r) { return r === all[0]; });
      if (same && !timed) return plural(s.length, "set", "sets") + " × " + plural(all[0], "rep", "reps");
      return plural(s.length, "set", "sets") + " · " + all.map(amount).join(", ") + (timed ? "" : " reps");
    }
    var groups = [];
    s.forEach(function (x) {
      var w = typeof x[0] === "number" ? x[0] : 0, last = groups[groups.length - 1];
      if (last && last.w === w) last.r.push(amount(x[1])); else groups.push({ w: w, r: [amount(x[1])] });
    });
    return groups.map(function (g) {
      return (g.w > 0 ? num(g.w) + " " + unit : "Bodyweight") + " × " + g.r.join(", ");
    }).join(" · ");
  }

  // The sender's theme ("t", the app's stored theme id). Only known ids are used; anything else stays Notebook.
  var THEMES = {
    notebook: ["#F7F4EC", "#15181E"], graphPaper: ["#F2F4F0", "#121718"], chalkboard: ["#1C2925", "#1C2925"],
    leather: ["#EFE4D2", "#1C130D"], kraft: ["#CFB185", "#2A2016"], oxblood: ["#F4E6E1", "#1D0D0D"],
    black: ["#F1ECE0", "#000000"], canvas: ["#E6DDC8", "#1A1915"]
  };
  function setTheme(t) {
    if (typeof t !== "string" || !Object.prototype.hasOwnProperty.call(THEMES, t)) return;
    document.documentElement.setAttribute("data-theme", t);
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    if (metas[0]) metas[0].setAttribute("content", THEMES[t][0]);
    if (metas[1]) metas[1].setAttribute("content", THEMES[t][1]);
  }

  async function run() {
    var frag = location.hash.slice(1);
    if (!frag || frag.length > MAX_FRAGMENT) return fail();
    // A Universal Link tapped on a page of the same site stays in the browser, so this button uses the
    // app's own scheme with the same fragment.
    $("open").href = "paperlift://w/#" + frag;
    var w;
    if (frag[0] === "c") {
      try { w = compact(fromB64url(frag.slice(1))); }
      catch (err) { if (err instanceof Newer) { $("error").textContent = "This workout needs a newer PaperLift. Update PaperLift to open it."; } throw err; }
    } else {
      var json = frag[0] === "z" ? await inflate(fromB64url(frag.slice(1))) : new TextDecoder().decode(fromB64url(frag));
      if (json.length > MAX_JSON) return fail();
      w = JSON.parse(json);
    }
    if (!w || typeof w !== "object" || typeof w.n !== "string" || !Array.isArray(w.e) ||
        w.e.length === 0 || w.e.length > MAX_EXERCISES) return fail();
    setTheme(w.t);
    // Format 3 (plan links, from 1.3) names its unit the same way as format 2.
    var unit = ((w.v === 2 || w.v === 3) && w.u === "lb") ? "lb" : "kg";
    var sets = 0, list = $("list");
    w.e.forEach(function (e) {
      if (!e || typeof e.n !== "string" || !Array.isArray(e.s) || e.s.length === 0 || e.s.length > MAX_SETS) throw new Error("bad");
      e.s.forEach(function (x) { if (!Array.isArray(x) || typeof x[1] !== "number") throw new Error("bad"); });
      sets += e.s.length;
      var li = document.createElement("li"), a = document.createElement("div"), b = document.createElement("div");
      a.className = "ex"; a.textContent = e.n.slice(0, 60);
      b.className = "sets"; b.textContent = setsText(e, unit);
      li.appendChild(a); li.appendChild(b); list.appendChild(li);
    });
    var name = w.n.trim().slice(0, 60) || "Workout";
    $("name").textContent = name;
    document.title = name + " · PaperLift";
    $("totals").textContent = plural(w.e.length, "exercise", "exercises") + " · " + plural(sets, "set", "sets");
    if (typeof w.s === "string" && w.s.trim()) $("from").textContent = "From " + w.s.trim().slice(0, 30);
  }
  run().catch(fail);
})();
