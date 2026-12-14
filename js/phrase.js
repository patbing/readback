// Typed practice: reads an instruction without any model, and writes a readback.
import { CALLSIGNS, RUNWAY } from "./engine.js";
const DIGITS = { zero: 0, oh: 0, one: 1, two: 2, three: 3, tree: 3, four: 4, five: 5, fife: 5, six: 6, seven: 7, eight: 8, nine: 9, niner: 9 };

export function parse(text) {
    let s = ` ${text.toLowerCase().replace(/[^a-z0-9 ]/g, " ")} `;
    // Transcripts often write a callsign number as a word that sounds like it.
    s = s.replace(/\b(?:whale|wail|whales) (?:to|too)\b/g, " whale 2").replace(/\b(?:puffin|muffin)\b/g, "puffin");
    s = s.replace(/\b([a-z]+)\b/g, (w) => (w in DIGITS ? DIGITS[w] : w));
    s = s.replace(/(\d) thousand\b/g, "$1000").replace(/(\d)(?: (?=\d\b))/g, "$1");
    const callsign = CALLSIGNS.find((c) => s.includes(c.toLowerCase()) || s.includes(c.toLowerCase().replace(" ", "")));
    if (!callsign) return null;
    const call = { callsign };
    const rest = s.replace(callsign.toLowerCase(), " ").replace(callsign.toLowerCase().replace(" ", ""), " ");
    const turn = rest.match(/\b(left|right)\b/)?.[1];
    const heading = rest.match(/\b(?:heading|left|right)\D*?(\d{1,3})\b/)?.[1];
    if (heading !== undefined) call.heading = Number(heading);
    if (heading !== undefined && turn) call.turn = turn;
    const altitude = rest.match(/\b(?:climb|descend|maintain|altitude|up to|down to)\D*?(\d{4,5})\b/)?.[1];
    if (altitude) call.altitude = Number(altitude);
    const speed = rest.match(/\b(?:speed|slow|reduce|increase)\D*?(\d{3})\b/)?.[1];
    if (speed) call.speed = Number(speed);
    if (/\bgo around\b/.test(rest)) call.go_around = true;
    else if (/\b(?:cleared to )?land\b/.test(rest)) call.land = RUNWAY.name;
    return Object.keys(call).length > 1 ? call : null;
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "niner"];
/** The same line as a controller would hear it: "270" becomes "two seven zero". */
export const spoken = (text) =>
    text
        .replace(/(\d)000\b/g, "$1 thousand").replace(/(\d)500\b/g, "$1 thousand 5 hundred")
        .replace(/\bL\b|(?<=\d)L\b/g, " left")
        .replace(/\d/g, (d) => ` ${WORDS[d]} `).replace(/ +/g, " ").replace(/ (?=[,.])/g, "").trim();

export function readback(call) {
    const parts = [];
    if (call.go_around) parts.push("going around");
    if (call.heading !== undefined) parts.push(`${call.turn ? `${call.turn} ` : "heading "}${String(call.heading).padStart(3, "0")}`);
    if (call.altitude !== undefined) parts.push(`${call.altitude} feet`);
    if (call.speed !== undefined) parts.push(`speed ${call.speed}`);
    if (call.land) parts.push(`cleared to land ${call.land}`);
    const text = `${parts.join(", ")}, ${call.callsign}.`;
    return text[0].toUpperCase() + text.slice(1);
}
