// The airspace. Pure code: it moves the planes, judges every instruction and
// keeps the score. The voice model only says and calls what it heard.
export const MAP = { w: 44, h: 30 }; // nautical miles
export const RUNWAY = { name: "26L", x: 20, y: 15, heading: 260 };
export const CALLSIGNS = ["Whale 2", "Otter 7", "Puffin 5", "Puffin 9"];
export const SHIFT = 240; // seconds
export const MAX_STRIKES = 3;
const PACE = 4; // game time runs four times faster than the clock
const TURN_RATE = 14; // degrees per second
const CLIMB = 260; // feet per second
const KNOT = 12; // knots per second
export const CORRECTION_WINDOW = 14; // seconds to catch a wrong readback

const norm = (deg) => ((deg % 360) + 360) % 360;
/** Signed shortest turn from a to b, -180 to 180. */
export const angle = (a, b) => ((b - a + 540) % 360) - 180;
const toward = (from, to, step) =>
    Math.abs(to - from) <= step ? to : from + Math.sign(to - from) * step;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const bearing = (a, b) =>
    norm((Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI);

/** Small seeded generator, so a recorded shift replays exactly. */
export function random(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function createGame(seed = 1) {
    const rng = random(seed);
    const game = {
        seed, time: 0, over: false, strikes: 0, landed: 0, caught: 0, missed: 0,
        planes: [], events: [], conflicts: new Set(), slip: null, calls: 0,
        nextArrival: 0, rng,
    };
    arrive(game);
    return game;
}

const say = (game, type, text, callsign) =>
    game.events.push({ at: game.time, type, text, callsign });

const ENTRIES = [
    { x: 43, y: 5, heading: 235 }, { x: 43, y: 25, heading: 300 },
    { x: 30, y: 0.5, heading: 170 }, { x: 34, y: 29.5, heading: 345 },
    { x: 1, y: 9, heading: 75 },
];

function arrive(game) {
    const free = CALLSIGNS.filter((c) => !game.planes.some((p) => p.callsign === c));
    const clear = ENTRIES.filter((e) => game.planes.every((p) => distance(p, e) > 8));
    if (!free.length || !clear.length) return;
    const callsign = free[Math.floor(game.rng() * free.length)];
    const entry = clear[Math.floor(game.rng() * clear.length)];
    const altitude = 5000 + 1000 * Math.floor(game.rng() * 3);
    game.planes.push({
        callsign, ...entry, altitude, speed: 220, trail: [],
        want: { heading: entry.heading, altitude, speed: 220, turn: null }, landing: false,
    });
    game.nextArrival = game.time + Math.max(26, 38 - 3 * game.landed);
    say(game, "arrive", `${callsign} enters at ${altitude} feet`, callsign);
}

/** Why this plane cannot land now, or null. */
export function landingProblem(plane) {
    if (distance(plane, RUNWAY) > 13) return "too far out";
    if (plane.x < RUNWAY.x) return "wrong side of the runway";
    if (Math.abs(angle(plane.heading, RUNWAY.heading)) > 45) return "not lined up with 260";
    if (Math.abs(angle(plane.heading, bearing(plane, RUNWAY))) > 40) return "not pointing at the runway";
    if (plane.altitude > 3000) return "too high, be at 3000 or below";
    return null;
}

const LIMITS = { heading: [0, 360], altitude: [1000, 12000], speed: [140, 300] };

/**
 * Carries out what a pilot read back. `slip` marks a readback the game made
 * wrong on purpose; a fix to the same plane in time counts as caught.
 */
export function command(game, call, { slip = false } = {}) {
    const plane = game.planes.find((p) => p.callsign === call?.callsign);
    if (!plane || game.over) return { ok: false, reason: "no such plane" };
    for (const [key, [low, high]] of Object.entries(LIMITS))
        if (call[key] !== undefined && !(call[key] >= low && call[key] <= high))
            return { ok: false, reason: `${key} out of range` };
    game.calls++;
    const pending = game.slip;
    if (pending?.callsign === plane.callsign && !slip) {
        const { turn, heading, altitude, speed } = pending.call;
        const fixed =
            (call.turn && turn && call.turn !== turn) ||
            (call.heading !== undefined && heading !== undefined && call.heading !== heading) ||
            (call.altitude !== undefined && altitude !== undefined && call.altitude !== altitude) ||
            (call.speed !== undefined && speed !== undefined && call.speed !== speed);
        if (fixed) {
            game.caught++;
            game.slip = null;
            say(game, "caught", `You caught ${plane.callsign}'s wrong readback`, plane.callsign);
        }
    }
    if (call.heading !== undefined) {
        plane.want.heading = norm(call.heading);
        plane.want.turn = call.turn ?? null;
        plane.landing = false;
    }
    if (call.altitude !== undefined) plane.want.altitude = call.altitude;
    if (call.speed !== undefined) plane.want.speed = call.speed;
    if (call.go_around) {
        plane.landing = false;
        plane.want.altitude = Math.max(plane.want.altitude, 4000);
    }
    if (call.land && !call.go_around) {
        const reason = landingProblem(plane);
        if (reason) {
            say(game, "unable", `${plane.callsign} unable: ${reason}`, plane.callsign);
            return { ok: false, reason };
        }
        plane.landing = true;
    }
    if (slip) game.slip = { callsign: plane.callsign, call, until: game.time + CORRECTION_WINDOW };
    return { ok: true };
}

function move(plane, dt) {
    if (plane.landing) {
        plane.want.heading = bearing(plane, RUNWAY);
        plane.want.turn = null;
        plane.want.altitude = Math.min(plane.altitude, distance(plane, RUNWAY) * 320);
        plane.want.speed = 160;
    }
    let turn = angle(plane.heading, plane.want.heading);
    // A pilot told to turn right goes right, even the long way round.
    if (plane.want.turn === "left" && turn > 0.01) turn -= 360;
    if (plane.want.turn === "right" && turn < -0.01) turn += 360;
    const step = TURN_RATE * dt;
    if (Math.abs(turn) <= step) {
        plane.heading = plane.want.heading;
        plane.want.turn = null;
    } else plane.heading = norm(plane.heading + Math.sign(turn) * step);
    plane.altitude = toward(plane.altitude, plane.want.altitude, CLIMB * dt);
    plane.speed = toward(plane.speed, plane.want.speed, KNOT * dt);
    const miles = (plane.speed / 3600) * PACE * dt;
    const rad = (plane.heading * Math.PI) / 180;
    plane.x += Math.sin(rad) * miles;
    plane.y -= Math.cos(rad) * miles;
}

const strike = (game, text) => {
    game.strikes++;
    say(game, "strike", text);
};

export function tick(game, dt) {
    if (game.over) return;
    game.time += dt;
    for (const plane of game.planes) {
        move(plane, dt);
        const last = plane.trail.at(-1);
        if (!last || distance(last, plane) > 0.9) plane.trail.push({ x: plane.x, y: plane.y });
        if (plane.trail.length > 9) plane.trail.shift();
    }
    for (const plane of [...game.planes]) {
        const down = plane.landing && distance(plane, RUNWAY) < 0.6;
        const gone = plane.x < -1 || plane.y < -1 || plane.x > MAP.w + 1 || plane.y > MAP.h + 1;
        if (!down && !gone) continue;
        game.planes.splice(game.planes.indexOf(plane), 1);
        if (down) {
            game.landed++;
            say(game, "landed", `${plane.callsign} is down safely`, plane.callsign);
        } else strike(game, `${plane.callsign} flew out of your airspace`);
    }
    for (let i = 0; i < game.planes.length; i++)
        for (let j = i + 1; j < game.planes.length; j++) {
            const [a, b] = [game.planes[i], game.planes[j]];
            const pair = [a.callsign, b.callsign].sort().join(" and ");
            const close = distance(a, b) < 3 && Math.abs(a.altitude - b.altitude) < 950;
            if (close && !game.conflicts.has(pair)) {
                game.conflicts.add(pair);
                strike(game, `${pair} came too close`);
            } else if (!close && distance(a, b) > 4) game.conflicts.delete(pair);
        }
    if (game.slip && game.time > game.slip.until) {
        game.missed++;
        say(game, "missed", `${game.slip.callsign} read back something you did not say`, game.slip.callsign);
        game.slip = null;
    }
    if (game.time >= game.nextArrival && game.time < SHIFT - 45) arrive(game);
    if (game.strikes >= MAX_STRIKES || game.time >= SHIFT) {
        game.over = true;
        say(game, "over", game.strikes >= MAX_STRIKES ? "Three strikes. You are relieved." : "Shift over.");
    }
}

export const score = (game) =>
    Math.max(0, game.landed * 100 + game.caught * 50 - game.missed * 25 - game.strikes * 60);

/** Whether the next readback should be wrong. Code decides, never the model. */
export const wantsSlip = (game) => game.calls >= 2 && !game.slip && game.rng() < 0.3;

/** Makes a heard call wrong the way the voice pilots do, for typed practice. */
export function slipped(call) {
    if (call.turn) return { ...call, turn: call.turn === "left" ? "right" : "left" };
    if (call.altitude !== undefined) return { ...call, altitude: call.altitude + 2000 };
    return null;
}
