// Agents as a kanban board by state: what needs you first, then working, done and idle.
// Opened with Ctrl+B a (tmux-prefix). Vim keys move a cursor (h/l columns, j/k cards,
// g/G top/bottom), Enter jumps to it; a click or the card's number jumps directly.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, closeOverlay, props, run, shared, spaces, theme } from "herdr";

const COLUMNS = [
  { id: "blocked", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "done", label: "Done" },
  { id: "idle", label: "Idle" },
];
const columnOf = (status) => (status === "error" ? "blocked" : COLUMNS.some((c) => c.id === status) ? status : "idle");

// Drops a status glyph or spinner an agent puts before its title ("✦  Working").
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").trim();

// Space avatar colors: the same as chrc-spaces.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class AgentsBoard extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    // The cursor: a column, and the selected agent's address (follows it as it moves).
    this.col = null;
    this.sel = null;
  }

  // The board's columns with their members, as rendered.
  columns() {
    const list = [...agents()].sort((x, y) => y.seq - x.seq);
    return COLUMNS.map((c) => ({ ...c, members: list.filter((a) => columnOf(a.status) === c.id) }));
  }

  // Where the cursor is: the selected agent's column and row, else the first non-empty column.
  cursor(cols) {
    for (let c = 0; c < cols.length; c++) {
      const r = cols[c].members.findIndex((a) => a.address === this.sel);
      if (r >= 0) return { c, r };
    }
    const c = this.col ?? Math.max(0, cols.findIndex((col) => col.members.length));
    return { c, r: cols[c].members.length ? 0 : -1 };
  }

  move(dc, dr, cx) {
    const cols = this.columns();
    let { c, r } = this.cursor(cols);
    if (dc) {
      // Skip empty columns; stay put at the edges.
      let n = c + dc;
      while (n >= 0 && n < cols.length && !cols[n].members.length) n += dc;
      if (n < 0 || n >= cols.length) return;
      c = n;
      r = Math.min(Math.max(r, 0), cols[c].members.length - 1);
    } else {
      const len = cols[c].members.length;
      if (!len) return;
      r = dr === -Infinity ? 0 : dr === Infinity ? len - 1 : Math.min(Math.max(r + dr, 0), len - 1);
    }
    this.col = c;
    this.sel = cols[c].members[r]?.address ?? null;
    cx.notify();
  }

  close() {
    closeOverlay(props().overlay);
  }

  go(a) {
    this.close();
    run("pane.focus", { pane: a.pane });
  }

  // Same numbers as the sidebar (chrc-spaces publishes them), so ⌥N and N agree.
  numbered() {
    const list = agents();
    const order = shared("agents.order");
    if (!Array.isArray(order) || !order.length) return list;
    return order.map((addr) => list.find((a) => a.address === addr)).filter(Boolean);
  }

  key(e, cx) {
    cx.stop_propagation();
    if (e.key === "escape" || e.key === "q") return this.close();
    const shift = e.modifiers?.shift;
    const k = e.key;
    if (k === "h" || k === "left") return this.move(-1, 0, cx);
    if (k === "l" || k === "right") return this.move(1, 0, cx);
    if (k === "j" || k === "down") return this.move(0, 1, cx);
    if (k === "k" || k === "up") return this.move(0, -1, cx);
    if (k === "g" && !shift) return this.move(0, -Infinity, cx);
    if (k === "G" || (k === "g" && shift)) return this.move(0, Infinity, cx);
    if (k === "enter" || k === "o" || k === "space") {
      const cols = this.columns();
      const { c, r } = this.cursor(cols);
      const a = cols[c].members[r];
      if (a) this.go(a);
      return;
    }
    if (/^[1-9]$/.test(e.key)) {
      const a = this.numbered()[Number(e.key) - 1];
      if (a) this.go(a);
    }
  }

  card(t, a, n, tabs, selected) {
    const tab = tabs.get(a.tab);
    const detail = tab?.named ? tab.name : clean(a.title) || a.program?.name || "";
    const status = columnOf(a.status);
    const color = (shared("space.colors") ?? {})[a.space] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const name = a.space_name || detail;
    const pic = icon(a.program, 14, t.foreground);
    // The space, what the agent is doing (two lines at most), then the program and for how long.
    return v_flex()
      .id(`card-${a.address}`)
      .flex_none()
      .p(12)
      .gap(9)
      .rounded(10)
      .bg(a.focused ? t.selected : status === "blocked" ? t.blocked + "1f" : t.foreground + "0d")
      .border(1.5)
      .border_color(selected ? t.accent : t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.go(a))
      .child(h_flex().gap(8).items_center()
        .child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#11111b").child([...name][0]?.toUpperCase() ?? "?"))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(name))
        .when(Boolean(n), (el) => el.child(h_flex().size(18).flex_none().items_center().justify_center().rounded(5).text_size(11).text_color(t.muted)
          .when(n <= 9, (key) => key.border(1).border_color(t.input)).child(String(n)))))
      .child(div().max_h(38).overflow_hidden().line_height(1.4).text_size(13.5).font_semibold().text_color(t.foreground).child(detail))
      .child(h_flex().gap(7).items_center().text_size(11).text_color(t.muted)
        .when(Boolean(pic), (el) => el.child(pic))
        .child(div().min_w(0).truncate().child(a.program?.name ?? a.app ?? ""))
        .when(Boolean(a.since), (el) => el.child(div().flex_none().child(duration(Date.now() - a.since)))));
  }

  render() {
    const t = theme();
    const numbered = this.numbered();
    const number = new Map(numbered.map((a, i) => [a.address, i + 1]));
    const tabs = new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
    const cols = this.columns();
    const cur = this.cursor(cols);
    const selected = cols[cur.c]?.members[cur.r]?.address;
    return v_flex()
      .id("agents-board")
      .size_full()
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .p(16)
      .gap(12)
      .bg(t.popover)
      .text_color(t.foreground)
      .text_size(13)
      .child(h_flex().justify_between().items_center()
        .child(div().font_semibold().text_size(14).child("Agents"))
        .child(div().text_size(12).text_color(t.muted).child("1–9 jump")))
      .child(h_flex().flex_1().min_h(0).gap(12).items_start().children(cols.map((c) => {
        const members = c.members;
        return v_flex().id(`col-${c.id}`).flex_1().min_w(0).h_full().gap(8)
          .child(h_flex().gap(6).items_center().px(4).h(22).flex_none()
            .child(div().size(8).rounded(4).bg(t[c.id] ?? t.dim))
            .child(div().font_semibold().text_size(12).text_color(t[c.id] ?? t.foreground).child(c.label))
            .child(div().text_size(11).text_color(t.dim).child(String(members.length))))
          .child(v_flex().id(`list-${c.id}`).flex_1().min_h(0).gap(8).overflow_y_scrollbar()
            .when(members.length === 0, (el) => el.child(div().px(4).text_size(11.5).text_color(t.dim).child("Nothing here")))
            .children(members.map((a) => this.card(t, a, number.get(a.address), tabs, a.address === selected))));
      })))
      .child(h_flex().flex_none().gap(20).text_size(11.5).text_color(t.muted)
        .children(["h l  column", "j k  card", "g G  top, bottom", "Enter  open", "Esc  close"].map((hint) => div().child(hint))));
  }
}
