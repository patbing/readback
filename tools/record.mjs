// Finds a good shift and saves it as js/show.js. A simple controller plays many
// seeds at the pace a person can speak. node tools/record.mjs
import { writeFileSync } from "node:fs";
import { angle, landingProblem, RUNWAY, score, SHIFT } from "../js/engine.js";
import { openReplay } from "../js/replay.js";

const GAP = 8.5; // seconds from one instruction to the next
const deg = (a, b) => ((Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI + 360) % 360;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const three = (n) => String(n || 360).padStart(3, "0");

function route(p) {
    if (p.x > 31 || (p.x > 26 && Math.abs(p.y - 13) < 5)) return deg(p, RUNWAY); // east of the field: straight in
    return deg(p, { x: 34, y: p.y > 15 ? 18 : 9 }); // otherwise fly out to the east first
}

function choose(game, last) {
    if (game.slip && last && game.slip.callsign === last.callsign) return { ...last, text: `Negative, ${last.text}` };
    const list = game.planes.filter((p) => !p.landing).sort((a, b) => dist(a, RUNWAY) + (a.x < 26 ? 25 : 0) - dist(b, RUNWAY) - (b.x < 26 ? 25 : 0));
    const ready = list.find((p) => !landingProblem(p) && dist(p, RUNWAY) < 12);
    if (ready) return { callsign: ready.callsign, text: `${ready.callsign}, cleared to land` };
    for (const [i, p] of list.entries()) {
        const altitude = i === 0 ? 3000 : 3000 + i * 1000;
        const heading = Math.round(route(p) / 10) * 10 % 360;
        const turn = angle(p.want.heading, heading);
        const parts = [];
        if (Math.abs(turn) > 12) parts.push(`turn ${turn < 0 ? "left" : "right"} heading ${three(heading)}`);
        if (p.want.altitude !== altitude) parts.push(`${altitude < p.altitude ? "descend" : "climb"} and maintain ${altitude}`);
        if (parts.length) return { callsign: p.callsign, text: `${p.callsign}, ${parts.join(", ")}` };
    }
    return null;
}

/** Grows the list one instruction at a time, replaying from the start, so the saved list is exactly what plays. */
function record(seed) {
    const orders = [];
    let last = null;
    for (let at = 2; ; at += GAP) {
        const replay = openReplay({ seed, orders });
        while (!replay.game.over && replay.game.time < at) replay.step();
        if (replay.game.over) return { seed, orders, game: replay.game };
        const order = choose(replay.game, last);
        if (!order) continue;
        orders.push([Number(at.toFixed(1)), order.text]);
        last = order.text.startsWith("Negative") ? { callsign: order.callsign, text: order.text.slice(10) } : order;
    }
}

// Good to watch: no mistakes, and the first catch and landing come early.
const value = ({ game }) => {
    const first = (type) => game.events.find((e) => e.type === type)?.at ?? SHIFT;
    return score(game) - game.strikes * 500 - game.missed * 200 - first("caught") * 4 - first("landed") * 2;
};
let best = null;
for (let seed = 1; seed <= (Number(process.argv[2]) || 600); seed++) {
    const shift = record(seed);
    if (!best || value(shift) > value(best)) best = shift;
}
const { seed, orders, game } = best;
console.log({ seed, orders: orders.length, landed: game.landed, caught: game.caught, missed: game.missed, strikes: game.strikes, score: score(game) });
console.log(game.events.map((e) => `${e.at.toFixed(1)} ${e.text}`).join("\n"));
writeFileSync(new URL("../js/show.js", import.meta.url), `// Written by tools/record.mjs.\nexport const SHOW = {\n    seed: ${seed},\n    score: ${score(game)},\n    orders: [\n${orders.map((o) => `        [${o[0]}, ${JSON.stringify(o[1])}],`).join("\n")}\n    ],\n};\n`);
