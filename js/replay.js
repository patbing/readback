// Plays a saved shift: a seed and a list of timed instructions. The engine is
// deterministic, so the planes, the slips and the score come out the same.
import { command, createGame, slipped, tick, wantsSlip } from "./engine.js";
import { parse, readback } from "./phrase.js";

export const STEP = 0.05; // the same fixed step the game uses
export const REPLY_AFTER = 4.6; // seconds from an instruction to its readback

/** The pilot acts on what they read back, which is sometimes wrong. */
export function obey(game, heard) {
    const wrong = wantsSlip(game) ? slipped(heard) : null;
    command(game, wrong ?? heard, { slip: Boolean(wrong) });
    return readback(wrong ?? heard);
}

export function openReplay({ seed, orders }, { onTower = () => {}, onPilot = () => {} } = {}) {
    const game = createGame(seed);
    const queue = [...orders];
    let reply = null;
    return {
        game,
        step() {
            tick(game, STEP);
            if (game.over) return;
            if (reply && game.time >= reply.at) {
                onPilot(obey(game, reply.call));
                reply = null;
            }
            if (!reply && queue.length && game.time >= queue[0][0]) {
                const text = queue.shift()[1];
                onTower(text);
                reply = { at: game.time + REPLY_AFTER, call: parse(text) };
            }
        },
    };
}
