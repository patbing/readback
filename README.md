# Readback

[![Made with pollinations.ai](https://raw.githubusercontent.com/pollinations/pollinations/main/packages/ui/src/brand/badge-made-with.svg)](https://pollinations.ai/?ref=badge)

**Play: https://readback.pollinations.app**

![The airspace with two planes and the radio log, after a wrong readback was caught](screenshot.png)

You run an airport tower with your voice. Planes move only when you tell them to, and every pilot repeats your instruction back. Some readbacks are wrong, and you have to catch them.

Voice apps usually hide mishearing. Here it is the game, and code decides when it happens.

## Play

- **Watch a shift:** a saved shift, read by your browser's voice. No account.
- **Practise by typing:** the same airspace. No account and no model.
- **Use your voice:** sign in with Pollinations and play on your own balance. Hold the button or Space to talk, and talk over a pilot to cut them off.

Try “Whale two, turn left heading two seven zero, descend and maintain three thousand”, then “Whale two, cleared to land”.

## How a voice turn works

1. `openai/gpt-realtime-2.1-mini` hears the instruction over one WebSocket and calls `fly` with it.
2. The game checks the call, decides whether this pilot mishears, and writes the readback. `js/engine.js` moves the planes, judges landings and separation, and keeps the score.
3. The model speaks that line on the radio.

The model never sees positions or the score, and never decides what is right.

## Paid credit and quest credit

Realtime sessions accept only paid credit today. If one cannot open, the game switches to a second radio that runs on quest credit: `openai/whisper-large-v3` hears the instruction, the same code reads it, and your browser's voice answers. It is slower, so the clock waits during each answer.

In our tests an instruction was about 0.2 cents on the realtime radio, and less on the other one.

## How it was tested

The voice modes were tested in Chrome with computer voices in place of the microphone, not yet with people. A headset helps, because the microphone can pick up the pilots.

## Run it

Serve the folder over HTTP and open it; there is no build step. The published page is the same code in one minified file. `npm test` checks the engine, and `node tools/record.mjs` makes a new saved shift.

Built with Claude. It uses [`@pollinations/sdk`](https://www.npmjs.com/package/@pollinations/sdk) 5.1.0-alpha.51. MIT.
