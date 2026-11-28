// Admin console → Marketing (Stacy 2026-10-19, for Haley and anyone doing
// marketing). Pitch pages, brand files, and the Zzzap voice. Everything here is
// static and public (the files live in /assets/brand/ on the public site), so
// never put private information on this tab.
//
// To add a file: drop it in assets/brand/ and add a line to BRAND_GROUPS.
//
// App videos (Stacy 11/28): every how-to video the app plays, or will, so
// Stacy can see them all in one place and check they match. Files live in
// assets/app-videos/. Rule: a video added, re-recorded or retired updates
// APP_VIDEOS and its file in the same commit (BACKLOG How we work, "Demo
// videos all feel the same"). Old ones come off: once a replacement ships
// in the App Store app, or a video is re-recorded, delete the old file and
// its entry (Stacy 11/28).

import { loadVoice, renderVoice } from "./voice-view.js";

const BRAND = "../assets/brand/";

// Hand-built Surge pitch pages on vote.zzzap-app.com (zzzap-vote repo). Each
// prospect, with their deck, is on the Surge tab (decks.js, Stacy 11/11).
const PITCH_PAGES = [
    { name: "All Surge demos", note: "Every demo page. Prospects and their decks are on the Surge tab.", url: "https://vote.zzzap-app.com/demo/" },
];

// `light` puts a light background behind files that are black on clear.
const BRAND_GROUPS = [
    {
        title: "Logo",
        note: "The double bolt with the word Zzzap. White or Black is the color of the word: use White on dark photos and Black on light ones.",
        files: [
            { label: "White, on clear", file: "logo-white-transparent.png" },
            { label: "White, on black", file: "logo-white-black.png" },
            { label: "White, on white", file: "logo-white-white.png", light: true },
            { label: "Black, on clear", file: "logo-black-transparent.png", light: true },
            { label: "Black, on black", file: "logo-black-black.png" },
            { label: "Black, on white", file: "logo-black-white.png", light: true },
        ],
    },
    {
        title: "Logo with tagline",
        note: "Same logo with “Trusted Sources. Real Decisions.” underneath.",
        files: [
            { label: "White, on clear", file: "logo-white-tagline-transparent.png" },
            { label: "White, on black", file: "logo-white-tagline-black.png" },
            { label: "White, on white", file: "logo-white-tagline-white.png", light: true },
            { label: "Black, on clear", file: "logo-black-tagline-transparent.png", light: true },
            { label: "Black, on black", file: "logo-black-tagline-black.png" },
            { label: "Black, on white", file: "logo-black-tagline-white.png", light: true },
        ],
    },
    {
        title: "Bolt and lockups",
        note: "Vector files (SVG) stay sharp at any size, good for print and signs.",
        files: [
            { label: "Double bolt mark (SVG)", file: "bolt-mark.svg" },
            { label: "Home screen lockup, black lettering (SVG)", file: "home-lockup.svg", light: true },
            { label: "Wordmark", file: "wordmark.png" },
        ],
    },
    {
        title: "App and App Store",
        files: [
            { label: "App icon, 1024 px", file: "app-icon-1024.png" },
            { label: "Download on the App Store badge (SVG)", file: "../marketing/download-on-the-app-store.svg" },
            { label: "Link preview card", file: "../marketing/og-card.png" },
            { label: "App Store header", file: "app-store-header.png" },
            { label: "App Store header, centered", file: "app-store-header-centered.png" },
            { label: "Screenshot: results (iPhone Duo)", file: "screenshot-duo-results.jpg" },
        ],
    },
];

const APP_VIDEOS_DIR = "../assets/app-videos/";

// status: in the App Store app now, ready for a coming build, or needs
// re-recording. style: whether it follows the video rule (4:5, whole phone to
// close up and back, yellow ring, fingertip), the 1.2 tour's look (kept tall,
// Stacy 11/28), or older.
const APP_VIDEOS = [
    {
        name: "Vote from the Lock Screen",
        file: "lockscreen-vote.mp4",
        where: "Ladder card “Vote from the Lock Screen” → Show Me",
        build: "The 1.2.x after the 1.2 submit (with the ladder freeze and first tips)",
        shape: "4:5",
        style: "New look",
        status: "Ready for the next build",
        note: "Drawn in code to match Apple’s Lock Screen (11/28). Replaces the phone recording below.",
    },
    {
        name: "Vote from the Lock Screen (old)",
        file: "lockscreen-vote-old.mp4",
        where: "Ladder card “Vote from the Lock Screen” → Show Me",
        build: "In the app since 11/15",
        shape: "Nearly square",
        style: "Old: phone screen recording",
        status: "In the app, being replaced",
        note: "Stacy’s own phone recording. Goes away when the new one ships.",
    },
    {
        name: "New in 1.2: Text a zzzap",
        file: "new-in-1-2-text.mp4",
        where: "New in 1.2 card → Quick Tour, page 1",
        build: "1.2",
        shape: "Tall",
        style: "1.2 tour look (zoom, ring, fingertip; stays tall)",
        status: "In 1.2",
        note: "Leave as is (Stacy, 11/28). Future New in tours use 4:5.",
    },
    {
        name: "New in 1.2: Circles for everyone",
        file: "new-in-1-2-circles.mp4",
        where: "New in 1.2 card → Quick Tour, page 2",
        build: "1.2",
        shape: "Tall",
        style: "1.2 tour look (zoom, ring, fingertip; stays tall)",
        status: "In 1.2",
        note: "Leave as is (Stacy, 11/28).",
    },
    {
        name: "How did it turn out?",
        file: "comment.mp4",
        where: "Ladder card “How did it turn out?” (step 5)",
        build: "Not in the app yet",
        shape: "Tall",
        style: "Old: no zoom, ring or fingertip",
        status: "Needs re-recording",
        note: "Re-record in the new look at the ladder freeze build, once Stacy picks the card’s words.",
    },
    {
        name: "How did it turn out? (iPhone Duo)",
        file: "comment-duo.mp4",
        where: "Same card, on the Duo",
        build: "Not in the app yet",
        shape: "Duo screen",
        style: "Old: no zoom, ring or fingertip",
        status: "Needs re-recording",
        note: "Re-record with the one above, in 4:5.",
    },
];

const BASICS = [
    ["Name", "Zzzap: capital Z, three z’s. One question sent in the app is “a zzzap,” all lowercase."],
    ["Tagline", "Trusted Sources. Real Decisions."],
    ["Zzzap types", "Strike: pick an answer. Storm: write your own answer."],
    ["Yellow", "#F5C518 for buttons and highlights. The bolt itself is a yellow to orange gradient, so use the logo files instead of redrawing it."],
    ["Background", "Black. Zzzap is dark only; there’s no light version of the app."],
    ["App Store link", "https://apps.apple.com/app/id6761918562"],
    ["Website", "https://zzzap-app.com"],
];

// Not built yet. Shown dimmed with what each one needs.
const COMING = [
    { title: "Upload files here", detail: "Add photos and files from this page instead of sending them to Stacy.", needs: "Zak: a storage permission for the Marketing role" },
    { title: "Post calendar", detail: "What’s going out, where, and when.", needs: "Decide what to track, then Claude builds it" },
    { title: "Prospect list", detail: "Who we’re pitching for Surge and where each one stands. Splits into Prospects and Clients once the first real one signs on.", needs: "Zak: a place to save it that only the team can read" },
    { title: "Zzzap Official ideas", detail: "Questions to send as Zzzap Official, ready for when the Official sender role exists.", needs: "Zak: the Official sender role" },
];

// ---------- Small helpers (text only, never HTML from data) ----------

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function heading(text) {
    return el("h3", "surge-h3", text);
}

// ---------- Sections ----------
// Each section folds open and closed so the logos don't take over the page.
// Which ones are open is remembered in this browser.

const OPEN_KEY = "marketingOpenSections";
const openSections = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '["pitch"]'));

function section(id, title, summary, content, onFirstOpen) {
    const box = el("details", "mkt-section");
    box.open = openSections.has(id);
    const head = el("summary", "mkt-summary");
    head.append(el("span", "mkt-summary-title", title), el("span", "mkt-summary-count", summary));
    const body = el("div", "mkt-section-body");
    body.append(...content);
    box.append(head, body);
    let started = false;
    const start = () => { if (box.open && !started && onFirstOpen) { started = true; onFirstOpen(); } };
    box.addEventListener("toggle", () => {
        box.open ? openSections.add(id) : openSections.delete(id);
        localStorage.setItem(OPEN_KEY, JSON.stringify([...openSections]));
        start();
    });
    start();
    return box;
}

function pitchPages() {
    const list = el("div", "mkt-links");
    for (const page of PITCH_PAGES) {
        const link = el("a", "mkt-link");
        link.href = page.url;
        link.target = "_blank";
        link.rel = "noopener";
        link.append(el("div", "surge-name", page.name), el("div", "surge-meta", page.note));
        list.append(link);
    }
    return section("pitch", "Surge pitch pages", "Demo pages", [list]);
}

function fileGrid(files) {
    const grid = el("div", "mkt-grid");
    for (const item of files) {
        const url = BRAND + item.file;
        const tile = el("div", "mkt-tile");
        const view = el("a", item.light ? "mkt-thumb mkt-thumb-light" : "mkt-thumb");
        view.href = url;
        view.target = "_blank";
        view.rel = "noopener";
        const img = el("img");
        img.src = url;
        img.alt = item.label;
        img.loading = "lazy";
        view.append(img);
        const save = el("a", "mkt-download", "Download");
        save.href = url;
        save.download = item.file.split("/").pop();
        tile.append(view, el("div", "mkt-label", item.label), save);
        grid.append(tile);
    }
    return grid;
}

function brandGroups() {
    return BRAND_GROUPS.map((group, i) => {
        const content = [];
        if (group.note) content.push(el("p", "surge-muted mkt-group-note", group.note));
        content.push(fileGrid(group.files));
        const count = `${group.files.length} ${group.files.length === 1 ? "file" : "files"}`;
        return section(`brand-${i}`, group.title, count, content);
    });
}

// The main site's animated logo, playing live (assets/brand/animated-logo.html
// borrows it from the main page, so it's always the same one). It only loads
// once the section is opened.
function animatedLogo() {
    const url = BRAND + "animated-logo.html";
    const frame = el("iframe", "mkt-anim");
    frame.title = "Zzzap animated logo";
    const open = el("a", "mkt-download", "Open full screen");
    open.href = url;
    open.target = "_blank";
    open.rel = "noopener";
    return section("animated", "Animated logo", "Plays live", [
        el("p", "surge-muted mkt-group-note", "The same one as the top of zzzap-app.com. The lightning strikes again every several seconds. To make a video, open it full screen and screen record."),
        frame,
        open,
    ], () => { frame.src = url; });
}

// Every app video, playing, with where it shows and whether it matches.
// The videos only load once the section is opened.
function appVideos() {
    const grid = el("div", "mkt-video-grid");
    const players = [];
    for (const item of APP_VIDEOS) {
        const tile = el("div", "mkt-video-tile");
        const frame = el("div", "mkt-video-frame");
        const video = el("video");
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.controls = true;
        video.preload = "none";
        video.dataset.src = APP_VIDEOS_DIR + item.file;
        frame.append(video);
        players.push(video);
        const head = el("div", "mkt-video-head");
        head.append(el("div", "surge-name", item.name), el("span", "stat-tag", item.status));
        const facts = el("div", "mkt-video-facts");
        for (const [label, text] of [["Plays", item.where], ["Build", item.build], ["Shape", item.shape], ["Look", item.style]]) {
            const row = el("div", "mkt-video-fact");
            row.append(el("span", "mkt-video-label", label), el("span", "", text));
            facts.append(row);
        }
        tile.append(frame, head, facts);
        if (item.note) tile.append(el("div", "surge-muted mkt-video-note", item.note));
        grid.append(tile);
    }
    const ready = APP_VIDEOS.filter(v => v.style === "New look").length;
    return section("videos", "App videos", `${APP_VIDEOS.length} videos, ${ready} in the new look`, [
        el("p", "surge-muted mkt-group-note", "Every how-to video the app plays or will. The new look: 4:5, starts on the whole phone, moves in close, a yellow ring and a fingertip, then back out. The words go above the video in the app, never in it."),
        grid,
    ], () => {
        for (const video of players) {
            video.src = video.dataset.src;
            video.play().catch(() => {});
        }
    });
}

function basics() {
    const list = el("div", "mkt-basics");
    for (const [label, text] of BASICS) {
        const row = el("div", "mkt-basic");
        row.append(el("div", "mkt-basic-label", label), el("div", "mkt-basic-text", text));
        list.append(row);
    }
    return section("basics", "Brand basics", "Name, tagline, colors, links", [list]);
}

// The Zzzap voice and our words (voice.json), the same guide the AI follows.
// It replaced the old wording rules list (2026-10-30).
function voiceGuide() {
    const body = el("div");
    body.append(el("p", "surge-muted", "Loading…"));
    loadVoice()
        .then(voice => body.replaceChildren(...renderVoice(voice)))
        .catch(err => body.replaceChildren(el("p", "status-message error", `Couldn't load the voice guide: ${err.message}`)));
    return section("voice", "Zzzap voice and our words", "Personality, rules, terms", [body]);
}

function comingSoon() {
    const grid = el("div", "stats-grid");
    for (const item of COMING) {
        const box = el("div", "stat-box stat-sample");
        const head = el("div", "stat-head");
        head.append(el("div", "stat-title", item.title), el("span", "stat-tag", "Coming"));
        box.append(head, el("div", "stat-detail mkt-coming-detail", item.detail), el("div", "stat-needs", `Needs: ${item.needs}`));
        grid.append(box);
    }
    return section("coming", "Coming later", `${COMING.length} ideas`, [grid]);
}

document.getElementById("marketing-card").replaceChildren(
    el("p", "surge-muted mkt-public-note", "Everything on this tab is public. Anyone who finds a file’s link can open it, so keep private information off it."),
    heading("Pitching"),
    pitchPages(),
    heading("Brand files"),
    animatedLogo(),
    ...brandGroups(),
    heading("In the app"),
    appVideos(),
    heading("Guidelines"),
    basics(),
    voiceGuide(),
    heading("Later"),
    comingSoon(),
);
