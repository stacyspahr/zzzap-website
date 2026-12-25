// Admin console → Zzzap Official → Notes (1.1.x, Stacy 2026-10-30).
// Write a "From Zzzap" note (a Home card, no push), pick who gets it,
// check who'll be skipped, then send, schedule, save a draft, or test.
//
// The Zzzap voice is required (Stacy, 2026-10-30): you type it plainly, Say It
// Like Zzzap writes 3 versions, and you pick one. The picked words can't be
// edited here, and the server only accepts a picked version's id.
//
// Everything goes through three admin-only server functions (Zak's half,
// spec: backend/OFFICIAL-NOTES-SPEC.md in the app repo):
//   previewOfficialNote({ audience })          who would get it, who's skipped
//   saveOfficialNote({ noteId?, voiceVersionId, buttonAction, ..., action })
//                                               draft / schedule / send / test
//   deleteOfficialNote({ noteId })             delete a draft, cancel a scheduled one
// Until they're deployed, the screen shows sample numbers and says so.

import { getApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import {
    getFirestore, collection, query, where, orderBy, limit, getDocs, getDoc, doc, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-functions.js";
import { loadVoice, renderVoice } from "./voice-view.js";

const app = getApp();
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app);

const $ = id => document.getElementById(id);
const els = {
    form: $("note-form"),
    draft: $("note-draft"),
    action: $("note-action"),
    linkRow: $("note-link-row"),
    link: $("note-link"),
    peopleRow: $("note-people-row"),
    search: $("note-people-search"),
    results: $("note-people-results"),
    chips: $("note-people-chips"),
    scheduleToggle: $("note-schedule-toggle"),
    scheduleRow: $("note-schedule-row"),
    sendAt: $("note-send-at"),
    check: $("note-check"),
    checkBtn: $("note-check-btn"),
    testBtn: $("note-test-btn"),
    draftBtn: $("note-draft-btn"),
    sendBtn: $("note-send-btn"),
    status: $("note-status"),
    drafts: $("note-drafts"),
    live: $("note-live"),
    sent: $("note-sent"),
    earlierCount: $("note-earlier-count"),
    listStatus: $("note-list-status"),
    composeTitle: $("note-compose-title"),
    views: [...document.querySelectorAll(".reach-view")],
    previewTitle: $("note-preview-title"),
    previewBody: $("note-preview-body"),
    previewButton: $("note-preview-button"),
    yellow: $("note-yellow"),
    yellowRow: $("note-yellow-row"),
};

const ACTION_NAMES = {
    "tab:home": "Home tab", "tab:zzzaps": "Zzzaps tab", "tab:create": "New tab",
    "tab:people": "People tab", "tab:me": "Me tab",
    // Opens their Mail app straight to a General Feedback email to support@
    // (no "What can we help with?" menu), with the usual no-Mail fallback.
    "screen:feedback": "a feedback email to us",
};

let picked = new Map();       // uid -> name, for "Everyone except" / "Only"
let versions = [];            // the last 3 from Say It Like Zzzap: { id, title, body, button }
let chosen = null;            // the picked version (its words are locked)
let writtenFor = null;        // the draft + button the versions were written for
let editingNoteId = null;     // set while editing a draft or scheduled note
let checkedFingerprint = null; // the payload the last check was for
let checkedCount = 0;
let unsubNotes = null;
const nameCache = new Map();

// ---------- Small helpers (text only, never HTML from data) ----------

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

function setStatus(message, kind = "") {
    els.status.textContent = message;
    els.status.className = `status-message ${kind}`;
}

function serverNotReady(err) {
    return err && (err.code === "functions/not-found" || err.code === "not-found");
}

const LIVE_MS = 7 * 24 * 60 * 60 * 1000;
const WAITING = "This works once Zak's server piece is in (backend/OFFICIAL-NOTES-SPEC.md).";

function audienceMode() {
    return els.form.querySelector('input[name="note-audience"]:checked').value;
}

function formatWhen(date) {
    return date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

async function nameFor(uid) {
    if (!uid) return "Unknown";
    if (nameCache.has(uid)) return nameCache.get(uid);
    let name = "Unknown";
    try {
        const snap = await getDoc(doc(db, "users", uid));
        if (snap.exists()) name = snap.data().displayName || name;
    } catch { /* hidden or not readable */ }
    nameCache.set(uid, name);
    return name;
}

// ---------- Views: the list, writing a note, parked Official zzzaps ----------
// Reach People opens on the list (Stacy 11/14). New Note and Edit open the
// form as its own screen; ✕ goes back.

function showView(name) {
    els.views.forEach(v => { v.hidden = v.dataset.reachView !== name; });
    window.scrollTo({ top: 0 });
}

function setListStatus(message, kind = "") {
    els.listStatus.textContent = message;
    els.listStatus.className = `status-message ${kind}`;
}

function openComposer(title) {
    els.composeTitle.textContent = title;
    setListStatus("");
    showView("compose");
}

$("note-new-btn").addEventListener("click", () => {
    clearForm();
    setStatus("");
    openComposer("New Note");
});

$("note-close-btn").addEventListener("click", () => {
    const typed = els.draft.value.trim() || chosen;
    if (typed && !confirm("Close without saving? Save Draft keeps it.")) return;
    clearForm();
    setStatus("");
    showView("list");
});

$("reach-zzzaps-link").addEventListener("click", () => showView("zzzaps"));
$("reach-zzzaps-close").addEventListener("click", () => showView("list"));

// ---------- The note being written ----------

/// What gets sent to the server. Throws a plain message if something's missing.
/// The words are the chosen version's; only its id goes to the server.
function buildNote() {
    if (!chosen) throw new Error("Tap Say It Like Zzzap and pick a version first.");

    let buttonAction = null;
    const choice = els.action.value;
    if (choice === "link") {
        const url = els.link.value.trim();
        if (!/^https:\/\/\S+$/.test(url)) throw new Error("The link has to start with https://");
        buttonAction = { type: "link", url };
    } else if (choice) {
        const [type, value] = choice.split(":");
        buttonAction = type === "tab" ? { type, tab: value } : { type, screen: value };
    }

    const mode = audienceMode();
    const audience = mode === "everyone" ? { mode } : { mode, uids: [...picked.keys()] };
    if (mode === "only" && !audience.uids.length) throw new Error("Pick at least one person.");

    return { voiceVersionId: chosen.id, buttonAction, audience, highlight: !!yellowWord(), title: chosen.title };
}

/// Milliseconds since 1970 for a scheduled send, or null.
function sendAtMillis() {
    if (!els.scheduleToggle.checked) return null;
    const ms = new Date(els.sendAt.value).getTime();
    if (!els.sendAt.value || Number.isNaN(ms)) throw new Error("Pick when to send it.");
    if (ms < Date.now() + 60 * 1000) throw new Error("Pick a time in the future.");
    return ms;
}

function fingerprint() {
    try { return JSON.stringify([buildNote(), sendAtMillis()]); } catch { return null; }
}

// Any change means the check is stale, so Send turns off again.
function changed() {
    updateCounts();
    // New words or a different button means the versions no longer fit.
    if (writtenFor && writtenFor !== voiceInput()) clearVersions("You changed what it says or the button. Tap Say It Like Zzzap again.");
    updatePreview();
    if (checkedFingerprint && fingerprint() !== checkedFingerprint) {
        checkedFingerprint = null;
        els.check.className = "note-check";
        els.check.replaceChildren(el("p", "surge-muted", "Something changed. Check who gets it again."));
    }
    updateSendButton();
}

function updateSendButton() {
    els.testBtn.disabled = !chosen;
    els.draftBtn.disabled = !chosen;
    const ready = checkedFingerprint !== null && checkedFingerprint === fingerprint();
    els.sendBtn.disabled = !ready;
    const scheduled = els.scheduleToggle.checked;
    if (!ready) els.sendBtn.textContent = scheduled ? "Schedule" : "Send";
    else els.sendBtn.textContent = `${scheduled ? "Schedule for" : "Send to"} ${checkedCount} ${checkedCount === 1 ? "Person" : "People"}`;
}

function updateCounts() {
    document.querySelectorAll(".note-count").forEach(span => {
        const input = $(span.dataset.for);
        span.textContent = `${input.value.length}/${input.maxLength}`;
    });
}

// The yellow word or phrase (Stacy, 11/26): same rule as the app (ZzzapNotes.swift) and
// the server (zzzapVoice.js findWord): the first whole-word match, title
// first, then the text. Only one spot turns yellow.
function findWord(text, word) {
    const t = String(text || "").toLowerCase();
    const w = String(word || "").toLowerCase();
    if (!w) return -1;
    const isWordChar = c => c !== undefined && /[\p{L}\p{N}']/u.test(c);
    for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) {
        if (!isWordChar(t[i - 1]) && !isWordChar(t[i + w.length])) return i;
    }
    return -1;
}

/// Fills `node` with `text`, the marked word wrapped in a span when `word` is set.
function fillWithYellow(node, text, word) {
    const i = word ? findWord(text, word) : -1;
    if (i < 0) { node.textContent = text; return false; }
    node.replaceChildren(
        document.createTextNode(text.slice(0, i)),
        el("span", "note-yellow-word", text.slice(i, i + word.length)),
        document.createTextNode(text.slice(i + word.length)));
    return true;
}

/// Title and text with the yellow word in whichever comes first.
function fillTitleAndBody(titleNode, bodyNode, title, body, word) {
    const inTitle = fillWithYellow(titleNode, title, word);
    fillWithYellow(bodyNode, body, inTitle ? "" : word);
}

/// Like the app (Stacy, 12/25): a note you tap has no big button; its yellow
/// action words in the text are the tap. A note with nothing to tap has no
/// yellow; the title is emphasis enough.
function yellowWord() {
    return chosen?.highlight && els.action.value ? chosen.highlight : "";
}

function updatePreview() {
    els.yellowRow.classList.toggle("hidden", !chosen?.highlight || !els.action.value);
    if (chosen) fillTitleAndBody(els.previewTitle, els.previewBody, chosen.title, chosen.body, yellowWord());
    else {
        els.previewTitle.textContent = "Title";
        els.previewBody.textContent = "Pick a version to see it here.";
    }
    els.previewTitle.classList.toggle("note-placeholder", !chosen);
    els.previewBody.classList.toggle("note-placeholder", !chosen);
    // The yellow words are the tap, so the big button shows only if a note
    // has a button but no yellow words (older versions written before 12/25).
    els.previewButton.hidden = !els.action.value || !chosen || !!yellowWord();
    els.previewButton.textContent = chosen?.button || "Button";
}

function applyAction() {
    els.linkRow.classList.toggle("hidden", els.action.value !== "link");
}

function applyAudience() {
    els.peopleRow.classList.toggle("hidden", audienceMode() === "everyone");
}

els.form.addEventListener("input", changed);
els.form.addEventListener("change", changed);
els.action.addEventListener("change", () => { applyAction(); changed(); });
els.form.querySelectorAll('input[name="note-audience"]').forEach(r =>
    r.addEventListener("change", () => { applyAudience(); changed(); }));
els.scheduleToggle.addEventListener("change", () => {
    els.scheduleRow.classList.toggle("hidden", !els.scheduleToggle.checked);
    changed();
});

// ---------- Picking people ----------

function renderChips() {
    els.chips.replaceChildren(...[...picked].map(([uid, name]) => {
        const chip = el("span", "surge-chip", name);
        chip.append(button("✕", "note-chip-x", () => { picked.delete(uid); renderChips(); changed(); }));
        return chip;
    }));
}

let searchTimer = null;
els.search.addEventListener("input", (e) => {
    e.stopPropagation(); // typing a search isn't a change to the note
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 300);
});

async function runSearch() {
    const text = els.search.value.trim().toLowerCase();
    if (text.length < 2) { els.results.replaceChildren(); return; }
    // Same prefix search the app uses (discoverable accounts only).
    const snap = await getDocs(query(
        collection(db, "users"),
        where("discoverable", "==", true),
        where("displayNameLower", ">=", text),
        where("displayNameLower", "<=", text + "\uf8ff"),
        limit(8)
    ));
    const rows = snap.docs.filter(d => !picked.has(d.id)).map(d => {
        const u = d.data();
        const row = el("div", "surge-row");
        const info = el("div", "surge-info");
        info.append(el("div", "surge-name", u.displayName || "Unnamed"));
        if (u.realName) info.append(el("div", "surge-meta", u.realName));
        row.append(info, button("Add", "btn-secondary", () => {
            picked.set(d.id, u.displayName || "Unnamed");
            nameCache.set(d.id, u.displayName || "Unnamed");
            els.search.value = "";
            els.results.replaceChildren();
            renderChips();
            changed();
        }));
        return row;
    });
    els.results.replaceChildren(...(rows.length ? rows : [el("p", "surge-muted", "No match.")]));
}

// ---------- Check who gets it ----------

els.checkBtn.addEventListener("click", async () => {
    let note;
    try { note = buildNote(); sendAtMillis(); } catch (err) { setStatus(err.message, "error"); return; }
    setStatus("");
    els.checkBtn.disabled = true;
    els.check.className = "note-check";
    els.check.replaceChildren(el("p", "surge-muted", "Checking…"));
    try {
        const { data } = await httpsCallable(functions, "previewOfficialNote")({ audience: note.audience });
        showCheck(data);
        checkedCount = data.willGet;
        checkedFingerprint = data.willGet > 0 ? fingerprint() : null;
    } catch (err) {
        checkedFingerprint = null;
        if (serverNotReady(err)) await showSampleCheck(note.audience);
        else els.check.replaceChildren(el("p", "status-message error", `Couldn't check: ${err.message}`));
    } finally {
        els.checkBtn.disabled = false;
        updateSendButton();
    }
});

function showCheck(data) {
    const skipped = data.skippedCount ?? data.skipped.length;
    const line = el("p");
    line.append(el("strong", "", `${data.willGet} will get this.`));
    line.append(document.createTextNode(skipped
        ? ` ${skipped} skipped.`
        : ""));
    const parts = [line];
    if (data.skipped.length) {
        const more = el("details");
        more.append(el("summary", "", "Who's skipped"));
        more.append(el("p", "", data.skipped.map(s => s.name || "Unnamed").join(", ")
            + (skipped > data.skipped.length ? `, and ${skipped - data.skipped.length} more` : "")));
        parts.push(more);
    }
    if (!data.willGet) parts.push(el("p", "surge-muted", "Nobody to send to, so Send stays off."));
    els.check.className = `note-check${data.willGet ? " ready" : ""}`;
    els.check.replaceChildren(...parts);
}

// Before Zak's piece is in: a rough count so the screen can be tried out.
async function showSampleCheck(audience) {
    let total = 0;
    try {
        const snap = await getDoc(doc(db, "users", "zzzap_official"));
        total = (snap.data()?.followers || []).length;
    } catch { /* leave at 0 */ }
    let estimate = total;
    if (audience.mode === "only") estimate = audience.uids.length;
    if (audience.mode === "everyoneExcept") estimate = Math.max(0, total - audience.uids.length);
    els.check.className = "note-check";
    els.check.replaceChildren(
        el("p", "", `Sample: about ${estimate} would get this. The real count shows once Zak's piece is in.`),
        el("p", "surge-muted", "Send stays off until then."),
    );
}

// ---------- Send, schedule, draft, test ----------

async function save(action) {
    let note, sendAt = null;
    try {
        note = buildNote();
        if (action === "send") sendAt = sendAtMillis();
    } catch (err) { setStatus(err.message, "error"); return; }

    const scheduling = action === "send" && sendAt !== null;
    if (action === "send") {
        const who = `${checkedCount} ${checkedCount === 1 ? "person" : "people"}`;
        const ask = scheduling
            ? `Schedule "${note.title}" for ${formatWhen(new Date(sendAt))}? About ${who} (who gets it is checked again when it sends).`
            : `Send "${note.title}" to ${who} now? This can't be taken back.`;
        if (!confirm(ask)) return;
    }

    const buttons = [els.testBtn, els.draftBtn, els.sendBtn];
    buttons.forEach(b => { b.disabled = true; });
    setStatus(action === "draft" ? "Saving…" : "Sending…");
    try {
        const { title, ...payload } = note;
        const { data } = await httpsCallable(functions, "saveOfficialNote")({
            ...payload,
            noteId: editingNoteId,
            action: scheduling ? "schedule" : action,
            sendAt,
        });
        if (action === "draft") {
            editingNoteId = data.noteId;
            setStatus("Draft saved.", "success");
        } else if (action === "test") {
            setStatus("Sent to you. Open Zzzap to see it on Home.", "success");
        } else {
            setListStatus(scheduling
                ? `Scheduled for ${formatWhen(new Date(sendAt))}.`
                : `Sent to ${data.delivered}. ${data.skipped ? `${data.skipped} skipped.` : ""}`, "success");
            clearForm();
            setStatus("");
            showView("list");
        }
    } catch (err) {
        // The website login isn't the app login, so a test needs the
        // admin's app account linked on their admins doc (appUid).
        const notLinked = action === "test" && err.code === "functions/failed-precondition";
        setStatus(serverNotReady(err) ? WAITING
            : notLinked ? "Your app account isn't linked yet. Ask Zak to add it."
            : `Couldn't ${action === "draft" ? "save" : "send"}: ${err.message}`, "error");
    } finally {
        updateSendButton();
    }
}

els.testBtn.addEventListener("click", () => save("test"));
els.draftBtn.addEventListener("click", () => save("draft"));
els.form.addEventListener("submit", (e) => { e.preventDefault(); save("send"); });

function clearForm() {
    els.form.reset();
    picked = new Map();
    editingNoteId = null;
    checkedFingerprint = null;
    versions = [];
    chosen = null;
    writtenFor = null;
    sayResults.replaceChildren();
    sayBtn.textContent = "Say It Like Zzzap";
    els.results.replaceChildren();
    renderChips();
    applyAction();
    applyAudience();
    els.scheduleRow.classList.add("hidden");
    els.check.className = "note-check";
    els.check.replaceChildren(el("p", "surge-muted", "Check who gets it first. Send stays off until you do, and again after any change."));
    changed();
}

// ---------- Drafts, scheduled, sent ----------

async function loadIntoForm(id, n) {
    clearForm();
    editingNoteId = id;
    els.draft.value = n.draft || "";
    const a = n.button?.action;
    els.action.value = !a ? "" : a.type === "link" ? "link" : `${a.type}:${a.tab || a.screen}`;
    els.link.value = a?.type === "link" ? a.url : "";
    // The saved words stay picked until what it says or the button changes.
    if (n.voiceVersionId) {
        chosen = { id: n.voiceVersionId, title: n.title, body: n.body, button: n.button?.label || "", highlight: n.highlight || "" };
        els.yellow.checked = true;
        versions = [chosen];
        writtenFor = voiceInput();
        renderVersions();
    }
    const mode = n.audience?.mode || "everyone";
    els.form.querySelector(`input[name="note-audience"][value="${mode}"]`).checked = true;
    for (const uid of n.audience?.uids || []) picked.set(uid, await nameFor(uid));
    if (n.status === "scheduled" && n.sendAt?.toDate) {
        els.scheduleToggle.checked = true;
        els.scheduleRow.classList.remove("hidden");
        const d = n.sendAt.toDate();
        els.sendAt.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
    renderChips();
    applyAction();
    applyAudience();
    changed();
    setStatus("");
    openComposer(n.status === "scheduled" ? "Edit Scheduled Note" : "Edit Draft");
}

async function removeNote(id, n) {
    const ask = n.status === "scheduled" ? `Cancel "${n.title}"? It won't send.` : `Delete the draft "${n.title}"?`;
    if (!confirm(ask)) return;
    try {
        await httpsCallable(functions, "deleteOfficialNote")({ noteId: id });
        if (editingNoteId === id) clearForm();
    } catch (err) {
        setStatus(serverNotReady(err) ? WAITING : `Couldn't remove it: ${err.message}`, "error");
    }
}

function actionSummary(btn) {
    if (!btn) return "No button";
    const a = btn.action || {};
    const where = a.type === "link" ? a.url : ACTION_NAMES[`${a.type}:${a.tab || a.screen}`] || "unknown";
    return `Button "${btn.label}" opens ${where}`;
}

function audienceSummary(aud) {
    const n = aud?.uids?.length || 0;
    if (aud?.mode === "everyoneExcept") return `Everyone except ${n}`;
    if (aud?.mode === "only") return `Only ${n} ${n === 1 ? "person" : "people"}`;
    return "Everyone";
}

/// How many still have it on Home, or null when the server doesn't keep
/// the clear counts yet (tapped, closed, cleared on its own).
function stillShowing(n) {
    const c = n.counts || {};
    if (c.tapped === undefined || c.dismissed === undefined || c.expired === undefined) return null;
    return Math.max(0, (c.delivered || 0) - c.tapped - c.dismissed - c.expired);
}

async function noteRow(id, n, style = "") {
    const row = el("div", `surge-row ${style}`.trim());
    const info = el("div", "surge-info");
    info.append(el("div", "surge-name", n.title || "Untitled"));
    info.append(el("div", "surge-meta", n.body || ""));
    const by = await nameFor(n.sentBy || n.updatedBy || n.createdBy);
    let meta;
    if (n.status === "sent") {
        const c = n.counts || {};
        const when = n.sentAt?.toDate ? formatWhen(n.sentAt.toDate()) : "";
        meta = [`Sent ${when} by ${by}`, `${c.delivered ?? 0} got it`,
            c.skipped ? `${c.skipped} skipped` : null,
            c.tapped !== undefined ? `${c.tapped} tapped` : null,
            c.dismissed !== undefined ? `${c.dismissed} closed it` : null,
            c.expired !== undefined ? `${c.expired} cleared on their own` : null,
            stillShowing(n) !== null ? `${stillShowing(n)} still on Home` : null].filter(Boolean).join(" · ");
    } else if (n.status === "scheduled") {
        const when = n.sendAt?.toDate ? formatWhen(n.sendAt.toDate()) : "";
        meta = `Scheduled for ${when} · ${audienceSummary(n.audience)} · by ${by}`;
    } else if (n.status === "cancelled") {
        meta = `Cancelled · by ${by}`;
    } else {
        meta = `Draft · ${audienceSummary(n.audience)} · by ${by}`;
    }
    info.append(el("div", "surge-meta", meta));
    info.append(el("div", "surge-meta", actionSummary(n.button)));
    row.append(info);

    if (n.status === "draft" || n.status === "scheduled") {
        const actions = el("div", "note-row-actions");
        actions.append(
            button("Edit", "btn-secondary", () => loadIntoForm(id, n)),
            button(n.status === "scheduled" ? "Cancel" : "Delete", "btn-danger", () => removeNote(id, n)),
        );
        row.append(actions);
    }
    return row;
}

function startNotesListener() {
    const q = query(collection(db, "officialNotes"), orderBy("createdAt", "desc"), limit(40));
    unsubNotes = onSnapshot(q, async (snap) => {
        const docs = snap.docs.map(d => [d.id, d.data()]);
        const open = docs.filter(([, n]) => n.status === "draft" || n.status === "scheduled");
        // Sent in the last 7 days (a note clears from Home by then at the
        // latest), unless the counts say everyone already cleared it. Until
        // the server keeps those counts we can't tell, so the heading says
        // "Sent this week", not "on Home" (Stacy, 11/14).
        const sentAt = n => n.sentAt?.toMillis ? n.sentAt.toMillis() : 0;
        const live = docs.filter(([, n]) => n.status === "sent" && Date.now() - sentAt(n) < LIVE_MS
            && (stillShowing(n) ?? 1) > 0);
        const earlier = docs.filter(([id, n]) => (n.status === "sent" || n.status === "cancelled") && !live.some(([liveId]) => liveId === id));
        els.drafts.replaceChildren(...(open.length
            ? await Promise.all(open.map(([id, n]) => noteRow(id, n, "raised")))
            : [el("p", "surge-muted", "None.")]));
        els.live.replaceChildren(...(live.length
            ? await Promise.all(live.map(([id, n]) => noteRow(id, n, "raised")))
            : [el("p", "surge-muted", "None right now.")]));
        els.sent.replaceChildren(...(earlier.length
            ? await Promise.all(earlier.map(([id, n]) => noteRow(id, n, "dim")))
            : [el("p", "surge-muted", "None yet.")]));
        els.earlierCount.textContent = earlier.length ? String(earlier.length) : "";
    }, () => {
        // Rules or the collection aren't there yet.
        const waiting = el("p", "surge-muted", "Shows up once Zak's server piece is in.");
        els.drafts.replaceChildren(waiting);
        els.live.replaceChildren(waiting.cloneNode(true));
        els.sent.replaceChildren(waiting.cloneNode(true));
    });
}

// ---------- Say It Like Zzzap ----------
// Sends what's typed to rewriteInZzzapVoice (server, Claude + voice.json),
// which saves each version and returns its id. Picking one is the only way to
// set a note's words.

const sayBtn = $("note-say-btn");
const sayResults = $("note-say-results");

/// "the New tab", "a web page", ... so the AI can write fitting button words.
function buttonFor() {
    const choice = els.action.value;
    if (!choice) return null;
    if (choice === "link") return "a web page";
    const name = ACTION_NAMES[choice];
    return name.endsWith("tab") ? `the ${name}` : name;
}

/// What the versions depend on. The link address doesn't change the words.
function voiceInput() {
    return JSON.stringify([els.draft.value.trim(), buttonFor()]);
}

function clearVersions(message) {
    versions = [];
    chosen = null;
    writtenFor = null;
    sayResults.replaceChildren(...(message ? [el("p", "surge-muted", message)] : []));
}

function renderVersions() {
    sayResults.replaceChildren(...versions.map(option => {
        const row = el("button", `voice-option${chosen?.id === option.id ? " chosen" : ""}`);
        row.type = "button";
        const text = el("div");
        const title = el("div", "voice-option-title");
        const body = el("div", "voice-option-body");
        fillTitleAndBody(title, body, option.title, option.body, els.action.value ? option.highlight : "");
        text.append(title, body);
        if (option.button && !option.highlight) text.append(el("div", "voice-option-button", option.button));
        row.append(text, el("span", "voice-option-pick", chosen?.id === option.id ? "Picked" : "Pick"));
        row.addEventListener("click", () => {
            chosen = option;
            els.yellow.checked = true;
            renderVersions();
            changed();
        });
        return row;
    }));
}

sayBtn.addEventListener("click", async () => {
    const draft = els.draft.value.trim();
    if (!draft) {
        sayResults.replaceChildren(el("p", "status-message error", "Type what you want to say first."));
        return;
    }
    if (els.action.value === "link" && !/^https:\/\/\S+$/.test(els.link.value.trim())) {
        sayResults.replaceChildren(el("p", "status-message error", "Add the link first. It has to start with https://"));
        return;
    }
    const input = voiceInput();
    sayBtn.disabled = true;
    sayBtn.textContent = "Writing…";
    clearVersions("Writing 3 versions in the Zzzap voice…");
    changed();
    try {
        const { data } = await httpsCallable(functions, "rewriteInZzzapVoice", { timeout: 120000 })({ draft, buttonFor: buttonFor() });
        versions = data.options;
        writtenFor = input;
        renderVersions();
        changed();
    } catch (err) {
        // Shown right under the button, not at the bottom of the form.
        sayResults.replaceChildren(el("p", "status-message error", serverNotReady(err)
            ? "Say It Like Zzzap isn't switched on yet."
            : err.message || "Couldn't write it. Try again."));
    } finally {
        sayBtn.disabled = false;
        sayBtn.textContent = versions.length ? "Write It Again" : "Say It Like Zzzap";
    }
});

// ---------- The Zzzap voice, open while writing ----------

const voiceDialog = $("note-voice");
$("note-voice-btn").addEventListener("click", async () => {
    voiceDialog.showModal();
    try {
        $("note-voice-body").replaceChildren(...renderVoice(await loadVoice()));
    } catch (err) {
        $("note-voice-body").replaceChildren(el("p", "status-message error", `Couldn't load the voice guide: ${err.message}`));
    }
});
$("note-voice-close").addEventListener("click", () => voiceDialog.close());

// ---------- Start once signed in ----------

onAuthStateChanged(auth, user => {
    if (unsubNotes) { unsubNotes(); unsubNotes = null; }
    if (!user) { clearForm(); nameCache.clear(); return; }
    startNotesListener();
});

clearForm();
