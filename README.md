# Voice Meter

A web page that listens to your voice and shows, live, its pitch, resonance, intonation and vocal weight, plus one meter from masculine to feminine.

## Your audio stays on your device

All analysis runs in your browser, and nothing is sent anywhere. Sound is kept only when you tap Record, only in this browser, until you delete it. Which view you chose is kept too.

## Clips

While it listens, Record keeps up to a minute of sound together with the readings shown during it. After you tap Stop, Clips lists them: play one and the charts and meter move as they did live, with the charts starting empty, add a note, delete it, or use Save file to get the sound (WAV) and the numbers (JSON).

Closing or reloading the page loses a clip you are still recording; the browser may ask first, but do not count on it, least of all on a phone.

Safari can erase a site's data after about a week without a visit, so use Save file for clips you want to keep.

## What the readings are

Estimates of how a voice sounds at this moment, from a few measurements. They are not a verdict on anyone's voice or gender, and not a goal to reach. Listeners weigh more than these four things.

## Known limits

- Vocal weight depends a lot on the microphone, the room and how loud you are. It is labelled an estimate and counts for little on the meter.
- Very low, creaky voice under 65 Hz is not charted.
- A very quiet note held with no pauses can drop out after a few seconds.
- A microphone with a sample rate under 11 kHz cannot show resonance, so the meter does not start.
- A phone-quality Bluetooth headset can hide the resonance range, so the built-in mic or a wired one is better.
- The app keeps the screen on while listening, where the browser allows it.

## Run it

Needs Node 24.

    npm ci
    npm run dev

Then open the address it prints, ending in `/voice-meter/`. This listens on this computer only. Browsers only allow the microphone on `localhost` or over HTTPS.

### On a phone

    npm run phone

This serves the same app over HTTPS to your local network. On a phone on the same Wi-Fi, open the `Network` address it prints, ending in `/voice-meter/`. The certificate is made on your computer, so the phone warns about it once; accept it to carry on. While it runs, anyone on that Wi-Fi can open the page, and so can anyone on another network your computer has joined, such as a VPN, so stop it when you are done.

They can also ask it for files in the project folder, so don't keep saved clips there. In this mode it refuses `docs/`, `.superpowers/`, `.git/`, `.wav` files, saved clips' `voice-clip-*.json` and the usual secret files. Everything else in the folder can still be read, including a clip you have renamed to something else ending in `.json`.

Clips are kept separately for each address: `localhost`, the phone address and a published page each have their own.

## Test it

    npm test                          # unit tests
    npx playwright install chromium   # once
    npm run e2e                       # the built app in a headless browser
    npm run build                     # type check and production build

## Debug panel

Add `?debug` to the address to see, at the bottom of the page: frames drawn per second, the age of the newest frame, audio context and microphone sample rates, audio context state, whether the mic is muted, whether the screen lock is held, microphone settings, input level, state, last stop reason and the last error. It stays on the page; nothing is stored or sent. The frame age leaves out the delay inside the device's own microphone.

## Credits

| What | By | License |
|---|---|---|
| Speech clips used in tests, from [CMU ARCTIC](http://festvox.org/cmu_arctic/) | Language Technologies Institute, Carnegie Mellon University | Free for any use with the notice kept; full text in each `test/fixtures/*/COPYING` |
| [pitchy](https://github.com/ianprime0509/pitchy), pitch detection | Ian Johnson | MIT |
| [fft.js](https://github.com/indutny/fft.js), Fourier transform | Fedor Indutny | MIT |
| [Nunito](https://github.com/googlefonts/nunito), font | The Nunito Project Authors | SIL Open Font License 1.1 |

The full license texts of everything bundled into the built app are in [public/licenses.txt](public/licenses.txt), which is published beside it.
