// One-rep max calculator. Same rule as the app (docs/formulas.md F1):
// Epley for 2-12 reps, a single counts as is, no estimate above 12 reps; rounded to the nearest 0.5.
(function () {
  var w = document.getElementById("w"), r = document.getElementById("r"), u = document.getElementById("u");
  var out = document.getElementById("out"), form = document.getElementById("calc");
  function fmt(x) { var v = Math.round(x * 2) / 2; return v.toLocaleString("en-US", { maximumFractionDigits: 1 }); }
  function update() {
    var weight = parseFloat(w.value), reps = parseInt(r.value, 10), unit = u.value;
    var msg;
    if (!(weight > 0) || !(reps >= 1)) msg = "Type a weight and reps above.";
    else if (reps > 12) msg = "No estimate for sets over 12 reps.";
    else {
      var est = reps === 1 ? weight : weight * (1 + reps / 30);
      out.innerHTML = "";
      out.appendChild(document.createTextNode("Est. 1RM "));
      var s = document.createElement("strong"); s.textContent = fmt(est) + " " + unit; out.appendChild(s);
      return;
    }
    out.textContent = msg;
  }
  form.addEventListener("submit", function (e) { e.preventDefault(); update(); });
  [w, r, u].forEach(function (el) { el.addEventListener("input", update); el.addEventListener("change", update); });
  update();
})();
