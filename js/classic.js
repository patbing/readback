// The radio for quest credit, which cannot open a realtime session today. A
// transcription model hears the instruction, code reads it, and the browser's
// own voice speaks the line. Slower, so the game stops its clock meanwhile.
import { HEAR_MODEL } from "./config.js";
import { openMic, RATE } from "./mic.js";
import { parse } from "./phrase.js";

/** 16-bit mono WAV, which every transcription model takes. */
export function wav(chunks, rate = RATE) {
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const view = new DataView(new ArrayBuffer(44 + length * 2));
    const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, "RIFF");
    view.setUint32(4, 36 + length * 2, true);
    text(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, length * 2, true);
    let at = 44;
    for (const chunk of chunks)
        for (const sample of chunk) {
            view.setInt16(at, Math.max(-1, Math.min(1, sample)) * 32767, true);
            at += 2;
        }
    return view.buffer;
}

export async function openClassicRadio(apiKey, { onHeard, onSpeaking, onSpoken, onState, onError }) {
    const client = new globalThis.Pollinations.Pollinations({ apiKey });
    let talking = false;
    let chunks = [];
    let turn = 0; // a newer press makes an older answer stale
    const mic = await openMic((samples) => { if (talking) chunks.push(samples); });

    async function answer(id, audio) {
        onState("waiting");
        try {
            const { text } = await Promise.race([
                client.transcribe(audio, { model: HEAR_MODEL, language: "en" }),
                // The clock is stopped meanwhile, so do not wait for long.
                new Promise((_, reject) => setTimeout(reject, 20_000, new Error("The radio took too long. Say it again."))),
            ]);
            if (id !== turn) return;
            const call = parse(text);
            const said = call && onHeard(call);
            if (!said) {
                onError(`Nobody understood “${text.trim()}”. Start with a callsign.`);
                return onState("idle");
            }
            const line = Object.assign(new SpeechSynthesisUtterance(said), { lang: "en-US", rate: 1.15 });
            line.onend = line.onerror = () => { if (id === turn && !talking) onState("idle"); };
            onSpeaking();
            onSpoken(said);
            onState("speaking");
            speechSynthesis.speak(line);
        } catch (error) {
            if (id !== turn) return;
            onError(error.message, error.status);
            if (id !== turn) return; // signed out
            onState("idle");
        }
    }

    return {
        stopsClock: true,
        press() {
            if (talking) return;
            turn++;
            speechSynthesis.cancel();
            mic.ctx.resume();
            chunks = [];
            talking = true;
            onState("talking");
        },
        release() {
            if (!talking) return;
            talking = false;
            const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
            if (length < RATE * 0.3) return onState("idle"); // a tap, not an instruction
            answer(turn, new Blob([wav(chunks)], { type: "audio/wav" }));
        },
        close() {
            turn++;
            speechSynthesis.cancel();
            mic.close();
        },
    };
}
