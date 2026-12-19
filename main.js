const { Plugin, PluginSettingTab, Setting, MarkdownRenderer, MarkdownView, Component, Scope, Notice, Platform, TFile, setIcon, getLanguage, moment, parseLinktext } = require("obsidian");

const STRINGS = {
  en: {
    peek: "Peek at page",
    peekCommand: "Peek at link under cursor",
    closeFront: "Close the frontmost peek window",
    closeAll: "Close all peek windows",
    collapseAll: "Collapse or restore all peek windows",
    open: "Open page",
    close: "Close",
    back: "Back",
    empty: "(Empty note)",
    notFound: "Note not found",
    taskFailed: "Could not save the checkbox",
    edit: "Edit",
    doneEditing: "Done editing",
    saveFailed: "Could not save the edit in this window",
    conflictSaved: "This note changed elsewhere too, so what you wrote here was kept at the end of the note",
    conflictTitle: "A write conflict occurred (typed in the window)",
    conflictBody: "This note changed elsewhere too, so what you wrote in the window could not be merged automatically. Move what you need into the text, then delete this box.",
    conflictWritten: "Written in the window:",
    conflictRemoved: "Deleted in the window:",
    minimize: "Collapse to title bar",
    restore: "Restore size",
    settingEdit: "Allow editing in windows",
    settingEditDesc: "Shows the edit button (pencil) in windows. Turn this off to make windows read-only. On phones and tablets, the window is lifted above the keyboard while you edit.",
    settingFontScale: "Text size in windows",
    settingFontScaleDesc: "Percent of the normal size. 100% is the default. It applies to the note text in reading and editing.",
    settingOpacity: "Window opacity",
    settingOpacityDesc: "100% is fully opaque (the default). Lower it to see the note behind a window.",
    settingReset: "Reset to default",
  },
  ja: {
    peek: "ページをのぞく",
    peekCommand: "カーソルのリンクをのぞく",
    closeFront: "一番前ののぞき窓を閉じる",
    closeAll: "のぞき窓をすべて閉じる",
    collapseAll: "のぞき窓をすべて畳む・戻す",
    open: "ページを開く",
    close: "閉じる",
    back: "戻る",
    empty: "（空のノートです）",
    notFound: "ノートが見つかりません",
    taskFailed: "チェックを保存できませんでした",
    edit: "編集する",
    doneEditing: "編集を終える",
    saveFailed: "窓での編集を保存できませんでした",
    conflictSaved: "別の場所の変更と重なったため、窓で書いた内容をノートの末尾に残しました",
    conflictTitle: "書き込みの衝突がありました（窓での入力）",
    conflictBody: "このノートが別の場所でも変わったため、窓で書いた内容を自動では取り込めませんでした。必要な部分を本文へ移してから、この囲みを消してください。",
    conflictWritten: "窓で書いた内容:",
    conflictRemoved: "窓で削除した部分:",
    minimize: "タイトルバーだけにする",
    restore: "元の大きさに戻す",
    settingEdit: "窓の中での編集を許可する",
    settingEditDesc: "窓に、編集のボタン（鉛筆）を出します。オフにすると、窓は読むだけになります。スマホ・タブレットでは、編集中、窓をキーボードの上へ持ち上げます。",
    settingFontScale: "窓の文字の大きさ",
    settingFontScaleDesc: "ふつうの大きさに対する割合です。100% が初期値です。読むときも、編集するときも、ノートの本文に効きます。",
    settingOpacity: "窓の不透明度",
    settingOpacityDesc: "100% が、透けない状態（初期値）です。下げると、窓の後ろのノートが透けて見えます。",
    settingReset: "初期値に戻す",
  },
};
// getLanguage は Obsidian 1.8.7 以降。古い版は moment の言語を使う（簡体字中国語は zh-cn）
const LANGUAGE = (getLanguage?.() ?? moment?.locale() ?? "en").replace(/^zh-cn$/i, "zh");
const TEXT = STRINGS[LANGUAGE] ?? STRINGS.en;

// リンクの長押し・右クリックのメニューが出すイベントの種類（source）
const LINK_MENU_SOURCE = "link-context-menu";
// ファイル一覧（エクスプローラ）の右クリックのメニュー。ここでは見出しは関係ないので、ノートの先頭から見せる
const EXPLORER_MENU_SOURCE = "file-explorer-context-menu";
const MENU_SOURCES = [LINK_MENU_SOURCE, EXPLORER_MENU_SOURCE];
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

// ---- 編集（試作）----
// 本体が `![[ノート]]` の埋め込みに使っている部品（プロパティのパネルと、フロントマターを隠したエディタを持つ）を、
// そのまま窓に置く。公開されていない内部の仕組み（embedRegistry）なので、使えなければ編集ボタンを出さない（閲覧だけで使える）。
// 部品自身の保存は、書き込みの競合に弱い（別の場所の変更と重なると後から書いた側が勝つ、閉じる直前の入力は保存されない）ので止めて、
// 保存と外からの変更への対応は、下の統合の処理で行う
const SAVE_DELAY_MS = 700;
// 利用者の操作による変更（入力・削除・元に戻す・やり直し・移動）の種類
const USER_EVENTS = ["input", "delete", "undo", "redo", "move"];
let embedFactory; // undefined = まだ試していない、null = 使えない

// ノートを、フロントマター（先頭の --- で囲まれた部分）と本文に分ける
function splitFrontmatter(text) {
  const m = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  return m ? { front: m[0], body: text.slice(m[0].length) } : { front: "", body: text };
}

function getEmbedFactory(app) {
  if (embedFactory !== undefined) return embedFactory;
  embedFactory = null;
  try {
    const make = app.embedRegistry?.embedByExtension?.md;
    const probe = make({ app, containerEl: createDiv(), state: {} }, null, "");
    const ok = ["loadFile", "showEditor", "loadFrontmatter", "save"].every((k) => typeof probe[k] === "function");
    try {
      probe.unload();
    } catch {
      // 試しに作ったものの後始末に失敗しても、使えるかどうかには関係しない
    }
    if (ok) embedFactory = make;
  } catch {
    embedFactory = null;
  }
  return embedFactory;
}

// ---- 統合と、統合できなかったときの記録 ----
// 2つの文を比べて、変わった範囲（前後の同じ部分を除いた真ん中）を求める
function changedRange(base, local) {
  let start = 0;
  const max = Math.min(base.length, local.length);
  while (start < max && base[start] === local[start]) start++;
  let endBase = base.length;
  let endLocal = local.length;
  while (endBase > start && endLocal > start && base[endBase - 1] === local[endLocal - 1]) {
    endBase--;
    endLocal--;
  }
  // 絵文字などの2つ組の文字を、真ん中で割らない
  const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
  const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;
  if (start > 0 && isHigh(base.charCodeAt(start - 1))) start--;
  if (endBase < base.length && isLow(base.charCodeAt(endBase))) {
    endBase++;
    endLocal++;
  }
  return { start, endBase, endLocal };
}

// 変わった範囲の前後の文を目印に探す長さ。長い目印から順に試す
const MERGE_CONTEXTS = [40, 12, 4];

// base（窓が最後に知っていたノート）から local（窓の中身）への変更を、remote（いまのノート）に当てはめる。
// 当てはめる場所が1か所に決まらないとき（相手も同じ場所を変えた、同じ文が複数ある）は null
function mergeChange(base, local, remote) {
  if (base === local) return remote;
  const { start, endBase, endLocal } = changedRange(base, local);
  const baseSeg = base.slice(start, endBase);
  const localSeg = local.slice(start, endLocal);
  for (const n of MERGE_CONTEXTS) {
    const before = base.slice(Math.max(0, start - n), start);
    const after = base.slice(endBase, endBase + n);
    const key = before + baseSeg + after;
    if (!key) return null;
    const at = remote.indexOf(key);
    if (at < 0 || remote.indexOf(key, at + 1) >= 0) continue;
    const from = at + before.length;
    return remote.slice(0, from) + localSeg + remote.slice(from + baseSeg.length);
  }
  return null;
}

// 統合できなかった窓の入力を、ノートの末尾に残す囲み（callout の中のコードブロック）
function conflictBlock(base, local, when) {
  const { start, endBase, endLocal } = changedRange(base, local);
  // 変わった範囲を含む行を、行ごと取り出す（どの行の話か分かるように）
  const wholeLines = (text, from, to) => {
    const a = from > 0 ? text.lastIndexOf("\n", from - 1) + 1 : 0;
    let b = to > from && text[to - 1] === "\n" ? to - 1 : text.indexOf("\n", to);
    if (b < 0) b = text.length;
    return text.slice(a, Math.max(a, b));
  };
  const removed = !local.slice(start, endLocal).trim();
  const body = (removed ? wholeLines(base, start, endBase) : wholeLines(local, start, endLocal)).replace(/\n+$/, "");
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((m) => m.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  const quote = (t) => t.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n");
  return [
    `> [!warning]- ${TEXT.conflictTitle} ${when}`,
    `> ${TEXT.conflictBody}`,
    ">",
    `> ${removed ? TEXT.conflictRemoved : TEXT.conflictWritten}`,
    quote(`${fence}\n${body}\n${fence}`),
  ].join("\n");
}

// 窓の中に、本体の埋め込み部品（プロパティのパネル＋エディタ）を置く。変更は少し待って保存する。保存の直前に、ディスクの中身を読み直し、
//   ・自分の知っているままなら、そのまま書く
//   ・別の場所で変わっていたら、窓の変更だけを、いまのノートに当てはめて書く（統合）
//   ・統合できなければ、いまのノートの末尾に、窓の入力を囲みにして足して書く（入力は消えない）
// 失敗したら null を返す
async function mountEditor(ctx, el, file, text) {
  const { app, component } = ctx;
  const make = getEmbedFactory(app);
  if (!make) return null;
  // base: エディタが最後に知っているノートの中身。queue: 保存を1つずつ行うための列
  const state = { dirty: false, quiet: false, base: text, timer: null, failed: false, saving: false, disposed: false, finalText: null, userEmptied: false, queue: Promise.resolve() };
  const schedule = () => {
    state.dirty = true;
    window.clearTimeout(state.timer);
    state.timer = window.setTimeout(() => void api.save(), SAVE_DELAY_MS);
  };

  let widget;
  let cm;
  // エディタの中身を、小さな変更として差し替える（カーソルや、見えている位置を保つ）。変更とは数えない
  const replaceText = (next) => {
    const current = cm.state.doc.toString();
    if (current === next) return;
    const r = changedRange(current, next);
    state.quiet = true;
    try {
      cm.dispatch({ changes: { from: r.start, to: r.endBase, insert: next.slice(r.start, r.endLocal) } });
    } finally {
      state.quiet = false;
    }
  };
  // ノートの中身を丸ごと入れ替えたとき（統合の結果、外からの変更）は、プロパティのパネルも読み直す
  const setEditorText = (next) => {
    replaceText(next);
    try {
      widget.loadFrontmatter(next);
    } catch {
      // パネルが更新できなくても、本文は正しい
    }
  };

  try {
    widget = make({ app, containerEl: el, state: {} }, file, "");
    // 部品は、プロパティのパネルで変更されたときも、入力から約2秒後にも、save を呼ぶ。ここで受け取って、こちらの保存に回す。
    // パネルの変更のときは、新しいノート全体が渡されるが、その本文は、部品が覚えている古いもの（いまの入力が入っていない）。
    // そのまま使うと、パネルを触った瞬間に、本文の入力が消える。だから、フロントマターだけを受け取り、本文は、いまのエディタのものを使う
    widget.save = (next) => {
      if (typeof next === "string") {
        replaceText(splitFrontmatter(next).front + splitFrontmatter(cm.state.doc.toString()).body);
      }
      schedule();
      return Promise.resolve();
    };
    // 外からの変更への対応も、こちらで行う
    widget.onFileChanged = () => {};
    component.addChild(widget);
    widget.editable = true;
    await widget.loadFile(file);
    widget.showEditor();
    try {
      // プロパティのパネルは、折りたたまれて始まるので開いておく
      widget.metadataEditor?.setCollapse?.(false);
    } catch {
      // 開けなくても、パネルの見出しを押せば開く
    }
    const ed = widget.editMode;
    cm = ed.cm;
    // 読み込んだ中身と、いまのディスクが違えば、ディスクに合わせる
    const disk = await app.vault.read(file);
    state.base = disk;
    setEditorText(disk);
    // エディタで入力されたとき。全部を消したのが、利用者の操作によるものかも覚えておく（下の「空の書き込みを止める」で使う）
    const originalUpdate = ed.onUpdate;
    ed.onUpdate = function (update, changed) {
      originalUpdate.call(this, update, changed);
      if (changed && !state.quiet) {
        const byUser = update.transactions.some((tr) => USER_EVENTS.some((e) => tr.isUserEvent(e)));
        state.userEmptied = byUser && update.state.doc.length === 0;
        schedule();
      }
    };
    // Esc で、部品は「編集をやめて閲覧へ戻る」処理を行う。その処理は、エディタの中身を空にしてしまう。
    // 窓では、編集をやめる操作は、チェックマークのボタンだけにする
    widget.showPreview = () => {};
    // エディタが片付けられる直前の中身を覚えておく。片付けたあとの空の中身を、保存しないため
    const originalDestroy = widget.destroyEditor;
    widget.destroyEditor = function (...args) {
      if (state.finalText === null) state.finalText = cm.state.doc.toString();
      return originalDestroy.apply(this, args);
    };
  } catch {
    try {
      if (widget) component.removeChild(widget);
    } catch {
      // 後始末に失敗しても、閲覧に戻れればよい
    }
    return null;
  }

  // 片付けたあとでも読めるよう、最後の中身を覚えておく
  const getText = () => state.finalText ?? cm.state.doc.toString();
  const dom = cm.contentDOM;
  // 入力中は、ホットキーやコマンドがこのエディタに向くようにする
  dom.addEventListener("focusin", () => {
    try {
      app.workspace.activeEditor = widget;
    } catch {
      // 書き込めなくても、入力はできる
    }
  });
  dom.addEventListener("focusout", () => {
    try {
      if (app.workspace.activeEditor === widget) app.workspace.activeEditor = null;
    } catch {
      // 同上
    }
  });

  async function saveNow() {
    if (!state.dirty || app.vault.getAbstractFileByPath(file.path) !== file) return;
    const mine = getText();
    // 空の書き込みを止める。ノートの中身がある状態で、利用者が全部を消した操作でもないのに空になったなら、
    // エディタの片付けなどで空になっただけなので、書かない（ノートが空になる事故を防ぐ）
    if (mine === "" && state.base !== "" && !state.userEmptied) {
      state.dirty = false;
      return;
    }
    state.dirty = false;
    state.saving = true;
    let result = null;
    try {
      await app.vault.process(file, (data) => {
        // state.base は、書く前に新しい中身へ進めておく（直後の modify イベントを、自分の書き込みと見分けるため）
        if (data === state.base) {
          state.base = mine;
          result = { kind: "plain", text: mine };
          return mine;
        }
        const merged = mergeChange(state.base, mine, data);
        if (merged !== null) {
          state.base = merged;
          result = { kind: "merged", text: merged };
          return merged;
        }
        const note = conflictBlock(state.base, mine, moment().format("YYYY-MM-DD HH:mm"));
        const next = `${data.replace(/\n*$/, "\n")}\n${note}\n`;
        state.base = next;
        result = { kind: "conflict", text: next };
        return next;
      });
    } catch {
      result = null;
    }
    state.saving = false;
    if (!result) {
      state.dirty = true;
      if (!state.failed) new Notice(TEXT.saveFailed);
      state.failed = true;
      return;
    }
    state.failed = false;
    if (result.kind === "conflict") new Notice(TEXT.conflictSaved);
    if (state.disposed) return;
    if (result.kind !== "plain") {
      // エディタを、書いたノートに合わせる。保存中に打った分があれば、それも当てはめて残す
      const current = getText();
      if (current === mine) {
        setEditorText(result.text);
      } else {
        const next = mergeChange(mine, current, result.text);
        if (next === null) {
          state.base = mine; // 次の保存で、もう一度いまのノートと照らし合わせる
          return;
        }
        setEditorText(next);
        state.base = result.text;
        state.dirty = true;
      }
    }
    // 保存の間に、ノートが外から変わっていないか見る
    await api.onExternal();
  }

  const api = {
    cm,
    widget,
    focus: () => cm.focus(),
    // 保存を1つずつ順番に行う。完了を待てる
    save() {
      window.clearTimeout(state.timer);
      state.queue = state.queue.then(saveNow, saveNow);
      return state.queue;
    },
    // ノートが外から変わったとき。自分の書き込みなら何もしない。
    // 未保存の入力があれば、保存のときに統合するのでここでは何もしない。なければ、エディタを最新にする
    async onExternal() {
      if (state.dirty || state.saving || state.disposed) return;
      let disk;
      try {
        disk = await app.vault.read(file);
      } catch {
        return;
      }
      if (disk === state.base || state.dirty || state.saving || state.disposed) return;
      state.base = disk;
      setEditorText(disk);
    },
    // 保存してから片付ける。保存が終わる Promise を返す
    dispose() {
      state.finalText = cm.state.doc.toString();
      const done = api.save();
      state.disposed = true;
      try {
        if (app.workspace.activeEditor === widget) app.workspace.activeEditor = null;
      } catch {
        // 書き込めなければ、そのまま
      }
      try {
        component.removeChild(widget);
      } catch {
        // 片付けに失敗しても、窓は閉じられる
      }
      return done;
    },
  };
  return api;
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
const DOUBLE_TAP_MS = 350; // タイトルバーを、この時間内に2回タップ（クリック）したら、畳む・戻す
const DOUBLE_TAP_PX = 24; // 2回のタップの位置が、これ以内なら同じ場所とみなす
const CASCADE_PX = 28; // 新しい窓を少しずらして出す幅
const CASCADE_STEPS = 6;
const Z_BASE = 30; // 吹き出し・メニュー・通知（60以上）より下に置く
const Z_MAX = 59;
const FONT_SCALE_MIN = 70; // 窓の文字の大きさ（%）の範囲と刻み
const FONT_SCALE_MAX = 200;
const OPACITY_MIN = 40; // 窓の不透明度（%）の下限。これより下げると、窓の文字が読めなくなる
const SETTING_STEP = 5;
const KEYBOARD_MIN_PX = 120; // 見える範囲がこれ以上狭くなったら、キーボードが出ているとみなす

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

// キーボードが出て、見える範囲（上端 viewTop・高さ viewH）が狭くなったとき、窓がその中に収まるように位置と高さを直す
function liftIntoView(rect, viewTop, viewH, insets = NO_INSETS) {
  const top = viewTop + insets.top;
  const bottom = viewTop + viewH - SCREEN_MARGIN;
  const h = Math.min(rect.h, Math.max(MIN_H, bottom - top));
  return { x: rect.x, y: clamp(rect.y, top, bottom - h), w: rect.w, h };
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
  const probe = doc.body.createDiv({ cls: "peek-window-probe" });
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
  // 編集中だったら、保存が終わってから描き直す（古い中身を見せないため）
  const previous = ctx.edit;
  ctx.edit = null;
  if (previous) await previous.dispose();
  if (renderId !== ctx.renderId) return;
  contentEl.empty();

  // 色付きのタイトルバー
  const header = contentEl.createDiv({ cls: "peek-window-header" });
  const bar = header.createDiv({ cls: "peek-window-bar" });
  if (trail.length > 1 && !ctx.editing) {
    bar.createEl("button", { text: TEXT.back }).addEventListener("click", () => {
      trail.pop();
      void renderPeek(ctx);
    });
  }
  bar.createDiv({ cls: "peek-window-title", text: file.basename });
  // 編集の切り替え（設定でオンのとき、PC もスマホ・タブレットも。エディタを取り出せたときだけ）
  if (plugin.editEnabled && getEmbedFactory(app)) {
    const label = ctx.editing ? TEXT.doneEditing : TEXT.edit;
    const editBtn = bar.createEl("button", { cls: "peek-window-icon-button", attr: { "aria-label": label } });
    setIcon(editBtn, ctx.editing ? "check" : "pencil");
    editBtn.addEventListener("click", () => {
      ctx.editing = !ctx.editing;
      void renderPeek(ctx);
    });
  }
  // ＿ = タイトルバーだけにする（もう一度押すと戻る）。並びは 🖊 ＿ □ ✖
  const minBtn = bar.createEl("button", {
    cls: "peek-window-icon-button peek-window-min-button",
    attr: { "aria-label": ctx.collapsed ? TEXT.restore : TEXT.minimize },
  });
  setIcon(minBtn, "minus");
  minBtn.addEventListener("click", () => ctx.toggleCollapse());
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

  if (ctx.editing) {
    const editorBody = contentEl.createDiv({ cls: "peek-window-body peek-window-editor" });
    const text = await app.vault.read(file);
    if (renderId !== ctx.renderId) return;
    const edit = await mountEditor(ctx, editorBody, file, text);
    if (renderId !== ctx.renderId) {
      void edit?.dispose();
      return;
    }
    ctx.edit = edit;
    if (edit) return edit.focus();
    // エディタを作れなかったら、閲覧に戻す
    ctx.editing = false;
    editorBody.remove();
  }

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
    // 窓の中を操作している間は、本体で最後に触った画面（たとえばエクスプローラ）のキー操作が効かないようにする。
    // これがないと、窓で Enter を押したときに、エクスプローラの選択中のファイルが開いてしまう
    this.scope = new Scope(plugin.app.scope);
    this.holdingKeys = false;
    this.el.addEventListener("focusin", () => this.holdKeys());
    this.el.addEventListener("focusout", (e) => {
      if (!this.el.contains(e.relatedTarget)) this.releaseKeys();
    });
    if (Platform.isMobile) {
      // 窓の上の指の操作が、本体の「端から引く」などの操作に伝わらないようにする
      for (const type of ["touchstart", "touchmove", "touchend"]) {
        this.el.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
      }
    }
    // 画面の向きや大きさが変わったら、窓を画面の中に収め直す
    this.onWindowResize = () => this.setRect(this.fit(this.rect(), true));
    this.win.addEventListener("resize", this.onWindowResize);
    this.applyAppearance();
    // スマホ・タブレットで編集中にキーボードが出たら、窓をその上へ持ち上げる
    this.beforeKeyboard = null;
    this.onViewport = () => this.adjustForKeyboard();
    this.win.visualViewport?.addEventListener("resize", this.onViewport);
    this.win.visualViewport?.addEventListener("scroll", this.onViewport);
    // アプリが裏に回るときは、待たずに保存する（そのまま止められても、入力が残るように）
    this.onHidden = () => {
      if (this.win.document.visibilityState === "hidden") void this.ctx.edit?.save();
    };
    this.win.document.addEventListener("visibilitychange", this.onHidden);
    plugin.windows.push(this);
    plugin.raise(this);
    this.ctx = {
      app: plugin.app,
      plugin,
      component: this.component,
      contentEl: this.contentEl,
      trail: this.trail,
      close: () => this.close(),
      toggleCollapse: () => this.toggleCollapse(),
      collapsed: false,
      editing: false,
      edit: null,
    };
    void renderPeek(this.ctx);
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
    Object.assign(this.el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px` });
    // 高さは CSS 変数に持つ。たたんでいる間も本来の高さを残し、見た目だけ CSS で低くするため（!important を使わずに済む）
    this.el.style.setProperty("--peek-height", `${h}px`);
  }

  // 設定の、文字の大きさと不透明度を、窓に反映する（100% のときは、何も指定しない）
  applyAppearance() {
    const { fontScale, windowOpacity } = this.plugin;
    const set = (name, on, value) => (on ? this.el.style.setProperty(name, value) : this.el.style.removeProperty(name));
    set("--peek-font-scale", fontScale !== 100, String(fontScale / 100));
    set("--peek-opacity", windowOpacity !== 100, String(windowOpacity / 100));
    // 編集の窓は、文字の大きさが変わったことを、エディタに知らせる（カーソルや選択の位置を測り直す）
    this.ctx?.edit?.cm.requestMeasure();
  }

  // 編集中にキーボードが出たら、窓を見える範囲に収める。閉じたら、元の位置へ戻す
  adjustForKeyboard() {
    const vv = this.win.visualViewport;
    if (!Platform.isMobile || !vv) return;
    const covered = this.win.innerHeight - (vv.height + vv.offsetTop);
    if (this.ctx.editing && covered > KEYBOARD_MIN_PX) {
      if (!this.beforeKeyboard) this.beforeKeyboard = this.rect();
      this.setRect(liftIntoView(this.beforeKeyboard, vv.offsetTop, vv.height, this.insets()));
    } else if (this.beforeKeyboard) {
      this.setRect(this.fit(this.beforeKeyboard, true));
      this.beforeKeyboard = null;
    }
  }

  // 動かした位置・変えた大きさを覚える。キーボードで持ち上げている間は、持ち上げる前の位置を覚える
  remember() {
    this.plugin.rememberRect(this.beforeKeyboard ?? this.rect());
  }

  // たたんでいる間も、本来の高さ（CSS 変数に残してある）を返す。そうしないと、低い高さが記憶されてしまう
  rect() {
    const r = this.el.getBoundingClientRect();
    const full = this.ctx?.collapsed ? parseFloat(this.el.style.getPropertyValue("--peek-height")) : NaN;
    return { x: r.left, y: r.top, w: r.width, h: Number.isFinite(full) ? full : r.height };
  }

  // ＿ ボタン: タイトルバーだけにする / 戻す。高さの数字は変えず、見た目だけ切り替える
  toggleCollapse() {
    this.ctx.collapsed = !this.ctx.collapsed;
    this.el.classList.toggle("is-collapsed", this.ctx.collapsed);
    this.el
      .querySelector(".peek-window-min-button")
      ?.setAttribute("aria-label", this.ctx.collapsed ? TEXT.restore : TEXT.minimize);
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
      let moved = false; // DRAG_START_PX 以上動かしたか（動かしていなければ、タップ）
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
        if (!moved) {
          // タップのわずかな手ぶれでは、窓を動かさない
          if (Math.hypot(dx, dy) < DRAG_START_PX) return;
          moved = true;
        }
        if (!dragging) grabHeader(ev.pointerId);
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
        // ボタン以外のところを動かさずに離した = タップ。続けて2回タップしたら、畳む・戻す
        if (ev.type === "pointerup" && !moved && !onButton) {
          const last = this.lastTap;
          const again =
            last && ev.timeStamp - last.time <= DOUBLE_TAP_MS && Math.hypot(ev.clientX - last.x, ev.clientY - last.y) <= DOUBLE_TAP_PX;
          this.lastTap = again ? null : { time: ev.timeStamp, x: ev.clientX, y: ev.clientY };
          if (again) this.toggleCollapse();
          return;
        }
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
        this.remember();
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
        this.el.style.setProperty("--peek-height", `${clamp(start.h + ev.clientY - start.py, MIN_H, maxH)}px`);
      };
      const end = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        this.remember();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });
  }

  holdKeys() {
    if (this.holdingKeys) return;
    this.holdingKeys = true;
    this.plugin.app.keymap.pushScope(this.scope);
  }

  releaseKeys() {
    if (!this.holdingKeys) return;
    this.holdingKeys = false;
    this.plugin.app.keymap.popScope(this.scope);
  }

  updateTitle() {
    this.el.querySelector(".peek-window-title")?.setText(this.current.file.basename);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.win.removeEventListener("resize", this.onWindowResize);
    this.win.visualViewport?.removeEventListener("resize", this.onViewport);
    this.win.visualViewport?.removeEventListener("scroll", this.onViewport);
    this.win.document.removeEventListener("visibilitychange", this.onHidden);
    this.releaseKeys();
    const i = this.plugin.windows.indexOf(this);
    if (i >= 0) this.plugin.windows.splice(i, 1);
    // 編集中なら、変更を保存してから片付ける
    void this.ctx.edit?.dispose();
    this.ctx.edit = null;
    this.ctx.renderId = (this.ctx.renderId ?? 0) + 1;
    this.plugin.removeChild(this.component);
    this.el.remove();
  }
}

class PeekWindowSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName(TEXT.settingEdit)
      .setDesc(TEXT.settingEditDesc)
      .addToggle((toggle) => toggle.setValue(this.plugin.editEnabled).onChange((on) => this.plugin.setEditEnabled(on)));
    this.addSlider(containerEl, "fontScale", FONT_SCALE_MIN, FONT_SCALE_MAX, TEXT.settingFontScale, TEXT.settingFontScaleDesc);
    this.addSlider(containerEl, "windowOpacity", OPACITY_MIN, 100, TEXT.settingOpacity, TEXT.settingOpacityDesc);
  }

  // 割合（%）を、スライダーで決める設定。右のボタンで、初期値（100%）へ戻せる
  addSlider(containerEl, key, min, max, name, desc) {
    new Setting(containerEl)
      .setName(name)
      .setDesc(desc)
      .addSlider((slider) =>
        slider
          .setLimits(min, max, SETTING_STEP)
          .setValue(this.plugin[key])
          .setDynamicTooltip()
          .onChange((value) => this.plugin.setAppearance({ [key]: value })),
      )
      .addExtraButton((button) =>
        button
          .setIcon("reset")
          .setTooltip(TEXT.settingReset)
          .onClick(async () => {
            await this.plugin.setAppearance({ [key]: 100 });
            this.display();
          }),
      );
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
    this.addSettingTab(new PeekWindowSettingTab(this.app, this));

    // リンクの長押し（PC は右クリック）のメニューに「ページをのぞく」を足す
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file, source) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        if (!MENU_SOURCES.includes(source)) return;
        // リンクのメニューのとき、見出しへのリンクなら、その見出しの位置から見せたい。触ったリンクの宛先を、直前に触った場所から探す
        const touched = source === LINK_MENU_SOURCE ? this.touchedLink() : null;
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

    // 窓をまとめて操作するコマンド（窓がないときは出ない。ホットキーは使う人が割り当てる）
    this.addCommand({
      id: "close-front-window",
      name: TEXT.closeFront,
      checkCallback: (checking) => {
        if (this.windows.length === 0) return false;
        if (!checking) this.closeFront();
        return true;
      },
    });
    this.addCommand({
      id: "close-all-windows",
      name: TEXT.closeAll,
      checkCallback: (checking) => {
        if (this.windows.length === 0) return false;
        if (!checking) this.closeAll();
        return true;
      },
    });
    this.addCommand({
      id: "toggle-collapse-all-windows",
      name: TEXT.collapseAll,
      checkCallback: (checking) => {
        if (this.windows.length === 0) return false;
        if (!checking) this.toggleCollapseAll();
        return true;
      },
    });

    // のぞいているノートが消えたら窓を閉じ、名前が変わったらタイトルを直す
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        for (const w of [...this.windows]) if (w.current.file === file) w.close();
      }),
    );
    // 編集中のノートが外から変わったら、エディタに反映する（未保存の変更があれば上書きしない）
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        for (const w of this.windows) if (w.ctx.edit && w.current.file === file) void w.ctx.edit.onExternal();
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

  // 窓の中で編集できるか（既定はオン。PC もスマホ・タブレットも共通。設定ファイルは同期されることがある）
  get editEnabled() {
    return this.saved.editEnabled !== false;
  }

  async setEditEnabled(on) {
    this.saved = { ...this.saved, editEnabled: on };
    await this.saveData(this.saved);
    // 開いている窓にも反映する。オフにしたときは、編集中の窓を、保存してから読む状態へ戻す
    for (const w of this.windows) {
      if (!on) w.ctx.editing = false;
      void renderPeek(w.ctx);
    }
  }

  // 窓の文字の大きさ（%）と、不透明度（%）。範囲の外や、壊れた値は、初期値（100）に直して使う
  get fontScale() {
    return clamp(Number(this.saved.fontScale) || 100, FONT_SCALE_MIN, FONT_SCALE_MAX);
  }

  get windowOpacity() {
    return clamp(Number(this.saved.windowOpacity) || 100, OPACITY_MIN, 100);
  }

  async setAppearance(patch) {
    this.saved = { ...this.saved, ...patch };
    await this.saveData(this.saved);
    for (const w of this.windows) w.applyAppearance();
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

  // 一番前（最後に触った）窓を閉じる。this.windows は、前にあるものほど後ろに並ぶ
  closeFront() {
    this.windows[this.windows.length - 1]?.close();
  }

  closeAll() {
    for (const w of [...this.windows]) w.close();
  }

  // 1つでも開いている窓があれば、すべて畳む。すべて畳まれていれば、すべて戻す
  toggleCollapseAll() {
    const anyOpen = this.windows.some((w) => !w.ctx.collapsed);
    for (const w of this.windows) if (w.ctx.collapsed !== anyOpen) w.toggleCollapse();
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
module.exports.liftIntoView = liftIntoView;
module.exports.isRect = isRect;
module.exports.toggleTaskInText = toggleTaskInText;
module.exports.changedRange = changedRange;
module.exports.splitFrontmatter = splitFrontmatter;
module.exports.mergeChange = mergeChange;
module.exports.conflictBlock = conflictBlock;
