// Admin console → Coins (Stacy 2026-12-09: "full control through the admin
// site"). Every coin is made and run here; the app only draws what the server
// says. Owner only (saveBadge checks).
//
// Phase 1, on Zak's coins part 1 (live 12/3):
//   - the list, read straight from config/badges/items (any signed-in user
//     can read it; only the server writes it)
//   - the editor: name, Say It Like Zzzap words (rewriteInZzzapVoice, kind
//     "coin"), color, voting or sending, the earning rule, hidden, show
//     from/until, Just Me or Everyone, and a live coin that flips
//   - Retire / Bring Back
//   All saves go through saveBadge, which keeps only the fields it knows.
// After Zak's part 2 (BACKLOG, coins part 2 items 7 + 8): kind + level steps,
// numbered, picture upload, Give / Take Back, the numbers (getCoinStats),
// Help Me Make a Coin, and the five missing rules.

import { getApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import { getFirestore, collection, getDocs } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-functions.js";

const app = getApp();
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app);
const $ = id => document.getElementById(id);

// ---------- What the server knows ----------

/// The earning rules in functions/badges.js, in plain words. `settings` lists
/// what each one asks for. `counts` = a counting coin (it has levels).
const RULES = {
    votedWithinSeconds: { name: "Votes in the last seconds", like: "Under the Wire", settings: ["seconds"] },
    brokeTie: { name: "Breaks a tie with their vote", like: "Tie Breaker", settings: [] },
    firstVoteNTimes: { name: "Is the first vote in, a number of times", like: "First In", settings: ["count"], counts: true },
    everyoneSentToVoted: { name: "Sends a zzzap everyone votes on", like: "Full House", settings: [], counts: true },
    allVotesOneAnswer: { name: "Sends a zzzap where every vote picks the same answer", like: "Unanimous", settings: ["minVotes"], counts: true },
    exactTie: { name: "Sends a zzzap that ends in an exact tie", like: "Dead Heat", settings: [], counts: true },
    nPeopleVoted: { name: "Gets a number of votes on one zzzap", like: "Big Crowd", settings: ["count"] },
    textedPersonJoined: { name: "Texts a zzzap to someone who then joins", like: "Brought a Friend", settings: [], counts: true },
    votedOrSentInWindow: { name: "Votes or sends during set dates", like: "Valentine's Day", settings: ["side", "window"] },
};

/// Each coin's own color (the app's palette). Never yellow (the app's
/// actions) and never blue.
const PALETTE = [
    ["Orange red", "#FF6B33"], ["Orange", "#FA8C29"], ["Coral", "#FF806B"], ["Red", "#F24554"],
    ["Rose", "#DB294D"], ["Pink", "#FA66A3"], ["Magenta", "#DB40BF"], ["Purple", "#9E61F5"],
    ["Lavender", "#B38FF2"], ["Indigo", "#6B5CE6"], ["Teal", "#29B8B3"], ["Sea green", "#21A88F"],
    ["Green", "#33C26E"], ["Aqua", "#40C7D9"],
];

/// The rims, lit from the top left (the app's MetalSet, Wood/Copper/Electrum,
/// and gunmetal for coins with no levels).
const RIMS = {
    wood: ["#80512F", "#331C0F", "#613B1F"],
    copper: ["#FFBD99", "#994529", "#EB8A61"],
    electrum: ["#FCF7E0", "#999170", "#E6DEB8"],
    gunmetal: ["#808080", "#2E2E2E", "#5C5C5C"],
};
const LEVELS = [["wood", "Wood"], ["copper", "Copper"], ["electrum", "Electrum"]];

/// The starter coins (the app's samples, EarnedBadges.swift), added once with
/// Add Starter Coins (Stacy, 12/9). Their ids are the app's names, so a coin
/// already added is skipped and the app can match its picture. The words are
/// the hand-written placeholders: run each through Say It Like Zzzap before
/// launch. Saved Just Me, so nobody else sees them until Stacy says.
const STARTERS = [
    { id: "underTheWire", name: "Under the Wire", color: "#FF6B33", side: "voting",
      howToLine: "Get your vote in with a minute to spare.", earnedLine: "Down to the last minute, and you still made it count.",
      rule: { type: "votedWithinSeconds", settings: { seconds: 60 } } },
    { id: "tieBreaker", name: "Tie Breaker", color: "#9E61F5", side: "voting",
      howToLine: "Be the vote that breaks a tie.", earnedLine: "It was dead even. Then you showed up.",
      rule: { type: "brokeTie", settings: {} } },
    { id: "firstIn", name: "First In", color: "#F24554", side: "voting",
      howToLine: "Be the first vote in, 5 times.", earnedLine: "Your vote was the first one in.",
      rule: { type: "firstVoteNTimes", settings: { count: 5 } } },
    { id: "fullHouse", name: "Full House", color: "#33C26E", side: "sending",
      howToLine: "Send a zzzap everyone votes on.", earnedLine: "You sent it, and every single person voted.",
      rule: { type: "everyoneSentToVoted", settings: {} } },
    { id: "unanimous", name: "Unanimous", color: "#21A88F", side: "sending",
      howToLine: "Send a zzzap where every vote picks the same answer.", earnedLine: "Every vote, one answer. Your people agree.",
      rule: { type: "allVotesOneAnswer", settings: { minVotes: 2 } } },
    { id: "deadHeat", name: "Dead Heat", color: "#B38FF2", side: "sending",
      howToLine: "Send a zzzap that ends in an exact tie.", earnedLine: "An exact tie. Nobody saw that coming.",
      rule: { type: "exactTie", settings: {} } },
    { id: "broughtAFriend", name: "Brought a Friend", color: "#FF806B", side: "sending",
      howToLine: "Text a zzzap to someone who then joins Zzzap.", earnedLine: "You texted a zzzap, and a friend joined.",
      rule: { type: "textedPersonJoined", settings: {} } },
    { id: "bigCrowd", name: "Big Crowd", color: "#FA8C29", side: "sending",
      howToLine: "Get 10 votes on one zzzap.", earnedLine: "Ten people weighed in on one zzzap.",
      rule: { type: "nPeopleVoted", settings: { count: 10 } } },
    { id: "valentines", name: "Valentine's Day", color: "#DB294D", side: "sending",
      howToLine: "Send or vote on a zzzap on Valentine's Day.", earnedLine: "Love was in the air, and so was your zzzap.",
      rule: { type: "votedOrSentInWindow", settings: { side: "any", window: { type: "yearly", fromMonthDay: "02-14", toMonthDay: "02-14" } } } },
    // Waiting on Zak's coins part 2: building-block rules (item 8) and Give.
    { id: "calledIt", name: "Called It", waitingOn: "its rule" },
    { id: "hasThoughts", name: "Has Thoughts", waitingOn: "its rule" },
    { id: "boldPick", name: "Bold Pick", waitingOn: "its rule" },
    { id: "nightOwl", name: "Night Owl", waitingOn: "its rule" },
    { id: "photoFinish", name: "Photo Finish", waitingOn: "its rule" },
    { id: "dayOne", name: "Day One", waitingOn: "Give" },
    { id: "founder", name: "Founder", waitingOn: "Give" },
];

// ---------- State ----------

let coins = [];          // { id, ...def } from config/badges/items
let editing = null;      // the coin open in the editor, or {} for a new one
let versions = [];       // Say It Like Zzzap versions for this name + meaning
let chosen = null;       // the picked version
let writtenFor = null;   // the name + meaning the versions were written for
let previewLevel = "wood";
let loading = false;

// ---------- Small helpers ----------

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(text, className, onClick) {
    const b = el("button", className, text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
}

function showView(name) {
    document.querySelectorAll(".coins-view").forEach(v => { v.hidden = v.dataset.coinsView !== name; });
    window.scrollTo({ top: 0 });
}

function serverNotReady(err) {
    return err?.code === "functions/not-found" || err?.code === "functions/unimplemented";
}

/// "Is the first vote in, 5 times", from a rule and its settings.
function ruleWords(rule) {
    const r = rule || {};
    const s = r.settings || {};
    switch (r.type) {
    case "votedWithinSeconds": return `Votes with ${s.seconds ?? "?"} seconds or less to spare`;
    case "firstVoteNTimes": return `Is the first vote in, ${s.count ?? "?"} times`;
    case "nPeopleVoted": return `Gets ${s.count ?? "?"} votes on one zzzap`;
    case "votedOrSentInWindow": {
        const side = { voting: "Votes", sending: "Sends", any: "Votes or sends" }[s.side || "any"];
        const w = s.window || {};
        if (w.type === "yearly") return `${side} between ${w.fromMonthDay} and ${w.toMonthDay}, every year`;
        if (w.type === "range") {
            const day = ms => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
            return `${side} from ${day(w.fromMs)} to ${day(w.toMs)}`;
        }
        return side;
    }
    default: return RULES[r.type]?.name || "No rule yet";
    }
}

/// What each level takes for the starter coins that level up (the app's
/// samples). Read-only until Zak's part 2 saves `levelSteps`; then they're
/// set on this page for any coin (Stacy, 12/9).
const PLANNED_STEPS = {
    firstIn: { steps: [5, 25, 100], unit: "first votes" },
    fullHouse: { steps: [1, 10, 25], unit: "zzzaps everyone voted on" },
    unanimous: { steps: [1, 10, 25], unit: "zzzaps with one answer" },
    deadHeat: { steps: [1, 5, 15], unit: "exact ties" },
    broughtAFriend: { steps: [1, 5, 15], unit: "friends who joined" },
    hasThoughts: { steps: [10, 50, 200], unit: "comments" },
    calledIt: { steps: [5, 10, 20], unit: "winners in a row" },
};

/// "Wood 5 · Copper 25 · Electrum 100 first votes", or null.
function stepsWords(coin) {
    const saved = Array.isArray(coin.levelSteps) && coin.levelSteps.length === 3 ? { steps: coin.levelSteps, unit: "" } : null;
    const plan = saved || PLANNED_STEPS[coin.id];
    if (!plan) return null;
    const [a, b, c] = plan.steps;
    return `Wood ${a} · Copper ${b} · Electrum ${c}${plan.unit ? ` ${plan.unit}` : ""}`;
}

/// What kind of coin: Given (handed out with Give), Levels up (Wood → Copper
/// → Electrum), or One time (gunmetal). Until Zak's part 2 saves `kind`, it
/// follows from the rule (Stacy, 12/9: it has to say which).
function kindOf(coin) {
    if (coin.kind === "given") return "given";
    if (coin.kind === "counting" || coin.kind === "oneTime") return coin.kind;
    return RULES[coin.rule?.type]?.counts ? "counting" : "oneTime";
}

const KIND_WORDS = {
    counting: ["Levels up", "Wood → Copper → Electrum. Its three steps are set here once Zak's part 2 is live."],
    oneTime: ["One time", "Earned once, in gunmetal."],
    given: ["Given", "Handed out with Give, in its own two-tone look."],
};

/// Where a coin sits in the list.
function group(coin, now = Date.now()) {
    if (coin.retired) return "retired";
    if (typeof coin.audience === "string" && coin.audience.startsWith("justMe:")) return "justMe";
    if (Number.isFinite(coin.liveFrom) && coin.liveFrom > now) return "comingUp";
    return "live";
}

function toMs(value) {
    if (value == null) return null;
    if (typeof value === "number") return value;
    if (typeof value.toMillis === "function") return value.toMillis();
    return null;
}

// ---------- The coin, drawn like the app's ----------

/// A coin: rim in its material, face in its color, a bolt for now (pictures
/// upload after part 2). Tap it to flip to the back. `size` in px.
function coinView({ color, level, name, size = 160, flippable = false }) {
    const rim = RIMS[level] || RIMS.gunmetal;
    const face = color || "#666666";
    const wrap = el("div", "coin-wrap");
    wrap.style.width = wrap.style.height = `${size}px`;
    const flipper = el("div", "coin-flipper");
    const front = el("div", `coin coin-front coin-${level}`);
    const metal = `linear-gradient(135deg, ${rim[0]}, ${rim[1]} 55%, ${rim[2]})`;
    // Wood shows its growth rings over the walnut.
    front.style.background = level === "wood"
        ? `repeating-radial-gradient(circle at 40% 35%, rgba(0,0,0,0.25) 0 1px, transparent 1px 4px), ${metal}`
        : metal;
    const inner = el("div", "coin-face");
    inner.style.background = `linear-gradient(135deg, color-mix(in srgb, ${face} 65%, black), color-mix(in srgb, ${face} 90%, white))`;
    inner.innerHTML = `<svg viewBox="0 0 24 24" class="coin-glyph" aria-hidden="true"><path d="M13.5 2 4 13.5h6.5L9.5 22 20 9.5h-6.5L13.5 2Z"/></svg>`;
    front.append(inner);
    const back = el("div", `coin coin-back coin-${level}`);
    back.style.background = front.style.background;
    const backFace = el("div", "coin-face coin-back-face");
    backFace.append(el("div", "coin-back-name", (name || "New Coin").toUpperCase()),
        el("div", "coin-back-date", new Date().toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }).toUpperCase()));
    back.append(backFace);
    flipper.append(front, back);
    wrap.append(flipper);
    if (flippable) {
        wrap.classList.add("flippable");
        wrap.title = "Tap to flip";
        wrap.addEventListener("click", () => flipper.classList.toggle("flipped"));
    }
    return wrap;
}

// ---------- The list ----------

async function loadCoins() {
    if (loading) return;
    loading = true;
    $("coins-status").textContent = "";
    $("coins-list").replaceChildren(el("p", "surge-muted", "Loading…"));
    try {
        const snap = await getDocs(collection(db, "config", "badges", "items"));
        coins = snap.docs.map(d => {
            const data = d.data();
            return { id: d.id, ...data, liveFrom: toMs(data.liveFrom), liveTo: toMs(data.liveTo) };
        });
        renderList();
    } catch (err) {
        $("coins-list").replaceChildren(el("p", "status-message error", `Couldn't load the coins: ${err.message}`));
    } finally {
        loading = false;
    }
}

function renderList() {
    const groups = [
        ["live", "Live"],
        ["justMe", "Just You"],
        ["comingUp", "Coming Up"],
        ["retired", "Retired"],
    ];
    const parts = [];
    if (!coins.length) {
        parts.push(el("p", "surge-muted", "No coins yet. New Coin makes the first one."));
    }
    for (const [key, title] of groups) {
        const list = coins.filter(c => group(c) === key).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
        if (!list.length) continue;
        parts.push(el("h3", "surge-h3", title));
        for (const coin of list) parts.push(coinRow(coin));
    }
    $("coins-list").replaceChildren(...parts);
}

function coinRow(coin) {
    const row = el("button", "coin-row");
    row.type = "button";
    const kind = kindOf(coin);
    row.append(coinView({ color: coin.color, level: kind === "counting" ? "electrum" : "gunmetal", name: coin.name, size: 44 }));
    const text = el("div", "coin-row-text");
    const detail = el("div", "coin-row-rule");
    detail.append(el("span", `coin-kind coin-kind-${kind}`, KIND_WORDS[kind][0]),
        document.createTextNode(` · ${ruleWords(coin.rule)}${coin.hidden ? " · hidden" : ""}${coin.side === "sending" ? " · sending" : " · voting"}`));
    text.append(el("div", "coin-row-name", coin.name || "Untitled"), detail);
    const steps = kind === "counting" ? stepsWords(coin) : null;
    if (steps) text.append(el("div", "coin-row-rule", steps));
    row.append(text);
    // Earned totals come from getCoinStats (Zak's part 2).
    row.append(el("div", "coin-row-count", "—"));
    row.addEventListener("click", () => openEditor(coin));
    return row;
}

// ---------- The editor ----------

const els = {};

function openEditor(coin) {
    editing = coin ? { ...coin } : {};
    versions = [];
    chosen = editing.earnedLine ? { earnedLine: editing.earnedLine, howToLine: editing.howToLine || "", homeCardWords: editing.homeCardWords || "" } : null;
    writtenFor = chosen ? meaningKey() : null;
    previewLevel = "wood";
    $("coin-edit-title").textContent = coin ? coin.name : "New Coin";
    fillForm();
    renderVersions();
    renderRuleSettings();
    renderPreview();
    renderButtons();
    $("coin-status").textContent = "";
    $("coin-status").className = "status-message";
    showView("edit");
}

function fillForm() {
    const c = editing;
    els.name.value = c.name || "";
    els.meaning.value = c.meaning || "";
    els.side.forEach(r => { r.checked = r.value === (c.side || "voting"); });
    els.rule.value = c.rule?.type || "";
    els.hidden.checked = c.hidden === true;
    els.from.value = c.liveFrom ? toLocalInput(c.liveFrom) : "";
    els.to.value = c.liveTo ? toLocalInput(c.liveTo) : "";
    const justMe = typeof c.audience === "string" && c.audience.startsWith("justMe:");
    els.audience.forEach(r => { r.checked = r.value === (justMe ? "justMe" : "everyone"); });
    renderPalette();
}

function toLocalInput(ms) {
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fromLocalInput(value, endOfDay) {
    if (!value) return null;
    const [y, m, d] = value.split("-").map(Number);
    return endOfDay ? new Date(y, m - 1, d, 23, 59, 59).getTime() : new Date(y, m - 1, d).getTime();
}

function renderPalette() {
    els.palette.replaceChildren(...PALETTE.map(([name, hex]) => {
        const swatch = el("button", `coin-swatch${editing.color === hex ? " picked" : ""}`);
        swatch.type = "button";
        swatch.style.background = hex;
        swatch.title = name;
        swatch.setAttribute("aria-label", name);
        swatch.addEventListener("click", () => {
            editing.color = hex;
            renderPalette();
            renderPreview();
            renderButtons();
        });
        return swatch;
    }));
}

/// The settings the picked rule asks for.
function renderRuleSettings() {
    const type = els.rule.value;
    const s = editing.rule?.type === type ? (editing.rule.settings || {}) : {};
    const fields = [];
    const want = RULES[type]?.settings || [];
    if (want.includes("seconds")) {
        fields.push(numberField("coin-set-seconds", "Seconds or less to spare", s.seconds ?? 60));
    }
    if (want.includes("count")) {
        fields.push(numberField("coin-set-count", type === "nPeopleVoted" ? "Votes on one zzzap" : "Times", s.count ?? 5));
    }
    if (want.includes("minVotes")) {
        fields.push(numberField("coin-set-minvotes", "At least this many votes (so it means something)", s.minVotes ?? 2));
    }
    if (want.includes("side")) {
        const row = el("div", "form-row");
        row.append(el("label", "", "Counts when they"));
        const select = el("select");
        select.id = "coin-set-side";
        for (const [value, words] of [["any", "Vote or send"], ["voting", "Vote"], ["sending", "Send"]]) {
            const option = el("option", "", words);
            option.value = value;
            option.selected = (s.side || "any") === value;
            select.append(option);
        }
        select.addEventListener("change", renderButtons);
        row.append(select);
        fields.push(row);
    }
    if (want.includes("window")) {
        const w = s.window || { type: "yearly" };
        const row = el("div", "form-row");
        row.append(el("label", "", "When"));
        const select = el("select");
        select.id = "coin-set-window";
        for (const [value, words] of [["yearly", "The same days every year"], ["range", "Set dates, once"]]) {
            const option = el("option", "", words);
            option.value = value;
            option.selected = w.type === value;
            select.append(option);
        }
        row.append(select);
        fields.push(row);
        const yearly = el("div", "coin-window-yearly");
        yearly.append(textField("coin-set-from-md", "From (MM-DD)", w.fromMonthDay || "02-14"),
            textField("coin-set-to-md", "To (MM-DD)", w.toMonthDay || "02-14"));
        const range = el("div", "coin-window-range");
        range.append(dateField("coin-set-from-day", "From", w.fromMs ? toLocalInput(w.fromMs) : ""),
            dateField("coin-set-to-day", "To", w.toMs ? toLocalInput(w.toMs) : ""));
        const sync = () => {
            yearly.hidden = select.value !== "yearly";
            range.hidden = select.value !== "range";
            renderButtons();
        };
        select.addEventListener("change", sync);
        fields.push(yearly, range);
        queueMicrotask(sync);
    }
    if (RULES[type]) {
        const kind = RULES[type].counts ? "counting" : "oneTime";
        const line = el("p", "surge-muted");
        line.append(el("span", `coin-kind coin-kind-${kind}`, KIND_WORDS[kind][0]), document.createTextNode(` ${KIND_WORDS[kind][1]}`));
        fields.push(line);
        const steps = kind === "counting" ? stepsWords(editing) : null;
        if (steps) {
            const plan = el("div", "coin-steps");
            plan.append(el("div", "coin-steps-title", Array.isArray(editing.levelSteps) ? "Each level takes" : "Each level takes (planned)"),
                el("div", "coin-steps-line", steps));
            fields.push(plan);
        }
    }
    els.ruleSettings.replaceChildren(...fields);
    renderPreview();
    renderButtons();
}

function numberField(id, label, value) {
    const row = el("div", "form-row");
    const l = el("label", "", label);
    l.htmlFor = id;
    const input = el("input");
    input.type = "number";
    input.min = "1";
    input.step = "1";
    input.id = id;
    input.value = value;
    input.addEventListener("input", renderButtons);
    row.append(l, input);
    return row;
}

function textField(id, label, value) {
    const row = el("div", "form-row");
    const l = el("label", "", label);
    l.htmlFor = id;
    const input = el("input");
    input.type = "text";
    input.id = id;
    input.value = value;
    input.addEventListener("input", renderButtons);
    row.append(l, input);
    return row;
}

function dateField(id, label, value) {
    const row = textField(id, label, value);
    row.querySelector("input").type = "date";
    return row;
}

/// The rule as the server wants it, or an error in plain words.
function readRule() {
    const type = els.rule.value;
    if (!RULES[type]) return { error: "Pick how it's earned." };
    const settings = {};
    const num = id => Number($(id)?.value);
    const want = RULES[type].settings;
    if (want.includes("seconds")) {
        settings.seconds = num("coin-set-seconds");
        if (!(settings.seconds > 0)) return { error: "Seconds has to be above 0." };
    }
    if (want.includes("count")) {
        settings.count = num("coin-set-count");
        if (!(Number.isInteger(settings.count) && settings.count > 0)) return { error: "The number has to be a whole number above 0." };
    }
    if (want.includes("minVotes")) {
        settings.minVotes = num("coin-set-minvotes");
        if (!(Number.isInteger(settings.minVotes) && settings.minVotes > 0)) return { error: "At least how many votes has to be a whole number above 0." };
    }
    if (want.includes("side")) settings.side = $("coin-set-side").value;
    if (want.includes("window")) {
        if ($("coin-set-window").value === "yearly") {
            const fromMonthDay = $("coin-set-from-md").value.trim();
            const toMonthDay = $("coin-set-to-md").value.trim();
            if (!/^\d{1,2}-\d{1,2}$/.test(fromMonthDay) || !/^\d{1,2}-\d{1,2}$/.test(toMonthDay)) {
                return { error: "Yearly dates go as MM-DD, like 02-14." };
            }
            settings.window = { type: "yearly", fromMonthDay, toMonthDay };
        } else {
            const fromMs = fromLocalInput($("coin-set-from-day").value, false);
            const toMs = fromLocalInput($("coin-set-to-day").value, true);
            if (!fromMs || !toMs || fromMs > toMs) return { error: "Pick a start date on or before the end date." };
            settings.window = { type: "range", fromMs, toMs };
        }
    }
    return { rule: { type, settings } };
}

function meaningKey() {
    return JSON.stringify([els.name.value.trim(), els.meaning.value.trim()]);
}

// ---------- Say It Like Zzzap ----------

function renderVersions() {
    const parts = [];
    if (chosen && !versions.length) {
        // An existing coin's saved words.
        parts.push(versionRow(chosen, true));
    }
    for (const option of versions) parts.push(versionRow(option, chosen === option));
    els.say.textContent = versions.length || chosen ? "Write It Again" : "Say It Like Zzzap";
    els.versions.replaceChildren(...parts);
}

function versionRow(option, isChosen) {
    const row = el("button", `voice-option${isChosen ? " chosen" : ""}`);
    row.type = "button";
    const text = el("div");
    const line = (label, words) => {
        const p = el("div", "coin-version-line");
        p.append(el("span", "coin-version-label", label), el("span", "", words || "—"));
        return p;
    };
    text.append(line("Before", option.howToLine), line("Earned", option.earnedLine), line("Home card", option.homeCardWords));
    row.append(text, el("span", "voice-option-pick", isChosen ? "Picked" : "Pick"));
    row.addEventListener("click", () => {
        chosen = option;
        writtenFor = meaningKey();
        renderVersions();
        renderPreview();
        renderButtons();
    });
    return row;
}

async function sayItLikeZzzap() {
    const name = els.name.value.trim();
    const draft = els.meaning.value.trim();
    if (!name || !draft) {
        els.versions.replaceChildren(el("p", "status-message error", "Type the coin's name and what earning it means first."));
        return;
    }
    const key = meaningKey();
    els.say.disabled = true;
    els.say.textContent = "Writing…";
    versions = [];
    chosen = null;
    renderButtons();
    els.versions.replaceChildren(el("p", "surge-muted", "Writing 3 versions in the Zzzap voice…"));
    try {
        const { data } = await httpsCallable(functions, "rewriteInZzzapVoice", { timeout: 120000 })({ kind: "coin", name, draft });
        versions = data.options || [];
        writtenFor = key;
        renderVersions();
    } catch (err) {
        els.versions.replaceChildren(el("p", "status-message error", serverNotReady(err)
            ? "Say It Like Zzzap isn't switched on yet."
            : err.message || "Couldn't write it. Try again."));
    } finally {
        els.say.disabled = false;
        if (versions.length || chosen) els.say.textContent = "Write It Again";
        else els.say.textContent = "Say It Like Zzzap";
        renderButtons();
    }
}

// ---------- The live coin ----------

function renderPreview() {
    const counts = RULES[els.rule.value]?.counts;
    const level = counts ? previewLevel : "gunmetal";
    const name = els.name.value.trim() || "New Coin";
    const parts = [coinView({ color: editing.color, level, name, size: 170, flippable: true })];
    if (counts) {
        const levels = el("div", "coin-levels");
        for (const [key, words] of LEVELS) {
            levels.append(button(words, `coin-level${key === previewLevel ? " picked" : ""}`, () => {
                previewLevel = key;
                renderPreview();
            }));
        }
        parts.push(levels);
    }
    parts.push(el("div", "coin-preview-name", name));
    const line = chosen?.earnedLine || "Pick its words with Say It Like Zzzap.";
    parts.push(el("div", "coin-preview-line", line));
    if (chosen?.howToLine) parts.push(el("div", "coin-preview-howto", `Before: ${chosen.howToLine}`));
    els.preview.replaceChildren(...parts);
}

// ---------- Save, Retire ----------

/// Why Save is off, or null when it's ready.
function notReady() {
    if (!els.name.value.trim()) return "Give it a name.";
    if (!editing.color) return "Pick its color.";
    if (!chosen) return "Pick its words with Say It Like Zzzap.";
    if (writtenFor !== meaningKey()) return "The name or meaning changed. Say It Like Zzzap again and pick one.";
    const rule = readRule();
    if (rule.error) return rule.error;
    return null;
}

function renderButtons() {
    const why = notReady();
    els.save.disabled = !!why;
    els.saveWhy.textContent = why || "";
    els.retire.hidden = !editing?.id;
    els.retire.textContent = editing?.retired ? "Bring Back" : "Retire";
}

function buildDef(overrides = {}) {
    const audience = els.audience.find(r => r.checked)?.value === "justMe" ? `justMe:${auth.currentUser?.uid}` : "everyone";
    const def = {
        name: els.name.value.trim(),
        earnedLine: chosen?.earnedLine || "",
        howToLine: chosen?.howToLine || "",
        homeCardWords: chosen?.homeCardWords || "",
        color: editing.color || "",
        imagePath: editing.imagePath || "",
        hidden: els.hidden.checked,
        side: els.side.find(r => r.checked)?.value || "voting",
        liveFrom: fromLocalInput(els.from.value, false),
        liveTo: fromLocalInput(els.to.value, true),
        retired: editing.retired === true,
        audience,
        rule: readRule().rule,
        ...overrides,
    };
    // A new coin has no id yet; the server makes one.
    if (editing.id) def.id = editing.id;
    return def;
}

async function save(overrides, doneWords) {
    const status = $("coin-status");
    status.className = "status-message";
    status.textContent = "Saving…";
    els.save.disabled = true;
    try {
        const def = buildDef(overrides);
        const { data } = await httpsCallable(functions, "saveBadge")(def);
        editing = { ...editing, ...def, id: data.id };
        $("coin-edit-title").textContent = editing.name;
        status.className = "status-message success";
        status.textContent = doneWords;
        renderButtons();
        loadCoins();
    } catch (err) {
        status.className = "status-message error";
        status.textContent = serverNotReady(err)
            ? "Saving coins isn't switched on yet (saveBadge)."
            : err.message || "Couldn't save. Try again.";
        renderButtons();
    }
}

function askRetire() {
    const bringingBack = editing.retired === true;
    $("coin-retire-title").textContent = bringingBack ? `Bring back ${editing.name}?` : `Retire ${editing.name}?`;
    $("coin-retire-body").textContent = bringingBack
        ? "People can earn it again, and it can go back on profiles."
        : "Nobody can earn it anymore, and it comes off every profile. People who earned it keep it in their coins.";
    // The count check ("12 people have it. It comes off 5 profiles.") comes with getCoinStats.
    $("coin-retire-go").textContent = bringingBack ? "Bring Back" : "Retire";
    $("coin-retire-go").className = bringingBack ? "btn-primary" : "btn-danger";
    $("coin-retire").showModal();
}

// ---------- Add Starter Coins ----------

/// Saves every starter coin the server can take that isn't on the list yet,
/// Just Me. Safe to press again: coins already added are skipped.
async function addStarters() {
    const status = $("coins-status");
    const have = new Set(coins.map(c => c.id));
    const ready = STARTERS.filter(s => s.rule && !have.has(s.id));
    const waiting = STARTERS.filter(s => !s.rule && !have.has(s.id));
    if (!ready.length) {
        status.className = "status-message";
        status.textContent = waiting.length
            ? `Nothing new to add yet. Waiting on Zak's part 2: ${waiting.map(s => s.name).join(", ")}.`
            : "Every starter coin is on the list.";
        return;
    }
    if (!confirm(`Add ${ready.length} starter coins, set to Just Me? Nobody else sees them until you switch each to Everyone.`)) return;
    const btn = $("coins-starters");
    btn.disabled = true;
    status.className = "status-message";
    const failed = [];
    for (const [i, starter] of ready.entries()) {
        status.textContent = `Adding ${starter.name} (${i + 1} of ${ready.length})…`;
        try {
            await httpsCallable(functions, "saveBadge")({
                id: starter.id,
                name: starter.name,
                earnedLine: starter.earnedLine,
                howToLine: starter.howToLine,
                homeCardWords: "",
                color: starter.color,
                imagePath: "",
                hidden: false,
                side: starter.side,
                liveFrom: null,
                liveTo: null,
                retired: false,
                audience: `justMe:${auth.currentUser?.uid}`,
                rule: starter.rule,
            });
        } catch (err) {
            failed.push(`${starter.name} (${err.message || "didn't save"})`);
        }
    }
    btn.disabled = false;
    await loadCoins();
    const added = ready.length - failed.length;
    const parts = [`Added ${added} starter coin${added === 1 ? "" : "s"}, Just Me.`];
    if (failed.length) parts.push(`Didn't save: ${failed.join("; ")}.`);
    if (waiting.length) parts.push(`Waiting on Zak's part 2: ${waiting.map(s => `${s.name} (${s.waitingOn})`).join(", ")}.`);
    status.className = `status-message ${failed.length ? "error" : "success"}`;
    status.textContent = parts.join(" ");
}

// ---------- Wire up ----------

function wire() {
    els.name = $("coin-name");
    els.meaning = $("coin-meaning");
    els.say = $("coin-say-btn");
    els.versions = $("coin-say-results");
    els.palette = $("coin-palette");
    els.side = [...document.querySelectorAll('input[name="coin-side"]')];
    els.rule = $("coin-rule");
    els.ruleSettings = $("coin-rule-settings");
    els.hidden = $("coin-hidden");
    els.from = $("coin-from");
    els.to = $("coin-to");
    els.audience = [...document.querySelectorAll('input[name="coin-audience"]')];
    els.preview = $("coin-preview");
    els.save = $("coin-save-btn");
    els.saveWhy = $("coin-save-why");
    els.retire = $("coin-retire-btn");

    // The rule picker, in plain words with the coin it's like.
    els.rule.replaceChildren(el("option", "", "Pick how it's earned"),
        ...Object.entries(RULES).map(([type, r]) => {
            const option = el("option", "", `${r.name} (like ${r.like})`);
            option.value = type;
            return option;
        }));
    els.rule.firstChild.value = "";

    els.name.addEventListener("input", () => { renderPreview(); renderButtons(); });
    els.meaning.addEventListener("input", renderButtons);
    els.say.addEventListener("click", sayItLikeZzzap);
    els.rule.addEventListener("change", renderRuleSettings);
    [els.hidden, els.from, els.to, ...els.side, ...els.audience].forEach(input => input.addEventListener("change", renderButtons));

    $("coins-new").addEventListener("click", () => openEditor(null));
    $("coins-refresh").addEventListener("click", loadCoins);
    $("coins-starters").addEventListener("click", addStarters);
    $("coin-edit-close").addEventListener("click", () => { showView("list"); });
    els.save.addEventListener("click", () => {
        if (notReady()) return;
        save({}, editing.id ? "Saved." : "Saved. It's on the list.");
    });
    els.retire.addEventListener("click", askRetire);
    $("coin-retire-cancel").addEventListener("click", () => $("coin-retire").close());
    $("coin-retire-go").addEventListener("click", () => {
        $("coin-retire").close();
        const bringingBack = editing.retired === true;
        save({ retired: !bringingBack }, bringingBack ? "Brought back." : "Retired.");
    });
}

wire();
onAuthStateChanged(auth, user => {
    if (user) loadCoins();
});
