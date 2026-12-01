// Admin console → Zzzap Official → Say It Like Zzzap (Stacy 2026-11-30).
// One generator, used once: type what it should say (and what the button
// opens, if any), get 3 versions in the Zzzap voice, and Copy one to paste
// to Claude, who puts it in the app. No list, nothing saved here. (Replaced
// the App Words list of 11/15, which Stacy found confusing.)
//
// Same generator as everything else that speaks as Zzzap Official:
// rewriteInZzzapVoice (functions/index.js), fed zzzap-website/admin/voice.json.
// Every version is kept on the server (voiceVersions), so the id in what
// you copy shows Claude it came from here.

import { getApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-functions.js";

const functions = getFunctions(getApp());
const $ = id => document.getElementById(id);

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

// ---------- Views (same switch notes.js uses) ----------

function show(name) {
    document.querySelectorAll(".reach-view").forEach(v => { v.hidden = v.dataset.reachView !== name; });
    window.scrollTo({ top: 0 });
}

$("reach-appwords-link").addEventListener("click", () => {
    show("appwords");
    $("appwords-draft").focus();
});
$("appwords-close").addEventListener("click", () => show("list"));

// ---------- The generator ----------

// The words with the yellow word marked, the same rule as the app: in the
// title if it's there, else in the text.
function withYellow(text, phrase) {
    const node = el("span");
    const at = phrase ? text.toLowerCase().indexOf(phrase.toLowerCase()) : -1;
    if (at < 0) { node.textContent = text; return [node, false]; }
    const mark = el("span", "", text.slice(at, at + phrase.length));
    mark.style.color = "#f5c518";
    node.append(text.slice(0, at), mark, text.slice(at + phrase.length));
    return [node, true];
}

// What Copy puts on the clipboard, ready to paste to Claude.
function asText(option) {
    return [
        `Say It Like Zzzap (${option.id})`,
        `Title: ${option.title}`,
        `Text: ${option.body}`,
        option.button ? `Button: ${option.button}` : null,
        option.highlight ? `Yellow: ${option.highlight}` : null,
    ].filter(Boolean).join("\n");
}

function render(options) {
    $("appwords-results").replaceChildren(...options.map(option => {
        const card = el("div", "voice-option appwords-version");
        const words = el("div");
        const [title, inTitle] = withYellow(option.title, option.highlight);
        const [body] = withYellow(option.body, inTitle ? "" : option.highlight);
        const titleRow = el("div", "voice-option-title");
        titleRow.append(title);
        const bodyRow = el("div", "voice-option-body");
        bodyRow.append(body);
        words.append(titleRow, bodyRow);
        if (option.button) words.append(el("div", "voice-option-button", option.button));
        const copy = el("button", "btn-secondary", "Copy");
        copy.type = "button";
        copy.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(asText(option));
                copy.textContent = "Copied";
                setTimeout(() => { copy.textContent = "Copy"; }, 2000);
            } catch {
                copy.textContent = "Couldn't copy";
            }
        });
        card.append(words, copy);
        return card;
    }));
}

$("appwords-write").addEventListener("click", async () => {
    const draft = $("appwords-draft").value.trim();
    const buttonFor = $("appwords-button").value.trim() || null;
    const status = $("appwords-status");
    if (!draft) {
        status.textContent = "Type what it should say first.";
        status.className = "status-message error";
        return;
    }
    const write = $("appwords-write");
    write.disabled = true;
    write.textContent = "Writing…";
    status.textContent = "";
    $("appwords-results").replaceChildren(el("p", "surge-muted", "Writing 3 versions in the Zzzap voice…"));
    try {
        const { data } = await httpsCallable(functions, "rewriteInZzzapVoice", { timeout: 120000 })({ draft, buttonFor });
        if (data.refused || !data.options?.length) throw new Error("It couldn't write that one. Try saying it another way.");
        render(data.options);
    } catch (err) {
        $("appwords-results").replaceChildren();
        status.textContent = err.message || "Couldn't write it. Try again.";
        status.className = "status-message error";
    } finally {
        write.disabled = false;
        write.textContent = "Write It Again";
    }
});
