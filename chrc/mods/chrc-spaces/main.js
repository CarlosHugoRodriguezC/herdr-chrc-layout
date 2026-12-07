// The sidebar's one list: a card per space with its agents inside, worktrees in their
// checkout's card, grouped by machine when more than one is known. Under a space's name,
// the repo its first terminal is in now, only where unusual: branch, ahead/behind.
// Click a space to switch, right-click for its menu, drag to reorder; click an agent to
// focus it. Agents are numbered in the order they were opened (Ctrl+B, Alt+1-9), and that
// order is published as shared("agents.order") for tmux-prefix and agents-board.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, agents, terminals, focused, setAgentOrder, nextCommand, updates } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) {
    setShared("sidebar.width", width);
    setShared(JSON.stringify(["sidebar.width", shared("layout")]), width); // sheet-tabs' "Show sidebar" reads this one
  }
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 288) : window()?.platform === "macos" ? 76 : 44 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("\u2726  Working", "\u280b - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const STATUS_TEXT = { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" };
const statusOf = (a) => (a.status === "error" ? "blocked" : a.status);
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};

// Open order: local terminals first, then by machine; terminal ids count up as they open, in digits then letters (t4 < t28 < t2c < t30).
function openKey(address) {
  const [machine, id] = address.includes("/") ? address.split("/") : ["", address];
  return [machine, parseInt(id.slice(1), 36) || 0];
}
function byOpenOrder(x, y) {
  const [mx, nx] = openKey(x.address);
  const [my, ny] = openKey(y.address);
  return mx === my ? nx - ny : mx < my ? -1 : 1;
}

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// A state as a 12px mark, told apart by shape as well as color.
function mark(t, status) {
  const color = t[status] ?? t.dim;
  const box = h_flex().size(12).flex_none().items_center().justify_center();
  if (status === "working") return box.child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(color).spin(900));
  if (status === "blocked") return box.child(div().text_size(12).line_height(1).font_bold().text_color(color).child("!"));
  if (status === "done") return box.child(svg("mods/workspace-chrome/check.svg").size(12).text_color(color));
  return box.child(div().size(8).rounded(4).border(1.5).border_color(t.muted));
}

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const RAIL_CELL = 32;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.foldedAgents = new Set(); // agents whose sub-agents are folded
    // "chrc-spaces.rail" (keys.json): flip between the rail and the full sidebar.
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === "rail") toggleSidebar();
        cx.notify();
      }
    });
    cx.timer.every(30000, (cx) => cx.notify()); // how long each agent has been in its state
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's card among the list's children (headers and cards), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    // A card holds a space and the worktrees listed under it.
    const cards = (list) => list.reduce((out, r) => {
      if (r.tree && out.length) out[out.length - 1].push(r);
      else out.push([r]);
      return out;
    }, []);
    const draw = (card) => (collapsed ? this.compact(card, t) : this.card(card, t));
    const isActive = (card) => card.some((r) => r.w.active);
    // Where the active space's card lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      const all = cards(rows);
      this.activeAt = all.findIndex(isActive);
      return all.map(draw);
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = cards(rows.filter((r) => (r.w.machine ?? null) === m));
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : mine.findIndex(isActive);
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Only what's unusual: the repo or branch goes when the name already says it (a worktree
  // is named after its branch), and master/main go: nearly every space is on one.
  gitWhere(g, tree, name) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    return [repo, branch].filter(Boolean).join(" \u00b7 ");
  }

  gitCounts(g, t) {
    return h_flex().flex_none().gap(5).text_size(11)
      .when(g.ahead > 0, (el) => el.child(div().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "\u2514" : "\u251c"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "\u2502"]),
      ];
    });
  }

  // Reads the agents once per render: their numbers, what each is doing, their sub-agents.
  readAgents() {
    const every = agents();
    this.listed = new Map(every.map((a) => [a.address, a.status]));
    this.blocked = every.filter((a) => statusOf(a) === "blocked").sort(byOpenOrder);
    const all = terminals();
    const subs = new Map(every.map((a) => [a.address, this.tree(all, a.address)]));
    // A kept sub-agent (one with a pane) is in agents() too: its parent's tree shows it,
    // so it gets no row or number of its own, unless it's pinned.
    const nested = new Set([...subs.values()].flatMap((list) => list.map((s) => s.t.address)));
    const list = every.filter((a) => a.pinned || !nested.has(a.address)).sort(byOpenOrder);
    const order = list.map((a) => a.address);
    setAgentOrder(order);
    // Only on change: setShared re-renders every mod, this one included.
    if (JSON.stringify(shared("agents.order") ?? []) !== JSON.stringify(order)) setShared("agents.order", order);

    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
    const count = (key) => list.reduce((m, a) => m.set(a[key], (m.get(a[key]) ?? 0) + 1), new Map());
    const inTab = count("tab"), inSpace = count("space");
    this.bySpace = new Map();
    list.forEach((a, i) => {
      const tab = tabs.get(a.tab);
      const many = inTab.get(a.tab) > 1;
      const name = tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : clean(a.title);
      const program = a.program?.name ?? a.app ?? "Agent";
      // An automatic tab number says nothing alone: the program, and the number only to tell two apart.
      const doing = !name ? program : !/^\d+$/.test(name) ? name : inSpace.get(a.space) > 1 ? `${program} \u00b7 ${name}` : program;
      if (!this.bySpace.has(a.space)) this.bySpace.set(a.space, []);
      this.bySpace.get(a.space).push({ a, n: i + 1, doing, status: statusOf(a), subs: subs.get(a.address) });
    });
  }

  // The agent or one of its sub-agents, shown or not (folded, or in the rail).
  needsYou({ status, subs }) {
    return status === "blocked" || subs.some((s) => kidStatus(s.t, this.listed) === "blocked");
  }

  // The next agent that needs you, after the focused one.
  nextBlocked() {
    const at = this.blocked.findIndex((a) => a.focused);
    const a = this.blocked[(at + 1) % this.blocked.length];
    if (a) run("pane.focus", { pane: a.pane });
  }

  toggleSubs(address, cx) {
    cx.stop_propagation();
    this.foldedAgents.has(address) ? this.foldedAgents.delete(address) : this.foldedAgents.add(address);
    cx.notify();
  }

  // What the agent is doing, then its state and for how long; its number on the right.
  agentRow({ a, n, doing, status, subs }, t) {
    const open = !this.foldedAgents.has(a.address);
    const top = subs.map((s) => kidStatus(s.t, this.listed)).reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
    const tone = status === "idle" ? t.muted : (t[status] ?? t.muted);
    return h_flex()
      .id(`ag-${a.address}`)
      .px(8).py(6).gap(9)
      .flex_none()
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .when(status === "blocked", (el) => el.bg(t.blocked + "1f"))
      .when(a.focused, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().id(`ag-icon-${a.address}`).self_start().mt(1).w(18).flex_none().justify_center()
        .when(subs.length > 0, (el) => el.on_click((_e, cx) => this.toggleSubs(a.address, cx)))
        .child(icon(a.program, 16, t.foreground) ?? svg("mods/workspace-chrome/terminal.svg").size(14).text_color(t.muted)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().min_w(0).truncate().text_size(12.5).text_color(status === "idle" && !a.focused ? t.muted : t.foreground).child(doing))
        .child(h_flex().min_w(0).gap(6).items_center().text_size(11)
          .child(mark(t, status))
          .child(div().flex_none().font_semibold().text_color(tone).child(STATUS_TEXT[status] ?? status ?? ""))
          .when(Boolean(a.since), (el) => el.child(div().flex_none().text_color(t.muted).child(duration(Date.now() - a.since))))
          .when(subs.length > 0, (el) => el.child(h_flex().id(`fold-${a.address}`).h(16).px(3).gap(3).items_center().rounded(4)
            .text_color(open ? t.muted : (t[top] ?? t.muted))
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => this.toggleSubs(a.address, cx))
            .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
            .when(!open, (el) => el.child(String(subs.length)))))))
      // Only the first nine have a key, so only they look like one.
      .child(h_flex().id(`key-${a.address}`).size(18).flex_none().items_center().justify_center().rounded(5).text_size(11).text_color(t.muted)
        .when(n <= 9, (el) => el.border(1).border_color(t.input).tooltip(`Ctrl+B, then \u2325${n}`))
        .child(String(n)));
  }

  subRow(s, t) {
    const k = s.t;
    const on = k.address === focused()?.agent;
    const pic = icon(k.program, 14, t.foreground);
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(17).pr(11)
      .h(26)
      .flex_none()
      .items_center()
      .rounded(7)
      .text_size(12)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : run("terminal.peek", { terminal: k.address })))
      .children(s.lines.map((l) => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
        .when(l === "\u2514" || l === "\u251c", (el) => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(mark(t, kidStatus(k, this.listed)));
  }

  // A space, its worktrees and all their agents. With nothing to hold, just the space's row.
  card(rows, t) {
    const of = (r) => this.bySpace.get(r.w.id) ?? [];
    const active = rows.some((r) => r.w.active);
    const plain = rows.length === 1 && !active && !of(rows[0]).length;
    const blocked = rows.some((r) => of(r).some((x) => this.needsYou(x)));
    return v_flex()
      .flex_none()
      .mb(6).p(4).gap(2)
      .rounded(10)
      .border(1)
      .border_color(plain ? "#00000000" : active ? t.accent : blocked ? t.blocked + "80" : t.border)
      .when(plain, (el) => el.py(0))
      .when(!plain, (el) => el.bg(t.foreground + "0d"))
      .children(rows.flatMap((r) => [
        this.row(r, t, rows.length > 1),
        ...of(r).flatMap((x) => [this.agentRow(x, t), ...(this.foldedAgents.has(x.a.address) ? [] : x.subs.map((s) => this.subRow(s, t)))]),
      ]));
  }

  // The card's border says which space is active; `several`: the card has several, so the row does.
  row({ w, i, g, tree }, t, several) {
    const on = w.active && several;
    const where = g ? this.gitWhere(g, tree, w.name) : "";
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .py(4)
      .min_h(tree ? 28 : 32)
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#11111b").child([...w.name][0]?.toUpperCase() ?? "?")))
          .child(v_flex().flex_1().min_w(0)
            .child(div().min_w(0).truncate().text_color(t.foreground).when(!tree && (w.active || this.bySpace.has(w.id)), el => el.font_semibold()).child(w.name))
            .when(Boolean(where), el => el.child(h_flex().min_w(0).gap(5).items_center().text_size(11).text_color(t.muted)
              .child(svg("mods/workspace-chrome/branch.svg").size(11).flex_none())
              .child(div().flex_1().min_w(0).truncate().child(where)))))
          .when(Boolean(g), el => el.child(this.gitCounts(g, t))),
      );
  }

  // The rail's card: each space's colored initial, then its agents as number and state.
  compact(rows, t) {
    const of = (r) => this.bySpace.get(r.w.id) ?? [];
    const active = rows.some((r) => r.w.active);
    const some = rows.some((r) => of(r).length);
    const blocked = rows.some((r) => of(r).some((x) => this.needsYou(x)));
    const tile = ({ w, i, tree }) => {
      const color = (shared("space.colors") ?? {})[w.id] ?? "ansi6";
      const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
      return h_flex().id(`space-${w.id}`).w(42).h(30).flex_none().items_center().justify_center().rounded(7).cursor_pointer()
        .when(w.active && rows.length > 1, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .tooltip(`${i + 1} \u00b7 ${w.name}`)
        .on_click(() => run("space.select", { id: w.id }))
        .on_mouse_down("right", () => this.menu(w))
        .child(tree
          ? svg("mods/workspace-chrome/branch.svg").size(14).text_color(t.muted)
          : h_flex().size(22).rounded(6).bg(fill).items_center().justify_center().text_size(13).font_bold().text_color("#11111b").child([...w.name][0]?.toUpperCase() ?? "?"));
    };
    const agent = ({ a, n, doing, status }) => h_flex().id(`ag-${a.address}`).w(42).h(24).flex_none().gap(5).items_center().justify_center().rounded(7).cursor_pointer()
      .when(status === "blocked", (el) => el.bg(t.blocked + "1f"))
      .when(a.focused, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .tooltip(`${n} \u00b7 ${doing} \u00b7 ${STATUS_TEXT[status] ?? status ?? ""}`)
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(div().text_size(11).text_color(t.muted).child(String(n)))
      .child(mark(t, status));
    return h_flex().flex_none().mb(6).justify_center().child(
      v_flex().w(52).py(4).gap(2).items_center().rounded(12).border(1)
        .border_color(active ? t.accent : blocked ? t.blocked + "80" : some ? t.border : "#00000000")
        .when(some || active, (el) => el.bg(t.foreground + "0d"))
        .children(rows.flatMap((r) => [tile(r), ...of(r).map(agent)])));
  }

  footer(t, collapsed) {
    const item = (id, pic, label, action) => h_flex().id(id).relative().h(28).px(6).gap(8).items_center().rounded(7).cursor_pointer()
      .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action)
      .child(svg(`mods/workspace-chrome/${pic}.svg`).size(14).flex_none())
      .when(collapsed, (el) => el.tooltip(label))
      .when(!collapsed, (el) => el.child(label));
    // The dot: an app update is ready.
    const settings = item("settings", "settings", "Settings", () => run("app.settings"))
      .when(Boolean(updates()?.app?.ready), (el) => el.child(div().absolute().top(4).left(17).size(6).rounded(3).bg(t.accent)));
    const machine = item("machine", "plus", collapsed ? "Add machine" : "Machine", () => run("mod.open", { name: "machine-add" }));
    const bar = collapsed ? v_flex().items_center().py(6).gap(2) : h_flex().h(40).px(10).items_center().justify_between();
    return bar.flex_none().child(settings).child(machine)
      .when(collapsed, (el) => el.child(item("expand", "sidebar", "Expand sidebar", toggleSidebar)));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    this.readAgents();
    const list = this.grouped(t, collapsed);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    // Counts every agent, also the ones the list doesn't show: a folded machine's, the rail's sub-agents.
    const waiting = this.blocked.length;
    const waitingText = `${waiting} ${waiting === 1 ? "needs" : "need"} you`;
    const needsYou = () => h_flex().id("needs-you").h(22).px(7).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
      .bg(t.blocked + "26").hover(s => s.bg(t.blocked + "40")).text_size(11).font_semibold().text_color(t.blocked)
      .tooltip(`${waitingText}. Click for the next one.`)
      .on_click(() => this.nextBlocked())
      .child(collapsed ? `! ${waiting}` : waitingText);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(34).flex_none().pl(16).pr(10).gap(6).items_center().text_size(12).text_color(t.muted)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child(div().flex_1().font_semibold().child("Spaces")))
        .when(!collapsed && waiting > 0, el => el.child(needsYou()))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).tooltip("New space").hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .when(collapsed && waiting > 0, el => el.child(h_flex().flex_none().pb(6).justify_center().child(needsYou())))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(list))
      .child(this.footer(t, collapsed));
  }
}
