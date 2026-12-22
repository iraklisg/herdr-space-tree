// One Claude Code subagent's thread, read from its .jsonl file: the prompt, the text
// replies and each tool call (click one for its result). It reads again while the
// subagent runs and keeps to the bottom if you were there. Opens over the tab like
// Herdr's peek, with "Keep as tab"; in a tab it stays.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { closeOverlay, readTextFile, run } from "herdr";
import { mark } from "./agents.js";
import { stopSubagent } from "./stop.js";
import { ended, INTERRUPTED } from "./claude.js";

const POLL = 1000;
const RESULT_MAX = 4000;
// The input field that says most about a call, in this order.
const SUMMARY = ["command", "file_path", "path", "pattern", "url", "query", "skill", "description", "prompt", "message"];

// Claude Code's notes to the model, not part of the conversation.
const visible = text => String(text ?? "").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();

const oneLine = (s, max = 160) => {
  const line = String(s).replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

function summary(input) {
  if (!input || typeof input !== "object") return "";
  for (const key of SUMMARY) if (typeof input[key] === "string" && input[key]) return oneLine(input[key]);
  const first = Object.values(input).find(v => typeof v === "string" && v);
  return first ? oneLine(first) : "";
}

function resultText(content) {
  const text = typeof content === "string" ? content
    : Array.isArray(content) ? content.map(b => b?.type === "text" ? b.text : b?.type ? `[${b.type}]` : "").join("\n") : "";
  return text.length > RESULT_MAX ? `${text.slice(0, RESULT_MAX)}\n…` : text;
}

export class ThreadView {
  // thread: { file, meta, description, type }; overlay: the overlay's id, or null in a tab.
  constructor(thread, overlay, cx) {
    this.thread = thread;
    this.overlay = overlay;
    this.entries = [];
    this.tools = new Map(); // tool_use id -> its entry
    this.open = new Set(); // tool entries showing their result
    this.lines = 0; // lines of the file already read
    this.finished = false;
    this.missing = false;
    this.scroll = ScrollHandle.new();
    this.follow = true;
    this.reading = false;
    this.read(cx);
    cx.timer.every(POLL, cx => { if (!this.finished) this.read(cx); });
  }

  read(cx) {
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async cx => {
      try {
        const meta = this.thread.meta ? await readTextFile(this.thread.meta) : null;
        try {
          const m = meta ? JSON.parse(meta) : null;
          if (ended(m)) { this.finished = true; this.stopped = Boolean(m.stoppedByUser); }
        } catch {}
        const text = await readTextFile(this.thread.file);
        this.missing = text === null;
        if (text === null) return;
        const lines = text.split("\n");
        // The last piece is "" after a final newline, or a line still being written: next read.
        const complete = lines.length - 1;
        if (complete < this.lines) { this.entries = []; this.tools.clear(); this.lines = 0; }
        const before = this.entries.length;
        for (let i = this.lines; i < complete; i++) this.add(lines[i]);
        this.lines = complete;
        if (this.entries.length !== before && this.atEnd()) this.follow = true;
        if (this.follow && this.entries.length) this.scroll.scroll_to_item(this.entries.length - 1);
      } finally {
        this.reading = false;
        cx.notify();
      }
    });
  }

  atEnd() {
    const y = this.scroll.offset().y, view = this.scroll.viewport_size().height, size = this.scroll.content_size().height;
    return size === 0 || y + view >= size - 40;
  }

  // Only message lines: the file also holds large API request records.
  add(line) {
    if (!line || !(line.includes('"type":"user"') || line.includes('"type":"assistant"'))) return;
    let d;
    try { d = JSON.parse(line); } catch { return; }
    const content = d.message?.content;
    if (d.type === "user" && typeof content === "string") {
      const text = visible(content);
      if (text) this.entries.push({ kind: "prompt", text });
      return;
    }
    if (!Array.isArray(content)) return;
    for (const b of content) {
      if (b?.type === "text" && visible(b.text)) {
        this.entries.push({ kind: d.type === "user" ? "prompt" : "text", text: visible(b.text) });
      } else if (b?.type === "tool_use") {
        const entry = { kind: "tool", id: b.id, name: b.name, summary: summary(b.input), result: null, error: false };
        this.tools.set(b.id, entry);
        this.entries.push(entry);
      } else if (b?.type === "tool_result") {
        const entry = this.tools.get(b.tool_use_id);
        if (entry) { entry.result = resultText(b.content); entry.error = Boolean(b.is_error); }
      }
    }
  }

  stop(cx) {
    if (this.stopping) return;
    if (!this.armed) {
      this.armed = true;
      cx.timer.after(4000, cx => { this.armed = false; cx.notify(); });
      cx.notify();
      return;
    }
    this.armed = false;
    this.stopping = true;
    cx.notify();
    cx.spawn(async cx => {
      try { await stopSubagent(this.thread.address, this.thread.description); }
      finally { this.stopping = false; cx.notify(); }
    });
  }

  keepAsTab() {
    run("tab.new", { name: oneLine(this.thread.description, 40), mod: "space-tree", props: { thread: this.thread } });
    if (this.overlay) closeOverlay(this.overlay);
  }

  button(t, id, label, glyph, action, hover = s => s.bg(t.hover).text_color(t.foreground)) {
    return h_flex().id(id).h(26).px(8).gap(6).flex_none().items_center().rounded(6)
      .text_size(12).text_color(t.muted).cursor_pointer()
      .hover(hover)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action)
      .when(Boolean(glyph), el => el.child(svg(`mods/workspace-chrome/${glyph}.svg`).size(13)))
      .when(Boolean(label), el => el.child(label));
  }

  entry(t, e, i) {
    if (e.kind === "prompt") return v_flex().id(`thread-${i}`).w_full().mb(10).p(10).rounded(8).bg(t.raised).gap(4)
      .child(div().text_size(11).text_color(t.dim).child("Prompt"))
      .child(div().w_full().text_size(12.5).text_color(t.foreground).child(e.text));
    if (e.kind === "text") return div().id(`thread-${i}`).w_full().my(6).text_size(13).text_color(t.foreground).child(e.text);
    const open = this.open.has(e.id);
    const pending = e.result === null;
    return v_flex().id(`thread-${i}`).w_full()
      .child(h_flex().id(`tool-${e.id}`).h(24).w_full().px(6).gap(7).items_center().rounded(6)
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { open ? this.open.delete(e.id) : this.open.add(e.id); cx.notify(); })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
        .child(div().flex_none().text_size(12).font_medium().text_color(e.error ? t.ansi1 : t.muted).child(e.name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(e.summary))
        .when(pending && !this.finished, el => el.child(mark(t, "working"))))
      .when(open, el => el.child(div().w_full().ml(24).mb(6).p(8).rounded(6).bg(t.raised)
        .text_size(11.5).text_color(e.error ? t.ansi1 : t.muted)
        .child(pending ? "No result yet." : e.result || "(empty)")));
  }

  render(t) {
    const { description, type } = this.thread;
    const last = this.entries.at(-1);
    const stopped = this.stopped || (last?.kind === "prompt" && last.text.startsWith(INTERRUPTED));
    const over = this.finished || stopped;
    const header = h_flex().h(42).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
      .child(mark(t, over ? "idle" : "working"))
      .child(div().flex_initial().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(description))
      .when(Boolean(type), el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(type)))
      .when(over, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(stopped ? "· stopped" : "· finished")))
      .child(div().flex_1())
      // Stops it on a second click. Threads kept from before don't know their terminal.
      .when(!over && Boolean(this.thread.address), el => el.child(
        this.button(t, "thread-stop", this.stopping ? "Stopping…" : this.armed ? "Are you sure?" : "Stop", null, (_e, cx) => this.stop(cx),
          s => s.bg(t.blocked).text_color(t.background))
          .when(Boolean(this.armed), b => b.text_color(t.blocked))))
      .when(Boolean(this.overlay), el => el
        .child(this.button(t, "thread-keep", "Keep as tab", null, () => this.keepAsTab()))
        .child(this.button(t, "thread-close", null, "x", () => closeOverlay(this.overlay)).tooltip("Close (Esc)")));
    const body = this.missing
      ? [div().p(16).text_size(12.5).text_color(t.dim).child("This thread's file is gone.")]
      : this.entries.length ? this.entries.map((e, i) => this.entry(t, e, i))
      : [div().p(16).text_size(12.5).text_color(t.dim).child("Nothing yet.")];
    return v_flex().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(header)
      .child(v_flex().id("thread-list").flex_1().min_h(0).px(14).py(10)
        .overflow_y_scrollbar().track_scroll(this.scroll)
        .on_scroll_wheel((_e, cx) => { this.follow = this.atEnd(); })
        .children(body));
  }
}
