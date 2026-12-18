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
import { getFirestore, collection, getDocs, query, where, limit } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-functions.js";
import { getStorage, ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-storage.js";

const app = getApp();
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app);
const storage = getStorage(app);
const $ = id => document.getElementById(id);

// ---------- What the server knows ----------

/// The earning rules in functions/badges.js, in plain words. `settings` lists
/// what each one asks for. `counts` = a counting coin (it has levels).
const RULES = {
    // Building blocks (Zak's part 2, item 8): what they do + what makes it
    // special. Once only until Zak's general counting is live (WS, 12/17).
    compose: { name: "Build your own", like: "anything new", settings: ["compose"] },
    given: { name: "Handed out with Give", like: "Day One", settings: [], given: true },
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

/// Voting or sending follows from the rule (Stacy, 12/18: nobody picks it).
const VOTING_RULES = ["votedWithinSeconds", "brokeTie", "firstVoteNTimes"];
function sideFor(rule) {
    if (!rule) return "voting";
    if (rule.type === "compose") return ["vote", "comment"].includes(rule.settings?.do) ? "voting" : "sending";
    if (rule.type === "votedOrSentInWindow") return rule.settings?.side === "sending" ? "sending" : "voting";
    if (rule.type === "given") return "voting";
    return VOTING_RULES.includes(rule.type) ? "voting" : "sending";
}

/// The progress each counting rule levels on (functions/badges.js METRIC).
const METRICS = {
    firstVoteNTimes: "firstVoteCount",
    everyoneSentToVoted: "fullHouseCount",
    allVotesOneAnswer: "unanimousCount",
    exactTie: "deadHeatCount",
    textedPersonJoined: "broughtFriendCount",
};

/// Building blocks, in plain words (functions/badges.js DO + SPECIAL).
/// "Texts a zzzap" waits until the server reports texting (Zak's list CB).
const DOS = [
    ["vote", "Votes"], ["send", "Sends a zzzap"], ["comment", "Leaves a thought"],
    ["photo", "Sends a photo zzzap"], ["storm", "Sends a Storm"],
];
/// Each special and the actions the server can check it on today (checked
/// 12/18 against functions/index.js). The rest wait on Zak's list CB.
/// `result` ones are judged when the zzzap ends; the time ones when it's
/// sent, so the two can't be mixed yet.
const SPECIALS = [
    ["lastNSeconds", "In the last seconds", ["vote"]],
    ["everyoneVoted", "Everyone it went to votes", ["send"], "result"],
    ["allOneAnswer", "Every vote picks the same answer", ["send"], "result"],
    ["wonByOne", "The winner wins by one vote", ["send"], "result"],
    ["afterMidnight", "After midnight, their time (12 to 5 AM)", ["vote", "send", "photo", "storm"], "time"],
    ["clockWindow", "At set times or days", ["vote", "send", "photo", "storm"], "time"],
    ["dateWindow", "On set dates", ["vote", "send", "photo", "storm"], "time"],
    // Can't earn yet (the server doesn't send these facts): shown only on a
    // coin that already has one, so a save doesn't drop it.
    ["firstVoteIn", "Their vote is the first one in", []],
    ["brokeTie", "Their vote breaks a tie", []],
    ["pickedWinner", "Their pick wins", []],
    ["onlyVotedTheirAnswer", "Nobody else picks their answer", []],
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ZONES = [
    ["America/Los_Angeles", "Pacific"], ["America/Denver", "Mountain"],
    ["America/Chicago", "Central"], ["America/New_York", "Eastern"],
];

/// A coin made for set days (Valentine's, Christmas) is always gunmetal.
function isSpecialDay(rule) {
    if (!rule) return false;
    if (rule.type === "votedOrSentInWindow") return true;
    return rule.type === "compose" && !!rule.settings?.special?.dateWindow;
}

/// Each coin's own color (the app's palette). Never yellow (the app's
/// actions) and never blue.
const PALETTE = [
    ["Orange red", "#FF6B33"], ["Orange", "#FA8C29"], ["Coral", "#FF806B"], ["Red", "#F24554"],
    ["Rose", "#DB294D"], ["Pink", "#FA66A3"], ["Magenta", "#DB40BF"], ["Purple", "#9E61F5"],
    ["Lavender", "#B38FF2"], ["Indigo", "#6B5CE6"], ["Teal", "#29B8B3"], ["Sea green", "#21A88F"],
    ["Green", "#33C26E"], ["Aqua", "#40C7D9"],
];

/// The rims, lit from the top left (the app's CoinLevel.rim: Bronze, Silver,
/// Warm Electrum; gunmetal for special-day coins). Decided 12/10.
const RIMS = {
    bronze: ["#F2B375", "#7A4A24", "#C7854D"],
    silver: ["#EBEBEB", "#808080", "#C7C7C7"],
    electrum: ["#FFEDB8", "#997838", "#EDC980"],
    gunmetal: ["#808080", "#2E2E2E", "#5C5C5C"],
};
const LEVELS = [["bronze", "Bronze"], ["silver", "Silver"], ["electrum", "Electrum"]];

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
    // Building blocks (Zak's part 2, item 8), live 12/10.
    { id: "calledIt", name: "Called It", color: "#29B8B3", side: "voting",
      howToLine: "Pick the winner 5 times in a row.", earnedLine: "Five winners in a row. Your people should just ask you.",
      metric: "calledItStreak",
      rule: { type: "compose", settings: { do: "vote", special: { pickedWinner: true }, howOften: { mode: "nInARow" } } } },
    { id: "hasThoughts", name: "Has Thoughts", color: "#FA66A3", side: "voting",
      howToLine: "Leave a comment on 10 zzzaps.", earnedLine: "Ten zzzaps, ten opinions. Keep them coming.",
      metric: "commentCount",
      rule: { type: "compose", settings: { do: "comment", special: {}, howOften: { mode: "nTimes" } } } },
    { id: "boldPick", name: "Bold Pick", color: "#DB40BF", side: "voting", metal: "silver",
      howToLine: "Be the only vote for your answer.", earnedLine: "The only vote for your answer, and you stood by it.",
      rule: { type: "compose", settings: { do: "vote", special: { onlyVotedTheirAnswer: true }, howOften: { mode: "once" } } } },
    { id: "nightOwl", name: "Night Owl", color: "#6B5CE6", side: "voting", metal: "bronze",
      howToLine: "Vote after midnight.", earnedLine: "Past midnight and still answering. Your people are lucky.",
      rule: { type: "compose", settings: { do: "vote", special: { afterMidnight: true }, howOften: { mode: "once" } } } },
    { id: "photoFinish", name: "Photo Finish", color: "#40C7D9", side: "sending", metal: "electrum",
      howToLine: "Send a photo zzzap that's won by one vote.", earnedLine: "A photo zzzap, won by a single vote.",
      rule: { type: "compose", settings: { do: "photo", special: { wonByOne: true }, howOften: { mode: "once" } } } },
    // Given with Give (12/10: Day One Silver, Founder Electrum, numbered, the
    // back engraves the name). Face colors are placeholders: pick on the coin.
    { id: "dayOne", name: "Day One", color: "#B38FF2", side: "voting", metal: "silver",
      numbered: true, numberMode: "sequence", engravesName: true,
      howToLine: "For the first people who helped test Zzzap.",
      earnedLine: "You used Zzzap before it was ready and told us what was broken. It's better because of you. Thank you.",
      rule: { type: "given", settings: {} } },
    { id: "founder", name: "Founder", color: "#FF6B33", side: "voting", metal: "electrum",
      numbered: true, numberMode: "shared", sharedNumber: 1, engravesName: true,
      howToLine: "For the two people who started Zzzap.",
      earnedLine: "You started Zzzap from a first idea. Every zzzap anyone sends began with you.",
      rule: { type: "given", settings: {} } },
];

// ---------- State ----------

let coins = [];          // { id, ...def } from config/badges/items
let editing = null;      // the coin open in the editor, or {} for a new one
let versions = [];       // Say It Like Zzzap versions for this name + meaning
let chosen = null;       // the picked version
let writtenFor = null;   // the description the versions were written for
let nameIdeas = [];      // Make It's name ideas
let artOptions = [];     // Make It's drawn pictures (SVG text)
let artPicked = -1;
let previewLevel = "bronze";
let loading = false;
let stats = null;        // getCoinStats: totals per coin, never who
const pictureUrls = new Map(); // imagePath -> download URL

/// The picture's URL for a saved path, fetched once.
async function pictureUrl(path) {
    if (!path) return null;
    if (pictureUrls.has(path)) return pictureUrls.get(path);
    try {
        const url = await getDownloadURL(ref(storage, path));
        pictureUrls.set(path, url);
        return url;
    } catch {
        return null;
    }
}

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
    case "compose": {
        const did = DOS.find(([v]) => v === s.do)?.[1] || (s.do === "text" ? "Texts a zzzap" : "Does something");
        const extras = Object.keys(s.special || {}).map(k => SPECIALS.find(([key]) => key === k)?.[1]?.toLowerCase()).filter(Boolean);
        return [did, ...extras].join(", ");
    }
    case "given": return "Handed out with Give";
    default: return RULES[r.type]?.name || "No rule yet";
    }
}

/// What each level takes for the starter coins that level up (the app's
/// samples): the starting values in the editor until a coin saves its own.
const PLANNED_STEPS = {
    firstIn: { steps: [5, 25, 100], unit: "first votes" },
    fullHouse: { steps: [1, 10, 25], unit: "zzzaps everyone voted on" },
    unanimous: { steps: [1, 10, 25], unit: "zzzaps with one answer" },
    deadHeat: { steps: [1, 5, 15], unit: "exact ties" },
    broughtAFriend: { steps: [1, 5, 15], unit: "friends who joined" },
    hasThoughts: { steps: [10, 50, 200], unit: "comments" },
    calledIt: { steps: [5, 10, 20], unit: "winners in a row" },
};

/// "Bronze 5 · Silver 25 · Electrum 100 first votes", or null.
function stepsWords(coin) {
    const saved = Array.isArray(coin.levelSteps) && coin.levelSteps.length === 3 ? { steps: coin.levelSteps, unit: "" } : null;
    const plan = saved || PLANNED_STEPS[coin.id];
    if (!plan) return null;
    const [a, b, c] = plan.steps;
    return `Bronze ${a} · Silver ${b} · Electrum ${c}${plan.unit ? ` ${plan.unit}` : ""}`;
}

/// What kind of coin: Given (handed out with Give), Levels up (Bronze →
/// Silver → Electrum), or One time (one metal). Follows from the rule.
function kindForRule(type, rule) {
    if (RULES[type]?.given) return "given";
    if (type === "compose") {
        const mode = rule?.settings?.howOften?.mode;
        return mode === "nTimes" || mode === "nInARow" ? "counting" : "oneTime";
    }
    return RULES[type]?.counts ? "counting" : "oneTime";
}
function kindOf(coin) {
    return kindForRule(coin.rule?.type, coin.rule);
}

/// How often a compose coin earns. This page only makes Once; a coin saved
/// another way keeps its own.
function savedHowOften() {
    return editing.rule?.type === "compose" && editing.rule.settings?.howOften
        ? editing.rule.settings.howOften
        : { mode: "once" };
}

const KIND_WORDS = {
    counting: ["Levels up", "Bronze → Silver → Electrum."],
    oneTime: ["One time", "Earned once, in one metal (Look, below)."],
    given: ["Given", "Handed out with Give after it's saved, in one metal (Look, below)."],
};

/// The rim a coin shows when it isn't leveling: gunmetal for special days,
/// else its picked metal.
function oneMetal(coin) {
    if (isSpecialDay(coin.rule)) return "gunmetal";
    return RIMS[coin.metal] && coin.metal !== "gunmetal" ? coin.metal : "bronze";
}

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
function coinView({ color, level, name, size = 160, flippable = false, picture = null }) {
    const rim = RIMS[level] || RIMS.gunmetal;
    const face = color || "#666666";
    const wrap = el("div", "coin-wrap");
    wrap.style.width = wrap.style.height = `${size}px`;
    const flipper = el("div", "coin-flipper");
    const front = el("div", `coin coin-front coin-${level}`);
    const metal = `linear-gradient(135deg, ${rim[0]}, ${rim[1]} 55%, ${rim[2]})`;
    front.style.background = metal;
    const inner = el("div", "coin-face");
    inner.style.background = `linear-gradient(135deg, color-mix(in srgb, ${face} 65%, black), color-mix(in srgb, ${face} 90%, white))`;
    if (picture) {
        const img = el("img", "coin-picture");
        img.src = picture;
        img.alt = "";
        inner.append(img);
    } else {
        inner.innerHTML = `<svg viewBox="0 0 24 24" class="coin-glyph" aria-hidden="true"><path d="M13.5 2 4 13.5h6.5L9.5 22 20 9.5h-6.5L13.5 2Z"/></svg>`;
    }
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
        loadStats();
    } catch (err) {
        $("coins-list").replaceChildren(el("p", "status-message error", `Couldn't load the coins: ${err.message}`));
    } finally {
        loading = false;
    }
}

/// How many people have each coin (Zak's getCoinStats). Best-effort: the list
/// shows "—" until it answers.
async function loadStats() {
    try {
        const { data } = await httpsCallable(functions, "getCoinStats", { timeout: 120000 })({});
        stats = data;
        renderList();
    } catch {
        // Not switched on, or not the owner: keep the dashes.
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
    const small = coinView({ color: coin.color, level: kind === "counting" ? "electrum" : oneMetal(coin), name: coin.name, size: 44,
        picture: pictureUrls.get(coin.imagePath) || null });
    row.append(small);
    if (coin.imagePath && !pictureUrls.has(coin.imagePath)) {
        pictureUrl(coin.imagePath).then(url => { if (url) small.replaceWith(coinView({ color: coin.color, level: kind === "counting" ? "electrum" : oneMetal(coin), name: coin.name, size: 44, picture: url })); });
    }
    const text = el("div", "coin-row-text");
    const detail = el("div", "coin-row-rule");
    detail.append(el("span", `coin-kind coin-kind-${kind}`, KIND_WORDS[kind][0]),
        document.createTextNode(` · ${ruleWords(coin.rule)}${coin.hidden ? " · hidden" : ""}${kind === "given" ? "" : sideFor(coin.rule) === "sending" ? " · sending" : " · voting"}`));
    text.append(el("div", "coin-row-name", coin.name || "Untitled"), detail);
    const steps = kind === "counting" ? stepsWords(coin) : null;
    if (steps) text.append(el("div", "coin-row-rule", steps));
    row.append(text);
    // How many have it, and how many show it on their profile.
    const st = stats?.coins?.[coin.id];
    const count = el("div", "coin-row-count", stats ? String(st?.total || 0) : "—");
    if (st) count.title = `${st.total} have it · ${st.showing} show it` +
        (kind === "counting" ? ` · Bronze ${st.levels[1]} · Silver ${st.levels[2]} · Electrum ${st.levels[3]}` : "");
    row.append(count);
    row.addEventListener("click", () => openEditor(coin));
    return row;
}

// ---------- The editor ----------

const els = {};

function openEditor(coin) {
    editing = coin ? { ...coin } : {};
    versions = [];
    chosen = editing.earnedLine ? { earnedLine: editing.earnedLine, howToLine: editing.howToLine || "", homeCardWords: editing.homeCardWords || "" } : null;
    nameIdeas = [];
    artOptions = [];
    artPicked = -1;
    previewLevel = "bronze";
    $("coin-edit-title").textContent = coin ? coin.name : "New Coin";
    fillForm();
    // A saved coin is already made; a new one starts with just the description.
    writtenFor = chosen ? meaningKey() : null;
    $("coin-made").hidden = !coin;
    $("coin-make-status").textContent = "";
    $("coin-rule-suggest-row").hidden = true;
    $("coin-rule-why").textContent = "";
    renderNames();
    renderArt();
    renderVersions();
    renderRuleSettings();
    renderPreview();
    renderButtons();
    $("coin-status").textContent = "";
    $("coin-status").className = "status-message";
    renderGive();
    renderPicture();
    showView("edit");
}

function fillForm() {
    const c = editing;
    els.name.value = c.name || "";
    els.meaning.value = c.meaning || "";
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
    if (want.includes("compose")) fields.push(...composeFields(s));
    let kind = null;
    if (RULES[type]) {
        kind = kindForRule(type, type === "compose" ? { settings: { howOften: savedHowOften() } } : null);
        const line = el("p", "surge-muted");
        line.append(el("span", `coin-kind coin-kind-${kind}`, KIND_WORDS[kind][0]), document.createTextNode(` ${KIND_WORDS[kind][1]}`));
        fields.push(line);
        if (kind === "counting") fields.push(stepFields());
        if (kind === "given") fields.push(numberFields());
    }
    els.ruleSettings.replaceChildren(...fields);
    // Everything below waits for a rule; given coins can't be earned, so
    // Hidden and the earning dates don't apply to them.
    $("coin-after-rule").hidden = !kind;
    $("coin-earnable-only").hidden = kind === "given";
    renderMetalAgain();
    renderPreview();
    renderButtons();
}

/// Bronze / Silver / Electrum: how many it takes to reach each.
function stepFields() {
    const saved = Array.isArray(editing.levelSteps) && editing.levelSteps.length === 3 ? editing.levelSteps : null;
    const plan = PLANNED_STEPS[editing.id];
    const steps = saved || plan?.steps || [1, 10, 25];
    const box = el("div", "coin-steps");
    box.append(el("div", "coin-steps-title", plan?.unit ? `Each level takes (${plan.unit})` : "Each level takes"));
    LEVELS.forEach(([, words], i) => box.append(numberField(`coin-step-${i}`, words, steps[i])));
    return box;
}

/// One-time and given coins: one metal, picked by how hard it is. Special-day
/// coins are always gunmetal (Stacy + Zak, 12/10).
function metalField() {
    const row = el("div", "form-row");
    row.append(el("label", "", "Metal"));
    // Read straight from the page (the rule may not be complete yet).
    if (els.rule.value === "votedOrSentInWindow" || $("coin-sp-dateWindow")?.checked) {
        row.append(el("p", "surge-muted", "Gunmetal. Coins for set days always are."));
        return row;
    }
    const picks = el("div", "coin-levels");
    picks.id = "coin-metal";
    const current = RIMS[editing.metal] && editing.metal !== "gunmetal" ? editing.metal : "bronze";
    for (const [key, words] of LEVELS) {
        picks.append(button(words, `coin-level${key === current ? " picked" : ""}`, () => {
            editing.metal = key;
            picks.querySelectorAll(".coin-level").forEach(b => b.classList.toggle("picked", b.textContent === words));
            renderPreview();
            renderButtons();
        }));
    }
    row.append(picks);
    return row;
}

/// Given coins: numbered in sign-up order (Day One) or everyone the same
/// number (Founder No. 1), and whether the back engraves their name.
function numberFields() {
    const box = el("div", "coin-steps");
    const check = (id, words, on) => {
        const label = el("label", "coin-check");
        const input = el("input");
        input.type = "checkbox";
        input.id = id;
        input.checked = on;
        input.addEventListener("change", () => { sync(); renderButtons(); });
        label.append(input, document.createTextNode(` ${words}`));
        return label;
    };
    const numbered = check("coin-numbered", "Numbered", editing.numbered === true);
    const modes = el("div", "note-audience coin-sp-extra");
    const shared = editing.numberMode === "shared";
    for (const [v, words, on] of [["sequence", "In sign-up order (No. 1, 2, 3…)", !shared], ["shared", "Everyone gets the same number", shared]]) {
        const label = el("label");
        const radio = el("input");
        radio.type = "radio";
        radio.name = "coin-number-mode";
        radio.value = v;
        radio.checked = on;
        radio.addEventListener("change", () => { sync(); renderButtons(); });
        label.append(radio, document.createTextNode(` ${words}`));
        modes.append(label);
    }
    const sharedNumber = numberField("coin-shared-number", "The number", editing.sharedNumber || 1);
    sharedNumber.classList.add("coin-sp-extra");
    const engraves = check("coin-engraves", "The back engraves their name", editing.engravesName === true);
    const sync = () => {
        const on = $("coin-numbered")?.checked;
        modes.hidden = !on;
        sharedNumber.hidden = !on || document.querySelector('input[name="coin-number-mode"]:checked')?.value !== "shared";
    };
    box.append(numbered, modes, sharedNumber, el("div"), engraves);
    queueMicrotask(sync);
    return box;
}

/// Build your own: what they do, what makes it special, how often.
function composeFields(settings) {
    const s = settings || {};
    const special = s.special || {};
    const parts = [];

    const doRow = el("div", "form-row");
    const doLabel = el("label", "", "What they do");
    doLabel.htmlFor = "coin-do";
    const doSelect = el("select");
    doSelect.id = "coin-do";
    doSelect.append(Object.assign(el("option", "", "Pick one"), { value: "" }));
    for (const [value, words] of DOS) {
        const option = el("option", "", words);
        option.value = value;
        option.selected = s.do === value;
        doSelect.append(option);
    }
    doSelect.addEventListener("change", renderButtons);
    doRow.append(doLabel, doSelect);
    parts.push(doRow);

    const box = el("div", "coin-specials");
    const drawSpecials = () => renderSpecials(box, doSelect.value, special);
    doSelect.addEventListener("change", () => { drawSpecials(); renderMetalAgain(); });
    drawSpecials();
    parts.push(box);

    const saved = savedHowOften();
    const how = el("p", "surge-muted", saved.mode === "once"
        ? "How often: once. N times and weeks in a row come with Zak's counting."
        : `How often: ${saved.mode === "nInARow" ? "in a row" : "a number of times"} (kept as saved).`);
    parts.push(how);
    return parts;
}

/// The specials for the picked action: only ones the server can check for it,
/// plus any this coin already has. Nothing until an action is picked.
function renderSpecials(box, doValue, saved) {
    if (!doValue) { box.hidden = true; box.replaceChildren(); return; }
    // Keep what's ticked on the page across a redraw (else the saved coin's).
    const ticked = new Set(SPECIALS.map(([k]) => k).filter(k => $(`coin-sp-${k}`)?.checked));
    const had = key => box.childElementCount ? ticked.has(key) : Object.prototype.hasOwnProperty.call(saved, key);
    const offer = SPECIALS.filter(([key, , dos]) => dos.includes(doValue) || had(key));
    box.hidden = false;
    if (!offer.length) {
        box.replaceChildren(el("div", "coin-steps-title", "Nothing extra to add for this one."));
        return;
    }
    const items = [el("div", "coin-steps-title", "What makes it special (optional, all must hold)")];
    for (const [key, words, dos, group] of offer) {
        const item = el("div", "coin-special");
        item.dataset.group = group || "";
        const label = el("label", "coin-check");
        const check = el("input");
        check.type = "checkbox";
        check.id = `coin-sp-${key}`;
        check.checked = had(key);
        const works = dos.includes(doValue);
        label.append(check, document.createTextNode(` ${words}${works ? "" : " (can't earn yet)"}`));
        item.append(label);
        const inner = specialExtra(key, saved[key]);
        let extra = null;
        if (inner) {
            extra = el("div", "coin-sp-extra");
            extra.append(inner);
            item.append(extra);
        }
        check.addEventListener("change", () => { syncSpecials(box); renderMetalAgain(); renderButtons(); });
        items.push(item);
    }
    const note = el("p", "surge-muted coin-mix-note", "How it turns out and when it's sent can't be mixed yet.");
    items.push(note);
    box.replaceChildren(...items);
    syncSpecials(box);
}

/// Shows each ticked special's settings, and keeps "how it turns out" and
/// "when it's sent" apart (they're checked at different moments today).
function syncSpecials(box) {
    const on = group => [...box.querySelectorAll(`.coin-special[data-group="${group}"] input[type=checkbox]`)].some(c => c.checked);
    const result = on("result");
    const time = on("time");
    for (const item of box.querySelectorAll(".coin-special")) {
        const check = item.querySelector("input[type=checkbox]");
        const g = item.dataset.group;
        check.disabled = !check.checked && ((g === "time" && result) || (g === "result" && time));
        const extra = item.querySelector(".coin-sp-extra");
        if (extra) extra.hidden = !check.checked;
    }
    const note = box.querySelector(".coin-mix-note");
    if (note) note.hidden = !(result || time) || !box.querySelector('.coin-special[data-group="result"]');
}

/// The settings a special condition asks for, or null.
function specialExtra(key, value) {
    if (key === "lastNSeconds") {
        return numberField("coin-sp-seconds", "Seconds or less to spare", Number(value) > 0 ? Number(value) : 60);
    }
    if (key === "allOneAnswer") {
        return numberField("coin-sp-minvotes", "At least this many votes", value?.minVotes ?? 2);
    }
    if (key === "dateWindow") {
        const w = value?.window || value || { type: "yearly" };
        const wrap = el("div");
        const select = el("select");
        select.id = "coin-sp-window";
        for (const [v, words] of [["yearly", "The same days every year"], ["range", "Set dates, once"]]) {
            const option = el("option", "", words);
            option.value = v;
            option.selected = (w.type || "yearly") === v;
            select.append(option);
        }
        const yearly = el("div");
        yearly.append(textField("coin-sp-from-md", "From (MM-DD)", w.fromMonthDay || "12-25"),
            textField("coin-sp-to-md", "To (MM-DD)", w.toMonthDay || "12-25"));
        const range = el("div");
        range.append(dateField("coin-sp-from-day", "From", w.fromMs ? toLocalInput(w.fromMs) : ""),
            dateField("coin-sp-to-day", "To", w.toMs ? toLocalInput(w.toMs) : ""));
        const sync = () => {
            yearly.hidden = select.value !== "yearly";
            range.hidden = select.value !== "range";
            renderButtons();
        };
        select.addEventListener("change", sync);
        sync();
        wrap.append(select, yearly, range);
        return wrap;
    }
    if (key === "clockWindow") {
        const w = value || {};
        const wrap = el("div");
        const hm = m => Number.isInteger(m) ? `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}` : "";
        const from = textField("coin-sp-time-from", "From (blank = any time)", hm(w.time?.fromMinute));
        const to = textField("coin-sp-time-to", "To", hm(w.time?.toMinute));
        from.querySelector("input").type = "time";
        to.querySelector("input").type = "time";
        const days = el("div", "coin-days");
        DAYS.forEach((name, i) => {
            const label = el("label", "coin-check");
            const check = el("input");
            check.type = "checkbox";
            check.className = "coin-sp-day";
            check.value = String(i);
            check.checked = Array.isArray(w.days) && w.days.includes(i);
            check.addEventListener("change", renderButtons);
            label.append(check, document.createTextNode(` ${name}`));
            days.append(label);
        });
        const whose = el("div", "note-audience");
        const local = w.local !== false;
        for (const [v, words, on] of [["local", "Each person's own clock", local], ["global", "One moment for everyone", !local]]) {
            const label = el("label");
            const radio = el("input");
            radio.type = "radio";
            radio.name = "coin-sp-whose";
            radio.value = v;
            radio.checked = on;
            label.append(radio, document.createTextNode(` ${words}`));
            whose.append(label);
        }
        const zone = el("select");
        zone.id = "coin-sp-zone";
        for (const [v, words] of ZONES) {
            const option = el("option", "", `${words} time (the clock it follows)`);
            option.value = v;
            option.selected = (w.tz || "America/Los_Angeles") === v;
            zone.append(option);
        }
        const syncZone = () => {
            zone.hidden = whose.querySelector("input:checked")?.value !== "global";
            renderButtons();
        };
        whose.querySelectorAll("input").forEach(r => r.addEventListener("change", syncZone));
        syncZone();
        wrap.append(from, to, el("div", "coin-steps-title", "Days (none = every day)"), days, whose, zone);
        return wrap;
    }
    return null;
}

/// The metal sits under Look. Level-up coins have none (Bronze → Silver →
/// Electrum); the date special turns it gunmetal, so redraw on changes.
function renderMetalAgain() {
    const slot = $("coin-metal-slot");
    const type = els.rule.value;
    const kind = RULES[type] ? kindForRule(type, type === "compose" ? { settings: { howOften: savedHowOften() } } : null) : null;
    slot.replaceChildren(...(kind && kind !== "counting" ? [metalField()] : []));
    renderPreview();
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
    if (want.includes("compose")) {
        const composed = readCompose();
        if (composed.error) return composed;
        Object.assign(settings, composed.settings);
    }
    return { rule: { type, settings } };
}

/// Build your own, as the server wants it (functions/badges.js validateRule).
function readCompose() {
    const doValue = $("coin-do")?.value;
    if (!doValue) return { error: "Pick what they do." };
    const special = {};
    const on = key => $(`coin-sp-${key}`)?.checked;
    for (const [key] of SPECIALS) {
        if (!on(key)) continue;
        if (key === "lastNSeconds") {
            const seconds = Number($("coin-sp-seconds").value);
            if (!(seconds > 0)) return { error: "Seconds has to be above 0." };
            special[key] = seconds;
        } else if (key === "allOneAnswer") {
            const minVotes = Number($("coin-sp-minvotes").value);
            if (!(Number.isInteger(minVotes) && minVotes > 0)) return { error: "At least how many votes has to be a whole number above 0." };
            special[key] = { minVotes };
        } else if (key === "dateWindow") {
            if ($("coin-sp-window").value === "yearly") {
                const fromMonthDay = $("coin-sp-from-md").value.trim();
                const toMonthDay = $("coin-sp-to-md").value.trim();
                if (!/^\d{1,2}-\d{1,2}$/.test(fromMonthDay) || !/^\d{1,2}-\d{1,2}$/.test(toMonthDay)) {
                    return { error: "Yearly dates go as MM-DD, like 12-25." };
                }
                special[key] = { window: { type: "yearly", fromMonthDay, toMonthDay } };
            } else {
                const fromMs = fromLocalInput($("coin-sp-from-day").value, false);
                const toMs = fromLocalInput($("coin-sp-to-day").value, true);
                if (!fromMs || !toMs || fromMs > toMs) return { error: "Pick a start date on or before the end date." };
                special[key] = { window: { type: "range", fromMs, toMs } };
            }
        } else if (key === "clockWindow") {
            const minutes = id => {
                const v = $(id).value;
                if (!v) return null;
                const [h, m] = v.split(":").map(Number);
                return h * 60 + m;
            };
            const fromMinute = minutes("coin-sp-time-from");
            const toMinute = minutes("coin-sp-time-to");
            const days = [...document.querySelectorAll(".coin-sp-day:checked")].map(c => Number(c.value));
            const entry = { local: document.querySelector('input[name="coin-sp-whose"]:checked')?.value !== "global" };
            if (fromMinute != null || toMinute != null) {
                if (fromMinute == null || toMinute == null) return { error: "Set both times, or neither." };
                if (fromMinute === toMinute) return { error: "The two times have to differ." };
                entry.time = { fromMinute, toMinute };
            }
            if (days.length) entry.days = days;
            if (!entry.time && !entry.days) return { error: "At set times or days needs a time window or some days." };
            if (!entry.local) entry.tz = $("coin-sp-zone").value;
            special[key] = entry;
        } else {
            special[key] = true;
        }
    }
    return { settings: { do: doValue, special, howOften: savedHowOften() } };
}

/// The three level steps, or an error.
function readSteps() {
    const steps = [0, 1, 2].map(i => Number($(`coin-step-${i}`)?.value));
    if (!steps.every(n => Number.isInteger(n) && n > 0)) return { error: "Each level takes a whole number above 0." };
    if (!(steps[0] < steps[1] && steps[1] < steps[2])) return { error: "Each level has to take more than the one before." };
    return { steps };
}

/// The words follow the description, not the name, so picking another name
/// keeps them.
function meaningKey() {
    return els.meaning.value.trim();
}

// ---------- Say It Like Zzzap ----------

function renderVersions() {
    const parts = [];
    if (chosen && !versions.length) {
        // An existing coin's saved words.
        parts.push(versionRow(chosen, true));
    }
    for (const option of versions) parts.push(versionRow(option, chosen === option));
    els.say.textContent = versions.length || chosen ? "Make It Again" : "Make It";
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

/// Zak's 12/18 server change (BACKLOG Zak's list MS): rule suggestions and no
/// stand-in name. Flip to true once he says it's deployed; until then the live
/// server doesn't know "coinSuggest" (it would fall through to a note).
const MAKE_IT_SERVER_1218 = false;

function voiceCall() {
    return httpsCallable(functions, "rewriteInZzzapVoice", { timeout: 120000 });
}

/// The name to send: what's typed, else nothing (or a stand-in on the old server).
function nameToSend() {
    return els.name.value.trim() || (MAKE_IT_SERVER_1218 ? "" : "New Coin");
}

/// Make It (Stacy, 12/18: "type a description and then it does the rest; I
/// approve it, or a button to redo any option"): names, words, pictures, a
/// color, and (once Zak deploys) how it's earned. Each part has its own redo.
async function makeIt() {
    const draft = els.meaning.value.trim();
    const status = $("coin-make-status");
    if (!draft) { status.textContent = "Describe the coin first."; return; }
    els.say.disabled = true;
    els.say.textContent = "Making…";
    $("coin-made").hidden = false;
    chosen = null;
    artOptions = [];
    artPicked = -1;
    renderArt();
    const ok = await makeWords({ names: true, words: true });
    if (ok) {
        status.textContent = MAKE_IT_SERVER_1218 ? "Drawing pictures and picking a rule…" : "Drawing pictures…";
        await Promise.all([makeArt(), MAKE_IT_SERVER_1218 ? suggestRule() : null]);
        if (!status.textContent.includes("didn't")) status.textContent = "Look it over. Change anything, or tap a button to try that part again.";
    }
    els.say.disabled = false;
    renderVersions();
    renderPreview();
    renderButtons();
}

/// Names and/or words. Coins never ask a question (Stacy, 12/18), and the
/// server drops any version over its limits, so ask again until there are 3.
async function makeWords({ names, words }) {
    const draft = els.meaning.value.trim();
    const status = $("coin-make-status");
    if (!draft) { status.textContent = "Describe the coin first."; return false; }
    status.textContent = words ? "Writing names and words…" : "Thinking of names…";
    const name = nameToSend();
    const noQuestion = o => ![o.earnedLine, o.howToLine, o.homeCardWords].some(w => (w || "").includes("?"));
    const got = [];
    const ideas = [];
    try {
        for (let tries = 0; tries < 3; tries++) {
            const { data } = await voiceCall()({ kind: "coin", ...(name ? { name } : {}), draft });
            got.push(...(data.options || []).filter(noQuestion));
            ideas.push(...(data.names || []));
            if (!words || got.length >= 3) break;
        }
    } catch (err) {
        status.textContent = serverNotReady(err) ? "Make It isn't switched on yet." : err.message || "Couldn't write it. Try again.";
        return false;
    }
    if (names) {
        const seen = new Set(["new coin", els.name.value.trim().toLowerCase()]);
        nameIdeas = ideas.filter(n => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase())).slice(0, 3);
        renderNames();
    }
    if (words) {
        versions = got.slice(0, 3);
        chosen = null;
        writtenFor = meaningKey();
        renderVersions();
        if (!versions.length) els.versions.replaceChildren(el("p", "status-message error", "Couldn't get words that fit. Tap Rewrite."));
    }
    status.textContent = "";
    return true;
}

async function makeArt() {
    const draft = els.meaning.value.trim();
    const status = $("coin-make-status");
    if (!draft) { status.textContent = "Describe the coin first."; return; }
    const btn = $("coin-redo-art");
    btn.disabled = true;
    try {
        const name = els.name.value.trim() || nameIdeas[0] || nameToSend();
        const { data } = await voiceCall()({ kind: "coinArt", ...(name ? { name } : {}), draft });
        artOptions = data.pictures || [];
        artPicked = -1;
        const match = PALETTE.find(([, hex]) => hex.toLowerCase() === String(data.color || "").toLowerCase());
        if (match && !editing.color) { editing.color = match[1]; renderPalette(); renderPreview(); }
        renderArt();
    } catch (err) {
        status.textContent = `The pictures didn't come through (${err.message || "try again"}). Tap Redraw, or upload one under Look.`;
    } finally {
        btn.disabled = false;
    }
}

/// How it's earned, suggested from the description (Zak's list MS): the rule
/// and its settings, level steps or metal, and a color. Fills the form; every
/// field stays editable.
async function suggestRule() {
    const draft = els.meaning.value.trim();
    const why = $("coin-rule-why");
    if (!draft) return;
    const btn = $("coin-redo-rule");
    btn.disabled = true;
    why.textContent = "Picking a rule…";
    try {
        const name = els.name.value.trim();
        const { data } = await voiceCall()({ kind: "coinSuggest", ...(name ? { name } : {}), draft });
        const rule = data.rule;
        // A one-time date range comes back as dates; save them as this
        // computer's day bounds, like the date pickers do.
        const w = rule?.settings?.special?.dateWindow?.window;
        if (w?.type === "range") {
            rule.settings.special.dateWindow.window = { type: "range",
                fromMs: fromLocalInput(w.fromDate, false), toMs: fromLocalInput(w.toDate, true) };
        }
        editing.rule = rule;
        if (data.levelSteps) editing.levelSteps = data.levelSteps;
        if (data.metric) editing.metric = data.metric;
        if (data.metal) editing.metal = data.metal;
        if (data.color) { editing.color = data.color; renderPalette(); }
        els.rule.value = rule.type;
        renderRuleSettings();
        why.textContent = data.why || "";
    } catch (err) {
        why.textContent = `Couldn't suggest a rule (${err.message || "try again"}). Pick one above.`;
    } finally {
        btn.disabled = false;
        $("coin-rule-suggest-row").hidden = false;
        renderButtons();
    }
}

/// The name ideas; tapping one fills the name (still editable).
function renderNames() {
    const box = $("coin-names");
    const current = els.name.value.trim();
    box.replaceChildren(...nameIdeas.map(name => button(name, `coin-level${name === current ? " picked" : ""}`, () => {
        els.name.value = name;
        $("coin-edit-title").textContent = name;
        renderNames();
        renderPreview();
        renderButtons();
    })));
}

/// The drawn pictures; picking one uploads it as the coin's picture.
function renderArt() {
    const box = $("coin-art");
    if (!artOptions.length) {
        box.replaceChildren(...(editing.imagePath ? [el("p", "surge-muted", "Its picture is set (see the coin). Make It draws new ones.")] : []));
        return;
    }
    box.replaceChildren(...artOptions.map((svg, i) => {
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        const pick = el("button", `coin-art-pick${i === artPicked ? " picked" : ""}`);
        pick.type = "button";
        const img = el("img");
        img.src = url;
        img.alt = `Picture ${i + 1}`;
        pick.append(img);
        pick.addEventListener("click", () => pickArt(i, svg, url));
        return pick;
    }));
}

async function pickArt(i, svg, url) {
    const status = $("coin-make-status");
    artPicked = i;
    renderArt();
    status.textContent = "Saving the picture…";
    try {
        const base = editing.id || (els.name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "coin");
        const path = `coinImages/${base}-${Date.now()}.svg`;
        await uploadBytes(ref(storage, path), new Blob([svg], { type: "image/svg+xml" }), { contentType: "image/svg+xml" });
        pictureUrls.set(path, url);
        editing.imagePath = path;
        status.textContent = "Picture picked. Save to keep it.";
        renderPicture();
        renderPreview();
        renderButtons();
    } catch (err) {
        status.textContent = err.code === "storage/unauthorized" ? "Only admins can save pictures." : (err.message || "Didn't save the picture. Try again.");
    }
}

// ---------- The live coin ----------

function renderPreview() {
    const type = els.rule.value;
    const counts = kindForRule(type, type === "compose" ? { settings: { howOften: savedHowOften() } } : null) === "counting";
    const level = counts ? previewLevel : oneMetal({ metal: editing.metal, rule: readRule().rule });
    const name = els.name.value.trim() || "New Coin";
    const parts = [coinView({ color: editing.color, level, name, size: 170, flippable: true, picture: pictureUrls.get(editing.imagePath) || null })];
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
    const line = chosen?.earnedLine || "Tap Make It and pick its words.";
    parts.push(el("div", "coin-preview-line", line));
    if (chosen?.howToLine) parts.push(el("div", "coin-preview-howto", `Before: ${chosen.howToLine}`));
    els.preview.replaceChildren(...parts);
}

// ---------- Save, Retire ----------

/// Why Save is off, or null when it's ready.
function notReady() {
    if (!els.name.value.trim()) return "Pick or type a name.";
    if (!editing.color) return "Pick its color.";
    if (!chosen) return "Tap Make It and pick its words.";
    if (writtenFor !== meaningKey()) return "The description changed. Tap Make It again and pick one.";
    const rule = readRule();
    if (rule.error) return rule.error;
    if (kindForRule(rule.rule.type, rule.rule) === "counting") {
        const steps = readSteps();
        if (steps.error) return steps.error;
    }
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
        side: "voting", // set from the rule below
        liveFrom: fromLocalInput(els.from.value, false),
        liveTo: fromLocalInput(els.to.value, true),
        retired: editing.retired === true,
        audience,
        rule: readRule().rule,
        // Keep what this page doesn't edit yet, so a save never wipes it.
        numbered: $("coin-numbered") ? $("coin-numbered").checked : editing.numbered === true,
        engravesName: $("coin-engraves") ? $("coin-engraves").checked : editing.engravesName === true,
        numberMode: document.querySelector('input[name="coin-number-mode"]:checked')?.value || editing.numberMode || "sequence",
        sharedNumber: $("coin-shared-number") ? Math.max(1, Math.floor(Number($("coin-shared-number").value)) || 1) : (editing.sharedNumber || 1),
    };
    def.side = sideFor(def.rule);
    const kind = kindForRule(def.rule.type, def.rule);
    def.kind = kind;
    if (kind === "given") { def.hidden = false; def.liveFrom = null; def.liveTo = null; }
    if (kind === "counting") {
        def.metric = METRICS[def.rule.type] || editing.metric || "";
        def.levelSteps = readSteps().steps;
    } else {
        def.metal = isSpecialDay(def.rule) ? "gunmetal" : (RIMS[editing.metal] && editing.metal !== "gunmetal" ? editing.metal : "bronze");
    }
    Object.assign(def, overrides);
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
        renderGive();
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

// ---------- Picture ----------

/// Upload a picture (SVG or PNG, square, drawn white on clear so the coin's
/// color shows through, like the starter set in coins/). Saved with the coin.
function renderPicture() {
    const box = $("coin-picture");
    const input = el("input");
    input.type = "file";
    input.accept = "image/svg+xml,image/png";
    input.hidden = true;
    const status = el("span", "surge-muted");
    const pick = button(editing.imagePath ? "Change Picture" : "Upload Picture", "btn-secondary", () => input.click());
    const parts = [input, pick];
    if (editing.imagePath) {
        parts.push(button("Use the Bolt", "btn-secondary", () => {
            editing.imagePath = "";
            renderPicture();
            renderPreview();
            renderButtons();
        }));
    }
    parts.push(status);
    input.addEventListener("change", async () => {
        const file = input.files?.[0];
        if (!file) return;
        if (!/^image\/(svg\+xml|png)$/.test(file.type)) { status.textContent = "SVG or PNG only."; return; }
        if (file.size > 500 * 1024) { status.textContent = "Keep it under 500 KB."; return; }
        status.textContent = "Uploading…";
        pick.disabled = true;
        try {
            const ext = file.type === "image/png" ? "png" : "svg";
            const base = (editing.id || els.name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "coin");
            const path = `coinImages/${base}-${Date.now()}.${ext}`;
            await uploadBytes(ref(storage, path), file, { contentType: file.type });
            await pictureUrl(path);
            editing.imagePath = path;
            renderPicture();
            $("coin-picture").querySelector("span").textContent = "Uploaded. Save to keep it.";
            renderPreview();
            renderButtons();
        } catch (err) {
            status.textContent = err.code === "storage/unauthorized" ? "Only admins can upload pictures." : (err.message || "Didn't upload. Try again.");
            pick.disabled = false;
        }
    });
    const row = el("div", "coin-picture-row");
    row.append(...parts);
    box.replaceChildren(row);
    // An existing picture loads into the preview once its URL is known.
    if (editing.imagePath && !pictureUrls.has(editing.imagePath)) pictureUrl(editing.imagePath).then(renderPreview);
}

// ---------- Give, Take Back ----------

/// Who a Give or Take Back goes to: all beta testers and/or picked people.
let givePicked = new Map(); // uid -> name

/// Shown under Save for a saved given coin (Day One, Founder). Owner only on
/// the server (giveBadge / takeBackBadge). Each asks first with the head count.
function renderGive() {
    const box = $("coin-give");
    givePicked = new Map();
    if (!editing?.id || kindOf(editing) !== "given") { box.replaceChildren(); return; }
    const parts = [el("h3", "surge-h3", "Give")];
    const beta = el("label", "coin-check");
    const betaBox = el("input");
    betaBox.type = "checkbox";
    betaBox.id = "coin-give-beta";
    beta.append(betaBox, document.createTextNode(" All beta testers"));
    const search = el("input");
    search.type = "text";
    search.placeholder = "Add people by name";
    const results = el("div");
    const chips = el("div", "coin-give-chips");
    const renderChips = () => chips.replaceChildren(...[...givePicked].map(([uid, name]) => {
        const chip = el("span", "surge-chip", name);
        chip.append(button("✕", "note-chip-x", () => { givePicked.delete(uid); renderChips(); }));
        return chip;
    }));
    let timer = null;
    search.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
            const text = search.value.trim().toLowerCase();
            if (text.length < 2) { results.replaceChildren(); return; }
            // Same prefix search as Notes (discoverable accounts only).
            const snap = await getDocs(query(collection(db, "users"),
                where("discoverable", "==", true),
                where("displayNameLower", ">=", text),
                where("displayNameLower", "<=", text + "\uf8ff"),
                limit(8)));
            results.replaceChildren(...snap.docs.filter(d => !givePicked.has(d.id)).map(d => {
                const u = d.data();
                const row = el("div", "surge-row");
                const info = el("div", "surge-info");
                info.append(el("div", "surge-name", u.displayName || "Unnamed"));
                if (u.realName) info.append(el("div", "surge-meta", u.realName));
                row.append(info, button("Add", "btn-secondary", () => {
                    givePicked.set(d.id, u.displayName || "Unnamed");
                    search.value = "";
                    results.replaceChildren();
                    renderChips();
                }));
                return row;
            }));
        }, 300);
    });
    const field = el("div", "form-row");
    field.append(search);
    const status = el("div", "status-message");
    status.id = "coin-give-status";
    const row = el("div", "send-row note-buttons");
    row.append(button("Take Back", "btn-secondary", () => giveOrTake("take")),
        button("Give", "btn-primary", () => giveOrTake("give")));
    parts.push(beta, field, results, chips, row, status);
    box.replaceChildren(...parts);
}

async function giveOrTake(which) {
    const status = $("coin-give-status");
    const payload = { badgeId: editing.id };
    if ($("coin-give-beta").checked) payload.audience = "betaTesters";
    if (givePicked.size) payload.uids = [...givePicked.keys()];
    if (!payload.audience && !payload.uids) {
        status.className = "status-message error";
        status.textContent = "Pick All beta testers or add people.";
        return;
    }
    const fn = httpsCallable(functions, which === "give" ? "giveBadge" : "takeBackBadge", { timeout: 120000 });
    status.className = "status-message";
    status.textContent = "Counting…";
    try {
        const { data: check } = await fn({ ...payload, dryRun: true });
        const n = check.count || 0;
        const ask = which === "give"
            ? `Give ${editing.name} to ${n} ${n === 1 ? "person" : "people"}? Anyone who already has it is skipped.`
            : `Take ${editing.name} back from ${n} ${n === 1 ? "person" : "people"}? Their number isn't reused.`;
        if (!confirm(ask)) { status.textContent = ""; return; }
        status.textContent = which === "give" ? "Giving…" : "Taking back…";
        const { data } = await fn(payload);
        status.className = "status-message success";
        status.textContent = which === "give"
            ? `Given to ${data.given} of ${data.count}${data.count - data.given ? ` (${data.count - data.given} already had it or can't get coins)` : ""}.`
            : `Taken back from ${data.removed} of ${data.count}.`;
    } catch (err) {
        status.className = "status-message error";
        status.textContent = serverNotReady(err) ? "Give isn't switched on yet." : err.message || "Didn't work. Try again.";
    }
}

// ---------- Add Starter Coins ----------

/// Adds every starter coin not on the list yet (Just Me), and fixes the ones
/// already added: level-up coins saved before levels existed get their kind
/// and steps, and any starter with no picture gets its drawn one (coins/,
/// copied to admin/coin-pictures). Words, colors and who sees it are kept.
/// Safe to press again.
async function addStarters() {
    const status = $("coins-status");
    const byId = new Map(coins.map(c => [c.id, c]));
    const toAdd = STARTERS.filter(s => !byId.has(s.id));
    const toFix = STARTERS.filter(s => {
        const c = byId.get(s.id);
        if (!c) return false;
        const counting = kindForRule(s.rule.type, s.rule) === "counting";
        const levelsWrong = counting && (c.kind !== "counting" || !(Array.isArray(c.levelSteps) && c.levelSteps.length === 3));
        return levelsWrong || !c.imagePath;
    });
    if (!toAdd.length && !toFix.length) {
        status.className = "status-message";
        status.textContent = "Every starter coin is on the list, with its levels and picture.";
        return;
    }
    const ask = [toAdd.length ? `add ${toAdd.length} (Just Me)` : "", toFix.length ? `fix ${toFix.length} already added (levels, pictures)` : ""]
        .filter(Boolean).join(" and ");
    if (!confirm(`Starter coins: ${ask}? Words, colors and who sees them stay as they are.`)) return;
    const btn = $("coins-starters");
    btn.disabled = true;
    status.className = "status-message";
    const failed = [];
    const all = [...toAdd, ...toFix];
    for (const [i, starter] of all.entries()) {
        const saved = byId.get(starter.id);
        status.textContent = `${saved ? "Fixing" : "Adding"} ${starter.name} (${i + 1} of ${all.length})…`;
        try {
            let imagePath = saved?.imagePath || "";
            if (!imagePath) imagePath = await uploadStarterPicture(starter.id);
            const counting = kindForRule(starter.rule.type, starter.rule) === "counting";
            const base = saved ? {
                name: saved.name, earnedLine: saved.earnedLine || "", howToLine: saved.howToLine || "",
                homeCardWords: saved.homeCardWords || "", color: saved.color || starter.color,
                hidden: saved.hidden === true, side: saved.side || starter.side,
                liveFrom: saved.liveFrom ?? null, liveTo: saved.liveTo ?? null, retired: saved.retired === true,
                audience: saved.audience || `justMe:${auth.currentUser?.uid}`, rule: saved.rule || starter.rule,
                numbered: saved.numbered === true, numberMode: saved.numberMode || "sequence",
                sharedNumber: saved.sharedNumber || 1, engravesName: saved.engravesName === true,
            } : {
                name: starter.name, earnedLine: starter.earnedLine, howToLine: starter.howToLine,
                homeCardWords: "", color: starter.color, hidden: false, side: starter.side,
                liveFrom: null, liveTo: null, retired: false, audience: `justMe:${auth.currentUser?.uid}`,
                rule: starter.rule, numbered: starter.numbered === true, numberMode: starter.numberMode || "sequence",
                sharedNumber: starter.sharedNumber || 1, engravesName: starter.engravesName === true,
            };
            const levels = counting
                ? { kind: "counting", metric: starter.metric || METRICS[starter.rule.type],
                    levelSteps: (Array.isArray(saved?.levelSteps) && saved.levelSteps.length === 3) ? saved.levelSteps : (PLANNED_STEPS[starter.id]?.steps || [1, 10, 25]) }
                : { kind: kindForRule(starter.rule.type, starter.rule), metal: saved?.metal || starter.metal || "bronze" };
            await httpsCallable(functions, "saveBadge")({ id: starter.id, ...base, imagePath, ...levels });
        } catch (err) {
            failed.push(`${starter.name} (${err.message || "didn't save"})`);
        }
    }
    btn.disabled = false;
    await loadCoins();
    const done = all.length - failed.length;
    const parts = [`Done: ${done} of ${all.length}.`];
    if (failed.length) parts.push(`Didn't save: ${failed.join("; ")}.`);
    status.className = `status-message ${failed.length ? "error" : "success"}`;
    status.textContent = parts.join(" ");
}

/// Uploads a starter's drawn picture and returns its Storage path ("" if none).
async function uploadStarterPicture(id) {
    const res = await fetch(`coin-pictures/${id}.svg`);
    if (!res.ok) return "";
    const blob = await res.blob();
    const path = `coinImages/${id}-${Date.now()}.svg`;
    await uploadBytes(ref(storage, path), blob, { contentType: "image/svg+xml" });
    return path;
}

// ---------- Wire up ----------

function wire() {
    els.name = $("coin-name");
    els.meaning = $("coin-meaning");
    els.say = $("coin-say-btn");
    els.versions = $("coin-say-results");
    els.palette = $("coin-palette");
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

    els.name.addEventListener("input", () => { renderNames(); renderPreview(); renderButtons(); });
    els.meaning.addEventListener("input", renderButtons);
    els.say.addEventListener("click", makeIt);
    $("coin-redo-names").addEventListener("click", () => makeWords({ names: true, words: false }));
    $("coin-redo-words").addEventListener("click", () => makeWords({ names: false, words: true }).then(() => { renderPreview(); renderButtons(); }));
    $("coin-redo-art").addEventListener("click", makeArt);
    $("coin-redo-rule").addEventListener("click", suggestRule);
    els.rule.addEventListener("change", renderRuleSettings);
    [els.hidden, els.from, els.to, ...els.audience].forEach(input => input.addEventListener("change", renderButtons));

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
