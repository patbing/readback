// The microphone as 24 kHz mono samples, shared by both radios.
export const RATE = 24000;
const WORKLET = `registerProcessor("mic", class extends AudioWorkletProcessor {
    process([input]) { if (input[0]) this.port.postMessage(input[0].slice()); return true; }
});`;

export async function openMic(onSamples) {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("No microphone support", "NotSupportedError");
    const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    let ctx;
    const close = () => {
        for (const track of stream.getTracks()) track.stop();
        if (ctx && ctx.state !== "closed") ctx.close();
    };
    try {
        ctx = new AudioContext({ sampleRate: RATE });
        await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })));
        const tap = new AudioWorkletNode(ctx, "mic");
        ctx.createMediaStreamSource(stream).connect(tap);
        tap.port.onmessage = ({ data }) => onSamples(data);
    } catch (error) {
        close();
        throw error;
    }
    return { ctx, close };
}
