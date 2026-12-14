import assert from "node:assert/strict";
import test from "node:test";
import { angle, command, CORRECTION_WINDOW, createGame, landingProblem, RUNWAY, score, slipped, tick } from "../js/engine.js";
import { wav } from "../js/classic.js";
import { openReplay } from "../js/replay.js";
import { SHOW } from "../js/show.js";
import { parse, readback, spoken } from "../js/phrase.js";

const run = (game, seconds) => { for (let t = 0; t < seconds; t += 0.1) tick(game, 0.1); };
function only(fields) {
    const game = createGame(1);
    game.nextArrival = Infinity;
    const plane = { callsign: "Whale 2", x: 30, y: 15, heading: 0, altitude: 5000, speed: 200, trail: [], landing: false, ...fields };
    plane.want = { heading: plane.heading, altitude: plane.altitude, speed: plane.speed, turn: null };
    game.planes = [plane];
    return { game, plane };
}

test("a plane turns the way it was told, even the long way round", () => {
    for (const [turn, side] of [["left", -1], ["right", 1]]) {
        const { game, plane } = only({});
        command(game, { callsign: "Whale 2", heading: 90, turn });
        run(game, 1);
        assert.equal(Math.sign(angle(0, plane.heading)), side);
        run(game, 22);
        assert.equal(plane.heading, 90);
    }
});

test("altitude and speed settle on the instructed values", () => {
    const { game, plane } = only({});
    assert.equal(command(game, { callsign: "Whale 2", altitude: 3000, speed: 180 }).ok, true);
    run(game, 10);
    assert.deepEqual([plane.altitude, plane.speed], [3000, 180]);
});

test("impossible instructions change nothing", () => {
    const { game, plane } = only({});
    for (const call of [{ altitude: 90 }, { heading: 700 }, { speed: 20 }, { altitude: Number.NaN }])
        assert.equal(command(game, { callsign: "Whale 2", ...call }).ok, false);
    assert.equal(command(game, { callsign: "Goose 1", heading: 10 }).ok, false);
    assert.deepEqual(plane.want, { heading: 0, altitude: 5000, speed: 200, turn: null });
});

test("a plane lands only when it is low, lined up and on the right side", () => {
    const good = { x: 28, y: 14.2, heading: 260, altitude: 2500 };
    assert.equal(landingProblem(good), null);
    assert.match(landingProblem({ ...good, altitude: 4000 }), /too high/);
    assert.match(landingProblem({ ...good, heading: 90 }), /lined up/);
    assert.match(landingProblem({ ...good, x: 10 }), /wrong side/);
    assert.match(landingProblem({ ...good, x: 40 }), /too far/);
    const { game } = only(good);
    assert.equal(command(game, { callsign: "Whale 2", land: RUNWAY.name }).ok, true);
    run(game, 45);
    assert.deepEqual([game.landed, game.strikes, game.planes.length], [1, 0, 0]);
});

test("a lost separation is one strike until the planes part", () => {
    const { game, plane } = only({ heading: 90 });
    game.planes.push({ ...structuredClone(plane), callsign: "Otter 7", y: 16 });
    run(game, 5);
    assert.equal(game.strikes, 1);
});

test("a thousand feet apart is safe", () => {
    const { game, plane } = only({ heading: 90 });
    const other = { ...structuredClone(plane), callsign: "Otter 7", y: 16, altitude: 6000 };
    other.want.altitude = 6000;
    game.planes.push(other);
    run(game, 5);
    assert.equal(game.strikes, 0);
});

test("correcting a wrong readback in time counts, repeating it does not", () => {
    const heard = { callsign: "Whale 2", heading: 90, turn: "right" };
    const wrong = slipped(heard);
    assert.equal(wrong.turn, "left");
    const a = only({}).game;
    command(a, wrong, { slip: true });
    command(a, wrong);
    assert.equal(a.caught, 0);
    command(a, heard);
    assert.deepEqual([a.caught, a.slip], [1, null]);
    const b = only({}).game;
    command(b, wrong, { slip: true });
    run(b, CORRECTION_WINDOW + 1);
    assert.deepEqual([b.caught, b.missed], [0, 1]);
    assert.ok(score(a) > score(b));
});

test("the same seed and calls replay the same shift", () => {
    const play = () => {
        const g = createGame(42);
        run(g, 30);
        command(g, { callsign: g.planes[0].callsign, heading: 200, turn: "left" });
        run(g, 120);
        return JSON.stringify([g.planes, g.events, g.strikes]);
    };
    assert.equal(play(), play());
});

test("a shift left alone ends with three strikes", () => {
    const game = createGame(3);
    run(game, 260);
    assert.equal(game.over, true);
});

test("typed instructions are understood like spoken ones", () => {
    for (const [text, call] of [
        ["Whale two, turn left heading two seven zero.", { callsign: "Whale 2", turn: "left", heading: 270 }],
        ["otter 7 descend and maintain four thousand", { callsign: "Otter 7", altitude: 4000 }],
        ["Otter seven, turn right heading zero niner zero, climb and maintain six thousand", { callsign: "Otter 7", turn: "right", heading: 90, altitude: 6000 }],
        ["puffin 5 left 130", { callsign: "Puffin 5", turn: "left", heading: 130 }],
        ["whale2 descend 3000 speed 160", { callsign: "Whale 2", altitude: 3000, speed: 160 }],
        ["Puffin niner, cleared to land runway two six left", { callsign: "Puffin 9", land: "26L" }],
        ["Puffin five, go around, climb and maintain five thousand", { callsign: "Puffin 5", altitude: 5000, go_around: true }],
    ]) assert.deepEqual(parse(text), call, text);
    assert.equal(parse("Wail to, descend 4000").callsign, "Whale 2");
    for (const text of ["hello", "whale 2", "left 270"]) assert.equal(parse(text), null);
    assert.equal(readback({ callsign: "Whale 2", turn: "left", heading: 50, altitude: 4000 }), "Left 050, 4000 feet, Whale 2.");
});

test("the voice is given words, not digits", () => {
    for (const [text, words] of [
        ["Left 270, Whale 2.", "Left two seven zero, Whale two."],
        ["3000 feet, speed 180, Otter 7.", "three thousand feet, speed one eight zero, Otter seven."],
        ["Cleared to land 26L, Puffin 9.", "Cleared to land two six left, Puffin niner."],
    ]) assert.equal(spoken(text), words);
});

test("recorded samples become a valid WAV", () => {
    const view = new DataView(wav([new Float32Array([0, 1]), new Float32Array([-1, 2])], 24000));
    assert.equal(String.fromCharCode(...new Uint8Array(view.buffer, 0, 4)), "RIFF");
    assert.deepEqual([view.getUint32(24, true), view.getUint32(40, true), view.byteLength], [24000, 8, 52]);
    assert.deepEqual([44, 46, 48, 50].map((at) => view.getInt16(at, true)), [0, 32767, -32767, 32767]);
});

test("the saved shift plays to the score it was saved with", () => {
    const lines = [];
    const replay = openReplay(SHOW, { onTower: (text) => lines.push(parse(text)), onPilot: (text) => lines.push(text) });
    while (!replay.game.over) replay.step();
    assert.equal(score(replay.game), SHOW.score);
    assert.deepEqual([replay.game.strikes, replay.game.missed], [0, 0]);
    assert.ok(replay.game.landed >= 3 && replay.game.caught >= 3);
    assert.equal(lines.length, SHOW.orders.length * 2);
    assert.ok(!lines.includes(null));
});
