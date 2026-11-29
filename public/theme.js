// 在页面渲染前应用皮肤与明暗，避免闪一下别的样子。偏好保存在 localStorage：
//   skin：上次所在房间的皮肤 classic / style1 / style2（默认值要和 src/shared/protocol.ts 的 DEFAULT_SKIN 一致）
//   theme：system（默认）/ light / dark，只对 classic 皮肤有效
(function () {
  var skin = "style1";
  var pref = "system";
  try {
    var s = localStorage.getItem("skin");
    if (s === "classic" || s === "style1" || s === "style2") skin = s;
    pref = localStorage.getItem("theme") || "system";
  } catch (e) {}
  var dark = skin === "style1" || (skin === "classic" && (pref === "dark" || (pref === "system" && matchMedia("(prefers-color-scheme: dark)").matches)));
  var root = document.documentElement;
  root.dataset.skin = skin;
  root.dataset.theme = dark ? "dark" : "light";
  var color = skin === "style1" ? "#060a16" : skin === "style2" ? "#fff5e7" : dark ? "#171427" : "#f3eeff";
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", color);
})();
