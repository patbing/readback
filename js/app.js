import { APP_KEY, BUDGET, HEAR_MODEL, MODEL } from "./config.js";
import { createGame, MAX_STRIKES, RUNWAY, score, SHIFT, tick } from "./engine.js";
import { parse, spoken } from "./phrase.js";
import { openClassicRadio } from "./classic.js";
import { openRadio } from "./pilot.js";
import { obey, openReplay, STEP } from "./replay.js";
import { SHOW } from "./show.js";

const $ = (id) => document.getElementById(id);
const COLORS = { "Whale 2": "#ffd98a", "Otter 7": "#8fd8d2", "Puffin 5": "#ff9d7e", "Puffin 9": "#fff4ea" };
let game = null;
let radio = null;
let shown = 0;
let last = 0;
let loop = 0;
let mode = "voice"; // or "typing", or "show" for the saved shift
let step = null;
let held = false; // the clock stops while a slow radio is answering

// --- sign in: the key comes back in the URL fragment and stays in this tab
const back = new URLSearchParams(location.hash.slice(1));
if (back.get("api_key")) sessionStorage.setItem("key", back.get("api_key"));
if (back.has("api_key") || back.has("error")) history.replaceState(null, "", location.pathname);
const key = () => sessionStorage.getItem("key");

function line(kind, text) {
    const item = document.createElement("li");
    item.className = kind;
    item.textContent = text;
    $("log").append(item);
    while ($("log").children.length > 40) $("log").firstChild.remove();
    $("log").scrollTop = 1e6;
    return item;
}
const state = (text) => { $("state").textContent = text; };

// --- drawing
const rad = (RUNWAY.heading * Math.PI) / 180;
const [ux, uy] = [-Math.sin(rad), Math.cos(rad)]; // from the threshold back up the approach
$("field").innerHTML = `
  <path d="M${RUNWAY.x + ux * 13 - uy * 3.2} ${RUNWAY.y + uy * 13 + ux * 3.2}L${RUNWAY.x} ${RUNWAY.y}L${RUNWAY.x + ux * 13 + uy * 3.2} ${RUNWAY.y + uy * 13 - ux * 3.2}Z" fill="#ffd98a" opacity=".16"/>
  <path d="M${RUNWAY.x} ${RUNWAY.y}L${RUNWAY.x - ux * 4} ${RUNWAY.y - uy * 4}" stroke="#24112f" stroke-width="1.1"/>
  <path d="M${RUNWAY.x} ${RUNWAY.y}L${RUNWAY.x - ux * 4} ${RUNWAY.y - uy * 4}" stroke="#ffd98a" stroke-width=".14" stroke-dasharray=".5 .4"/>
  <text class="tag" x="${RUNWAY.x - 4.6}" y="${RUNWAY.y + 2.6}">Runway ${RUNWAY.name}</text>`;

function draw() {
    const close = new Set([...game.conflicts].flatMap((pair) => pair.split(" and ")));
    $("trails").innerHTML = game.planes.flatMap((p) => p.trail.map((t, i) => `<circle cx="${t.x}" cy="${t.y}" r=".13" fill="${COLORS[p.callsign]}" opacity="${(i + 1) / 12}"/>`)).join("");
    $("planes").innerHTML = game.planes.map((p) => {
        const left = p.x > 37;
        const arrow = p.want.altitude > p.altitude + 20 ? "▲" : p.want.altitude < p.altitude - 20 ? "▼" : "";
        return `<g transform="translate(${p.x} ${p.y})">
          ${close.has(p.callsign) ? '<circle r="1.7" fill="none" stroke="#ff8360" stroke-width=".22"/>' : ""}
          <path transform="rotate(${p.heading})" d="M0-1.05C.2-.8.2-.3.2-.15L1.05.4V.62L.2.35.16.8.42 1V1.12L0 1.02-.42 1.120V1L-.16.8-.2.35-1.05.62V.4L-.2-.15C-.2-.3-.2-.8 0-1.05Z" fill="${COLORS[p.callsign]}" stroke="#24112f" stroke-width=".08"/>
          <text class="tag" x="${left ? -1.4 : 1.4}" y="-.2" text-anchor="${left ? "end" : "start"}">${p.callsign}<tspan class="sub" x="${left ? -1.4 : 1.4}" dy="1.05">${Math.round(p.altitude / 100) * 100} ft ${arrow} ${String(Math.round(p.heading) % 360).padStart(3, "0")}°</tspan></text></g>`;
    }).join("");
    const rest = Math.max(0, Math.ceil(SHIFT - game.time));
    $("time").textContent = `${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, "0")}`;
    $("landed").textContent = game.landed;
    $("caught").textContent = game.caught;
    $("strikes").textContent = "●".repeat(game.strikes) + "○".repeat(MAX_STRIKES - game.strikes);
}

function frame(now) {
    if (!game) return;
    // Fixed steps keep the result independent of the frame rate.
    if (held) last = now;
    for (last = Math.max(last, now - 500); last + 50 <= now; last += 50) step();
    for (; shown < game.events.length; shown++) if (game.events[shown].type !== "over") line(game.events[shown].type, game.events[shown].text);
    draw();
    if (game.over) finish();
    else loop = requestAnimationFrame(frame);
}

function start(next) {
    mode = next;
    held = false;
    $("intro").close();
    $("log").replaceChildren();
    $("talk").hidden = mode !== "voice";
    $("talk").classList.remove("on");
    $("type").hidden = mode !== "typing";
    $("stop").hidden = mode !== "show";
    $("stop").textContent = "Stop and play";
    trouble = "";
    failed = 0;
    state("");
    if (mode === "show") {
        const replay = openReplay(SHOW, {
            onTower: (text) => { line("me", text); read(text, 0); },
            onPilot: (text) => { line("pilot", text); read(text, 1); },
        });
        ({ game, step } = replay);
        state("A saved shift, read by your browser’s voice. When you play, the pilots answer live.");
    } else {
        game = createGame((Math.random() * 2 ** 31) | 0);
        step = () => tick(game, STEP);
    }
    shown = 0;
    last = performance.now();
    cancelAnimationFrame(loop);
    loop = requestAnimationFrame(frame);
    if (mode === "typing") $("line").focus();
}

/** Reads a line with the browser's own voice: 0 is the tower, 1 a pilot. */
function read(text, who) {
    if (!("speechSynthesis" in window)) return;
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en") && v.localService);
    const words = Object.assign(new SpeechSynthesisUtterance(spoken(text)), { lang: "en-US", rate: 1.35, pitch: who ? 0.8 : 1.15 });
    if (voices.length > 1) words.voice = voices[who];
    if (!who || mode === "typing") speechSynthesis.cancel(); // a readback waits for the tower to finish
    speechSynthesis.speak(words);
}

function finish() {
    game.over = true;
    const open = radio;
    radio = null; // first, so closing it does not look like a lost connection
    open?.close();
    $("verdict").textContent = game.strikes >= MAX_STRIKES ? "Three strikes" : `${score(game)} points`;
    $("sum").innerHTML = [["Planes landed", game.landed], ["Wrong readbacks caught", game.caught], ["Wrong readbacks missed", game.missed], ["Strikes", game.strikes], ["Score", score(game)]].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
    $("again").textContent = mode === "show" ? "Now you try" : "Another shift";
    $("end").showModal();
}

// --- typed practice: no model, no account
$("type").addEventListener("submit", (event) => {
    event.preventDefault();
    const text = $("line").value.trim();
    if (!text || !game || game.over) return;
    $("line").value = "";
    line("me", text);
    const heard = parse(text);
    if (!heard) return state("Start with a callsign, then heading, altitude, speed or “land”.");
    state("");
    const said = obey(game, heard);
    line("pilot", said);
    read(said, 1);
});

// --- voice
let said = "";
let bubble = null;
let failed = 0; // reconnects in a row that did not work
let trouble = ""; // the last radio problem, kept on screen until the next call
const handlers = {
    onHeard(heard) {
        if (Object.keys(heard).length < 2 || !game?.planes.some((p) => p.callsign === heard.callsign)) return null;
        said = obey(game, heard);
        return spoken(said);
    },
    onSpeaking: () => { bubble = line("pilot", said); },
    // Kept on the entry so a test can compare the voice with the line.
    onSpoken: (words) => { if (bubble) bubble.dataset.voice = words; },
    onState(name) {
        if (!radio || !game || game.over) return;
        if (name === "closed") return lost();
        held = Boolean(radio.stopsClock) && name === "waiting";
        $("talk").classList.toggle("on", name === "talking");
        if (name === "talking") trouble = "";
        state({ idle: trouble || "Radio clear", talking: "Transmitting…", waiting: "Waiting for the pilot…", speaking: "Pilot speaking. Talk over them to cut in." }[name]);
    },
    onError(text, status) {
        if (status === 401 || status === 402 || status === 403) return signInAgain(text);
        trouble = text;
        state(text);
    },
};

const openAnyRadio = () => openRadio(key(), handlers).catch((error) => {
    if (error.code !== "REALTIME_CONNECT_FAILED") throw error;
    return openClassicRadio(key(), handlers);
});

/** The connection dropped: stop the clock and offer a new one, keeping the shift. */
function lost() {
    const open = radio;
    radio = null;
    open.close();
    held = true;
    $("talk").hidden = true;
    $("talk").classList.remove("on");
    $("stop").hidden = false;
    $("stop").textContent = "Reconnect the radio";
    state("The radio dropped out. The clock is stopped.");
}

async function reconnect() {
    $("stop").disabled = true;
    state("Opening the radio…");
    try {
        radio = await openAnyRadio();
        failed = 0;
        held = false;
        $("stop").hidden = true;
        $("talk").hidden = false;
        state("Radio clear");
    } catch (error) {
        state(explain(error));
        if (++failed > 1) finish(); // the score so far still counts
    }
    $("stop").disabled = false;
}

/** The key expired, was revoked, or ran out: back to the first screen for a new one. */
function signInAgain(text) {
    sessionStorage.removeItem("key");
    const open = radio;
    radio = null;
    open?.close();
    game = null;
    $("voice").textContent = SIGN_IN;
    state("");
    $("note").textContent = `${text.replace(/\.$/, "")}. Sign in again to keep talking.`;
    $("intro").showModal();
}

const explain = (error) => ({
    NotAllowedError: "The microphone is blocked. Allow it, or practise by typing.",
    NotFoundError: "No microphone was found. Connect one, or practise by typing.",
    NotSupportedError: "This browser cannot open the radio. Try Chrome, or practise by typing.",
}[error.name] ?? error.message);

async function connect() {
    if (!key()) {
        location.href = globalThis.Pollinations.authorizeUrl({
            redirectUrl: location.href.split("#")[0], models: [MODEL, HEAR_MODEL], budget: BUDGET, expiry: 1, ...(APP_KEY && { appKey: APP_KEY }),
        });
        return;
    }
    $("note").textContent = "Opening the radio…";
    for (const id of BUTTONS) $(id).disabled = true;
    try {
        radio = await openAnyRadio();
        start("voice");
        if (radio.stopsClock) line("arrive", "Realtime voice did not open; it usually needs paid credit. This shift uses the slower radio, and the clock waits while a pilot answers.");
    } catch (error) {
        $("note").textContent = explain(error);
    }
    for (const id of BUTTONS) $(id).disabled = false;
}
const BUTTONS = ["voice", "show", "practice"];
const SIGN_IN = $("voice").textContent;

const talk = $("talk");
talk.addEventListener("pointerdown", (event) => { talk.setPointerCapture(event.pointerId); radio?.press(); });
for (const type of ["pointerup", "pointercancel"]) talk.addEventListener(type, () => radio?.release());
talk.addEventListener("keydown", (event) => { if (event.key === "Enter" && event.repeat) event.preventDefault(); });
// Enter or a screen reader sends a click without a pointer: one to talk, one to send.
talk.addEventListener("click", (event) => { if (!event.detail) talk.classList.contains("on") ? radio?.release() : radio?.press(); });
addEventListener("keydown", (event) => { if (event.code === "Space" && radio && mode === "voice") { event.preventDefault(); if (!event.repeat) radio.press(); } });
addEventListener("keyup", (event) => { if (event.code === "Space" && radio && mode === "voice") { event.preventDefault(); radio.release(); } });
addEventListener("blur", () => radio?.release());

// Escape would close these windows and leave nothing to press. `closedby` in the
// page covers newer browsers, where this event cannot stop a second Escape.
for (const id of ["intro", "end"]) $(id).addEventListener("cancel", (event) => event.preventDefault());
if (key()) $("voice").textContent = "Use your voice";
$("voice").onclick = connect;
$("practice").onclick = () => start("typing");
$("show").onclick = () => start("show");
function leaveShow() {
    globalThis.speechSynthesis?.cancel();
    game = null;
    $("end").close();
    $("intro").showModal();
}
$("stop").onclick = () => (mode === "show" ? leaveShow() : reconnect());
$("again").onclick = () => {
    if (mode === "show") return leaveShow();
    $("end").close();
    if (mode === "typing") return start("typing");
    $("intro").showModal(); // shows progress, and the reason if the radio does not open
    connect();
};
if (back.get("error")) $("note").textContent = `Sign-in failed: ${back.get("error")}`;
$("intro").showModal();
