const { Plugin, MarkdownRenderer, MarkdownView, Component, Notice, Platform, TFile, setIcon, getLanguage, moment, parseLinktext } = require("obsidian");

const STRINGS = {
  en: {
    peek: "Peek at page",
    peekCommand: "Peek at link under cursor",
    open: "Open page",
    close: "Close",
    back: "Back",
    empty: "(Empty note)",
    notFound: "Note not found",
    taskFailed: "Could not save the checkbox",
  },
  ja: {
    peek: "ページをのぞく",
    peekCommand: "カーソルのリンクをのぞく",
    open: "ページを開く",
    close: "閉じる",
    back: "戻る",
    empty: "（空のノートです）",
    notFound: "ノートが見つかりません",
    taskFailed: "チェックを保存できませんでした",
  },
};
// getLanguage は Obsidian 1.8.7 以降。古い版は moment の言語を使う（簡体字中国語は zh-cn）
const LANGUAGE = (getLanguage?.() ?? moment?.locale() ?? "en").replace(/^zh-cn$/i, "zh");
const TEXT = STRINGS[LANGUAGE] ?? STRINGS.en;

// リンクの長押し・右クリックのメニューが出すイベントの種類（source）
const LINK_MENU_SOURCES = ["link-context-menu"];
// 長押しの直前に触った場所を覚えておく時間（ミリ秒）
const TOUCH_MEMORY_MS = 3000;

// カーソルの位置（文字の位置）にあるリンクを探す
function findLinkAt(links, offset) {
  return (links ?? []).find((l) => l.position.start.offset <= offset && offset <= l.position.end.offset) ?? null;
}

// 見出しの位置まで、のぞいている枠の中をスクロールする（見出しへのリンクのとき）
function scrollToHeading(body, subpath) {
  if (!subpath || subpath.startsWith("#^")) return;
  const heading = subpath.split("#").filter(Boolean).pop();
  const target = [...body.querySelectorAll("[data-heading]")].find((el) => el.getAttribute("data-heading") === heading);
  if (!target) return;
  body.scrollTop = target.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
}

// リストの項目の位置（offset）にあるチェックボックスの中身を、checked に合わせて書き換える。
// 行の形や、いまの中身が expected と違えば、何も書き換えず null を返す（ずれた行を壊さないため）
function toggleTaskInText(text, offset, expected, checked) {
  const lineStart = offset > 0 ? text.lastIndexOf("\n", offset - 1) + 1 : 0;
  const lineEnd = text.indexOf("\n", offset);
  const line = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
  const match = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)(.)(\])/.exec(line);
  if (!match || match[2] !== expected) return null;
  const at = lineStart + match[1].length;
  return text.slice(0, at) + (checked ? "x" : " ") + text.slice(at + 1);
}

// のぞいているノート自身のチェックボックス（埋め込まれた別ノートの分は除く）
function ownCheckboxes(body) {
  return [...body.querySelectorAll("input.task-list-item-checkbox")].filter(
    (el) => !el.closest(".internal-embed, .markdown-embed"),
  );
}

// ノートの中のチェックボックス付きの項目（メタデータの一覧）
function taskItems(app, file) {
  return (app.metadataCache.getFileCache(file)?.listItems ?? []).filter((item) => item.task !== undefined);
}

// 窓の中でチェックを押したら、ノートに書き込む。順番が合わないときは、押せなくして誤った行を壊さない
function setUpCheckboxes(app, body, file) {
  const usable = ownCheckboxes(body).length === taskItems(app, file).length;
  const own = new Set(ownCheckboxes(body));
  body.querySelectorAll("input.task-list-item-checkbox").forEach((el) => {
    if (!usable || !own.has(el)) el.disabled = true;
  });

  const show = (box, checked) => {
    box.checked = checked;
    const item = box.closest("li");
    item?.setAttribute("data-task", checked ? "x" : " ");
    item?.classList.toggle("is-checked", checked);
  };

  // Obsidian 側の処理に渡さず、ここで書き込む（押した見た目の切り替えはブラウザに任せる）
  body.addEventListener(
    "click",
    async (e) => {
      const box = e.target;
      if (!box.matches?.("input.task-list-item-checkbox")) return;
      e.stopPropagation();
      const checked = box.checked;
      const boxes = ownCheckboxes(body);
      const tasks = taskItems(app, file);
      const item = boxes.length === tasks.length ? tasks[boxes.indexOf(box)] : undefined;
      let saved = false;
      if (item) {
        try {
          await app.vault.process(file, (data) => {
            const next = toggleTaskInText(data, item.position.start.offset, item.task, checked);
            if (next === null) return data;
            saved = true;
            return next;
          });
        } catch {
          saved = false;
        }
      }
      if (saved) {
        show(box, checked);
      } else {
        box.checked = !checked;
        new Notice(TEXT.taskFailed);
      }
    },
    { capture: true },
  );
}

// のぞき窓の大きさと位置の決まり
const MIN_W = 280;
const MIN_H = 160;
const DEFAULT_W = 520;
const DEFAULT_H = 420;
const SCREEN_MARGIN = 8;
const GRAB_PX = 96; // 窓が画面の外へ出ても、タイトルバーをこれだけは画面に残す（PC）
const DRAG_START_PX = 8; // ボタンの上で、これだけ動かしたら「移動」とみなす
const MOBILE_GRAB_PX = 56; // 同じく、スマホ。□ や ✖ のボタンより広く、指で掴める幅
const CASCADE_PX = 28; // 新しい窓を少しずらして出す幅
const CASCADE_STEPS = 6;
const Z_BASE = 30; // 吹き出し・メニュー・通知（60以上）より下に置く
const Z_MAX = 59;

function clamp(value, low, high) {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

// 窓が画面からはみ出さないように、大きさと位置を収める
// insets は、ノッチやホームバーで使えない上下の幅（スマホ）
const NO_INSETS = { top: 0, bottom: 0 };

// grab を渡すと、横は「タイトルバーが grab だけ残ればよい」とする（画面の外へよけた窓を、勝手に戻さない）
function fitRect(rect, viewW, viewH, insets = NO_INSETS, grab = null) {
  const w = Math.min(Math.max(rect.w, MIN_W), viewW - SCREEN_MARGIN * 2);
  const h = Math.min(Math.max(rect.h, MIN_H), viewH - insets.top - insets.bottom - SCREEN_MARGIN * 2);
  return {
    x: grab === null ? clamp(rect.x, 0, viewW - w) : clamp(rect.x, grab - w, viewW - grab),
    y: clamp(rect.y, insets.top, viewH - insets.bottom - h),
    w,
    h,
  };
}

// ドラッグで動かすときの位置。タイトルバーは必ず画面に残す
// 横は、タイトルバーが grab だけ画面に残る範囲で動かせる（少し画面の外へよけられる）
function clampPosition(x, y, width, barHeight, viewW, viewH, insets = NO_INSETS, grab = GRAB_PX) {
  return {
    x: clamp(x, grab - width, viewW - grab),
    y: clamp(y, insets.top, viewH - insets.bottom - barHeight),
  };
}

// スマホの初期位置: 画面の下半分（親指が届く位置）に、横幅いっぱいで出す
function mobileStartRect(viewW, viewH, insets = NO_INSETS) {
  const h = Math.round((viewH - insets.top - insets.bottom) * 0.5);
  return { x: SCREEN_MARGIN, y: viewH - insets.bottom - h - SCREEN_MARGIN, w: viewW - SCREEN_MARGIN * 2, h };
}

// ノッチやホームバーで使えない、画面の上下の幅（なければ 0）
function safeInsets(doc) {
  const probe = doc.body.createDiv();
  probe.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)";
  const style = doc.defaultView.getComputedStyle(probe);
  const insets = { top: parseFloat(style.paddingTop) || 0, bottom: parseFloat(style.paddingBottom) || 0 };
  probe.remove();
  return insets;
}

function isRect(value) {
  return Boolean(value) && ["x", "y", "w", "h"].every((k) => Number.isFinite(value[k]));
}

// のぞき窓の中身（タイトルバーと本文）を描く
async function renderPeek(ctx) {
  const { app, plugin, component, contentEl, trail } = ctx;
  const { file, subpath } = trail[trail.length - 1];
  const renderId = (ctx.renderId = (ctx.renderId ?? 0) + 1);
  contentEl.empty();

  // 色付きのタイトルバー
  const header = contentEl.createDiv({ cls: "peek-window-header" });
  const bar = header.createDiv({ cls: "peek-window-bar" });
  if (trail.length > 1) {
    bar.createEl("button", { text: TEXT.back }).addEventListener("click", () => {
      trail.pop();
      void renderPeek(ctx);
    });
  }
  bar.createDiv({ cls: "peek-window-title", text: file.basename });
  // 右端: □ = ページを開く、✖ = 閉じる
  const openBtn = bar.createEl("button", { cls: "peek-window-icon-button", attr: { "aria-label": TEXT.open } });
  setIcon(openBtn, "square");
  openBtn.addEventListener("click", () => {
    ctx.close();
    void app.workspace.getLeaf(false).openFile(file);
  });
  const closeBtn = bar.createEl("button", { cls: "peek-window-icon-button", attr: { "aria-label": TEXT.close } });
  setIcon(closeBtn, "x");
  closeBtn.addEventListener("click", () => ctx.close());

  const body = contentEl.createDiv({ cls: "peek-window-body markdown-rendered" });
  const markdown = await app.vault.cachedRead(file);
  if (renderId !== ctx.renderId) return;
  if (!markdown.trim()) {
    body.setText(TEXT.empty);
    return;
  }
  await MarkdownRenderer.render(app, markdown, body, file.path, component);
  if (renderId !== ctx.renderId) return;
  scrollToHeading(body, subpath);
  setUpCheckboxes(app, body, file);

  // のぞいたノートの中のリンクは、さらにのぞく（ノートは開かない）
  body.addEventListener("click", (e) => {
    const link = e.target.closest?.("a.internal-link");
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    const next = plugin.resolveLink(link.getAttribute("data-href") ?? "", file.path);
    if (!next) return new Notice(TEXT.notFound);
    trail.push(next);
    void renderPeek(ctx);
  });
}

// のぞき窓。閉じるまで残り、複数出せて、動かせて、大きさも変えられる
class PeekWindow {
  constructor(plugin, file, subpath = "") {
    this.plugin = plugin;
    this.trail = [{ file, subpath }];
    this.component = plugin.addChild(new Component());
    const doc = activeDocument;
    this.win = doc.defaultView;
    this.el = doc.body.createDiv({ cls: "peek-window" });
    if (Platform.isMobile) this.el.addClass("is-touch");
    this.contentEl = this.el.createDiv({ cls: "peek-window-content" });
    this.resizeEl = this.el.createDiv({ cls: "peek-window-resize" });
    this.place();
    this.attachDrag();
    this.attachResize();
    this.el.addEventListener("pointerdown", () => plugin.raise(this), { capture: true, passive: true });
    if (Platform.isMobile) {
      // 窓の上の指の操作が、本体の「端から引く」などの操作に伝わらないようにする
      for (const type of ["touchstart", "touchmove", "touchend"]) {
        this.el.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
      }
    }
    // 画面の向きや大きさが変わったら、窓を画面の中に収め直す
    this.onWindowResize = () => this.setRect(this.fit(this.rect(), true));
    this.win.addEventListener("resize", this.onWindowResize);
    plugin.windows.push(this);
    plugin.raise(this);
    void renderPeek({
      app: plugin.app,
      plugin,
      component: this.component,
      contentEl: this.contentEl,
      trail: this.trail,
      close: () => this.close(),
    });
  }

  get current() {
    return this.trail[this.trail.length - 1];
  }

  insets() {
    return Platform.isMobile ? safeInsets(this.win.document) : NO_INSETS;
  }

  grab() {
    return Platform.isMobile ? MOBILE_GRAB_PX : GRAB_PX;
  }

  // lenient: 画面の外へよけてある窓は、そのままにする（向きが変わったときなど）。開くときは、画面の中に収める
  fit(rect, lenient = false) {
    return fitRect(rect, this.win.innerWidth, this.win.innerHeight, this.insets(), lenient ? this.grab() : null);
  }

  place() {
    const view = { w: this.win.innerWidth, h: this.win.innerHeight };
    const saved = this.plugin.rect;
    const step = (this.plugin.windows.length % CASCADE_STEPS) * CASCADE_PX;
    const fallback = Platform.isMobile
      ? mobileStartRect(view.w, view.h, this.insets())
      : { x: (view.w - DEFAULT_W) / 2, y: view.h * 0.12, w: DEFAULT_W, h: DEFAULT_H };
    const base = saved ?? fallback;
    // スマホでは、重ねて出すと画面の外へ出やすいので、ずらさない
    const shift = Platform.isMobile ? 0 : step;
    this.setRect(this.fit({ ...base, x: base.x + shift, y: base.y + shift }));
  }

  setRect({ x, y, w, h }) {
    Object.assign(this.el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  }

  rect() {
    const r = this.el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }

  // タイトルバーをつかんで動かす。ボタン（□ ✖ 「戻る」）の上でも動かせる:
  // 動かさずに離したらボタンのタップ、DRAG_START_PX 以上動かしたら移動（そのときボタンは押されない）
  attachDrag() {
    this.contentEl.addEventListener("pointerdown", (e) => {
      const header = e.target.closest?.(".peek-window-header");
      if (!header || e.button !== 0) return;
      const onButton = Boolean(e.target.closest("button"));
      const start = { px: e.clientX, py: e.clientY, ...this.rect() };
      let dragging = false;
      const grabHeader = (pointerId) => {
        dragging = true;
        // 動かし始めてからつかむ（押した瞬間につかむと、ボタンへのタップが届かなくなる）
        try {
          header.setPointerCapture(pointerId);
        } catch {
          // つかめなくても、そのまま動かす
        }
      };
      if (!onButton) {
        e.preventDefault();
        grabHeader(e.pointerId);
      }
      const doc = this.win.document;
      const move = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        const dx = ev.clientX - start.px;
        const dy = ev.clientY - start.py;
        if (!dragging) {
          if (Math.hypot(dx, dy) < DRAG_START_PX) return;
          grabHeader(ev.pointerId);
        }
        const pos = clampPosition(
          start.x + dx,
          start.y + dy,
          start.w,
          header.offsetHeight,
          this.win.innerWidth,
          this.win.innerHeight,
          this.insets(),
          this.grab(),
        );
        this.el.style.left = `${pos.x}px`;
        this.el.style.top = `${pos.y}px`;
      };
      const finish = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        doc.removeEventListener("pointermove", move);
        doc.removeEventListener("pointerup", finish);
        doc.removeEventListener("pointercancel", finish);
        if (!dragging) return;
        // 移動のあとに指を離しただけなので、ボタンが押されたことにしない
        if (onButton && ev.type === "pointerup") {
          const block = (c) => {
            c.stopPropagation();
            c.preventDefault();
          };
          header.addEventListener("click", block, { capture: true, once: true });
          this.win.setTimeout(() => header.removeEventListener("click", block, { capture: true }), 100);
        }
        this.plugin.rememberRect(this.rect());
      };
      // ボタンの外へ素早く動かしても拾えるよう、窓ではなく画面全体で見る
      doc.addEventListener("pointermove", move);
      doc.addEventListener("pointerup", finish);
      doc.addEventListener("pointercancel", finish);
    });
  }

  // 右下の角をつかんで、大きさを変える
  attachResize() {
    const handle = this.resizeEl;
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const start = { px: e.clientX, py: e.clientY, ...this.rect() };
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const maxW = Math.max(MIN_W, this.win.innerWidth - start.x - SCREEN_MARGIN);
        const maxH = this.win.innerHeight - this.insets().bottom - start.y - SCREEN_MARGIN;
        this.el.style.width = `${clamp(start.w + ev.clientX - start.px, MIN_W, maxW)}px`;
        this.el.style.height = `${clamp(start.h + ev.clientY - start.py, MIN_H, maxH)}px`;
      };
      const end = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        this.plugin.rememberRect(this.rect());
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });
  }

  updateTitle() {
    this.el.querySelector(".peek-window-title")?.setText(this.current.file.basename);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.win.removeEventListener("resize", this.onWindowResize);
    const i = this.plugin.windows.indexOf(this);
    if (i >= 0) this.plugin.windows.splice(i, 1);
    this.plugin.removeChild(this.component);
    this.el.remove();
  }
}

module.exports = class PeekWindowPlugin extends Plugin {
  async onload() {
    this.windows = [];
    const saved = (await this.loadData()) ?? {};
    // PCとスマホは画面の大きさが違うので、記憶は別々にする（設定ファイルは同期されることがある）
    this.rectKey = Platform.isMobile ? "rectMobile" : "rect";
    this.saved = saved;
    this.rect = isRect(saved[this.rectKey]) ? saved[this.rectKey] : null;

    // リンクの長押し（PC は右クリック）のメニューに「ページをのぞく」を足す
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file, source) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        if (!LINK_MENU_SOURCES.includes(source)) return;
        // 見出しへのリンクなら、その見出しの位置から見せたい。触ったリンクの宛先を、直前に触った場所から探す
        const touched = this.touchedLink();
        const subpath = touched && touched.file.path === file.path ? touched.subpath : "";
        // 「新規タブで開く」「新規ウィンドウで開く」と同じ区分（open）に入れる
        menu.addItem((item) =>
          item.setTitle(TEXT.peek).setIcon("eye").setSection("open").onClick(() => this.peek(file, subpath)),
        );
      }),
    );

    // カーソルが内部リンクの上にあるときだけ使えるコマンド（それ以外では、コマンドパレットにも出ない）
    this.addCommand({
      id: "peek-link-at-cursor",
      name: TEXT.peekCommand,
      editorCheckCallback: (checking, editor, view) => {
        const target = this.linkAtCursor(editor, view);
        if (!target) return false;
        if (!checking) this.peek(target.file, target.subpath);
        return true;
      },
    });

    // のぞいているノートが消えたら窓を閉じ、名前が変わったらタイトルを直す
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        for (const w of [...this.windows]) if (w.current.file === file) w.close();
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file) => {
        for (const w of this.windows) if (w.current.file === file) w.updateTitle();
      }),
    );

    // 別ウィンドウに切り離したタブでも、触った場所を覚えられるようにする
    this.touch = null;
    this.attachedWindows = new Set();
    this.registerEvent(this.app.workspace.on("window-open", (_split, win) => this.attachWindow(win)));
    this.attachWindow(window);
    this.app.workspace.iterateAllLeaves((leaf) => this.attachWindow(leaf.view?.containerEl?.ownerDocument?.defaultView));
  }

  attachWindow(win) {
    if (!win || this.attachedWindows.has(win)) return;
    this.attachedWindows.add(win);
    const remember = (e) => (this.touch = { target: e.target, time: Date.now() });
    // メニューを邪魔しないよう、見るだけ（止めない）
    this.registerDomEvent(win.document, "pointerdown", remember, { capture: true, passive: true });
    this.registerDomEvent(win.document, "contextmenu", remember, { capture: true, passive: true });
  }

  onunload() {
    for (const w of [...this.windows]) w.close();
  }

  peek(file, subpath = "") {
    // すでに同じ場所をのぞいている窓があれば、新しく出さず前に出す
    const existing = this.windows.find((w) => w.current.file === file && w.current.subpath === subpath);
    if (existing) return this.raise(existing);
    new PeekWindow(this, file, subpath);
  }

  // 触った窓を一番前に出す
  raise(target) {
    const i = this.windows.indexOf(target);
    if (i >= 0) this.windows.push(...this.windows.splice(i, 1));
    this.windows.forEach((w, index) => (w.el.style.zIndex = String(Math.min(Z_BASE + index, Z_MAX))));
  }

  // 最後に動かした窓の大きさと位置を、次に出す窓の基準にする
  rememberRect(rect) {
    this.rect = rect;
    this.saved = { ...this.saved, [this.rectKey]: rect };
    void this.saveData(this.saved);
  }

  // リンクの文字（"ノート#見出し" など）から、ノートと見出しを求める
  resolveLink(linktext, sourcePath) {
    const { path, subpath } = parseLinktext(linktext);
    const own = this.app.vault.getAbstractFileByPath(sourcePath);
    const file = path ? this.app.metadataCache.getFirstLinkpathDest(path, sourcePath) : own instanceof TFile ? own : null;
    return file ? { file, subpath } : null;
  }

  // 直前に触ったのが、閲覧画面の内部リンクなら、その宛先
  touchedLink() {
    if (!this.touch || Date.now() - this.touch.time > TOUCH_MEMORY_MS) return null;
    const link = this.touch.target?.closest?.("a.internal-link");
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const sourcePath = view?.file?.path ?? "";
    return link ? this.resolveLink(link.getAttribute("data-href") ?? "", sourcePath) : null;
  }

  linkAtCursor(editor, view) {
    if (!view?.file) return null;
    const links = this.app.metadataCache.getFileCache(view.file)?.links;
    const link = findLinkAt(links, editor.posToOffset(editor.getCursor()));
    return link ? this.resolveLink(link.link, view.file.path) : null;
  }
};

module.exports.findLinkAt = findLinkAt;
module.exports.scrollToHeading = scrollToHeading;
module.exports.fitRect = fitRect;
module.exports.mobileStartRect = mobileStartRect;
module.exports.clampPosition = clampPosition;
module.exports.isRect = isRect;
module.exports.toggleTaskInText = toggleTaskInText;
