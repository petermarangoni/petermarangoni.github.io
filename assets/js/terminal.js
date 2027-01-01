// A tiny shell for the blog. Posts are "files" in ~; cat opens one.
(() => {
  const screen = document.getElementById("screen");
  const input = document.getElementById("cmd");
  const live = input.closest(".prompt");
  const fs = JSON.parse(document.getElementById("fs").textContent);
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const history = [];
  let histIndex = 0;

  // ---- helpers ----------------------------------------------------------

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  const text = (s, cls = "") => el("div", ("text " + cls).trim(), s);

  // A copy of the live prompt with the command frozen in place.
  const frozenPrompt = (cmd) => {
    const p = live.cloneNode(true);
    p.classList.remove("live");
    p.querySelector("label")?.remove();
    p.querySelector("input").replaceWith(el("span", "typed", cmd));
    return p;
  };

  // Keep room under the output for the bottom bar, which wraps to two lines on narrow screens:
  // its real height goes into --bar, which the screen's bottom padding uses.
  const bar = document.querySelector(".keys");
  if (bar && window.ResizeObserver) {
    new ResizeObserver(() =>
      document.documentElement.style.setProperty("--bar", `${bar.offsetHeight}px`)).observe(bar);
  }

  // Like a real terminal: when output runs past the bottom, the page follows it so the prompt stays in view.
  // "In view" means the part of the screen you can actually see: on phones the keyboard covers the
  // bottom of the page, so this measures the visible area rather than jumping to the very end.
  const scrollDown = () => {
    const vv = window.visualViewport;
    const viewTop = vv ? vv.offsetTop : 0;
    const viewHeight = vv ? vv.height : innerHeight;
    // Whatever the keyboard covers becomes extra room at the end of the page (--kb), so the page
    // can always scroll far enough to lift the prompt above the keyboard.
    document.documentElement.style.setProperty("--kb", `${Math.max(0, innerHeight - viewHeight)}px`);
    const barHeight = bar && getComputedStyle(bar).display !== "none" ? bar.offsetHeight : 0;
    const bottom = live.getBoundingClientRect().bottom;
    const limit = viewTop + viewHeight - barHeight - 20;
    if (bottom > limit) scrollBy(0, bottom - limit);
  };

  // On touch screens the keyboard is up while the prompt has focus: hide the bottom bar meanwhile,
  // so the keyboard, the bar and the prompt don't fight over the little space that's left.
  // When the keyboard finishes opening, bring the prompt back into view.
  if (matchMedia("(pointer: coarse)").matches) {
    input.addEventListener("focus", () => document.documentElement.classList.add("typing"));
    input.addEventListener("blur", () => document.documentElement.classList.remove("typing"));
    window.visualViewport?.addEventListener("resize", () => {
      if (document.activeElement === input) scrollDown();
    });
  }

  const print = (cmd, output) => {
    const block = el("div", "block");
    block.append(frozenPrompt(cmd));
    if (output) {
      const out = el("div", "out");
      if (output.classList.contains("text")) out.classList.add("text");
      out.append(output);
      block.append(out);
    }
    screen.insertBefore(block, live);
    scrollDown();
  };

  // Find a post by its short name or its title, so "cat proxmox-homelab" and "cat proxmox homelab" both work.
  const findPost = (arg) => {
    const n = arg.toLowerCase().replace(/^(~\/|\.\/)/, "").replace(/(\.md)?\/?$/, "");
    const exact = fs.posts.find((p) => p.name === n || p.title.toLowerCase() === n);
    if (exact) return exact;
    const partial = fs.posts.filter((p) => p.name.startsWith(n) || p.title.toLowerCase().startsWith(n));
    return partial.length === 1 ? partial[0] : undefined;
  };

  const go = (url) => {
    if (location.pathname !== url) location.href = url;
  };

  // ---- output builders --------------------------------------------------

  // Same markup as layouts/_partials/ls.html.
  const lsNode = () => {
    if (!fs.posts.length) return text("No posts yet.", "dim");
    const list = el("ul", "ls");
    for (const p of fs.posts) {
      const a = el("a");
      a.href = p.url;
      a.append(el("span", "t", p.title));
      const li = el("li");
      li.append(a);
      list.append(li);
    }
    return list;
  };

  // Email: clicking the address copies it.
  // Copying works everywhere, unlike mailto:, which needs a mail app set up.
  const copyText = async (value) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const t = el("textarea");
      t.value = value;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.append(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
  };
  const wireEmail = (root) =>
    root.querySelectorAll("button[data-u]").forEach((btn) => {
      const addr = `${btn.dataset.u}@${btn.dataset.d}`;
      const hint = btn.parentElement.querySelector(".hint");
      let timer;
      btn.setAttribute("aria-label", `Copy email address ${addr}`);
      btn.title = "Copy to clipboard";
      btn.addEventListener("click", async () => {
        await copyText(addr);
        clearTimeout(timer);
        hint.textContent = "copied to clipboard";
        timer = setTimeout(() => (hint.textContent = ""), 1800);
      });
    });

  // Same markup as the home page's whoami (layouts/_partials/whoami.html).
  const whoamiNode = () => {
    const box = el("div", "whoami");
    box.append(document.getElementById("tpl-whoami").content.cloneNode(true));
    wireEmail(box);
    return box;
  };
  wireEmail(document);

  // ---- commands ---------------------------------------------------------

  const CLEAR = Symbol("clear");

  const commands = {
    help: () =>
      text(
        [
          "ls posts/     list posts",
          "cat <post>    open a post",
          "whoami        about me",
          "clear         clear the screen",
        ].join("\n")
      ),
    ls: (args) => {
      // Posts live in ~/posts, and ~ only holds that folder, so both list the posts.
      const where = args.filter((a) => !a.startsWith("-"));
      const ok = ["posts", "posts/", "~/posts", "~/posts/", "./posts", ".", "./", "~", "~/"];
      const bad = where.find((a) => !ok.includes(a));
      if (bad) return text(`ls: cannot access '${bad}': No such file or directory`, "err");
      return lsNode();
    },
    cat: (args) => {
      if (!args.length) return text("cat: which post? Run ls to see them.", "err");
      const post = findPost(args.join(" "));
      if (!post) return text(`cat: ${args.join(" ")}: no post with that title. Run ls to see them.`, "err");
      go(post.url);
    },
    cd: (args) => {
      const t = args[0];
      if (!t || ["~", "~/", "..", "/", "-"].includes(t)) return go(fs.home);
      const post = findPost(t);
      if (post) return go(post.url);
      return text(`cd: no such file or directory: ${t}`, "err");
    },
    whoami: () => whoamiNode(),
    pwd: () => text("/home/guest"),
    echo: (args) => text(args.join(" ")),
    clear: () => {
      screen.querySelectorAll(".block").forEach((b) => b.remove());
      return CLEAR;
    },
  };
  commands.open = commands.less = commands.cat;
  commands.ll = commands.posts = commands.ls;
  commands.about = commands.whoami;

  const run = (line) => {
    const trimmed = line.trim();
    if (trimmed) {
      history.push(trimmed);
    }
    histIndex = history.length;
    if (!trimmed) return print("", null);

    const [name, ...args] = trimmed.split(/\s+/);
    const cmd = commands[name];
    if (!cmd) return print(line, text(`zsh: command not found: ${name}`, "err"));

    const output = cmd(args);
    if (output === CLEAR) return;
    print(line, output || null);
  };

  // ---- tab completion ---------------------------------------------------

  const complete = () => {
    const value = input.value;
    const parts = value.split(/\s+/);
    const word = parts[parts.length - 1];
    const pool =
      parts.length === 1
        ? Object.keys(commands)
        : fs.posts.map((p) => p.name); // short names complete cleanly, titles have spaces
    const matches = pool.filter((n) => n.startsWith(word));
    if (matches.length === 1) {
      parts[parts.length - 1] = matches[0] + (parts.length === 1 ? " " : "");
      input.value = parts.join(" ");
    } else if (matches.length > 1) {
      // Fill in the shared prefix, then list the options like bash does.
      let prefix = matches[0];
      for (const m of matches) while (!m.startsWith(prefix)) prefix = prefix.slice(0, -1);
      parts[parts.length - 1] = prefix;
      input.value = parts.join(" ");
      print(value, text(matches.join("  ")));
    }
  };

  // ---- input ------------------------------------------------------------

  // Bash (readline) editing keys. The browser keeps a few for itself and
  // won't hand them over: Ctrl+W, Ctrl+T and Ctrl+N close or open tabs/windows.
  let killRing = "";
  const caret = () => input.selectionStart;
  const setLine = (value, pos) => {
    input.value = value;
    input.setSelectionRange(pos, pos);
  };
  const kill = (from, to) => {
    const v = input.value;
    killRing = v.slice(from, to);
    setLine(v.slice(0, from) + v.slice(to), from);
  };
  // Start of the previous word / end of the next word (letters and digits, like Alt+B/F).
  const wordLeft = (v, i) => {
    while (i > 0 && !/\w/.test(v[i - 1])) i--;
    while (i > 0 && /\w/.test(v[i - 1])) i--;
    return i;
  };
  const wordRight = (v, i) => {
    while (i < v.length && !/\w/.test(v[i])) i++;
    while (i < v.length && /\w/.test(v[i])) i++;
    return i;
  };
  const historyStep = (dir) => {
    if (dir < 0 && histIndex > 0) input.value = history[--histIndex];
    if (dir > 0) {
      histIndex = Math.min(histIndex + 1, history.length);
      input.value = history[histIndex] ?? "";
    }
    setLine(input.value, input.value.length);
  };

  const ctrlKeys = {
    a: () => setLine(input.value, 0),                              // start of line
    e: () => setLine(input.value, input.value.length),             // end of line
    b: () => setLine(input.value, Math.max(caret() - 1, 0)),       // back one character
    f: () => setLine(input.value, caret() + 1),                    // forward one character
    k: () => kill(caret(), input.value.length),                    // delete to end of line
    u: () => kill(0, caret()),                                     // delete to start of line
    w: () => {                                                     // delete previous word (to whitespace)
      let i = caret();
      while (i > 0 && input.value[i - 1] === " ") i--;
      while (i > 0 && input.value[i - 1] !== " ") i--;
      kill(i, caret());
    },
    h: () => caret() > 0 && kill(caret() - 1, caret()),            // backspace
    d: () => kill(caret(), caret() + 1),                           // delete character under the cursor
    y: () => {                                                     // paste what was last deleted
      const i = caret();
      setLine(input.value.slice(0, i) + killRing + input.value.slice(i), i + killRing.length);
    },
    t: () => {                                                     // swap the two characters before the cursor
      const v = input.value;
      let i = Math.min(Math.max(caret(), 2), v.length);
      if (caret() > 0 && caret() < v.length) i = caret() + 1;
      if (v.length < 2) return;
      setLine(v.slice(0, i - 2) + v[i - 1] + v[i - 2] + v.slice(i), i);
    },
    p: () => historyStep(-1),                                      // previous command
    n: () => historyStep(1),                                       // next command
    l: () => commands.clear(),                                     // clear screen
    c: () => {                                                     // cancel the line
      print(input.value + "^C", null);
      input.value = "";
      histIndex = history.length;
    },
  };

  const altKeys = {
    b: () => setLine(input.value, wordLeft(input.value, caret())),
    f: () => setLine(input.value, wordRight(input.value, caret())),
    d: () => kill(caret(), wordRight(input.value, caret())),
    backspace: () => kill(wordLeft(input.value, caret()), caret()),
  };

  input.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();

    if (e.ctrlKey && !e.altKey && !e.metaKey && ctrlKeys[key]) {
      // Let Ctrl+C copy when text is selected on the page.
      if (key === "c" && getSelection().toString()) return;
      e.preventDefault();
      ctrlKeys[key]();
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && altKeys[key]) {
      e.preventDefault();
      altKeys[key]();
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      const line = input.value;
      input.value = "";
      run(line);
    } else if (e.key === "Tab") {
      e.preventDefault();
      complete();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      historyStep(-1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      historyStep(1);
    }
  });

  // The buttons in the bottom bar type their command out, then run it.
  let busy = false;
  document.querySelectorAll("[data-run]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      const cmd = btn.dataset.run;
      input.value = "";
      for (const ch of cmd) {
        input.value += ch;
        if (!reduceMotion) await new Promise((r) => setTimeout(r, 45));
      }
      input.value = "";
      run(cmd);
      busy = false;
    })
  );

  // Clicking anywhere in the window focuses the prompt, unless you're selecting text or clicking a link or button.
  screen.addEventListener("click", (e) => {
    if (e.target.closest("a, button") || getSelection().toString()) return;
    input.focus({ preventScroll: true });
  });

  // ---- 404: show the path that was asked for ----------------------------

  const nf = document.getElementById("nf-path");
  if (nf) {
    const path = decodeURIComponent(location.pathname);
    nf.textContent = path;
    nf.closest(".block").querySelector(".typed").textContent = `cd ${path}`;
  }

  // ---- intro: type out the home page's commands once per session --------

  const finish = () => {
    document.documentElement.classList.remove("intro");
    try { sessionStorage.setItem("seen", "1"); } catch (e) {}
    if (matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
  };

  // ---- splash: the name, grown from its initials ------------------------
  // Starts as "PM". "ETER" grows between them, pushing the M along to its place, then "ARANGONI"
  // grows after the M, one letter per step. The newest letter shows as a symbol until the next one
  // arrives; about a third glitch instead (letter, symbol, letter). Every letter gets its own symbol.
  //
  // The symbols are drawn like letters of the font: the same box as a capital (as tall and as
  // wide), outlines with the same stroke weight. Each is drawn in a square space (-22..22) and
  // stretched to the letter's proportions, the way the font's own O is a tall oval; the CSS keeps
  // the stroke from stretching with it.
  const GLYPHS = [
    // asterisk
    "<line x1=\"0\" y1=\"-22\" x2=\"0\" y2=\"22\"/><line x1=\"19.1\" y1=\"-11\" x2=\"-19.1\" y2=\"11\"/><line x1=\"19.1\" y1=\"11\" x2=\"-19.1\" y2=\"-11\"/>",
    // star
    "<polygon points=\"0,-22 5.6,-7.7 20.9,-6.8 9,2.9 12.9,17.8 0,9.5 -12.9,17.8 -9,2.9 -20.9,-6.8 -5.6,-7.7\"/>",
    // sparkle
    "<path d=\"M0-22Q2.5-2.5 22 0Q2.5 2.5 0 22Q-2.5 2.5-22 0Q-2.5-2.5 0-22Z\"/>",
    // diamond
    "<path d=\"M0-22L22 0L0 22L-22 0Z\"/>",
    // target
    "<circle r=\"22\"/><circle r=\"7\"/>",
    // heart
    "<path d=\"M0 20C-6 14-22 5-22-6C-22-15-15-20-9.5-20C-4.5-20-1.5-16 0-12C1.5-16 4.5-20 9.5-20C15-20 22-15 22-6C22 5 6 14 0 20Z\"/>",
    // moon
    "<path d=\"M4.8 -21.5A22 22 0 1 0 20.8 7.3A17 17 0 1 1 4.8 -21.5Z\"/>",
    // triangle
    "<polygon points=\"0,-22 21,20 -21,20\"/>",
    // bolt
    "<polyline points=\"10,-22 -10,2 10,-2 -10,22\"/>",
    // hourglass
    "<polygon points=\"-18,-22 18,-22 -18,22 18,22\"/>",
    // drop
    "<path d=\"M0-22C7-10 17-2 17 7A17 15 0 0 1-17 7C-17-2-7-10 0-22Z\"/>",
    // quatrefoil
    "<path d=\"M-2.26 -2.26A10 10 0 1 1 2.26 -2.26A10 10 0 1 1 2.26 2.26A10 10 0 1 1 -2.26 2.26A10 10 0 1 1 -2.26 -2.26Z\"/>",
    // cinquefoil
    "<path d=\"M-3.39 -4.66A9 9 0 1 1 3.39 -4.66A9 9 0 1 1 5.48 1.78A9 9 0 1 1 0 5.76A9 9 0 1 1 -5.48 1.78A9 9 0 1 1 -3.39 -4.66Z\"/>",
    // sun
    "<circle r=\"9\"/><line x1=\"0\" y1=\"-14\" x2=\"0\" y2=\"-22\"/><line x1=\"14\" y1=\"-0\" x2=\"22\" y2=\"-0\"/><line x1=\"0\" y1=\"14\" x2=\"0\" y2=\"22\"/><line x1=\"-14\" y1=\"0\" x2=\"-22\" y2=\"0\"/>",
  ];
  const glyphSvg = (inner) =>
    `<svg class="glyph" viewBox="0 0 60 73" aria-hidden="true"><g transform="translate(30 36.5) scale(1 1.66)">${inner}</g></svg>`;
  const STEP = 130;   // ms between letters
  const LEAD = 500;   // ms "PM" sits alone first

  const playSplash = async (wait, skipped) => {
    const splash = document.querySelector(".splash");
    if (!splash) return;
    const nameEl = splash.querySelector(".splash-name");
    const [first, last] = nameEl.textContent.trim().split(/\s+/);

    // Shuffle the symbols once; each letter takes the next one, so none repeats.
    const order = GLYPHS.map((_, n) => n);
    for (let i = order.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      [order[i], order[j]] = [order[j], order[i]];
    }
    let next = 0;
    const grow = (chars) =>
      [...chars].map((ch) => ({
        ch,
        svg: ch === " " ? null : GLYPHS[order[next++ % order.length]],
        glitch: ch !== " " && Math.random() < 0.3,
      }));
    const before = grow(first.slice(1) + " "); // between P and M
    const after = grow(last.slice(1));         // after M
    const seq = [...before, ...after];
    seq.forEach((c, n) => (c.step = n + 1));

    // What a letter shows at step k: nothing yet, its symbol while it's the newest, then itself.
    const glyph = (c, k) => {
      if (k >= c.step + 1 || !c.svg) return { ch: c.ch };
      if (c.glitch && k - c.step < 0.45) return { ch: c.ch }; // glitch: the real letter first...
      return { svg: c.svg };                                  // ...otherwise the symbol
    };
    const cell = ({ ch, svg }) => {
      const span = el("span", "cell");
      if (svg) span.innerHTML = glyphSvg(svg);
      else span.textContent = ch;
      return span;
    };
    const draw = (k) => {
      const shown = (c) => k >= c.step;
      nameEl.replaceChildren(
        cell({ ch: first[0] }), ...before.filter(shown).map((c) => cell(glyph(c, k))),
        cell({ ch: last[0] }), ...after.filter(shown).map((c) => cell(glyph(c, k))));
    };

    // Centre the finished name, then grow it in place: P starts exactly where it ends up.
    nameEl.style.setProperty("--w", first.length + 1 + last.length);
    draw(0);
    splash.classList.add("on");
    const t0 = performance.now();
    await new Promise((done) => {
      const tick = () => {
        const k = skipped() ? Infinity : (performance.now() - t0 - LEAD) / STEP;
        draw(k);
        k >= seq.length + 1 ? done() : setTimeout(tick, 30);
      };
      tick();
    });

    await wait(600);
    splash.classList.add("fading");
    await wait(450);
    splash.remove();
  };

  const playIntro = async () => {
    const blocks = [...screen.querySelectorAll(".block[data-intro]")];
    let skip = false;
    const skipAll = () => (skip = true);
    addEventListener("keydown", skipAll, { once: true });
    addEventListener("pointerdown", skipAll, { once: true });
    const wait = (ms) => new Promise((r) => setTimeout(r, skip ? 0 : ms));

    await playSplash(wait, () => skip);

    for (const block of blocks) {
      const typed = block.querySelector(".typed");
      const out = block.querySelector(".out");
      const cmd = typed.textContent;
      typed.textContent = "";
      out.style.visibility = "hidden";
      block.style.visibility = "visible";
      await wait(350);
      for (const ch of cmd) {
        typed.textContent += ch;
        await wait(70 + Math.random() * 60);
      }
      await wait(220);
      out.style.visibility = "visible";
      scrollDown();
      await wait(300);
    }
    removeEventListener("keydown", skipAll);
    removeEventListener("pointerdown", skipAll);
    finish();
  };

  if (document.documentElement.classList.contains("intro")) playIntro();
  else finish();
})();
