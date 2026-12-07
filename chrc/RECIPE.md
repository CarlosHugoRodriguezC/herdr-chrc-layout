# chrc

A Catppuccin Mocha window built for running several coding agents at once. On the left, a 288px sidebar shows one list: a card per space with its agents inside, each with what it is doing, its state and its number. `⌘B` folds the sidebar into a 76px rail of the same cards instead of hiding it. On the right, the active tab, its pane headers and its program are one rounded sheet whose color follows the program, with a status bar below. `Ctrl+B` opens a tmux-style prefix with every shortcut grouped in columns and a `/` search; `Ctrl+B` then `a` opens a kanban board of all agents by state, driven with vim keys.

![chrc](preview.png)

## What you see

Left to right:

1. **Sidebar** (288px, min 44, max 480, not drag-resizable, `chrome` background `#151520`):
   - **Brand bar** (46px, drags the window): the shipped `workspace-chrome` header (logo, search, sidebar toggle).
   - **Spaces and agents** (the rest): the `chrc-spaces` mod.
     - Header row 34px: "Spaces", a "1 needs you" button when an agent is blocked (click: the next one), and "+" for a new space.
     - One card per space: 10px radius, 4px padding, 6px apart, 1px border, background the foreground color at 5%. The border is `accent` for the active space, the blocked color at 50% if an agent in it needs you, else `border`. An inactive space with no agents is a plain row.
     - Space row: colored initial (18px), name (13px), then ahead/behind counts. A second line (11px, muted) has the repo or branch, only when unusual.
     - Agent row: program icon (16px); line 1 is the tab's name or the agent's own title (12.5px); line 2 (11px) is the state mark, the state in its color, how long (`<1m`, `23m`, `4h`, `2d`) and a fold chevron if it has sub-agents. Its number is on the right, drawn as a key for 1–9. The focused agent has the `selected` background; a blocked one is tinted at 12%.
     - Sub-agents hang under their parent as 26px tree rows with drawn tree lines. Worktrees sit inside their checkout's card, with their own agents.
     - Footer (40px): Settings (with a dot when an app update is ready) and Machine.
2. **Work column**:
   - **Tab bar** (46px, drags the window): the shipped `sheet-tabs` mod (Herdr 0.1.19). The active tab joins the sheet below and takes the color of a full-screen program in it.
   - **Sheet**: 11px corners, 8px from the right edge and the status bar (and from the left edge when the sidebar is hidden).
     - **Main**: the active tab's panes, 1px apart, each with a 32px `sheet-pane` header (program, folder, branch) that also follows the program's color. With several panes the focused one has a 1px `accent` border; the others fade by a 0.25 `veil`.
     - **Side panel**: a hidden 368px panel (min 280, max 900) that stacks the shipped `files` and `changes` mods, `files` first.
   - **Status bar** (28px): the `chrc-status` mod (machine, branch, agent count).

The whole window uses no titlebar, macOS traffic lights at (12, 16), terminal padding 14×12, no divider lines, and the `catppuccin-mocha` theme with these color overrides: canvas and chrome `#151520`, background `#1e1e2e`, surface `#3132448c`, raised `#313244b3`, hover `#45475a80`, selected `#585b7099`, selection `#585b70`, popover `#1e1e2ef2`, border `#cdd6f41f`, input `#cdd6f433`, accent `#cba6f7`, foreground `#cdd6f4`.

## How it behaves

**Agent states.** Each has its own mark as well as its color:
- **working**: "Working", a spinner
- **blocked** (or error): "Needs you", a bold "!"
- **done**: "Done", a check
- **idle**: "Idle", a ring

**The rail.** Any sidebar narrower than 160px is a rail. `⌘B`, `Ctrl+B b`, the brand bar's sidebar button and the button at the rail's bottom flip between the 76px rail and the width it had (288px by default). `⌘⇧B` or `Ctrl+B B` hide the sidebar completely.
- **Same cards.** Each space is a 52px capsule with the same border colors: its initial (22px), then one 24px row per agent with its number and state mark. Worktrees show a branch icon. A "! 2" button on top counts the agents that need you, sub-agents and folded machines included (click: the next one).
- **Hover and click.** Hovering shows `1 · space name` or `1 · what it is doing · Working`. Clicking selects the space or focuses the agent's pane.

**Order never shuffles.** Agents are numbered, and listed inside their space, by when their terminal was opened: local terminals first by terminal number (`t4` before `t10`), then each remote machine by name. A state change never moves a card or changes a number. Numbers are global, so they can skip within a card. `agent.next` / `agent.prev` follow this same order.

**Sidebar clicks.** Clicking a space's row selects it; right-click opens its menu and dragging reorders it. Clicking an agent focuses its pane. Clicking the icon of an agent that has sub-agents folds or unfolds them, and so does the chevron. Clicking a sub-agent row focuses it if it has a pane, or peeks at it otherwise.

**Ctrl+B prefix popup** (top of the window, 64px down, 980×430):
- **Layout.** The title reads "Ctrl+B · waiting for a key". Shortcuts sit in five columns: Tabs, Panes, Spaces, Agents, App. Each row is the key in `accent`, then the label, then "↻" if the key repeats.
- **Numbered keys.** These are collapsed into summary rows: `0–9` Tab 1–10, `←↓↑→` Focus pane, `!–(` Space 1–9. `?` expands them into one row per key.
- **Keys:**
  - Tabs: `c` new tab, `T` rename, `X` close, `n`/`p` next/previous (repeat).
  - Panes: `v` split right, `-` or `"` split down, `x` close pane, `z` zoom, `h j k l` or arrows to focus, `H`/`L` swap, `m` move mode (sticky: `h j k l` or arrows focus, `H J K L` swap, `Esc` or any other key leaves), `r` resize mode (sticky: `h j k l` or arrows move the pane border 40px, `H J K L` 10px; needs Herdr 0.1.17 `pane.resize`).
  - Spaces: `]`/`[` next/previous (repeat), `N` new, `W` rename, `D` close.
  - Agents: `J`/`K` next/previous (repeat), `a` agents board, `⌥1–9` focus agent N (the sidebar's numbers).
  - App: `w`/`g` picker, `b` sidebar rail toggle, `B` hide the sidebar, `s` settings, `q`/`d` minimize, `⌥g` lazygit in a new terminal.
- **Repeat window.** After a repeatable key the title reads "Repeat · 500 ms". For 500ms, repeatable keys work again without `Ctrl+B`, and other plain keys are typed into the focused terminal.
- **Leaving.** `Ctrl+B` again sends a literal `Ctrl+B` to the terminal. `Esc` or any unbound key closes the popup.
- **`/` search.** The title becomes `/query▏` and matches every key by its label or exact key, numbered and Alt keys included, with each match's group on the right. `↑↓` or `Ctrl+N/P` (or `Ctrl+J/K`) move the highlight, `Enter` runs it, `Backspace` edits, and `Esc` (or Backspace on an empty query) goes back to the grid.

**Agents board** (`Ctrl+B a`, a centered dialog 1040px wide and 70% of the window tall):
- **Columns.** Four, left to right: **Needs you**, **Working**, **Done**, **Idle**. Each has a colored dot, its label in the status color and a count. Inside a column, the most recently changed agent comes first. An empty column says "Nothing here".
- **Cards.** Line 1 has the space's colored initial, its name and the sidebar number. Then the tab name or title (13.5px, semibold, two lines at most). The last line has the program and how long it has been in this state. The focused agent's card uses the `selected` background; blocked cards are tinted.
- **Keys:**
  - `h`/`l` (or ←/→) move between columns, skipping empty ones.
  - `j`/`k` (or ↓/↑) move between cards; `g`/`G` go to the first/last card.
  - `Enter`, `o` or `Space` focus the selected agent and close the board.
  - `1–9` jump by sidebar number; clicking a card jumps too.
  - `Esc` or `q` closes the board.
- **Cursor.** The cursor is an `accent` border. It follows its agent when that agent changes column.

## Built from

- **`layouts/chrc.svg`**: the layout's picture in Settings › Look (root `preview`).
- **`layouts/chrc.json`**: a `row` with these children.
  - `sidebar`, a column: `brand` block (`workspace-chrome`), `spaces` block (`chrc-spaces`).
  - `work`, a column: `tabs` block (`sheet-tabs`), `work-body` row, `status` block (`chrc-status`). The `work-body` row and the `work-bottom` margin are copied from the shipped `main` layout (0.1.20), with `veil` 0.25: a `sheet` row between two margins, holding the `main` block and the `panel` column, which wraps a `panel-body` stack of `files` and `changes`.
- **Shipped mods used:** `workspace-chrome`, `sheet-tabs`, `sheet-pane`, `files`, `changes`.
- **`mods/chrc-status`**: a clone of the shipped `workspace-status` mod (0.1.20) without its top line. It counts agents in error as needing you, like the sidebar.
- **`mods/chrc-spaces`**: a clone of the shipped `spaces` mod (0.1.16) merged with the shipped `agents` mod's rows. One mod because a mod can't draw inside another's block.
  - Spaces: it runs `git` (`exec`) in each space's folder for the branch and ahead/behind counts, and `hc` (`machine ls` and friends) for remote machines. It reads `shared("space.colors")`, which it also fills.
  - Agents: it sorts `agents()` by terminal number, hides sub-agents that a tree already shows, and calls `setAgentOrder(order)`. It publishes the order as `setShared("agents.order", addresses)`, but only when that list changed. Times come from `agents()[i].since`.
  - It loops on `nextCommand()`: the key command `chrc-spaces.rail` resizes `sidebar` to 76px, or back to the width saved in `shared("sidebar.width")` (288 by default).
- **`mods/tmux-prefix`**: an overlay-only mod (`place: none`, popup) opened by keys.
  - Inputs: it reads keys with `on_key_down` and loops on `nextCommand()` for the mod-scoped `tmux-prefix.send-prefix`.
  - Commands: `run(command, args)` for the bindings, `agent.focus` for `⌥1–9` (picking by `shared("agents.order")`, else by terminal number), `terminal.open` with argv `["lazygit"]`.
  - It runs the `hc keys <terminal> <key>` program to send the literal prefix and the keys typed in the repeat window.
- **`mods/agents-board`**: an overlay-only mod (`place: none`, `dialog`). It reads `agents()`, `spaces()` and `shared("agents.order")`, and calls `pane.focus` and `closeOverlay`.
- **`keys.json`**: `ctrl-b` → `mod.open:tmux-prefix` in `global` and `terminal`, and `ctrl-b` → `tmux-prefix.send-prefix` in `mod:tmux-prefix`. `cmd-b` → `chrc-spaces.rail` in `layout:chrc` (other layouts keep their own `cmd-b`), and `cmd-shift-b` → `layout.toggle:sidebar` in `global`.
- No other art beyond the shipped `mods/workspace-chrome/*.svg` icons (spinner, chevrons).

## Watch out

- **Shared numbering.** `⌥1–9` and the board's numbers must match the sidebar, so all three read `shared("agents.order")`. `setShared` re-renders every mod, so write it only when the list changed, or the sidebar re-renders forever.
- **Sidebar sort.** The shipped `agents` mod defaults to its Priority sort, which reorders on every state change and broke the numbers. That is why this layout has its own list.
- **Opening order.** It is approximated by the terminal number in the address (`t4`, `vps/t7`). Herdr exposes no creation timestamp.
- **gpui-kit methods.** There is no `line_clamp`; use `truncate()`, or `max_h` with `overflow_hidden()` for two lines. `line_height(n)` is a multiplier, not pixels. Check each style method against `gpui-kit.d.ts`.
- **Rail toggle.** `layout.toggle:sidebar` hides the sidebar outright. The rail is a width (`layout.resize` to 76px; under 160px every sidebar mod draws its compact form), so `⌘B` needs a mod command, not an app command.
- **Keys reach the terminal.** `Ctrl+B` has to be bound in both `global` and `terminal`, or the terminal program receives it.
- **Numbered keys.** `⌥1–9` needs Option to act as Alt (Settings → Keyboard), and the `!–(` space keys assume a US layout.
- **Lazygit.** `⌥g` assumes `lazygit` is installed.
- **Sizes and counts.** Only the first 9 agents get an Alt shortcut. The prefix columns are sized for a 980px popup; the numbered keys expanded with `?` scroll inside their column.
- **Solid colors.** The sheet's rounded corners and program colors need solid `background` and `chrome` colors. `sheet-tabs` finds `sheet-left-margin`, `panel` and `panel-body` by id, so keep those ids.
- **Theme file.** Herdr does not ship `catppuccin-mocha`; the layout needs `themes/catppuccin-mocha.json` (official Mocha palette: background `#1e1e2e`, foreground `#cdd6f4`, selection `#45475a`, cursor `#f5e0dc`, Mocha ANSI colors, plus a `colors` block for the UI: mauve `#cba6f7` accent, `#181825` canvas and chrome, Mocha surfaces and status colors). Without it the layout is refused and `layout.error` says so.

## Done when

- `herdr-app check` passes for `mods/chrc-spaces`, `mods/tmux-prefix` and `mods/agents-board`, `themes/catppuccin-mocha.json` is in place, no `layout.error` is written, and `layout.switch {"name":"chrc"}` shows the sidebar, tab bar, rounded sheet and status bar.
- With three agents running, the sidebar numbers them 1–3 in the order they were opened. When one finishes, its state changes from "Working" to "Done" without the cards reordering.
- `Ctrl+B` then `⌥1` focuses the agent numbered 1 in the sidebar.
- `Ctrl+B` shows all five columns with no scrolling. `/split` lists "Split right" and "Split down", and `Enter` splits the pane.
- `Ctrl+B a` opens the board with each agent in its state's column. `l`, `j` and `Enter` move the cursor and focus the selected agent.
- `⌘B` folds the sidebar to a 76px rail of space capsules with their agents' numbers and states inside. `⌘B` again restores the previous width.
- `⌘⇧B` hides the sidebar completely.
- `Ctrl+B` `Ctrl+B` sends a literal `Ctrl+B` to the focused terminal.
