// The radio: push-to-talk audio to a realtime voice model. Each turn has two
// steps. The model hears the instruction and calls `fly`; the game decides what
// the pilot reads back, right or wrong; then the model speaks that line.
import { CALLSIGNS } from "./engine.js";
import { MODEL } from "./config.js";
import { openMic, RATE } from "./mic.js";

const HEAR = `You are the radio operator for ${CALLSIGNS.join(", ")}. Air traffic control speaks an instruction. Call fly with exactly what was said.`;
const SPEAK = "You are an airline pilot on the radio, calm and quick. Say exactly the words you are given and nothing else.";
const FLY = {
    type: "function",
    name: "fly",
    description: "The instruction that was heard. Include only what was said.",
    parameters: {
        type: "object",
        properties: {
            callsign: { type: "string", enum: CALLSIGNS },
            turn: { type: "string", enum: ["left", "right"] },
            heading: { type: "integer", description: "0 to 360" },
            altitude: { type: "integer", description: "Feet" },
            speed: { type: "integer", description: "Knots" },
            land: { type: "string", description: "Runway, when cleared to land" },
            go_around: { type: "boolean" },
        },
        required: ["callsign"],
    },
};
export async function openRadio(apiKey, { onHeard, onSpeaking, onSpoken, onState, onError }) {
    const { connectRealtime, pcm16ToBase64, base64ToPcm16 } = globalThis.Pollinations;
    let talking = false;
    let sent = 0;
    const mic = await openMic((samples) => {
        if (!talking) return;
        sent += samples.length;
        send({ type: "input_audio_buffer.append", audio: pcm16ToBase64(samples) });
    });
    const { ctx } = mic;
    // A narrow band makes the voice sound like a cockpit radio.
    const band = new BiquadFilterNode(ctx, { type: "bandpass", frequency: 1500, Q: 0.6 });
    const out = new GainNode(ctx, { gain: 1.8 });
    band.connect(out).connect(ctx.destination);
    // Soft static while the pilot thinks, so the channel never feels dead.
    const hiss = ctx.createBuffer(1, RATE * 2, RATE);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = new AudioBufferSourceNode(ctx, { buffer: hiss, loop: true });
    const squelch = new GainNode(ctx, { gain: 0 });
    noise.connect(squelch).connect(band);
    noise.start();
    let closing = false; // a closed radio must not speak for the next one
    const report = (name) => {
        if (closing) return;
        squelch.gain.setTargetAtTime(name === "waiting" ? 0.035 : name === "speaking" ? 0.012 : 0, ctx.currentTime, 0.03);
        onState(name);
    };

    const session = await connectRealtime({
        apiKey,
        model: MODEL,
        session: {
            type: "realtime",
            instructions: HEAR,
            output_modalities: ["audio"],
            reasoning: { effort: "minimal" },
            tools: [FLY],
            audio: {
                input: { format: { type: "audio/pcm", rate: RATE }, turn_detection: null },
                output: { format: { type: "audio/pcm", rate: RATE }, voice: "cedar" },
            },
        },
    }).catch((error) => {
        mic.close();
        throw error;
    });

    let turn = null; // the reply being received
    let turns = 0;
    // A dropped connection reports itself through `closed`, so a late send is no error.
    const send = (event) => { try { session.send(event); } catch { /* closed */ } };
    const items = [];
    let playing = [];
    let playAt = 0;

    const hush = () => {
        for (const node of playing) node.stop();
        playing = [];
        playAt = 0;
    };
    const hear = () => {
        turn = { step: "hear", n: ++turns };
        send({
            type: "response.create",
            response: { metadata: { turn: String(turn.n) }, output_modalities: ["text"], tool_choice: { type: "function", name: "fly" } },
        });
        report("waiting");
    };
    const speak = (text) => {
        turn = { step: "speak", n: ++turns };
        // Outside the conversation, so earlier turns cannot change the line.
        send({
            type: "response.create",
            response: {
                metadata: { turn: String(turn.n) },
                conversation: "none",
                instructions: SPEAK,
                output_modalities: ["audio"],
                tool_choice: "none",
                input: [{ type: "message", role: "user", content: [{ type: "input_text", text }] }],
            },
        });
    };

    session.on("response.created", ({ response }) => {
        // A reply that was cut off can still announce itself after the next one was asked for.
        const n = response.metadata?.turn;
        if (turn && !turn.id && (n === undefined || Number(n) === turn.n)) turn.id = response.id;
    });
    session.on("response.output_audio.delta", ({ delta, response_id }) => {
        if (turn?.id !== response_id) return; // a reply that was cut off
        const samples = base64ToPcm16(delta);
        const buffer = ctx.createBuffer(1, samples.length, RATE);
        buffer.copyToChannel(samples, 0);
        const node = new AudioBufferSourceNode(ctx, { buffer });
        node.connect(band);
        playAt = Math.max(playAt, ctx.currentTime + 0.04);
        node.start(playAt);
        playAt += buffer.duration;
        playing.push(node);
        node.onended = () => {
            playing = playing.filter((n) => n !== node);
            if (!playing.length && !turn && !talking) report("idle");
        };
        if (!turn.heard) onSpeaking();
        turn.heard = true;
        report("speaking");
    });
    session.on("conversation.item.done", ({ item }) => items.push(item.id));
    // Answer as soon as the call is complete; the line is spoken outside the
    // conversation, so it need not wait for the hearing step to close.
    session.on("response.function_call_arguments.done", ({ arguments: args, response_id }) => {
        if (turn?.id !== response_id || turn.step !== "hear") return;
        let said = null;
        try { said = onHeard(JSON.parse(args)); } catch { /* not understood */ }
        if (said) return speak(said);
        turn = null;
        onError("Nobody understood that. Start with a callsign.");
        report("idle");
    });
    session.on("response.output_audio_transcript.done", ({ transcript, response_id }) => {
        if (turn?.id === response_id) onSpoken(transcript);
    });
    session.on("response.done", ({ response }) => {
        // Every instruction stands alone, so forget it: the cost per turn stays flat.
        if (response.conversation_id)
            for (const item_id of items.splice(0)) send({ type: "conversation.item.delete", item_id });
        if (turn?.id !== response.id) return;
        turn = null;
        if (response.status !== "completed" || !playing.length) {
            if (response.status !== "completed") onError("The pilot did not answer. Say it again.");
            report("idle");
        }
    });
    session.on("error", ({ error }) => {
        // Cutting a pilot off can race with the reply ending or being forgotten.
        if (/deleting item|no active response/i.test(error?.message ?? "")) return;
        onError(error?.message ?? "Radio error");
    });
    session.closed.then(() => report("closed"));

    return {
        /** Key the radio. Talking over a pilot cuts them off. */
        press() {
            if (talking) return;
            ctx.resume();
            hush();
            if (turn) {
                // The plane already obeys, so show the line even when nobody heard it.
                if (turn.step === "speak" && !turn.heard) onSpeaking();
                turn = null;
                send({ type: "response.cancel" });
            }
            send({ type: "input_audio_buffer.clear" });
            sent = 0;
            talking = true;
            report("talking");
        },
        release() {
            if (!talking) return;
            talking = false;
            if (sent < RATE * 0.3) return report("idle"); // a tap, not an instruction
            send({ type: "input_audio_buffer.commit" });
            hear();
        },
        close() {
            closing = true;
            hush();
            session.close();
            mic.close();
        },
    };
}
