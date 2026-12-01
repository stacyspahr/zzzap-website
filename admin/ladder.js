// Admin console → Ladder: results only (Stacy 2026-11-27, frozen from 1.2.1).
// The notes ladder's steps, words, yellow words and pacing are built into the
// app (NotesLadder.swift); changing them is an app update. This page shows how
// it's going: counts only, never who.
//
// One admin-only function (functions/index.js, helpers in functions/ladder.js):
//   getLadder()    the frozen ladder + totals
// saveLadder still exists for builds before 1.2.1 (they read config/ladder),
// but nothing here calls it.

import { getApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-functions.js";

const app = getApp();
const functions = getFunctions(app);
const $ = id => document.getElementById(id);

// What counts as doing it. Done before the card ever shows = skipped.
const DONE_WHEN = {
    sentZzzap: "Sends a zzzap",
    sentStorm: "Sends a Storm",
    sentPhoto: "Sends a photo zzzap",
    madeCircle: "Makes a circle",
    lockScreenVote: "Votes from the Lock Screen",
    postedComment: "Says how a zzzap turned out",
    textedSomeone: "Texts a zzzap to someone not on Zzzap",
    textedInCircle: "Adds someone not on Zzzap to a circle",
    tappedButton: "Taps the button",
};

const PACING_WORDS = [
    ["quietFirstDays", "days with no card after signing up"],
    ["opensBetweenSteps", "app opens between steps"],
    ["daysBetweenSteps", "days between steps"],
    ["visitsBeforeClose", "visits before a card closes on its own"],
    ["opensAfterClose", "app opens before a closed card comes back"],
    ["closesBeforeMovingOn", "closes before moving on"],
];

let saved = null;     // what getLadder returned
let steps = [];       // the frozen steps: { id, doneWhen, title, body, label, highlight }
let pacing = {};
let totals = null;
let loading = false;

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

function show(name) {
    document.querySelectorAll(".ladder-view").forEach(v => { v.hidden = v.dataset.ladderView !== name; });
    window.scrollTo({ top: 0 });
}

// ---------- Loading ----------

async function load() {
    if (loading) return;
    loading = true;
    $("ladder-summary").replaceChildren(el("p", "surge-muted", "Loading…"));
    $("ladder-steps").replaceChildren();
    try {
        const { data } = await httpsCallable(functions, "getLadder", { timeout: 120000 })();
        saved = data;
        totals = data.totals;
        pacing = { ...data.ladder.pacing };
        steps = data.ladder.steps.map(s => ({
            id: s.id,
            doneWhen: s.doneWhen,
            title: s.title,
            body: s.body,
            label: s.button?.label || "",
            highlight: s.highlight || "",
        }));
        renderList();
    } catch (err) {
        $("ladder-summary").replaceChildren(el("p", "status-message error", err.message || "Couldn't load the ladder."));
    } finally {
        loading = false;
    }
}

// ---------- The list ----------

function pct(part, whole) {
    return whole ? `${Math.round((100 * part) / whole)}%` : "–";
}

// What each number means, opened by tapping its box or its column header
// (same Info dialog as the Numbers tab). Functions, so the pacing numbers
// in the words are the saved ones.
const INFO = {
    "On the ladder": () => [
        ["What it is", "How many people have a ladder record: their app saved one the first time they landed on Home."],
        ["Left out", "Anyone on an app older than 1.1.4, guests, and people who haven't opened the app since updating. Until 1.1.4 is out, that's everyone but TestFlight."],
    ],
    "Card up now": () => [
        ["What it is", "People with a ladder card on Home as of their last app open. On a step, just the people on that step."],
        ["Good to know", "A From Zzzap note or the people card goes first, so some of these are waiting behind one."],
    ],
    "Finished": () => [
        ["What it is", "People who did every step, or moved past it."],
    ],
    "Turned it off": () => [
        ["What it is", "People who turned off Tips on Home in Me. They get no ladder cards."],
    ],
    "Sent this week, finished": () => [
        ["What it is", "Of the people who finished the ladder, the share who sent a zzzap to a real person in the last 7 days."],
        ["Good to know", "Compare it with the box next to it. A gap doesn't prove the ladder did it: people who already send a lot finish fast because their steps get skipped."],
    ],
    "Sent this week, still going": () => [
        ["What it is", "Of the people still on the ladder, the share who sent a zzzap to a real person in the last 7 days."],
        ["Left out", "Sends to themselves, the demo crew or Zzzap Official, and cancelled zzzaps."],
    ],
    "Step": () => [
        ["What it is", "The card's title and what counts as doing it. Tap a row to see the card and its numbers bigger."],
        ["Good to know", "The steps and words are built into the app from 1.2.1. Changing them is an app update."],
    ],
    "Shown": () => [
        ["What it is", "People who've had this card on Home at least once."],
    ],
    "Views": () => [
        ["What it is", "Every time a card was on Home, added up for everyone. One person can count more than once."],
        ["Good to know", "Only one view per app open. Views divided by Shown is how many opens it usually stays up."],
    ],
    "Tapped the button": () => [
        ["What it is", "Taps on the card's button, added up for everyone."],
        ["Good to know", "Tapping the button closes the card, even if they then don't do it. Unless the step is done when they tap the button, it can come back later."],
    ],
    "Tapped ✕": () => [
        ["What it is", "Taps on the card's ✕, added up for everyone."],
        ["Good to know", `After a ✕ the card comes back after ${pacing.opensAfterClose} app opens.`],
    ],
    "Closed on its own": () => [
        ["What it is", `Times the card went away by itself after ${pacing.visitsBeforeClose} visits without them doing it.`],
        ["Good to know", "It counts like a ✕, so it can come back once."],
    ],
    "Did it after the card": () => [
        ["What it is", "People who did the step after its card first showed. It counts if they did it later, or without tapping the card."],
        ["Good to know", "The Lock Screen step: votes from the Lock Screen weren't recorded before 11/15, so a few of these already knew how. The box also shows the usual number of days from the card to doing it."],
    ],
    "Already knew it": () => [
        ["What it is", "People who did the step before its card ever showed, so it was skipped for them."],
    ],
    "Gave up": () => [
        ["What it is", `People who closed the card ${pacing.closesBeforeMovingOn} times without doing it, so the ladder moved on to the next step.`],
        ["Good to know", "A high number means the card isn't landing. New words or a different spot would be an app update."],
    ],
};

// Column headers → the INFO entry that explains them.
const HEADER_INFO = {
    "Step": "Step", "Shown": "Shown", "Views": "Views", "Button": "Tapped the button", "✕": "Tapped ✕",
    "Timed out": "Closed on its own", "Did it": "Did it after the card", "Knew it": "Already knew it",
    "Gave up": "Gave up", "Now": "Card up now",
};

function showInfo(key) {
    $("ladder-info-title").textContent = key;
    $("ladder-info-body").replaceChildren(...(INFO[key]?.() || []).map(([heading, text]) => {
        const section = el("div", "stat-info-section");
        section.append(el("h4", "", heading), el("p", "", text));
        return section;
    }));
    $("ladder-info").showModal();
}
$("ladder-info-close").addEventListener("click", () => $("ladder-info").close());

// The whole box is a button that opens its explanation.
function statBox(title, value, detail) {
    const box = el("button", "stat-box");
    box.type = "button";
    const head = el("div", "stat-head");
    head.append(el("div", "stat-title", title), el("span", "stat-info", "Info"));
    box.append(head, el("div", "stat-value", String(value)));
    if (detail) box.append(el("div", "stat-detail", detail));
    box.addEventListener("click", () => showInfo(title));
    return box;
}

function renderSummary() {
    const t = totals;
    const grid = el("div", "stats-grid");
    const f = t.sentLastWeek.finished;
    const o = t.sentLastWeek.onLadder;
    grid.append(
        statBox("On the ladder", t.people),
        statBox("Card up now", t.onSomethingNow),
        statBox("Finished", t.finished),
        statBox("Turned it off", t.off),
        statBox("Sent this week, finished", pct(f.sent, f.people), `${f.sent} of ${f.people}`),
        statBox("Sent this week, still going", pct(o.sent, o.people), `${o.sent} of ${o.people}`),
    );
    $("ladder-summary").replaceChildren(grid);
}

function statsFor(id) {
    return totals?.steps.find(s => s.id === id) || null;
}

function renderList() {
    renderSummary();
    const table = el("table", "ladder-table");
    const head = el("tr");
    ["", "Step", "Shown", "Views", "Button", "✕", "Timed out", "Did it", "Knew it", "Gave up", "Now"].forEach(h => {
        const th = el("th");
        if (h) th.append(button(h, "ladder-th", () => showInfo(HEADER_INFO[h])));
        head.append(th);
    });
    table.append(head);

    steps.forEach((step, i) => {
        const s = statsFor(step.id);
        const row = el("tr", "ladder-row");
        row.tabIndex = 0;
        row.addEventListener("click", () => openStep(i));
        row.addEventListener("keydown", e => { if (e.key === "Enter") openStep(i); });
        const name = el("td", "ladder-name");
        name.append(el("div", "", step.title));
        name.append(el("div", "surge-muted", DONE_WHEN[step.doneWhen] || ""));
        row.append(el("td", "ladder-num", String(i === 0 ? 1 : i + 2)), name);
        const nums = s ? [s.shown, s.views, s.taps, s.xs, s.timeouts, s.didIt, s.alreadyKnew, s.gaveUp, s.onItNow] : Array(9).fill("–");
        nums.forEach(n => row.append(el("td", "ladder-count", String(n))));
        table.append(row);

        // The people card always sits second: it's its own card in the app.
        if (i === 0) {
            const people = el("tr", "ladder-row fixed");
            const cell = el("td", "ladder-name");
            cell.colSpan = 10;
            cell.append(el("div", "", "1 of 3 people connected"), el("div", "surge-muted", "People card · until 3 people are connected"));
            people.append(el("td", "ladder-num", "2"), cell);
            table.append(people);
        }
    });
    const wrap = el("div", "ladder-table-wrap");
    wrap.append(table);
    $("ladder-steps").replaceChildren(wrap);
    $("ladder-pacing").textContent = PACING_WORDS
        .map(([key, words]) => `${pacing[key]} ${words}`).join(" · ");
}

$("ladder-refresh").addEventListener("click", () => load());

// ---------- One step (read only) ----------

function openStep(i) {
    renderStep(i);
    show("step");
}

$("ladder-step-close").addEventListener("click", () => show("list"));

function renderStep(i) {
    const step = steps[i];
    $("ladder-step-title").textContent = `Step ${i < 1 ? 1 : i + 2}`;
    const s = statsFor(step.id);
    const numbers = el("div", "card surge-panel-card");
    numbers.append(el("p", "surge-muted", `Done when someone ${(DONE_WHEN[step.doneWhen] || "").toLowerCase()}. Already did it: skipped.`));
    if (s && s.shown + s.alreadyKnew > 0) {
        const grid = el("div", "stats-grid");
        grid.append(
            statBox("Shown", s.shown, `${s.views} views`),
            statBox("Did it after the card", s.didIt, s.medianDaysToDone == null ? "" : `Usually ${Math.round(s.medianDaysToDone * 10) / 10} days after it showed`),
            statBox("Already knew it", s.alreadyKnew, "Skipped"),
            statBox("Tapped the button", s.taps),
            statBox("Tapped ✕", s.xs),
            statBox("Closed on its own", s.timeouts),
            statBox("Gave up", s.gaveUp),
            statBox("Card up now", s.onItNow),
        );
        numbers.append(grid);
    } else {
        numbers.append(el("p", "surge-muted", "Nobody has seen this one yet."));
    }
    const left = el("div");
    left.append(numbers);
    const grid = el("div", "notes-grid");
    grid.append(left, previewCard(step));
    $("ladder-step").replaceChildren(grid);
}

// What it looks like on Home: the app's Zzzap Official card (ZzzapNoteCard).
let previewEls = null;

function previewCard(step) {
    const card = el("div", "card ladder-preview-card");
    card.append(el("h2", "", "Preview"));
    const phone = el("div", "note-phone");
    const note = el("div", "ladder-note");
    const top = el("div", "ladder-note-top");
    const avatar = el("img", "ladder-note-avatar");
    avatar.src = "zzzap-bolts.svg";
    avatar.alt = "";
    top.append(avatar, el("span", "", "Zzzap Official"));
    const title = el("div", "ladder-note-title");
    const body = el("div", "ladder-note-body");
    const btn = el("div", "ladder-note-button");
    note.append(el("span", "ladder-note-x", "✕"), top, title, body, btn);
    phone.append(el("div", "note-status-line", "All caught up."), note);
    card.append(phone);
    previewEls = { title, body, btn };
    showPreview(step);
    return card;
}

// The card's words, with its yellow word like the app (ZzzapNoteCard):
// in the title if it's there, else in the text.
function withYellow(node, text, phrase) {
    node.replaceChildren();
    const at = phrase ? text.toLowerCase().indexOf(phrase.toLowerCase()) : -1;
    if (at < 0) { node.textContent = text; return false; }
    const mark = el("span", "", text.slice(at, at + phrase.length));
    mark.style.color = "#FFD60A";
    node.append(text.slice(0, at), mark, text.slice(at + phrase.length));
    return true;
}

function showPreview(step) {
    if (!previewEls) return;
    const inTitle = withYellow(previewEls.title, step.title, step.highlight);
    withYellow(previewEls.body, step.body, inTitle ? "" : step.highlight);
    previewEls.btn.hidden = !step.label;
    previewEls.btn.textContent = step.label;
}

// ---------- Start ----------

const auth = getAuth(app);

// Loads the first time the tab opens (and again with Refresh).
function maybeLoad() {
    const panel = document.querySelector('.admin-panel[data-panel="ladder"]');
    if (panel && !panel.hidden && !saved && auth.currentUser) load();
}
document.querySelector('.admin-tab[data-tab="ladder"]').addEventListener("click", () => setTimeout(maybeLoad, 0));
onAuthStateChanged(auth, () => setTimeout(maybeLoad, 0));

