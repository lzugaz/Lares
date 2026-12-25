import http from "node:http";
import fs from "node:fs";
const log = (s) => fs.appendFileSync(process.argv[2], `${new Date().toISOString().slice(11, 19)} ${s}\n`);
const page = `<!doctype html><html><head><meta name="theme-color" content="#171513"><title>Lares</title></head><body><div id="root" data-app-ready="true"><main>test page</main></div><script>
const say = (s) => fetch("/log", { method: "POST", body: s });
const u = window.laresDesktop && window.laresDesktop.update;
say("page loaded bridge=" + !!u);
let last = "", pressed = false;
u && u.check().catch((e) => say("check failed " + e));
setInterval(async () => {
  const s = await u.state();
  const line = s.phase + " " + s.currentVersion + ">" + s.availableVersion + " " + (s.percent === null ? "" : Math.floor(s.percent / 25) * 25) + " " + s.message;
  if (line !== last) { last = line; say(line); }
  if (s.phase === "ready" && !pressed) { pressed = true; await say("pressing Restart to update"); u.install().then((r) => say("install -> " + JSON.stringify(r)), (e) => say("install failed " + e)); }
}, 500);
</script></body></html>`;
http.createServer((q, r) => {
  let b = "";
  q.on("data", (d) => (b += d));
  q.on("end", () => {
    if (q.url === "/log") { log(b); return r.end(); }
    if (q.url.startsWith("/rpc/")) { r.setHeader("content-type", "application/json"); return r.end('{"json":{"ok":true,"version":"0.1.8"}}'); }
    r.setHeader("content-type", "text/html"); r.end(page);
  });
}).listen(45999, "127.0.0.1");
